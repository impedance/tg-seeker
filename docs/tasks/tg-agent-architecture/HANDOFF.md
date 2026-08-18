# TG Seeker / TG Discover — local-first search handoff

## Read this first

This directory is the implementation roadmap for a fast, safe Telegram search
layer. Phase 02 implementation evidence is recorded below; operational
databases remain protected and no Telegram calls are part of this phase.

Phase 01 implementation evidence: `tools/tg-agent.sh` invokes the local-only
`agent-search` facade. It reads explicit archive/discovery/cache paths,
rejects live mode, and returns the stable envelope in JSON or TOON. Legacy
discovery commands retain their compatibility behavior.

The product center is one read-only search facade:

```text
agent → tools/tg-agent.sh → search facade
                         ├─ telegram_data.db
                         ├─ discover.db
                         ├─ cache/ (fresh/stale evidence)
                         └─ explicit live adapters (later phase)
```

Default local search performs zero live calls. Refresh requires explicit consent
and a bounded request budget. The facade reports source, coverage, freshness,
call count and safe errors so an agent can decide whether to refresh.

[`CONTRACTS.md`](CONTRACTS.md) is authoritative for interfaces, output,
identity, cache/budget policy, DB invariants, isolation and fitness functions.

## Source-of-truth policy

| Data | Source of truth | Owner | Search role |
|---|---|---|---|
| known-chat messages/chats/users/cursors | root `telegram_data.db` | Python archive adapters | local archive search |
| public channels/discovery messages/FTS/scores | root `discover.db` | `tg-discover` | local discovery search |
| raw harvest records | `cache/` JSONL + manifest | cache adapter | secondary evidence, never canonical truth |
| old discovery index | `tg-discover/discover.db` | migration phase | preserved input only |

Archive and discovery remain separate stores. A federated response uses explicit
provenance and context-qualified identities; it does not merge schemas.

## Decisions

- Local mode is the default and its `liveCalls` invariant is zero.
- Stale cache may be returned with age/stale reason and `refreshSuggested`; it
  never triggers an implicit background refresh.
- Negative cache is short-lived and means only “no match observed for this
  request key”, never global absence.
- Canonical cache keys include normalized operation/query/scope/limit/profile/
  schema/cursor and exclude secrets.
- Equal concurrent live requests share one in-flight operation. Calls, rows and
  deadline are budgeted; a persistent ledger and fail-closed circuit breaker
  make policy observable.
- Archive identity is `(chat_id,message_id)` and requires a backup/reversible
  FTS migration before performance claims.
- Exact-chat live search uses TDLib `searchChatMessages`; global fallback uses
  `tools/tg.sh` and reports limited coverage.
- No Premium payment, Stars, auto-join, sending, exhaustive indexing, vector
  search or new database infrastructure is active.
- MCP/stdio is conditional final transport over the facade, never a second
  business layer.

## Phase map

| Phase | Result | Gate |
|---|---|---|
| 00 — worktree isolation | separate dev boundary, protected artifacts, hermetic tests | independent safety evidence |
| 01 — local search facade | one local read path and stable envelope | `liveCalls=0`, CWD/path and output traces |
| 02 — identity and FTS | chat-scoped archive identity and lexical indexes | backup, counts, FTS/integrity, rollback |
| 03 — cache planner | keys, stale/negative cache, dedupe, budgets, ledger, circuit | fake-clock/concurrency/budget traces |
| 04 — live adapters | exact-chat, public discovery, wrapper fallback, coverage | fake TDLib/wrapper/payment guard |
| 05 — agent transport | thin optional transport and final acceptance | cross-phase hermetic gate |

The order is strict. A phase handoff is evidence, not permission to skip a
prerequisite. Phase 00 is ready to implement; Phases 01–05 remain blocked until
their prerequisites are independently accepted.

## Implementation rules

1. Read root `AGENTS.md`, this handoff and `CONTRACTS.md`.
2. Complete and independently accept Phase 00 before product implementation.
3. Preserve the operational worktree and all existing dirty/untracked changes.
4. Use only the active phase's `Anchor Edits` and explicit temporary paths.
5. Use `tools/tg.sh` for every eventual live `tg` call; never hardcode secrets.
6. Keep machine data on stdout and safe diagnostics on stderr.
7. Stop on count mismatch, identity ambiguity, hidden live call, budget overrun,
   coverage overclaim, raw-wire leak or protected-artifact access.
8. Each handoff records files, worktree, contracts, commands/exit codes,
   observable traces, limitations and rollback.

## Protected artifacts

`.env`, credentials, Telegram sessions, root/nested DBs, `cache/`, media, raw
exports and unrelated operational changes must not be copied or modified by
hermetic implementation/evaluation. A sanitized fixture may live in a temporary
directory and must be named by its evaluator.

## Stop conditions

Stop with evidence if Phase 00 is not accepted, a plan evaluator cannot run, a
source cannot be backed up, a test resolves an operational path, local mode
calls upstream, a cache key is unstable, a cursor/index can advance before a
write, or the requested feature falls into `BACKLOG.md`.

## Handoff report template

```text
PHASE: PHASE-XX-name
PURPOSE: intended outcome
CHANGED: exact files and behavior
PROTECTED: databases/cache/sessions/media/user changes
WORKTREE: path, branch, baseline and protected diff
CONTRACTS: IDs, evaluator results and exceptions
COMMANDS: exact commands with exit codes
RESULTS: counts, latency, call traces, freshness/coverage evidence
KNOWN_LIMITATIONS: explicit non-goals and partial coverage
ROLLBACK: backup/manifest or reversible file change
NEXT_PHASE: exact next phase file
```

## Phase 02 implementation evidence

`tg_storage.py migrate-identity` now accepts explicit `--db`, `--backup` and
`--manifest` paths, supports `--dry-run`, and records SHA-256 backup and
collision evidence before writing. It rebuilds archive messages with
`PRIMARY KEY(chat_id,id)`, installs trigger-maintained external-content FTS5,
and rolls back transactionally on typed failure. The blackbox fixture is
`tests/blackbox/tg-archive-identity-fts.sh`; it covers two chats sharing a
message ID, an intra-chat duplicate, backup hash, FTS integrity, idempotency
and injected failure. Discovery remains on its own composite identity and FTS.

Validation: `bash tests/blackbox/tg-archive-identity-fts.sh` passed. The
operational archive/discovery databases, cache, credentials and media were not
opened for writing. Rollback is restore of the manifest backup followed by
SQLite count/integrity checks. Next phase: `PHASE-03-cache-planner-and-budgets.md`.

## Phase 03 implementation evidence

The planner core is implemented in `tg-discover/src/application/query-planner.ts`.
It provides canonical request keys, DB/fresh-cache/stale-cache/negative-cache
decisions, explicit live consent, in-flight coalescing, call/row/deadline
budgets, safe quota events and a fake-clock-friendly circuit breaker. Cache
manifests now retain expiry, count, negative status and a request summary;
`tg-discover/src/storage/planner-ledger.ts` is a separate metadata-only SQLite
adapter. JSONL replacement remains atomic and precedes manifest replacement.

Hermetic tests: `tg-discover/tests/application/query-planner.test.ts` covers
key stability, stale/negative local reads, one-call dedupe, call/row/deadline
budgets, SQLite ledger persistence, circuit opening and cooldown. The explicit
live CLI uses `TG_PLANNER_LEDGER_PATH` when configured, otherwise a temporary
SQLite ledger path, and closes it deterministically. `npm run check` passes.
The legacy cache blackbox remains
the compatibility check for harvest and refresh behavior. No credentials,
Telegram session, operational DB or cache directory was used by the tests.

## Phase 04 implementation evidence

The live acquisition boundary now has a typed `searchChatMessages` TDLib
method, runtime response guards and a `TelegramLiveSearchAdapter`. Exact-chat
search no longer filters global top-N results. The wrapper fallback executes
`tools/tg.sh` and reports `tg-cli`/`limited` coverage. Premium-required or
Stars-bearing envelopes are rejected with `costStars=0`; no payment operation
exists in the adapter. `agent-search` routes explicit live top-ups through
`QueryPlanner`, preserving call/row budgets, in-flight coalescing, ledger and
circuit-breaker policy; the adapter does not double-reserve planner calls.

Validation: `bash tests/blackbox/tg-discover-live-policy.sh`,
`bash tests/blackbox/tg-discover-cache.sh`,
`bash tests/blackbox/tg-discover-enrichment.sh`,
`bash tests/fitness/tg-architecture.sh --live` and
`(cd tg-discover && npm run check)` passed; the fake TDLib/wrapper seam records
exact-chat propagation, limited wrapper coverage, stable deduplication and
zero cost. Credentials, sessions, operational
databases and cache were not opened by the hermetic evaluators. Exhaustive
global pagination, Premium/Stars search and implicit live refresh remain out
of scope.

## Phase 05 implementation evidence

The required CLI transport is finalized in `tools/tg-agent.sh` and the shared
`agent-search` command. It exposes local/live mode, explicit live consent,
call budget, scope and exact-chat selection. Both local and explicit-consent
responses use the same stable JSON envelope; TOON remains a presentation
encoding. No MCP/stdio adapter was selected because the CLI is the demonstrated
consumer and the acceptance fixture shows no second integration requirement.

Hermetic acceptance: `bash tests/blackbox/tg-agent-acceptance.sh` passed, as did
`bash tests/fitness/tg-worktree-isolation.sh`. It
uses temporary archive/discovery databases, unset credentials, exact-chat
scope, default zero-call behavior, consent denial and launcher help. The
local regression `bash tests/blackbox/tg-agent-search-local.sh` passed.
The fixture baseline `bash tests/blackbox/tg-agent-benchmark.sh` records
dataset size, latency, result count and live-call count; it is evidence, not a
production SLO. `(cd tg-discover && npm run check)` passed: 13 files / 78
tests.

These are implementation/regression results only. The phase statuses remain
blocked until an independent acceptance owner records the Phase 00 worktree
evidence and reviews the cross-phase evaluator ownership.

Protected operational DBs, cache, media, credentials and sessions were not
opened for writing. Restore is file-level revert of launcher/CLI/docs and
rerun of the acceptance gate; temporary evaluator artifacts are removed by
their traps. Global search remains limited and Premium/Stars, exhaustive
pagination and remote transports remain deferred.

Next phase: none in this roadmap; deferred work is tracked in `BACKLOG.md`.
