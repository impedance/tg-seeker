# Handoff todo-2 — roadmap redesign completed

## 1) Objective

Rebuild the TG Seeker roadmap around the primary product: a fast, agent-friendly
Telegram search layer for known chats, archive messages, public chats and
channels. Local indexes and cache are searched first; live Telegram access is a
separate, explicit and bounded decision.

Definition of done for the roadmap: phase order, contracts, interfaces,
freshness/source/coverage semantics, budgets, rollback and executable evidence
are clear enough for a later implementer without guessing hidden intent.

Product code, live calls, database migrations and worktree creation are not part
of this handoff.

## 2) Status

Roadmap-only work is complete and validated. No product implementation was
performed in this turn.

Updated plan set:

- `docs/tasks/tg-agent-architecture/README.md` — search-first outcome and phase order.
- `CONTRACTS.md` — local/live modes, output envelope, identity, FTS, cache,
  budget, quota ledger, circuit and fitness IDs.
- `HANDOFF.md` — source-of-truth, stop rules and implementation protocol.
- `PHASE-00-worktree-isolation.md` — unchanged safety gate, aligned to the new
  local-search first milestone.
- `PHASE-01-local-search-facade.md` — first product milestone: one local
  facade, `liveCalls=0`, stable JSON/TOON envelope.
- `PHASE-02-archive-identity-and-fts.md` — chat-scoped identity, backup and
  FTS5/index integrity.
- `PHASE-03-cache-planner-and-budgets.md` — canonical keys, stale/negative
  cache, in-flight dedupe, budgets, ledger and circuit breaker.
- `PHASE-04-live-adapters-and-coverage.md` — exact-chat TDLib, wrapper fallback,
  limited coverage and zero-cost Premium guard.
- `PHASE-05-agent-transport-and-acceptance.md` — thin optional transport,
  benchmark and final cross-phase gate.
- `BACKLOG.md` — vector, remote infrastructure, Premium and write capabilities
  explicitly deferred behind measurement and separate contracts.

## 3) New product features captured in plans

- Hard `local` default with `liveCalls=0` on hits, misses and empty results.
- Stable envelope: `schemaVersion`, `requestId`, `mode`, `source`, `coverage`,
  `freshness`, `liveCalls`, `budget`, `next` and typed `errors`.
- Stale-while-returned evidence with `refreshSuggested`, without hidden
  background refresh.
- Short-lived negative cache that never claims global absence.
- Canonical, secret-free cache keys and manifest metadata.
- In-flight deduplication for equal live requests.
- Request call/row/time budgets, persistent quota ledger and fail-closed
  per-upstream circuit breaker.
- Archive message identity repair for `(chat_id,message_id)` and measured FTS5.
- Exact-chat TDLib search instead of global top-N filtering.
- Thin CLI/stdio transport over one facade, with MCP remaining conditional.

## 4) Decisions and boundaries

- Keep `telegram_data.db` and `discover.db` as separate canonical stores.
- Keep `tools/tg.sh` as the only repository wrapper around `tg`.
- Preserve Python compatibility adapters; do not start a full rewrite.
- Do not add Premium payment, auto-join, sending, vector search, PostgreSQL,
  Redis, exhaustive indexing or remote HTTP in the active roadmap.
- Phase 00 is the only phase currently marked `Ready for implementation: yes`;
  its accepted evidence is required before any product phase.
- Every behavioral DOD item has an executable blackbox/fitness trace; static
  source checks are supplemental.

## 5) Validation performed

Passed:

- `check_plan_shape.py` on every active `PHASE-*.md` (six files, all `OK`).
- Active phase order and prerequisite references reviewed.
- Contract IDs referenced by phases reviewed against `CONTRACTS.md`.
- Stale references to deleted old phase filenames searched and removed from the
  active roadmap set.
- `plan_eval.py start` succeeded for all six active phases using a writable
  temporary `CODEX_PLAN_EVAL_DIR` under `/tmp`.
- Existing dirty/untracked operational worktree preserved; no worktree,
  database, cache, session or Telegram operation was performed.

Not run by design:

- TypeScript/build/tests and product blackboxes: no product code changed.
- Phase 00 evaluator: not run yet; it is the first authorized implementation
  step.
- DB migration, FTS build, benchmark and live Telegram smoke: explicitly out of
  scope for this roadmap-only turn.

Plan-evaluation sidecars:

- The default user-state sidecar location is read-only in this environment;
  the successful run used a writable temporary directory and did not create
  tracked repository artifacts.

## 6) Risks intentionally made explicit

- Archive identity rebuild can expose historical collisions; Phase 02 requires
  pre-write backup, collision report, transaction and restore evidence.
- Stale/negative cache can mislead agents; the envelope labels age, scope and
  refresh suggestion and never claims global absence.
- Concurrent agents can multiply quota use; Phase 03 requires canonical keys,
  in-flight coalescing, a ledger and circuit breaker.
- Global Telegram results are partial; Phase 04 requires `coverage=limited` and
  zero Stars/payment calls.
- MCP can fork business logic; Phase 05 makes it conditional and adapter-only.

## 7) Next safe step

Start with Phase 00 in a dedicated worktree and record the evidence bundle.
After independent acceptance, implement only
`PHASE-01-local-search-facade.md`. Do not touch live data or call Telegram
during Phase 00.
