# Workflow: cache-first research (Telegram community / ad-buying)

Order for research tasks. Every `tg` call goes through `tools/tg.sh`
(wrapper: credentials from `.env`, `--daemon` for data commands). The CLI contract and
command/flag list live in the generic skill [telegram-cli](../../telegram-cli/SKILL.md).

## Default route

1. **Local DB (0 network calls).**
   ```bash
   make db-search QUERY="закупка рекламы"
   python3 tg_storage.py search "закупка рекламы" 50
   python3 tg_storage.py stats
   ```
   If the answer is in the DB — stop. Don't hit Telegram without need.

2. **Cache of previous harvests.**
   ```bash
   ls cache/                          # sprint2/, communities/
   ls cache/sprint2/
   ```
   `cache/*.jsonl` and `cache/*.txt` are saved outputs (`global-*`, `history-*`, `matches.jsonl`,
   `invites_*`, `money_*`, `pain_*`). Read them directly before a live query.

3. **Wrapper + harvest/research (first live query or a repeat).**
   ```bash
   # a repeat of the same query within TTL returns source=cache, no live call
   node tg-discover/dist/cli.js harvest --queries "закупка,посевы" --cache cache/sprint2 --cache-ttl 3600 --save
   # channels + messages in one call (DB-first)
   node tg-discover/dist/cli.js research "закупка рекламы" "гарант" --format toon
   # search messages inside a channel
   node tg-discover/dist/cli.js search-in-chat @telemetr_chat "накрутка" --limit 20
   ```
   **Always harvest with `--save`** (Makefile does it by default): JSONL is a secondary cache,
   root `discover.db` is the discovery index. When you analyze a chat, import what you pulled into the DB —
   never leave data only in JSONL. Source of truth for search is the DB (`db search`/`research`),
   JSONL files are a fallback cache.

4. **Live refresh — only when necessary.**
   ```bash
   node tg-discover/dist/cli.js harvest --queries "закупка" --cache cache/sprint2 --refresh --save
   ```
   `--refresh` always goes live and atomically overwrites the cache. The noise filter profile
   (e.g. `--profile vacancies-noise`) applies to the output only and never touches the raw cache —
   read results with `source=cache|live|mixed`, `cacheAgeMs`, `filteredCount`.

5. **Direct `tg` calls through the wrapper** for spot checks when there is no cache.
   ```bash
   ./tools/tg.sh message search --query "перевёртыш" --chat @telemetr_chat --limit 20 --toon
   ./tools/tg.sh chat info @cpa_work_media --fields "id,title,type,memberCount" --toon
   ./tools/tg.sh message history @birjaj --limit 30 --toon
   ```
   For data commands (`chat`, `message`, `user`, `media`, `contact`) the wrapper adds `--daemon`
   itself — do not duplicate the flag.
   **When you pull data from a chat (history/get/search-in-chat) for analysis, use `tools/tg-save.sh`
   instead of raw `message` calls: it fetches AND persists into `telegram_data.db` on the fly
   (DB = source of truth, JSONL/console is display only). Repeats are idempotent.**
   ```bash
   ./tools/tg-save.sh history @telemetr_chat --limit 100
   ./tools/tg-save.sh get @telemetr_chat 553372,553440
   ./tools/tg-save.sh search-in-chat @telemetr_chat "накрутка" --limit 20
   ```

6. **Web — only as a source of public invite pages**, if the task is about closed communities
   (admin chats, "secret chats" of courses). Check an invite link without joining:
   ```bash
   ./tools/tg.sh chat invite-info "https://t.me/+RITEasXjhF1mZjg6" --toon
   ```
   Don't read or request private-group content — use only public descriptions, rules and public mentions.

## Latest-post verification

For requests such as “последний пост”, “today’s messages” or “newest message”:

1. Fetch a batch through `tools/tg.sh message history ... --json`; never treat
   `--limit 1` or the first returned row as authoritative.
2. Parse all returned messages and select the greatest `(date, id)`; do not
   assume the CLI row order.
3. Persist the batch with `tools/tg-save.sh history ...`.
4. Query `telegram_data.db` and verify the selected chat id, message id and
   timestamp. Only then call it “latest”.

If the live request fails, or the database check disagrees, report the result
as unverified and do not substitute an older cached message.

## Gotchas

- **`message replies`** — read comments/replies under a channel post, not just the post:
  ```bash
  ./tools/tg.sh message replies @channel 523393 --limit 50 --toon
  ```
  Otherwise the discussion under a post (cases, prices, questions) is lost.
- **`chat invite-info`** — check a public invite link without joining (name, size, description).
  Not `chat join`, if joining is not needed.
- **`--daemon`**: the wrapper adds it for data commands; pass it exactly once if calling manually.
- **Conscious output fields**: prefer `--toon` or `--fields "id,text,date,chatTitle"`.
  Dump full JSON only when exact values are needed (e.g. `views`, `forwards`).
- **Default output format is `toon`**: for `tg-discover` (discover/research/harvest) and for read
  commands via `tools/tg.sh`. Use `--format json` only when exact values (ids, counters) are required —
  don't dump full JSON without need.
- **senderId → username** is not resolved (`PEER_NOT_FOUND`); only the display name resolves via
  `tg message get` — account for this in reports.
- **TDLib `searchPublicPosts` = PREMIUM_REQUIRED**: global post search goes through
  gramJS `tg message search` (wrapper), not `tg-discover search --scope posts`.
- Private buyer chats don't open without joining — don't try to bypass.

## Reports

Previous sprint results — ready sources and facts:
- `docs/ad-buyer-research-report.md` — pains and clusters of sprint-1.
- `docs/ad-buyer-sprint2-report.md` — economics, leads, opportunity priorities.
- `docs/ad-buyer-closed-communities-report.md` — closed communities and public entry points.

Glossary and example queries — in [glossary.md](glossary.md).
