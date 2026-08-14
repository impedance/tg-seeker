# tg-discover

TypeScript tools for Telegram channel discovery, message research, enrichment,
scoring and cache-first harvest. The system uses a TDLib server when available
and a credential-safe `tools/tg.sh` fallback for supported operations.

The detailed contract registry is
[`../docs/tasks/tg-agent-architecture/CONTRACTS.md`](../docs/tasks/tg-agent-architecture/CONTRACTS.md).
It defines bounded contexts, module layers, ports, DTOs, errors, database
invariants and fitness functions. This README describes operational behavior;
it is not a second interface specification.

## Data and paths

`tg-discover` owns the root discovery index:

```text
TG_DISCOVER_DB_PATH=/repo/discover.db   # default, independent of CWD
```

The archive DB is separate:

```text
TG_DB_PATH=/repo/telegram_data.db       # owned by archive/sync tools
```

Do not create a nested `tg-discover/discover.db`. An existing nested DB is a
legacy migration input. Do not confuse discovery messages with the archive
`messages` table; their schemas and owners are different.

## Dependencies

| Dependency | Purpose | Required? |
|---|---|---|
| Node.js, `tdl`, `prebuilt-tdlib` | TDLib server and client | Yes for build/TDLib path |
| `tg` CLI | no-Premium/operational fallback through `tools/tg.sh` | Yes for fallback |
| SQLite / `better-sqlite3` | root discovery index and FTS | Yes |

Credentials come from the process environment or the repository `.env`. Never
put API keys in source, docs or test fixtures. Repository workflows call
`tools/tg.sh`; the TypeScript fallback must not invoke a bare `tg` command.

## Runtime behavior

The CLI checks the local discovery index and valid cache before making a live
call. The TDLib client can start the local server automatically, use its
health/port file and fall back when the server is unavailable. Server logs go
to stderr; CLI machine output stays parseable.

The canonical CLI envelope is:

```json
{"ok":true,"command":"discover","data":{}}
```

Use `--format toon` for agent-facing compact output and `--format json` or
`--format jsonl` when exact machine data is needed.

Application code uses typed ports and immutable DTOs. Raw TDLib/wrapper payloads
are validated in acquisition adapters; SQL is confined to storage/migrations;
`src/cli.ts` only composes and dispatches. Run the architecture fitness runner
when changing a boundary:

```bash
bash tests/fitness/tg-architecture.sh
```

## Search capabilities

| Command/capability | Behavior |
|---|---|
| `search <query>` | channel-name or message search according to `--scope` |
| `discover <query>` | search → enrichment → score; partial enrichment keeps candidates |
| `search-in-chat <chat> <query>` | exact-chat search through TDLib `searchChatMessages` |
| global message search | no-Premium path; fallback reports limited coverage |
| `research <topic> [keyword]` | discovery index first, then bounded live top-up and known-channel search |
| `db search <query>` | local FTS search in root `discover.db` |

Exact-chat search must never call global `searchPublicPosts` and filter only its
top-N response. If the exact TDLib capability is unavailable, return an
explicit unavailable/limited result instead of silently changing semantics.

No command pays Stars automatically, auto-joins channels or claims exhaustive
Telegram coverage. Every live result should make its source and coverage clear.

## Cache-first harvest

`harvest` collects global message results and known-channel history into JSONL
cache files. A manifest keys the cache by query/channel, limit, profile and
schema version. A repeated request inside TTL does not call Telegram.

With `--save`, normalized records are also persisted into root `discover.db`.
The raw cache remains unchanged when a report profile filters output.

```bash
node dist/cli.js harvest \
  --queries "вакансии" \
  --cache /tmp/tg-cache \
  --cache-ttl 3600 \
  --save \
  --format toon

node dist/cli.js harvest \
  --queries "вакансии" \
  --cache /tmp/tg-cache \
  --refresh \
  --save \
  --format json
```

Cache output reports `source` (`cache`, `live` or `mixed`), cache age and any
profile filtering. Raw cache files are secondary sources, not a reason to
bulk-import every historical JSONL file.

## Commands

```bash
npm run build
npm run check
node dist/cli.js discover "ремонт квартир" --limit 20 --format toon
node dist/cli.js search "дизайн" --scope posts --format json
node dist/cli.js search-in-chat @channel "окна" --limit 20 --format toon
node dist/cli.js research "тема" "ключевое слово" --limit 20 --format toon
node dist/cli.js db index "бизнес,маркетинг"
node dist/cli.js db search "таблица" --format toon
node dist/cli.js quota
```

The root Makefile provides the preferred repository aliases. Use
`make tg-discover-db-stats` to inspect the root discovery index after the path
contract is implemented.

## Testing contract

`npm run check` remains the normal TypeScript gate and includes the existing
unit tests. Blackbox evaluators cover wrapper safety, CWD-independent paths,
cache-first behavior, enrichment cardinality, migration and exact-chat search.
Hermetic tests use fake Telegram processes/servers; credentials and live
Telegram access are not required for the acceptance gate.
