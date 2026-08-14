# PHASE-03 — Cache/query planner, freshness and upstream safety

## Outcome

Turn local-first behavior into a deterministic query planner. It decides among
DB, fresh cache, stale cache and explicit live refresh without hidden calls;
coalesces identical in-flight requests; bounds work; and records quota/circuit
state so repeated agents cannot create a Telegram retry storm.

This phase starts after Phase 00–02 handoffs. It adds policy and metadata, not
Telegram capability: Phase 04 owns live adapters.

## Anchor Context

```bash
sed -n '1,240p' tg-discover/src/cache/index.ts
sed -n '130,330p' tg-discover/src/commands/harvest.ts
rg -n "rate|quota|retry|refresh|cache-ttl|source|cacheAge|searchGlobal|runTg" \
  tg-discover/src tools Makefile tests/blackbox
```

Review `CONTRACTS.md` sections `C-SEARCH`, `C-CACHE`, `C-FRESHNESS`, `C-BUDGET`,
`C-ERROR`, `C-OUTPUT`, `C-TEST-ISOLATION` and fitness functions
`FF-CACHE-KEY-01`, `FF-CACHE-STALE-01`, `FF-REQUEST-DEDUPE-01`,
`FF-BUDGET-01`, `FF-CIRCUIT-01`. Inspect the manifest-backed cache and current
rate limiter; preserve atomic replacement and raw-cache retention.

## Anchor Edits

- Split `tg-discover/src/cache/index.ts` into explicit key/manifest/read/write
  responsibilities if needed; add versioned canonical key generation.
- Add `tg-discover/src/application/query-planner.ts` and ports for clock,
  in-flight registry, live budget, quota ledger and circuit state.
- Add a small SQLite or manifest-backed ledger adapter under
  `tg-discover/src/storage/` for request/call outcome metadata; do not store
  credentials or raw authorization payloads.
- Update `src/commands/harvest.ts`, research/search composition and the Phase 01
  facade to use planner decisions and freshness metadata.
- Add `tests/blackbox/tg-discover-planner.sh` covering fresh, stale, negative,
  deduplicated, budget-exhausted and circuit-open scenarios.
- Update `docs/architecture.md`, `docs/operations.md`, `HANDOFF.md` and the
  cache contract section with key examples and retention rules.

## Change surface and invariants

The canonical cache key is derived from schema version, operation, normalized
query, scope/chat, limit, profile, source policy and relevant cursor. It is
stable across process/CWD and excludes secrets. A manifest entry records the
key, request summary, `createdAt`, `expiresAt`, source, count, negative flag and
schema version.

Planner decisions are explicit:

```text
DB hit → fresh cache → stale cache (if local mode permits) → live only when
allowLive=true and refresh/budget/deadline/circuit checks all pass
```

Local mode never promotes a stale entry to a live call. It may return stale
evidence with `refreshSuggested=true`. A negative cache entry suppresses a
known-empty repeat only for its short TTL and is labeled “no local/upstream
matches observed”, never “globally absent”.

Concurrent equal requests share one promise and one ledger event. Different
keys do not share budgets. Every attempted live operation consumes a request
budget before the adapter call; retries consume budget too. A circuit breaker
opens after a documented consecutive/rolling failure threshold and cools down
using an injectable clock. It fails closed for live calls while still allowing
local reads.

## Assumptions / open questions

- The ledger may start as SQLite in `discover.db` only if its ownership is
  explicitly discovery/planner metadata; otherwise use a separate temporary or
  configured ledger path. It must not become a third canonical content store.
- TTLs are operation-specific and configurable; defaults are documented and
  tested with a fake clock.
- Negative-cache entries are not exported as ordinary message results.

## In scope

- canonical key normalization and manifest freshness metadata;
- stale-while-returned behavior with explicit refresh suggestion;
- negative cache with bounded TTL;
- in-flight request deduplication;
- per-request call/row/time budgets and persistent quota ledger;
- circuit breaker, typed budget errors and deterministic fake-clock tests;
- atomic cache writes and crash-safe manifest updates.

## Out of scope

- implementing TDLib/wrapper calls or changing Telegram search semantics;
- Premium payment, automatic retries without consent or unlimited pagination;
- semantic search, distributed locks, Redis/PostgreSQL or remote cache;
- archive identity/FTS migration and full reconciliation;
- using cache metadata to claim exhaustive Telegram coverage.

## Implementation steps

1. Define planner input/output and a decision table for local/live, fresh/stale,
   negative, budget and circuit states.
2. Add canonical-key and manifest tests first, including parameter-order and
   profile/schema changes that must produce different keys.
3. Implement fake-clock freshness, negative entries and atomic read/write paths.
4. Add in-flight coalescing, ledger events, budgets and circuit transitions;
   ensure local reads remain available when live is blocked.
5. Integrate the planner into harvest/facade composition, run the blackbox and
   fitness gates, then write the handoff with traces and measured defaults.

## DOD

- Same semantic request yields the same key across processes/CWD; material
  parameters yield different keys and no secret enters the key/manifest.
- Fresh cache prevents live work; stale data can be returned with age and an
  explicit refresh suggestion; local mode still reports zero live calls.
- Empty results can be negative-cached with bounded TTL and honest wording.
- Concurrent equal requests cause one upstream attempt and one ledger event.
- Call/time/result budgets and a persistent quota ledger make limit decisions
  observable; exhaustion returns a typed retryable/non-retryable error.
- Circuit-open state prevents live calls while local search continues; cooldown
  and reset behavior are deterministic under a fake clock.
- Atomic writes never leave a manifest pointing to a partial JSONL file.

## DOD Traceability

| DOD item | Evaluator | Expected observable result |
|---|---|---|
| canonical key | `bash tests/blackbox/tg-discover-planner.sh` | equivalent requests share key; changed scope/profile/schema does not |
| fresh/stale/negative | same evaluator with fake clock | fresh/negative suppress live; stale returns age and `refreshSuggested` |
| in-flight dedupe | same evaluator with blocked fake upstream | N concurrent requests produce one fake upstream call/event |
| budgets/ledger | same evaluator | call/time/row ceilings and persisted counters are visible in envelope |
| circuit breaker | same evaluator | threshold opens circuit; next live call count is zero; cooldown resets |
| atomicity | cache crash fixture | no torn JSONL/manifest pair is accepted |

## Validation

```bash
bash tests/blackbox/tg-discover-planner.sh
bash tests/blackbox/tg-discover-cache.sh
bash tests/fitness/tg-architecture.sh --cache --budgets
(cd tg-discover && npm run check)
```

Use temporary cache/DB/ledger paths, fake clocks and fake upstreams. No
credentials or Telegram network is needed.

## Rollback

Disable planner integration and restore prior cache manifests from the explicit
fixture/backup. Remove only planner/ledger schema additions from the development
worktree after capturing failure evidence. Preserve raw JSONL and operational
databases.

## Execution Contract

Implementation may edit only cache, planner, ledger adapter, command
composition, evaluator fixtures and named documentation. Acceptance owns the
decision-table trace, concurrency test, ledger integrity and circuit/budget
threshold review. Hidden live fallback, unbounded retry or a cache key that
contains secrets blocks the phase.

## Final verdict

Ready for implementation: no

Phase 00, Phase 01 and Phase 02 accepted handoffs are prerequisites.
