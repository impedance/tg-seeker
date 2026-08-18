# TG Seeker / TG Discover architecture

The executable contract registry for this architecture is
[`docs/tasks/tg-agent-architecture/CONTRACTS.md`](tasks/tg-agent-architecture/CONTRACTS.md).
That registry is authoritative for module boundaries, typed ports, runtime
validation, SQLite invariants and fitness functions.

## Purpose

The repository has two related but different jobs:

1. archive Telegram messages for local analysis;
2. discover and rank public channels for research.

They share credentials, wrappers and agent workflows, but their data models are
not interchangeable. The architecture therefore uses two intentional database
roles rather than pretending that one `messages` table can safely represent
both systems.

## Phase 01 local search facade

The agent-facing read path is `tools/tg-agent.sh`, which invokes the
`agent-search` command in `tg-discover/src/cli.ts`. It uses typed application
ports with read-only archive, discovery and cache adapters. Local mode returns
a stable envelope with provenance, coverage, freshness, budget and
`liveCalls: 0`. Live mode is only attempted with `--mode live --allow-live
--refresh`, and is bounded by `--budget`; `--chat-id` selects the exact-chat
path. Legacy discovery commands remain compatibility paths.

The supported launcher is `tools/tg-agent.sh [search] <query>`. JSON is the
canonical machine format; TOON is presentation-only. `--help` documents the
contract without reading credentials or starting a live client.

## Operational topology

```text
                         agent
                           │
                  tools/tg-agent.sh
                    ┌──────┴──────┐
                    │             │
             archive commands   discovery commands
                    │             │
              tools/tg.sh    tg-discover CLI
                    │             │
                 tg CLI       TDLib server
                    │             │
          telegram_data.db   discover.db
```

`cache/` and JSONL exports sit beside this flow as secondary, reproducible
sources. They are not a third database and are not bulk-imported automatically.

### Phase 03 planner and upstream safety

`tg-discover/src/application/query-planner.ts` is the policy boundary for
freshness and live consent. A request is identified by a canonical SHA-256 key
over schema, operation, normalized query, scope/chat, limit, profile, source
policy and cursor; credentials and raw payloads never enter the key. The
planner checks DB, fresh cache and (when local evidence is requested) stale or
negative cache before considering an explicitly refreshed live call.

Live work is bounded by calls, rows and deadline. Equal in-flight keys share
one promise and one ledger event. `SqlitePlannerLedger` stores only operation,
safe request key, outcome, row count and timestamp. The circuit breaker opens
after three consecutive failures and cools down after 60 seconds by default;
local reads remain available while it is open. Cache data is replaced before
its manifest, and manifest entries include `expiresAt`, count and negative
status.

## Database roles

### `telegram_data.db` — archive source of truth

Owned by `tg_storage.py`, `tg-sync*.sh` and `tools/tg-save.sh`.

It stores the existing archive tables:

- `messages`;
- `chats`;
- `users`;
- `sync_topics`.

The archive schema remains compatible with current Python analysis scripts. Its
path is repository-root `telegram_data.db` by default and can be overridden by
`TG_DB_PATH`.

Archive messages use chat-scoped `(chat_id, id)` identity. The versioned
`python3 tg_storage.py migrate-identity` adapter creates a hash-identified
backup/manifest, classifies collisions, rebuilds the table transactionally and
maintains the external-content `messages_fts` index through triggers. Search
uses FTS5 first and `LIKE` only as an explicit compatibility fallback.

### `discover.db` — discovery index

Owned by `tg-discover` and used for:

- discovered channel metadata;
- discovery messages;
- search queries and query hits;
- scores and explanations;
- FTS indexes;
- discovery-run state.

Its path is repository-root `discover.db` by default and can be overridden by
`TG_DISCOVER_DB_PATH`. It is derived/rebuildable, but it is still the source of
truth for the discovery subsystem between harvests. `tg-discover/discover.db`
is a legacy migration input and must not become a new write target.

## Boundary ownership

| Layer | Responsibility |
|---|---|
| `AGENTS.md` and skills | cache-first/DB-first order, secrets, safety and workflow |
| `tools/tg.sh` | credentials, daemon/read flags and the only repository `tg` wrapper |
| `tools/tg-save.sh` | fetch and persist known-chat messages into the archive DB |
| `tools/tg-agent.sh` | thin agent dispatcher; no SQL or Telegram business logic |
| Python scripts | compatibility archive/sync/analysis adapters |
| TypeScript | discovery clients, contracts, orchestration, index and output |
| TDLib server | authenticated Telegram methods exposed to the TypeScript client |
| cache/JSONL | raw or secondary reproducible data, never an implicit source of truth |

New or changed TypeScript boundaries use explicit DTOs and runtime checks where
the external payload can drift. This does not require a repository-wide type
framework or a rewrite of stable internals.

## TypeScript module boundaries

| Module | Layer | Allowed responsibility | Forbidden dependency |
|---|---|---|---|
| `src/contracts/`, `src/models/` | domain/contracts | branded IDs, DTOs, unions, guards and errors | SQLite, TDLib, filesystem, child processes |
| `src/application/` | application | use cases, ports, orchestration and reports | concrete adapters and raw wire shapes |
| `src/score/` | pure domain policy | deterministic score factors and explanations | network, DB and process I/O |
| `src/client/` | outbound adapter | TDLib/wrapper calls, rate limits and wire-to-domain mapping | SQL and ranking decisions |
| `src/server.ts` | inbound adapter | authenticated TDLib HTTP boundary | DB and application writes |
| `src/storage/` | persistence adapter | SQL, migrations, row mapping and transactions | Telegram calls and CLI parsing |
| `src/cache/` | file adapter | JSONL, manifest, TTL and atomic writes | ranking and live API calls |
| `src/export/` | presentation | TOON/JSON/JSONL/CSV/MD rendering | persistence and live calls |
| `src/cli.ts` | composition root | dependency wiring and command dispatch | SQL, raw JSON casts and business logic |

Strict TypeScript and ESLint settings are part of the contract. External values
enter as `unknown`, pass a runtime guard and become immutable domain DTOs. New
code must not add `any`, unchecked JSON casts, direct SQL outside storage or
raw TDLib objects outside acquisition adapters.

## Search semantics

| Capability | Primary path | Fallback/limitation |
|---|---|---|
| known-chat archive search | local `telegram_data.db` | live fetch through `tools/tg-save.sh` when explicitly requested |
| channel-name discovery | TDLib `searchPublicChats` | `tools/tg.sh chat search` |
| global no-Premium message search | TDLib free path when available | `tools/tg.sh message search`; report limited coverage |
| exact-chat discovery search | TDLib `searchChatMessages` | explicit unavailable result; never filter global top-N silently |
| known-channel history | TDLib history | wrapper-based `tg` history where supported |

No path silently pays Stars, auto-joins a channel or claims exhaustive Telegram
coverage. Every discovery result carries its source and, where relevant, a
coverage limitation.

## Data flow

1. The agent selects a command through `tools/tg-agent.sh`.
2. Archive operations use `tools/tg.sh`; `tools/tg-save.sh` persists fetched
   known-chat messages into `telegram_data.db`.
3. Discovery checks `discover.db`, then valid cache entries, then live TDLib or
   the wrapper fallback.
4. `harvest --save` writes normalized harvest records to `discover.db`; raw
   JSONL remains in the cache with its manifest.
5. Enrichment is best effort. A failed metadata call does not remove a channel;
   score explanations record what was and was not observed.

## Migration and resync rules

- Phase 02 inventories and backs up the explicit archive fixture/copy before
  rebuilding archive identity and FTS. Discovery remains a separate SQLite
  context with its own composite identity and FTS tables.
- The archive DB is protected and is not merged with discovery tables.
- Legacy DBs and raw sources are retained after migration.
- Phase 03 reconciles only bounded archive scope by default. Discovery-only
  candidates are not mass-resynced.
- A sync cursor advances only after the corresponding messages are persisted.

## Fitness functions

`tests/fitness/tg-architecture.sh` checks layer direction, type/unsafe-cast
drift, SQL locality, raw-wire isolation and CWD determinism. Phase evaluators
add schema integrity, composite identity, exact-chat semantics, cache
idempotency and cursor ordering. A failed fitness function blocks a phase; it
is not replaced by a static source assertion or removed to make the gate green.

## Explicit non-goals

This architecture does not currently promise a complete Telegram index, a
universal raw-payload event store, a full Python rewrite, Premium automation,
MCP, vector search, PostgreSQL, auto-joining or write/messaging capabilities.

Phase 04 live evidence is typed with source (`tdlib` or `tg-cli`), coverage,
freshness, call counts and `costStars: 0`. Exact-chat requests use TDLib's
`searchChatMessages`; the wrapper fallback uses `tools/tg.sh` and is always
reported as `tg-cli` with limited coverage.
