# tg-discover

Поиск Telegram-каналов по ключевым словам, контенту и графу кросс-промо. Работает через TDLib-сервер (`src/server.ts`) с обязательным fallback на `tg` CLI.

## Зависимости

| Зависимость | Зачем | Обязательна? |
|---|---|---|
| Node.js + `tdl` + `prebuilt-tdlib` | TDLib-сервер (основной путь) | Да (сборка) |
| **`tg` CLI (gramJS)** | **Fallback, когда сервер TDLib недоступен** | **Да** — без него CLI мёртв при падении сервера |
| SQLite (`better-sqlite3`) | `discover.db` (pre-index, FTS5) | Да |

**Fallback на `tg` CLI** используется в двух местах:
- `searchPublicChats` → при ошибке сервера вызывает `tg chat search <query> --json --limit N`.
- `db index` (pre-index) → всегда собирает каналы через `tg chat search`.

Для работы fallback `tg` должен быть установлен и залогинен (`make tg-login`), а `TG_API_ID`/`TG_API_HASH` доступны из env или корневого `.env` (читает `src/config.ts`). Требования те же, что у основной системы `tg-seeker`.

Fallback **не покрывает** `search-in-chat` и `searchPublicPosts` — `tg message search` работает только по чатам, куда аккаунт вступил, поэтому поиск сообщений внутри канала требует живой сервер TDLib.

## Как работает без ручного вмешательства

1. **Автостарт сервера.** Каждая команда CLI делает `GET /api/health`; нет ответа — поднимает `dist/server.js` как child-процесс (таймаут 30с). Не поднялся — падает на `tg` CLI.
2. **Авто-порт.** `TELEGRAM_API_PORT` занят → сервер пробует `+1` (до 5 попыток), фактический порт пишет в `/tmp/tg-discover.port`. CLI читает порт из файла или `TELEGRAM_API_URL`.
3. **Неинтерактивная авторизация.** Есть `~/.tdlib-session` → ок. Нет — читает код из `TG_AUTH_CODE` (env). `make tg-discover-login` — одноразовый интерактивный вход (`TG_INTERACTIVE=1`).

## DB-first discovery (pre-index)

`make tg-discover-index QUERIES="бизнес,маркетинг"` фоново наливает каналы в `discover.db` через `tg chat search`. FTS5-индексы: `messages_fts` и `channels_fts`.

- **`research`** и **`discover`** сначала читают `discover.db` (`channels_fts`, sub-second), и только при нехватке результатов добирают живым `searchPublicChats`.
- Поле `source` в выводе показывает источник: `db` | `live` | `mixed`.

## Формат вывода

CLI всегда печатает `CliResult` (`{ ok, command?, error?, data? }`). Внутри `data` агент читает только типизированные формы `ToonChannel`/`ToonMessage` (`src/models/export.ts`), никогда свободный текст.

`discover --format json` возвращает `{ source, results: [...] }`.

## Quota awareness

`searchPublicPosts` имеет дневную квоту. `research` и `discover` проверяют `remains` через сервер:
- остаток ≥10% — живой поиск работает;
- остаток <10% — только БД, живой поиск (и каналы, и сообщения) пропущен, в выводе `messagesSkipped`;
- сервер недоступен (fallback на `tg`) — квоты нет, предупреждение не нужно.

## Команды

```bash
npm run build
node dist/cli.js discover "ремонт квартир" --limit 20 --format toon
node dist/cli.js search "дизайн" --scope posts
node dist/cli.js search-in-chat @channel "окна" --limit 20
node dist/cli.js research "тема" "ключевое слово" --limit 20
node dist/cli.js db index "бизнес,маркетинг"
node dist/cli.js db search "таблица"
node dist/cli.js quota
```

Полный список make-целей — в корневом `AGENTS.md`.
