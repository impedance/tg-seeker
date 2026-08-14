# TG Seeker / TG Discover — search contract registry

This is the contract authority for the six active roadmap phases. It defines
the stable meaning of local search, cache freshness, live consent, data
ownership, interfaces, errors, persistence and acceptance evidence. A phase
must update this file before introducing behavior that would otherwise be
ambiguous.

## Contract status

These are target contracts. They do not claim that current code already
satisfies them. Compatibility paths may remain only when the owning phase names
the exception, evaluator and removal condition. This planning update changes
documents only; no contract is implemented by this change.

## Contract ID index

- `C-CONTEXT` — archive, discovery, acquisition, cache and agent ownership.
- `C-ARCH-LAYER` / `C-TYPE-STRICT` — dependency direction and typed boundaries.
- `C-ERROR` — stable error codes, retryability and safe diagnostics.
- `C-PORTS` — application ports and adapter ownership.
- `C-CLI` / `C-PATH` — launcher, output and CWD-independent paths.
- `C-SEARCH` / `C-LOCAL-FIRST` — search modes, ordering and zero-call default.
- `C-COVERAGE` / `C-PROVENANCE` — honest completeness, freshness and evidence.
- `C-OUTPUT` — stable machine envelope for CLI and agent transports.
- `C-IDENTITY` — chat-scoped message identity and federated deduplication.
- `C-DB-ARCHIVE` / `C-DB-DISCOVERY` — SQLite schemas, FKs and migrations.
- `C-FTS` — lexical indexes, rebuild and integrity behavior.
- `C-CACHE` / `C-FRESHNESS` — canonical keys, TTL, stale and negative entries.
- `C-BUDGET` / `C-CIRCUIT` — call/time/result budgets, ledger and fail-closed state.
- `C-ACQUISITION` — TDLib/wrapper mapping and explicit live consent.
- `C-WORKTREE` / `C-TEST-ISOLATION` — protected operational state and hermetic tests.

## Bounded contexts and ownership

| Context | Owns | Canonical store | Must not own |
|---|---|---|---|
| Archive | known-chat messages, chats/users, cursors and local analysis | root `telegram_data.db` | discovery ranking, TDLib wire objects or cache policy |
| Discovery | public channels, discovery messages, FTS, query hits and scores | root `discover.db` | archive cursors, credentials or Premium decisions |
| Acquisition | TDLib/wrapper calls, raw mapping, rate limits and call outcomes | no content DB | ranking, cache persistence or direct domain writes |
| Cache/planner | keys, manifests, freshness, negative entries, budgets and circuit state | configured cache/ledger metadata | canonical message truth and hidden live calls |
| Agent interface | CLI/TOON/JSON/stdin routing and safe diagnostics | no DB | SQL, upstream calls and business policy |

Archive and discovery may share a Telegram `chat_id` value, but never a table
or transaction. Cross-context results use explicit DTOs. A federated response
may deduplicate using `(context, chat_id, message_id)`; it must not imply a
foreign key between canonical databases.

## Layer model

```text
composition: tools/tg-agent.sh, src/cli.ts, optional stdio adapter
presentation: argument parsing and exporters
application: search facade, query planner, reports and policies
domain/contracts: IDs, DTOs, errors, normalization and pure scoring
ports: repositories, cache, clock, ledger and acquisition interfaces
adapters: src/storage, src/cache, src/client, src/server.ts, tools/tg.sh, Python
```

Required direction:

- `domain/contracts` has no filesystem, SQL, child process, TDLib or HTTP import.
- `application` depends on ports and domain only, never concrete adapters.
- `src/storage` owns SQL, migrations, transactions and row mapping.
- `src/cache` owns JSONL/manifest I/O and atomic replacement, not live policy.
- `src/client`/`src/server.ts` own acquisition and raw-to-domain mapping; they
  do not write SQLite or rank business results.
- exporters format approved DTOs and never call live/persistence code.
- `src/cli.ts` and `tools/tg-agent.sh` compose and route only.
- archive Python/shell compatibility adapters use `TG_DB_PATH` and cannot write
  `discover.db`; repository `tg` calls go through `tools/tg.sh`.

## Type and error contract

New/changed TypeScript keeps strict compiler and lint settings. No new explicit
`any`, unchecked `JSON.parse(...) as T`, mutable raw rows or wire DTOs outside
adapters. External values begin as `unknown`, pass a runtime guard and become
immutable DTOs. Use branded IDs:

```ts
type ChatId = number & { readonly __brand: 'ChatId' };
type MessageId = number & { readonly __brand: 'MessageId' };
type RequestId = string & { readonly __brand: 'RequestId' };
```

```ts
type DataSource = 'db' | 'cache' | 'tdlib' | 'tg-cli' | 'mixed';
type SearchMode = 'local' | 'live';
type Coverage = 'local-complete' | 'limited' | 'unknown';
type ErrorCode =
  | 'INVALID_ARGUMENT' | 'INVALID_WIRE_RESPONSE' | 'AUTH_REQUIRED'
  | 'PERMISSION_DENIED' | 'NOT_FOUND' | 'CACHE_MISS' | 'DB_CONFLICT'
  | 'DB_INTEGRITY' | 'RATE_LIMITED' | 'BUDGET_EXHAUSTED'
  | 'CIRCUIT_OPEN' | 'PREMIUM_REQUIRED' | 'UPSTREAM_UNAVAILABLE' | 'INTERNAL';
```

Every error has `{ code, message, retryable, context }`. Context contains only
safe IDs, counts and policy state. Secrets, auth payloads and full upstream
errors go to controlled stderr diagnostics only.

## Ports and application requests

Ports belong to `tg-discover/src/application/ports.ts` or a clearly named
equivalent and do not expose database handles, raw TDLib constructors, child
processes or filesystem paths:

```ts
interface SearchFacade {
  search(request: SearchRequest): Promise<Result<SearchEnvelope>>;
}
interface ArchiveSearchPort {
  search(request: ArchiveSearchRequest): Promise<Result<readonly ArchiveHit[]>>;
}
interface DiscoverySearchPort {
  search(request: DiscoverySearchRequest): Promise<Result<readonly DiscoveryHit[]>>;
}
interface CachePort {
  read(key: CacheKey, now: number): Promise<Result<CacheEntry, AppError>>;
  write(key: CacheKey, entry: CacheEntry): Promise<Result<void, AppError>>;
}
interface LiveSearchPort {
  search(request: LiveSearchRequest): Promise<Result<LiveReport>>;
}
```

The planner additionally receives a clock, in-flight registry, request budget,
quota ledger and circuit port. All are injectable for hermetic tests.

## Search, freshness and live policy

The default `SearchRequest` is `mode=local`, with a bounded limit and optional
archive/discovery scope. Local mode is a hard invariant: it may read DB/cache,
but performs zero TDLib, wrapper, network or child-process calls. A local miss
is a truthful miss, not permission to refresh.

Live mode requires explicit `allowLive=true` and may additionally require
`refresh=true`. Before any call, the planner checks request call/row/time
budgets, daily quota ledger, in-flight key and circuit state. Every attempt is
recorded, including a failed or rate-limited call. Retries consume budget.

Planner order:

```text
canonical local DB → fresh cache → stale evidence (if requested) →
live adapter only with consent + budget + closed circuit
```

Stale data is allowed as a result when the caller asks for local evidence. It
includes age, stale reason and `refreshSuggested=true`; stale data never causes
a background refresh. A negative cache entry is short-lived, visible in
freshness metadata and means only “no match observed for this key”, never global
absence.

## Stable output envelope

All new facade/transport responses use one envelope:

```text
{
  schemaVersion, requestId, query, scope, mode,
  results[], source, coverage,
  freshness: { observedAt, newestAt, oldestAt, stale, refreshSuggested },
  liveCalls, budget: { requested, used, remaining },
  next: { cursor, hasMore }, errors[]
}
```

Fields remain present for empty/partial/error responses. `source` reflects
actual evidence; `coverage=local-complete` means complete for the selected
local index only. Global Telegram search is `limited` unless a future measured
contract says otherwise. JSON is canonical for tests; TOON is a presentation
encoding with equivalent fields. stdout is machine data and stderr is
diagnostics.

## Cache and budget contract

The canonical cache key includes `schemaVersion`, operation, normalized query,
scope/chat, limit, profile, source policy and cursor. It excludes secrets and
irrelevant argument ordering. Manifests record key, request summary, file,
created/expires timestamps, source, count, negative flag and schema version.
Writes replace data then manifest atomically; readers reject mismatched or torn
entries. Same key in one process and across processes has the same value.

The in-flight registry coalesces equal keys into one upstream operation. A
request budget bounds live calls, rows and deadline. A persistent ledger stores
safe counters and last outcomes by adapter/method/day. A circuit opens after a
documented failure threshold, returns `CIRCUIT_OPEN` for live work, and leaves
local reads available; fake-clock cooldown/reset is required evidence.

## Database and identity contracts

Archive messages use chat-scoped `(chat_id, message_id)` identity. Migration
must report collisions, backup/hash, accepted/duplicate/rejected counts and
restore path before writes. Archive FTS5 is an external-content or equivalent
indexed representation with a deterministic rebuild/integrity command.

Discovery keeps its own `(chat_id, message_id)` identity, channel references,
FTS content and FKs. Root `discover.db` is the default discovery write target;
`tg-discover/discover.db` is a preserved migration input. No cache/JSONL bulk
import or archive/discovery schema merge is active.

## Worktree and test isolation

`C-WORKTREE` requires a dedicated development worktree/branch, proposed as
`../tg-seeker-agent` / `codex/tg-agent-architecture`, based on clean `HEAD` by
default. The operational worktree, existing dirty/untracked changes and all
protected artifacts remain untouched: `.env`, credentials, Telegram sessions,
`telegram_data.db`, root/nested discovery DBs, `cache/`, media and raw exports.

`C-TEST-ISOLATION` requires explicit temporary DB/cache/ledger/session/output
paths, unset credentials, fake upstreams and zero network/live calls. A live
smoke test is separate evidence and cannot satisfy the hermetic gate.

## Fitness functions

| ID | Check | Owner phase |
|---|---|---|
| `FF-ARCH-01` | forbidden layer imports/cycles are zero | 01,05 |
| `FF-ARCH-02` | strict TypeScript/unsafe `any` drift is zero | every phase |
| `FF-ARCH-03` | SQL is confined to storage/migration adapters | 01,02,05 |
| `FF-ARCH-04` | raw wire DTOs stop at acquisition guards | 04,05 |
| `FF-PATH-01` | DB paths are CWD-independent | 01,05 |
| `FF-SEARCH-LOCAL-01` | local hit/miss makes zero live calls | 01,05 |
| `FF-OUTPUT-01` | envelope fields/types are stable in JSON/TOON | 01,05 |
| `FF-DB-IDENTITY-01` | archive/discovery identity counts reconcile | 02,05 |
| `FF-FTS-01` | lexical hits, FTS triggers/rebuild and integrity pass | 02,05 |
| `FF-CACHE-KEY-01` | semantic keys are deterministic and secret-free | 03,05 |
| `FF-CACHE-STALE-01` | stale/negative policy and atomicity pass | 03,05 |
| `FF-REQUEST-DEDUPE-01` | equal concurrent key makes one live attempt | 03,05 |
| `FF-BUDGET-01` | calls/rows/time and ledger ceilings hold | 03,04,05 |
| `FF-CIRCUIT-01` | open circuit blocks live but not local reads | 03,04,05 |
| `FF-EXACT-CHAT-01` | chat-scoped request, zero out-of-chat results | 04,05 |
| `FF-COVERAGE-01` | source/coverage/freshness are honest | 04,05 |
| `FF-PREMIUM-GUARD-01` | Stars/payment calls and cost remain zero | 04,05 |
| `FF-WORKTREE-01` | dev boundary and protected-artifact diff are clean | 00,05 |
| `FF-TEST-ISOLATION-01` | temp paths, no credentials/network/live calls | 00,01,05 |

Each fitness function prints a PASS/FAIL line and a measurable result. A
behavioral evaluator is required for behavior; static source checks only
supplement it.

## Contract change protocol

Changing a contract requires updating this registry, the owning phase, its DOD
traceability and evaluator before implementation. The change must name owner,
compatibility window, migration/rollback and removal condition. Never weaken a
sole evaluator to obtain green.

## DOD

The roadmap is complete only when all phase handoffs are accepted; local search
is fast and zero-call by default; archive identity/FTS and discovery indexes are
reliable; cache freshness/negative/dedupe/budget/circuit behavior is observable;
live adapters are explicit and honest; optional transport is thin; and restore,
coverage limits and backlog boundaries are documented.

## Final verdict

Ready for implementation: no

Phase 00 isolation evidence and independent acceptance are still required.
