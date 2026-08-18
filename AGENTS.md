# AGENTS.md — tg-seeker

Collects, stores and analyzes Telegram chats: incremental sync into SQLite,
search/analytics, plus Telegram channel discovery (`tg-discover`).

## Critical rules (read first)

1. **Prefer `tools/tg.sh` for every `tg` call.** The wrapper reads `TG_API_ID`/`TG_API_HASH`
   from `.env` (gitignored), adds `--daemon` for data commands (`chat`, `message`,
   `user`, `media`, `contact`) and `--toon` for read commands (`history/get/pinned/replies/search/list/members/profile`)
   unless an output mode is explicit. Plain `tg` also works outside this repo now: credentials live
   globally in `~/.config/telegram-cli-nodejs/config.json` (apiId/apiHash) and the session in
   `~/.config/telegram-cli-nodejs/sessions/default.session`. Never hardcode keys.
2. **Cache-first + DB is the source of truth.** Local DB / `cache/` first, then live. A repeated `harvest`
   with the same parameters inside TTL reads the cache and never hits Telegram (`--refresh` only when needed).
   **Every harvest runs with `--save` (Makefile default): JSONL is a secondary cache, `discover.db` is the
   index. When you analyze a chat, import what you pulled into the DB — never leave data only in JSONL.**
   **For on-the-fly pulls use `tools/tg-save.sh <history|get|search-in-chat> <chat> [args]`** — it fetches
   AND persists into `telegram_data.db` in one step (idempotent), so spot-reads accumulate in the DB
   instead of being left as console output/JSONL.
3. **Secrets live only in `.env`**, never in code or docs.

4. **Never infer “latest”, “today” or “newest” from one history row or a
   stale DB row.** For these requests, fetch a live JSON batch through
   `tools/tg.sh`, select the maximum by `(date, id)` (not by the returned row
   position), persist the batch with `tools/tg-save.sh`, and verify the selected
   `(chat_id, id, date)` in `telegram_data.db`. Report the exact id and
   timestamp. If live fetch or DB verification fails, say that the latest post
   was not verified; never present cached data as current.

## Quick start

```bash
make tg-login              # One-time auth
make tg-status             # Check auth
make db-init               # Create the SQLite DB
make tg-sync               # Incremental sync
make db-search QUERY="ЗОС" # Local search
```

## Two subsystems

### 1. Chat storage & analysis (`tg_storage.py`, `make db-*`)

- Search/stats: `make db-search QUERY=x`, `make db-stats`, `make db-search-all QUERY=x`.
- Direct API: `python3 tg_storage.py <init|import|search|stats|latest|export>`.
- Apartment acceptance: `make acceptance-all` → `acceptance_dashboard.html` (details in `docs/acceptance.md`).
- Lawyers: `make db-lawyers`, `make db-extract-lawyers`.

### 2. Channel discovery (`tg-discover`)

Search/enrichment of Telegram channels via a TDLib server with `tg` fallback.
Full reference (fallback, DB-first, enrichment, harvest/cache, quota) is in `tg-discover/README.md`.
Key targets:

```bash
make tg-discover-setup                              # build + init discover.db
make tg-discover-login                              # one-time TDLib login (session)
make tg-discover-server                             # start server (auto-port)
make tg-discover-discover QUERY="ремонт" LIMIT=20   # search → enrich → score
make tg-discover-research QUERY="тема" QUERY2="ключ" # channels (DB→live) + messages
make tg-discover-harvest QUERIES="закупка" CACHE=cache CACHE_TTL=3600  # cache-first message collection
make tg-discover-index QUERIES="бизнес,маркетинг"   # pre-index into discover.db
```

**`tg-discover` CLI output defaults to `--format toon`** — use `--format json` only when exact
values (ids, counters) are needed. Don't dump full JSON without need.

## Research workflow (Telegram community / ad-buying)

Use repo-skill **`tg-agent`** (`agent-skills/skills/tg-agent/SKILL.md`) as the first route for
agent-facing local Telegram search: `tools/tg-agent.sh search "query" --format json`. Local mode
must report `liveCalls=0` and must not require `.env`, network or a Telegram session. Use
`--chat-id` for exact-chat searches. Live is allowed only explicitly with `--mode live
--allow-live --refresh --budget N`.

Use **`tg-research`** (`agent-skills/skills/tg-research/SKILL.md`) for harvest, ad-buying,
community research and channel enrichment. Use **`telegram-cli`** for raw Telegram operations;
the `tg` CLI contract lives there, and all commands go through `tools/tg.sh`.

## References (progressive disclosure)

| What | Where |
|------|-------|
| DB schema (`messages`/`users`/`chats`) | `docs/schema.md` |
| Per-chat notes (Shishkin, Ozernaya, lawyers) | `docs/chats.md` |
| Acceptance pipeline & dashboard | `docs/acceptance.md` |
| Adding chats, backup, troubleshooting, SQL | `docs/operations.md`, `queries.sql` |
| Channel discovery (full reference) | `tg-discover/README.md` |
| Research workflow + ad-buying glossary | `agent-skills/skills/tg-research/` |
| Ad-buying market reports | `docs/ad-buyer-*.md` |

## Environment

`.env` (do not commit):

```bash
TG_API_ID=<your_api_id>
TG_API_HASH=<your_api_hash>
TG_PHONE=+79296212402
```

## File structure

```
├── AGENTS.md               # This file (index)
├── Makefile                # All commands (make help)
├── .env                    # Secrets (gitignored)
├── tools/tg.sh             # tg wrapper (credentials + --daemon)
├── tg_storage.py           # Storage API (import/search/stats/export)
├── tg_legal.py             # Lawyer extraction
├── tg-sync*.sh             # Sync scripts (Ozernaya, Shishkin, generic)
├── tg-discover/            # Channel discovery (README.md inside)
├── agent-skills/           # Repo skills (tg-agent, tg-research, telegram-cli)
├── docs/                   # References (schema, chats, acceptance, operations)
├── tests/blackbox/         # Blackbox evaluators (wrapper, cache, enrichment)
├── cache/                  # Harvest cache
├── telegram_data.db        # SQLite DB
└── queries.sql             # Ready-made SQL queries
```
