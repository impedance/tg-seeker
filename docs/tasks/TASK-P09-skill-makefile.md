# TASK-P09: SKILL.md + Makefile Integration

## Goal

Создать универсальный SKILL.md (не Claude-specific) для агентов и добавить Makefile-цели.

## Prerequisites

- TASK-P01 through TASK-P08 completed (все модули работают)

## Contracts: `skills/tg-discover/SKILL.md`

```markdown
# tg-discover — поиск и оценка Telegram-каналов

## Назначение

CLI-инструмент для поиска публичных Telegram-каналов по ключевым словам,
их оценки по публичным метрикам и сохранения в локальную базу.

## Принципы

- **Read-only** — только чтение публичных данных, никакой записи в Telegram
- **Zero Stars** — никогда не списывает Telegram Stars
- **JSON envelope** — всегда `{ok, data}` или `{ok: false, error}`
- **TOON** — компактный формат вывода для экономии токенов

## Команды

### Поиск

```bash
# Основной поиск (бесплатный, searchGlobal)
tg-discover discover "вакансии Python" --limit 50 --toon

# Поиск по названию (contacts.search)
tg-discover search-channels "разработка" --limit 50

# Поиск по постам (Premium, только при наличии слотов)
tg-discover search-posts "senior python" --free-only

# Проверить остаток бесплатных поисков
tg-discover quota
```

### Информация о канале

```bash
tg-discover channel-info @durov
tg-discover channel-info -1001234567890
```

### Локальная база

```bash
tg-discover db init                              # создать discover.db
tg-discover db search "Python" --toon           # FTS5 поиск
tg-discover db stats                             # статистика
tg-discover db list --status selected           # мониторимые
tg-discover db sync --selected                   # обновить
```

### Экспорт

```bash
tg-discover export results.jsonl --format csv --output channels.csv
tg-discover export results.jsonl --format md     # Markdown таблица
```

## Типовые workflows

### Найти каналы по теме
```
1. tg-discover discover "ключевые слова" --limit 50 --score --save --toon
2. Оценить выдачу → выбрать интересные каналы
3. tg-discover db list  (проверить что сохранилось)
```

### Оценить конкретный канал
```
tg-discover channel-info @channelname
→ subscriber_count, verified, description, last_post_date
```

### Мониторить выбранные каналы
```
1. tg-discover db list --status selected
2. tg-discover db sync --selected  (периодически)
3. tg-discover db search "keyword" (искать по сохранённым)
```

## Формат вывода

По умолчанию — JSON:
```json
{"ok": true, "data": {"channels": [...], "total": 42, "new": 15}}
```

`--toon` — компактный текст для LLM:
```
--- search: "Python вакансии" | found: 42 | shown: 20 | method: searchGlobal ---
CHANNEL | @python_jobs | Python Jobs | subs: 25.0K | score: 87/A
  desc: Лучшие вакансии для Python-разработчиков...
  score: kw=25 sub=18 act=20 eng=12 ver=5 pen=0 → total=87 A
  why: exact title match | subs: 25,000 | active | verified
  link: https://t.me/python_jobs
```

## Ошибки

| Код | Причина | Действие |
|-----|---------|----------|
| `PAYMENT_REQUIRED` | Нет бесплатных слотов searchPosts | Использовать search-global вместо |
| `FLOOD_WAIT` | Слишком много запросов | Подождать, автоматический backoff |
| `AUTH_ERROR` | Сессия истекла | `make tg-login` |

## Ограничения

- Только публичные каналы (не приватные группы/чаты)
- ~30 запросов в минуту суммарно (rate limiter)
- Никогда не выполняет платные операции
- Не скачивает медиафайлы
```

## Makefile additions

Добавить в конец `Makefile`:

```makefile
# ============================================================================
# TG-DISCOVER: Channel Discovery
# ============================================================================

TG_DISCOVER = python3 tg_discover.py

tg-discover-discover:
	@$(TG_DISCOVER) discover "$(QUERY)" --limit $(or $(LIMIT),50) $(ARGS)

tg-discover-search-global:
	@$(TG_DISCOVER) search-global "$(QUERY)" --limit $(or $(LIMIT),50) --toon

tg-discover-channel-info:
	@$(TG_DISCOVER) channel-info "$(CHANNEL)" --toon

tg-discover-quota:
	@$(TG_DISCOVER) quota

tg-discover-db-init:
	@$(TG_DISCOVER) db init

tg-discover-db-search:
	@$(TG_DISCOVER) db search "$(QUERY)" --limit $(or $(LIMIT),50) --toon

tg-discover-db-stats:
	@$(TG_DISCOVER) db stats

tg-discover-db-list:
	@$(TG_DISCOVER) db list $(ARGS)

tg-discover-db-sync:
	@$(TG_DISCOVER) db sync --selected

tg-discover-setup:
	@pip3 install telethon
	@python3 tg_discover.py db init
	@echo "Setup complete. Run: make tg-discover-discover QUERY='test'"
```

Add to `.PHONY` line: `tg-discover-discover tg-discover-search-global tg-discover-channel-info tg-discover-quota tg-discover-db-init tg-discover-db-search tg-discover-db-stats tg-discover-db-list tg-discover-db-sync tg-discover-setup`

## `.gitignore` additions

```
discover.db
discover.db-journal
discover.db-wal
discover.session
discover.session-journal
```

## Implementation Steps

### Step 1: Create `skills/tg-discover/SKILL.md`
### Step 2: Add Makefile targets (edit `Makefile`)
### Step 3: Update `.gitignore`
### Step 4: Test

```bash
make tg-discover-setup
make tg-discover-discover QUERY="тест" LIMIT=5 ARGS="--toon"
```

## Acceptance Criteria

- [ ] SKILL.md читается любым агентом (нет Claude-specific синтаксиса)
- [ ] SKILL.md содержит все subcommands с примерами
- [ ] SKILL.md описывает 3+ типовых workflow
- [ ] `make tg-discover-setup` устанавливает и инициализирует
- [ ] `make tg-discover-discover QUERY="test"` работает из коробки
- [ ] `.gitignore` исключает .session, discover.db и WAL-файлы

## Estimated Time

20 минут.
