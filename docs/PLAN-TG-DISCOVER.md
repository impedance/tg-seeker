# PLAN: tg-discover — универсальный поиск Telegram-каналов

**Дата:** 26 июля 2026  
**Расположение:** `tg-seeker/discover/`  
**Интерфейс:** CLI (JSON envelope), агент-нейтральный  
**Всего кода:** ~1 800 строк Python + ~200 строк SKILL.md

---

## 0. Политика зависимостей (security-first)

### Правило: заимствуем код только из репозиториев с ≥1K GitHub stars.

| Репозиторий | Stars | Статус | Что берём |
|-------------|-------|--------|-----------|
| **LonamiWebs/Telethon** | 12 063 | Архив, жив на Codeberg | Прямая pip-зависимость |
| **chigwell/telegram-mcp** | 1 332 | Активен | Паттерны MCP-регистрации тулов |
| 45telega | 19 | — | Только паттерны, не код |
| Soroka | 12 | — | Только паттерн FTS5 external-content |
| telescout | 0 | — | Только идея scoring-формулы |
| jgalea/telegram-mcp | 5 | — | Пропускаем |

### Инспирация (не копирование) из проверенных локальных проектов

| Проект | Что берём как идею |
|--------|-------------------|
| **hhseeik** | Multi-factor scoring + explain, FTS5 с триггерами, миграции, Telethon-интеграция |
| **t-scraper** | Regex include/exclude фильтры, нормализация каналов, инкрементальный sync |
| **tg-aggregator** | SQLite PRAGMAs, дедупликация, fetch-run tracking |

### Единственная внешняя pip-зависимость

```
telethon  # MTProto-клиент, 12K+ GitHub stars, MIT license
```

Всё остальное — стандартная библиотека Python 3.12+ (`sqlite3`, `asyncio`, `argparse`, `json`, `re`, `dataclasses`).

---

## 1. Архитектура

```
tg-seeker/
├── tg_discover.py                    # CLI entry (~250 строк)
├── discover/
│   ├── __init__.py                   # re-exports (~20)
│   ├── client.py                     # Telethon: сессия, auth, connect (~100)
│   ├── search.py                     # searchGlobal, searchPosts, searchChats (~200)
│   ├── enrich.py                     # getFullChannel, getHistory, resolveUsername (~150)
│   ├── dedup.py                      # dedup по Telegram numeric ID (~50)
│   ├── score.py                      # 6-factor scoring + explain (~180)
│   ├── storage.py                    # CRUD для discover.db (~250)
│   ├── schema.py                     # DDL + миграции (~150)
│   ├── filters.py                    # regex include/exclude (~80)
│   ├── export.py                     # JSONL / CSV / Markdown / TOON (~120)
│   ├── rate_limiter.py              # token bucket (~70)
│   └── types.py                      # dataclasses (~60)
├── skills/tg-discover/
│   └── SKILL.md                      # универсальный скилл (~200)
├── Makefile                          # + новые цели tg-discover-*
└── .gitignore                        # + discover.db, *.session
```

### Data flow

```
CLI → Telethon(MTProto) → Normalize → Dedup → Score → SQLite(discover.db) → stdout(JSON/TOON)
       ↓                      ↓                     ↓
  rate_limiter.py        filters.py          FTS5 triggers
  (per-method)           (regex)             (auto-sync)
```

### Принципы

- **Read-only.** Никаких `sendMessage`, `joinChannel`, `allowPaidStars`. Zero Stars policy.
- **CLI-first.** JSON envelope `{ok, data, error}`. Агент вызывает subprocess.
- **Отдельная БД.** `discover.db` — каталог каналов. `telegram_data.db` — сырые логи чатов.
- **Explainable scoring.** Каждый канал: score с breakdown — *почему* он на этой позиции.
- **Детерминизм.** Агент запускает тул, получает structured output. Никакой магии внутри.

---

## 2. Схема БД: `discover.db`

### Таблицы

```sql
-- Журнал поисковых сессий
CREATE TABLE search_queries (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    query_text  TEXT NOT NULL,
    source_method TEXT NOT NULL,
    created_at  TEXT DEFAULT (datetime('now')),
    status      TEXT DEFAULT 'done',
    next_offset TEXT,
    cost_stars  INTEGER DEFAULT 0,
    total_results INTEGER DEFAULT 0
);

-- Каталог каналов
CREATE TABLE channels (
    id              INTEGER PRIMARY KEY,   -- Telegram numeric ID
    username        TEXT,
    title           TEXT NOT NULL,
    description     TEXT,
    subscriber_count INTEGER,
    linked_chat_id  INTEGER,
    is_verified     INTEGER DEFAULT 0,
    creation_date   TEXT,
    first_seen_at   TEXT DEFAULT (datetime('now')),
    last_seen_at    TEXT DEFAULT (datetime('now')),
    last_synced_msg_id INTEGER DEFAULT 0,
    status          TEXT DEFAULT 'candidate',
    source_method   TEXT,
    source_query_id INTEGER REFERENCES search_queries(id)
);

-- Индексы для channels
CREATE INDEX idx_channels_username ON channels(username);
CREATE INDEX idx_channels_status ON channels(status);

-- Посты найденных каналов
CREATE TABLE messages (
    chat_id     INTEGER NOT NULL REFERENCES channels(id),
    message_id  INTEGER NOT NULL,
    published_at TEXT,
    text        TEXT,
    views       INTEGER DEFAULT 0,
    forwards    INTEGER DEFAULT 0,
    replies_count INTEGER DEFAULT 0,
    reactions_json TEXT,
    post_url    TEXT,
    discovered_by_query_id INTEGER REFERENCES search_queries(id),
    collected_at TEXT DEFAULT (datetime('now')),
    PRIMARY KEY (chat_id, message_id)
);

CREATE INDEX idx_messages_published ON messages(published_at);

-- FTS5: внешняя таблица (не копирует данные, ссылается на messages)
CREATE VIRTUAL TABLE messages_fts USING fts5(
    text,
    content='messages',
    content_rowid='rowid',
    tokenize='unicode61 remove_diacritics 0'
);

-- Many-to-many: запрос → канал
CREATE TABLE channel_query_hits (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    query_id        INTEGER NOT NULL REFERENCES search_queries(id),
    chat_id         INTEGER NOT NULL REFERENCES channels(id),
    matched_message_id INTEGER,
    source_method   TEXT,
    telegram_rank   INTEGER,
    local_score     REAL,
    first_seen_at   TEXT DEFAULT (datetime('now'))
);

CREATE INDEX idx_query_hits_query ON channel_query_hits(query_id);
CREATE INDEX idx_query_hits_chat ON channel_query_hits(chat_id);

-- Скоры с breakdown
CREATE TABLE channel_scores (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id         INTEGER NOT NULL REFERENCES channels(id),
    query_id        INTEGER REFERENCES search_queries(id),
    total_score     REAL NOT NULL,
    keyword_score   REAL DEFAULT 0,
    subscriber_score REAL DEFAULT 0,
    activity_score  REAL DEFAULT 0,
    engagement_score REAL DEFAULT 0,
    verification_score REAL DEFAULT 0,
    penalty_score   REAL DEFAULT 0,
    explanation_json TEXT,
    scored_at       TEXT DEFAULT (datetime('now'))
);

CREATE INDEX idx_scores_chat ON channel_scores(chat_id);
CREATE INDEX idx_scores_total ON channel_scores(total_score);

-- Аудит discovery-сессий
CREATE TABLE discovery_runs (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    started_at      TEXT DEFAULT (datetime('now')),
    finished_at     TEXT,
    queries_count   INTEGER DEFAULT 0,
    channels_found  INTEGER DEFAULT 0,
    channels_new    INTEGER DEFAULT 0,
    status          TEXT DEFAULT 'running'
);
```

### FTS5 триггеры (авто-синхронизация)

```sql
CREATE TRIGGER messages_ai AFTER INSERT ON messages BEGIN
    INSERT INTO messages_fts(rowid, text) VALUES (new.rowid, COALESCE(new.text, ''));
END;

CREATE TRIGGER messages_ad AFTER DELETE ON messages BEGIN
    INSERT INTO messages_fts(messages_fts, rowid, text)
    VALUES ('delete', old.rowid, COALESCE(old.text, ''));
END;

CREATE TRIGGER messages_au AFTER UPDATE ON messages BEGIN
    INSERT INTO messages_fts(messages_fts, rowid, text)
    VALUES ('delete', old.rowid, COALESCE(old.text, ''));
    INSERT INTO messages_fts(rowid, text) VALUES (new.rowid, COALESCE(new.text, ''));
END;
```

### PRAGMAs при создании

```sql
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA cache_size = -8000;
```

---

## 3. Фаза 0: Spike (1 сессия, ~350 строк)

**Цель:** проверить, что Telegram даёт приемлемое качество выдачи. Никакой БД, только stdout.

### 3.1. Установка

```bash
pip3 install telethon
```

### 3.2. `discover/client.py` — Telethon singleton

```python
from telethon import TelegramClient
from dotenv import load_dotenv
import os, asyncio

load_dotenv()

async def get_client(session_file="discover.session"):
    client = TelegramClient(
        session_file,
        int(os.environ["TG_API_ID"]),
        os.environ["TG_API_HASH"]
    )
    await client.connect()
    if not await client.is_user_authorized():
        await client.start(phone=os.environ["TG_PHONE"])
    return client
```

### 3.3. `discover/search.py` — три метода

```python
# 1. messages.searchGlobal(broadcasts_only=true) — бесплатный, основной
async def search_global(client, query: str, limit=50) -> dict:
    result = await client(functions.messages.SearchGlobalRequest(
        q=query,
        filter=types.InputMessagesFilterEmpty(),
        broadcasts_only=True,
        offset_rate=0,
        offset_peer=types.InputPeerEmpty(),
        offset_id=0,
        limit=limit
    ))
    return _normalize_search_result(result, "searchGlobal")

# 2. channels.searchPosts — Premium/free slots (может не работать без Premium)
async def search_posts(client, query: str, limit=100):
    flood = await client(functions.channels.CheckSearchPostsFloodRequest(query=query)
    )
    if flood.remains == 0 and not flood.query_is_free:
        return {"error": "PAYMENT_REQUIRED", "stars": flood.stars_amount}
    result = await client(functions.channels.SearchPostsRequest(
        query=query, offset_rate=0, limit=limit, allow_paid_stars=0
    ))
    return _normalize_search_result(result, "searchPosts")

# 3. contacts.search — поиск по названию (дополнительный)
async def search_channels(client, query: str, limit=50) -> dict:
    result = await client(functions.contacts.SearchRequest(q=query, limit=limit))
    return _normalize_contacts_result(result)
```

### 3.4. CLI Phase 0

```
tg-discover search-global  "вакансии IT"        --limit 20
tg-discover search-posts   "senior python"      --limit 20 --free-only
tg-discover search-channels "разработка"        --limit 20
tg-discover quota
```

**Критерии успеха:**
- [ ] Авторизация Telethon с существующим `.env`
- [ ] `search-global` возвращает каналы (не юзеров)
- [ ] `search-posts` проверяет слоты, никогда не платит Stars
- [ ] `quota` показывает остаток бесплатных поисков
- [ ] 10–20 реальных запросов, ручная оценка precision@10
- [ ] **Spike-отчёт:** markdown-таблица сравнения методов

---

## 4. Фаза 1: Core Pipeline (2-3 сессии, ~1 300 строк)

**Цель:** discovery → enrich → dedup → score → save → export. Всё через CLI.

### 4.1. `discover/types.py` — dataclasses

```python
@dataclass
class ChannelRecord:
    id: int
    username: str | None
    title: str
    description: str | None
    subscriber_count: int | None
    is_verified: bool = False
    linked_chat_id: int | None = None
    status: str = "candidate"
    source_method: str = ""

@dataclass
class ScoreResult:
    total: float
    keyword_score: float
    subscriber_score: float
    activity_score: float
    engagement_score: float
    verification_score: float
    penalty_score: float
    explanation: list[str]

@dataclass
class DiscoveryResult:
    ok: bool
    data: dict | None = None
    error: str | None = None
```

### 4.2. `discover/score.py` — multi-factor scoring

6 компонентов, каждый нормализован [0..100], суммарный вес = 1.0:

| Фактор | Вес | Формула |
|--------|-----|---------|
| Keyword relevance | 0.30 | Точное совпадение в title → 100, частичное → 60, в description → 30 |
| Subscriber count | 0.25 | `log2(subs) / log2(1_000_000) × 100`, clamp [0..100] |
| Activity (posts/week) | 0.20 | 3-21 постов → 100, <1 → 0, >50 → штраф |
| Engagement (views/subs) | 0.15 | linear 0→100 до 30% ERR, plateau до 80%, decay после |
| Verification & quality | 0.05 | verified → 20, description > 100 chars → 30, no username → 0 |
| Penalty | −0.10 | ad_words_found → −30, dead_channel (>90d silence) → −100 |

Выход: `total = weighted_sum + penalty`, clamp [0..100].

### 4.3. `discover/filters.py` — regex фильтры

Вдохновлено t-scraper, написано своё:

```python
import re

def compile_patterns(includes: list[str], excludes: list[str]):
    inc = [re.compile(p, re.IGNORECASE) for p in includes] if includes else []
    exc = [re.compile(p, re.IGNORECASE) for p in excludes] if excludes else []
    return inc, exc

def match_filters(text: str, inc: list, exc: list) -> bool:
    if exc and any(p.search(text) for p in exc):
        return False
    if inc and not any(p.search(text) for p in inc):
        return False
    return True
```

### 4.4. `discover/export.py` — форматы вывода

```
--format jsonl    → {"id": ..., "title": "...", "score": 87, ...}
--format csv      → id,username,title,subscribers,score,tier
--format md       → таблица Markdown
--format toon     → компактный текст для LLM-агентов (экономия токенов)
```

TOON-формат (Token-Optimized Object Notation):

```
CHANNEL | @username | Title | subs: 12.3K | score: 87/A | last: 2026-07-20
  desc: Description text...
  match: keyword in title ✓ | keyword in description ✓
  score: kw=25 sub=18 act=20 eng=12 ver=5 pen=0 → 87/A
  link: https://t.me/username
---
```

### 4.5. `discover/storage.py` — CRUD

```python
def init_db(path="discover.db"): ...
def upsert_channel(conn, channel: ChannelRecord): ...
def upsert_message(conn, chat_id, msg): ...
def save_score(conn, chat_id, query_id, score: ScoreResult): ...
def search_fts5(conn, query: str, limit=50): ...
def get_channels(conn, status=None, limit=50): ...
def get_channel(conn, identifier) -> ChannelRecord | None: ...
def incr_sync(conn, chat_id, last_msg_id): ...
```

### 4.6. `discover/dedup.py`

```python
def dedup_channels(channels: list[ChannelRecord]) -> list[ChannelRecord]:
    """Дедупликация по Telegram numeric ID."""
    seen = {}
    for ch in channels:
        if ch.id not in seen:
            seen[ch.id] = ch
    return list(seen.values())
```

### 4.7. `discover/rate_limiter.py` — token bucket

```python
class RateLimiter:
    """
    Token bucket: max_tokens burst, refill rate tokens/sec.
    Блокирует call() до появления токена.
    """
    def __init__(self, rate: float, burst: int): ...
    async def acquire(self): ...

# Per-method limits
RATE_LIMITS = {
    "contacts.search":      RateLimiter(0.5, 3),   # 1 per 2s
    "messages.searchGlobal": RateLimiter(0.1, 1),   # 1 per 10s
    "channels.getFullChannel": RateLimiter(1.0, 5), # 1 per 1s
    "messages.getHistory":  RateLimiter(1.0, 5),    # 1 per 1s
}
```

### 4.8. CLI Phase 1

```
tg-discover discover "фриланс заказы" \
    --limit 50 --free-only --score --save --export results.jsonl --toon

tg-discover channel-info @channelname          # getFullChannel
tg-discover channel-info --batch @a,@b,@c      # batch enrichment
tg-discover db init                             # создать discover.db
tg-discover db search "Python" --fts5 --limit 20
tg-discover db list --status selected           # мониторимые каналы
tg-discover db stats
tg-discover db sync --selected                  # инкрементальный sync
tg-discover export results.jsonl --format md    # конвертация форматов
```

**Критерии успеха:**
- [ ] `discover` делает полный pipeline без ошибок за <30s на 20 запросов
- [ ] Scoring выдаёт осмысленные tiers (A/B/C/D)
- [ ] FTS5 поиск по сохранённым постам работает
- [ ] TOON-формат читается агентом без потери информации
- [ ] Rate-limiter предотвращает flood-wait
- [ ] `db sync` добавляет только новые сообщения (нет дублей)

---

## 5. Фаза 2: Cross-promotion + Graph (2 сессии, ~400 строк)

**Отложено.** Не входит в текущий план. Добавить в следующей итерации:

- `tg-discover discover-from @channelname --limit 100`
  — извлечение @mentions, forwards, suggested posts
- `tg-discover graph --seeds @a,@b,@c --depth 2`
  — рекурсивное построение графа cross-promotion
- Метрики графа: PageRank, in-degree, authority/hub score
- Обнаружение спам-кластеров

---

## 6. Фаза 3: SKILL.md + Makefile (1 сессия, ~300 строк)

### 6.1. `skills/tg-discover/SKILL.md` — универсальный скилл

Не Claude-specific. Структура:

```markdown
# tg-discover — поиск Telegram-каналов

## Что умеет
- Искать публичные каналы по ключевым словам
- Обогащать метаданными (подписчики, описание, верификация)
- Оценивать качество канала (multi-factor scoring)
- Сохранять в локальную базу SQLite
- Экспортировать в JSONL/CSV/Markdown/TOON

## CLI reference
| Команда | Назначение |
|---------|-----------|
| `tg-discover search-global "..."` | Основной бесплатный поиск |
| ... | ... |

## Типовые workflows
### Найти каналы по теме
### Проверить конкретный канал
### Мониторить выбранные каналы

## Форматы вывода
### JSON (по умолчанию)
### TOON (для LLM)

## Ошибки и rate limits
### PAYMENT_REQUIRED
### FLOOD_WAIT
### RATE_LIMITED

## Ограничения
- Только публичные каналы
- Не более N запросов в минуту
- Никогда не платит Stars
```

### 6.2. Makefile — новые цели

```makefile
# Discovery
tg-discover-search:
	@python3 tg_discover.py search-global "$(QUERY)" --limit $(LIMIT) --toon

tg-discover-discover:
	@python3 tg_discover.py discover "$(QUERY)" --limit $(LIMIT) --score --save --toon

# DB
tg-discover-db-init:
	@python3 tg_discover.py db init

tg-discover-db-search:
	@python3 tg_discover.py db search "$(QUERY)" --toon

tg-discover-db-stats:
	@python3 tg_discover.py db stats

tg-discover-db-list:
	@python3 tg_discover.py db list $(ARGS)

tg-discover-db-sync:
	@python3 tg_discover.py db sync --selected

# Maintenance
tg-discover-quota:
	@python3 tg_discover.py quota
```

---

## 7. Оптимизации скорости

Без раздувания кода:

| Оптимизация | Где | Как |
|-------------|-----|-----|
| WAL-режим SQLite | `schema.py` | PRAGMA journal_mode=WAL — write-ahead log, конкурентные чтения |
| Batch insert | `storage.py` | `executemany()` вместо отдельных INSERT |
| Entity cache | `client.py` | Telethon кэширует 5000 сущностей бесплатно |
| FTS5 external-content | `schema.py` | Не копирует текст, ссылается на messages |
| Token bucket | `rate_limiter.py` | Буферизация запросов вместо sleep |
| TOON-формат | `export.py` | Компактный вывод — меньше токенов агенту |
| `--minimal` флаг | CLI | Пропускает description/subscriber_count когда не нужны |
| Pre-compiled regex | `filters.py` | Компиляция при старте, не на каждый вызов |
| asyncio.gather | `enrich.py` | Параллельный getFullChannel для группы каналов (с rate limit) |

## 8. Что НЕ делаем

- MCP-сервер (CLI достаточно — любой агент вызывает subprocess)
- Web-интерфейс / дашборд
- Загрузка медиафайлов
- Отправка сообщений (read-only)
- Автоматическая оплата Stars
- Pyrogram / GramJS (архивированы)
- TDLib напрямую (Telethon покрывает нужные методы)
- Векторный поиск / sqlite-vec (YAGNI для фазы 1)
- LLM-реранкинг (детерминизм важнее)

## 9. Оценка размера

| Файл | Строк |
|------|-------|
| `discover/types.py` | 60 |
| `discover/client.py` | 100 |
| `discover/search.py` | 200 |
| `discover/enrich.py` | 150 |
| `discover/dedup.py` | 50 |
| `discover/score.py` | 180 |
| `discover/storage.py` | 250 |
| `discover/schema.py` | 150 |
| `discover/filters.py` | 80 |
| `discover/export.py` | 120 |
| `discover/rate_limiter.py` | 70 |
| `discover/__init__.py` | 20 |
| `tg_discover.py` | 250 |
| `skills/tg-discover/SKILL.md` | 200 |
| **Итого** | **~1 880** |

## 10. Timeline

| Фаза | Сессий | Результат |
|------|--------|-----------|
| **0: Spike** | 1 | Три search-команды + `quota`. Отчёт о качестве выдачи. |
| **1: Core** | 2–3 | Полный pipeline: discover → score → save → export |
| **2: Cross-promo** | 2 | `discover-from` + `graph` (отложено) |
| **3: SKILL + Make** | 1 | SKILL.md + Makefile-цели + документация |

---

## 11. Критерии готовности

- [ ] `tg-discover` работает без ошибок на реальных запросах
- [ ] CLI возвращает `{ok, data, error}` всегда (никогда не падает с traceback)
- [ ] `search-global` никогда не вызывает платные методы
- [ ] FTS5 поиск возвращает результаты <100ms на 10K сообщений
- [ ] Scoring объясняет каждую оценку (explanation_json)
- [ ] SKILL.md читается любым агентом (не только Claude)
- [ ] `make tg-discover-discover QUERY="тест"` работает
- [ ] `.gitignore` исключает `.session`, `discover.db`
