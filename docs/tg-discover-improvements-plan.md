# tg-discover: план доработок (Pareto)

**Цель:** инструмент запускается без ручного вмешательства, находит каналы и сообщения внутри них, отдаёт результат в TOON за один вызов агента. Работает всегда — с сервером TDLib, без него, и даже если порт занят.

> **Пути:** код лежит в `tg-discover/src/` (не `src/`). Далее `src/...` означает `tg-discover/src/...`.
> **Python-часть** (`tg_storage.py`, `telegram_data.db`) — отдельная система, в этом плане не трогаем.

---

## К. Контракты и типы (готовим до кодинга)

**Зачем:** агент и CLI должны говорить на стабильном типизированном контракте, а не парсить свободный текст. Два мира (TS `discover.db` и Python `telegram_data.db`) — без общего контракта разъедутся.

**Уже есть — не переделывать:** `models/*.ts` (`Channel`, `ChannelFull`, `Message`, `SearchQuery`, `SearchResult`, `SearchQuota`) + barrel `models/index.ts`.

**Сделать (приоритет по Парето):**

1. **Контракт вывода для агентов** — `models/export.ts` (новый):
   ```ts
   interface ToonChannel { username: string|null; title: string; subscribers: number|null;
     verified: boolean; score: number|null; tier: string|null; description: string|null; }
   interface ToonMessage { messageId: number; chatId: number; date: string; text: string; views: number; }
   interface CliResult { ok: boolean; command?: string; error?: string; data?: unknown; }
   ```
   Критерий: агент читает только `CliResult` + `Toon*`, никогда свободный текст.

2. **Raw TDLib-формы** вынести из `client/tdlib-client.ts` и `server.ts` в `models/tdlib.ts`:
   `RawChat`, `RawMessage`, `RawSearchChats`, `RawSearchPosts`, `RawSimilarChats` (сейчас продублированы ad-hoc в двух местах).

3. **Общая идентичность** (задокументировать, не код):
   - `channel.id` == Telegram `chat_id`;
   - сообщение уникально по `(chat_id, message_id)`;
   - маппинг `discover.db.channels.id ↔ telegram_data.db.messages.chat_id`.

4. **Миграции** — мини-runner поверх `user_version` (сейчас только `CREATE IF NOT EXISTS`).

**НЕ вводим:** Redis/репликацию, ORM (Prisma/Drizzle), gRPC, JSON Schema как отдельный артефакт — не на Pareto-фронте. Узкое место — Telegram API, а не БД.

**Файлы:** `models/export.ts` (+25), `models/tdlib.ts` (+20), `storage/migrate.ts` (+30), перенос из `client/`/`server.ts` (0 новых строк).

---

## 0. Pre-index: каналы в discover.db, агент читает из БД

**Проблема:** rate-limit `searchPublicChats` — 0.5 запросов/с, `searchPublicPosts` — 0.1/с. При 15+ поисковых запросах и 60+ поисков внутри чатов агент ждёт **~10 минут** даже с живым сервером. При падении на `tg` CLI — **час** из-за переподключений gramJS по 30–60с на вызов.

**Решение:** фоновый сбор каналов в существующую `discover.db`.

```
cron / systemd-timer → tg chat search "бизнес" "маркетинг" "реклама" … → discover.db
```

Агент при вызове `research` или `discover`:
1. Сначала читает `discover.db` (FTS5, sub-second).
2. Если результатов < лимита — добирает живым `searchPublicChats`.
3. `search-in-chat` всегда живой (сообщения быстро устаревают).

> **Важно:** FTS5 сейчас есть только для `messages` (`messages_fts`), по `channels` индекса нет — его нужно создать (`channels_fts`) в `initDb`, иначе «читаем из БД» не работает.
>
> **Важно:** уже есть ручной мост `make tg-discover-import` → `tg-discover-to-seeker.sh` (`tg chat search` + `tg-sync-chat.sh`), но он наливает полную историю в `telegram_data.db`, а НЕ в `discover.db`. Здесь делаем отдельный фоновый налив именно в `discover.db`.

**Файлы:** `src/storage/` (+100 строк — `channels_fts` + scheduled-режим в `initDb`), `Makefile` (+3 строки — `make tg-discover-index`).

---

## 1. Сервер: автостарт + отказоустойчивость

**Проблема:** порт занят → сервер не стартует. Сессии TDLib нет → сервер висит на stdin. Результат: CLI мёртв.

### 1.1. Авто-порт
`TELEGRAM_API_PORT` занят → пробовать `+1` (до 5 попыток), записать фактический порт в `/tmp/tg-discover.port`.

```
8081 занят → 8082 → ок → echo 8082 > /tmp/tg-discover.port
```

CLI читает порт из `/tmp/tg-discover.port` или `TELEGRAM_API_URL`.

### 1.2. Неинтерактивная авторизация
Сервер при старте: есть `~/.tdlib-session` → ок. Нет сессии → читает код из `TG_AUTH_CODE` (env). Без stdin.

```bash
# одноразово:
make tg-discover-login  # запрашивает код ОДИН раз, сохраняет сессию
```

Если Telegram принудительно разлогинит — агент передаёт новый код через `TG_AUTH_CODE`. Без кода — fallback на `tg` CLI (п.4).

### 1.3. Health-check при вызове CLI
Каждая команда CLI: `GET /api/health`. Нет ответа → запуск сервера как child process с таймаутом 30с. Не стартует → fallback (п.4).

**Файлы:** `server.ts` (+35 строк), `Makefile` (+5 строк), `src/client/tdlib-client.ts` (+15 строк).

---

## 2. `search-in-chat`: поиск внутри чата

**Проблема:** 80% работы в сессии — поиск сообщений внутри каналов. В tg-discover CLI этого нет.

**Решение:** эндпоинт `/api/searchPosts` (уже существует!) + фильтрация по `chat_id` на стороне сервера.

### Серверный эндпоинт
Существующий `/api/searchPublicPosts` возвращает сообщения со всего Telegram. Добавить параметр `chat_id`. Если передан — сервер делает `searchPublicPosts` с query и фильтрует результат по `chat_id`.

**Почему не `searchChatMessages`:** требует членства в чате (join/leave — спам-риск). `searchPublicPosts` — глобальный, не требует вступления.

> **Ограничение (зафиксировать как ожидание):** `searchPublicPosts` возвращает глобальный top-N (макс. 200). Если посты нужного канала не попали в глобальную выдачу по query, фильтр вернёт пусто. Это осознанный компромисс: `search-in-chat` надёжен только для каналов, попадающих в топ выдачи. Для приватных каналов — отдельно через `tg message search --chat …` (нужно членство), в CLI это не встраиваем.

### CLI
```
node dist/cli.js search-in-chat @chat "query" --limit 20 --format toon
node dist/cli.js search-in-chat -1001234567890 "таблица" --limit 10 --jsonl
```

Форматы: `toon` (по умолчанию), `json`, `jsonl`.

**Файлы:** `src/server.ts` (+15 строк — добавить `chat_id` в существующий `searchPublicPosts`), `src/cli.ts` (+15 строк), `src/client/tdlib-client.ts` (+10 строк).

---

## 3. TOON для всех выходных форматов

**Проблема:** TOON есть только у `discover`. Нужен везде: `search`, `search-in-chat`, `db search`.

**Решение:** `formatMessages()` в `src/export/`. TOON для сообщений: id, дата, первые 120 символов. Тип `ToonMessage` из п.К.

```
MSG | 523393 | 2025-09-22 | Нужно понять откуда они пришли в канал
MSG | 516999 | 2025-08-22 | Оценить качество аудитории и откуда они пришли очень сложно
```

**Файлы:** `src/export/index.ts` (+30 строк), `src/cli.ts` (переиспользовать `validateFormat`).

---

## 4. Fallback: работа без сервера (обязательный, не опциональный)

**Проблема:** TDLib-сессия может протухнуть без предупреждения. Без fallback CLI бесполезен.

**Решение:** два уровня — CLI пробует сервер (п.1.3), при неудаче использует `tg` как backend.

```typescript
// src/client/tdlib-client.ts
async function discoverChannelsCmd(query: string, limit: number): Promise<Channel[]> {
  try {
    return await callServer('searchPublicChats', { query, limit });  // сервер TDLib
  } catch {
    return await fallbackTg(`tg chat search "${q}" --json --limit ${n}`);  // gramJS
  }
}
```

**Файлы:** `src/client/tdlib-client.ts` (+50 строк), зависимость от `tg` CLI документировать в README.

---

## 5. Agent pipeline: одна команда

**Проблема:** агенту нужно 3+ вызова: `discover → search-in-chat × N → export`. Каждый — новый раунд «подумал → вызвал → прочитал вывод».

**Решение:** команда `research`.

```
node dist/cli.js research "закуп рекламы" "таблица" --limit 20 --format toon
```

Алгоритм:
1. `discover.db` (FTS5) → каналы по первому запросу.
2. Мало → живой `searchPublicChats`.
3. Топ-10 каналов → `search-in-chat` по второму запросу (до 10 сообщений на канал).
4. Вывод: каналы (TOON) + сообщения (TOON) + сводка.

Без enrich/score — минимально: нашёл → вернул.

**Файлы:** `src/cli.ts` (+50 строк), `src/commands/search.ts` (+30 строк).

---

## 6. Quota awareness

**Проблема:** `searchPublicPosts` имеет дневную квоту (~200–300 запросов). Агентское исследование из 80 запросов съедает треть. Без отслеживания агент исчерпает квоту к полудню и не узнает об этом.

**Решение:** CLI проверяет `remains` через существующий эндпоинт `/api/searchPublicPosts` (поле уже есть в ответе). `research` перед живым поиском:

```
research "закуп" "таблица" --limit 20
→ remains: 187/300 — ок, работаем
→ remains: 17/300 — ⚠️ квота <10%, только БД, живой поиск пропущен
```

При fallback на `tg` CLI — квоты нет, предупреждение не нужно.

**Файлы:** `src/client/tdlib-client.ts` (+20 строк), `src/cli.ts` (+10 строк).

---

## План работ (порядок)

| # | Что | Строк | Часов |
|---|---|---|---|
| К | Контракты: `models/export.ts`, `models/tdlib.ts`, миграции, идентичность | ~80 | 1 |
| 0 | Pre-index: фоновый сбор каналов + FTS5 (в т.ч. `channels_fts`) | ~100 | 2 |
| 1 | Сервер: авто-порт + health-check + неинтерактивная авторизация | ~70 | 2 |
| 2 | `search-in-chat` (фильтр `chat_id` на `searchPublicPosts`) | ~40 | 1.5 |
| 3 | TOON для `search`, `search-in-chat`, `db search` | ~30 | 0.5 |
| 4 | Fallback на `tg` CLI (обязательный) | ~50 | 1.5 |
| 5 | Команда `research` (БД → живой поиск → search-in-chat → TOON) | ~80 | 2.5 |
| 6 | Quota awareness в `research` | ~30 | 1 |
| **Итого** | | **~480** | **12** |

---

## Что получаем

| Ситуация | До | После |
|---|---|---|
| Сервер не запущен | CLI мёртв | CLI стартует сервер или падает на `tg` |
| Порт занят | Ручной `kill` | Авто-перебор, `/tmp/tg-discover.port` |
| Нужны каналы | Живой поиск, ~30с на запрос | БД <1с для 80% тем, живой поиск для нового |
| Нужны сообщения в канале | Только ручной `tg message search` | `search-in-chat --format toon` |
| Агент делает исследование | ~80 вызовов + ручной парсинг | `research "q1" "q2"` — один вызов, ~2 мин |
| Квота на исходе | Не видно, поиск падает с ошибкой | Предупреждение, только БД |
| TDLib-сессия протухла | Сервер мёртв, ручной релогин | `TG_AUTH_CODE` или fallback на `tg` |
| TOON для сообщений | Нет | Везде |

---

## Что НЕ делаем (сознательно)

- **Не встраиваем TDLib в CLI.** Утяжелит бинарник, две сессии. Сервер + fallback на `tg` — достаточно.
- **Не чиним `tg daemon start`.** Нестабилен, время на отладку > пользы. Сервер TDLib даёт персистентное соединение, `tg` без демона — медленный но надёжный fallback.
- **Не делаем enrich/score в `research`.** Оставляем минимальным: нашёл → вернул. Enrich/score — для `discover`.
- **Не делаем batch search API.** `research` покрывает потребность одним вызовом CLI, сервер не усложняем.
- **Не добавляем `search-in-chat` в `tg` CLI fallback.** `tg message search` работает только по чатам, куда вступил. Для холодного поиска — только сервер через `searchPublicPosts`.
- **Не меняем БД-движок (Redis/репликация/ORM).** SQLite + FTS5 + WAL покрывает масштаб с запасом. Узкое место — Telegram API (rate-limit и дневная квота `searchPublicPosts`), а не хранилище. Летит за счёт pre-index и quota-awareness, а не за счёт замены БД.
