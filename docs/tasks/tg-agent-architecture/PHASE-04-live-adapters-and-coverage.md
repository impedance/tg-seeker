# PHASE-04 — Explicit live adapters and honest Telegram coverage

## Outcome

Connect the planner to bounded live capabilities only after local search,
identity and safety policy are proven. Implement exact-chat search with the
chat-scoped TDLib method, public channel discovery and a no-Premium wrapper
fallback. Every live result carries source, coverage, freshness and call/budget
evidence; unavailable or quota-limited paths fail honestly and never pay Stars.

This phase starts after Phase 00–03 handoffs. Tests use fake TDLib/wrapper
adapters and do not require credentials or live Telegram.

## Anchor Context

```bash
rg -n "searchPublicPosts|searchChatMessages|searchPostsInChat|runTgJson|searchGlobalMessages|searchPublicChats|quota|stars|rate" \
  tg-discover/src tools/tg.sh tests/blackbox Makefile
```

Review `CONTRACTS.md` sections `C-ACQUISITION`, `C-SEARCH`, `C-COVERAGE`,
`C-BUDGET`, `C-ERROR`, `C-PROVENANCE`, `C-PORTS` and fitness functions
`FF-EXACT-CHAT-01`, `FF-COVERAGE-01`, `FF-PREMIUM-GUARD-01`, `FF-BUDGET-01`.
Inspect `src/client/tdlib-client.ts`, `src/server.ts`, search/harvest commands,
the wrapper and existing cache/enrichment evaluators.

## Anchor Edits

- Add/extend typed TDLib server/client methods for `searchChatMessages`,
  `searchPublicChats`, global message search and history; raw responses stop at
  validated acquisition adapters.
- Replace the current exact-chat global-result filtering in
  `src/client/tdlib-client.ts`/`src/server.ts` with a chat-scoped request.
- Route the global no-Premium fallback only through `tools/tg.sh`; preserve
  daemon/read/output flags and never invoke a bare `tg`.
- Wire live adapters through the Phase 03 planner, request budget, in-flight
  registry, ledger and circuit breaker; live calls require explicit consent.
- Add source/coverage/payment guards and partial enrichment provenance to
  `src/models/`, `src/application/` and `src/export/`.
- Add `tests/blackbox/tg-discover-live-policy.sh` for exact-chat, fallback,
  limited coverage, premium guard, deduplication and cache/DB-first ordering.
- Update `docs/architecture.md`, `docs/operations.md`, `HANDOFF.md` and
  `BACKLOG.md` with capability limits and optional live invocation examples.

## Change surface and invariants

Exact-chat requests carry the requested `ChatId` into TDLib
`searchChatMessages`. The evaluator must prove an unrelated message returned
by global search cannot satisfy an exact-chat request. If the method is
unavailable, return `UPSTREAM_UNAVAILABLE`/`PERMISSION_DENIED` with coverage
metadata; do not silently substitute global top-N filtering.

Global no-Premium search is explicitly limited. `query_is_free=false`, Stars
amounts, Premium requirements and quota exhaustion map to a zero-cost guarded
result/error. `costStars` must remain `0` and no payment method may be called.
The wrapper fallback is a separate adapter with source `tg-cli`, not a claim of
TDLib completeness.

The planner order remains DB → valid cache → stale local evidence (if allowed)
→ bounded live. A valid cache hit and sufficient local result set make zero
live calls. Live results are normalized, deduplicated by `(chat_id,message_id)`
within discovery and reconciled to `discover.db` only when the request has an
explicit save permission.

Enrichment is best effort: failed metadata leaves candidates in the result and
records attempted/succeeded/failed counts plus source/provenance. Scores are
deterministic and explainable; this phase does not introduce a new ranking
model.

## Assumptions / open questions

- TDLib server availability is an adapter capability, not a prerequisite for
  local mode.
- The wrapper can expose limited global search without Premium; actual result
  limits are measured and reported rather than guessed.
- Saving live results remains opt-in and cannot write the archive DB.

## In scope

- exact-chat TDLib path and server contract;
- global no-Premium wrapper fallback and coverage envelope;
- public channel discovery/history through bounded adapters;
- planner/ledger/circuit integration and explicit consent flags;
- cache/DB-first behavior, deduplication, partial enrichment and provenance;
- runtime validation for TDLib HTTP bodies and wrapper JSON;
- hermetic blackbox and existing regression coverage.

## Out of scope

- Premium payment, Stars, auto-join, scraping, sending or mass outreach;
- exhaustive global indexing/unlimited pagination;
- vector search, semantic expansion or new scoring system;
- remote MCP/HTTP transport and archive resync;
- live smoke tests as a substitute for hermetic acceptance.

## Implementation steps

1. Add fake typed TDLib methods and wrapper fixtures; make the exact-chat red
   test fail if implementation still calls global filtering.
2. Implement runtime guards and map wire DTOs to immutable domain reports.
3. Wire exact-chat and public discovery adapters through the planner with
   explicit `--allow-live`, `--budget` and `--refresh` semantics.
4. Add fallback/coverage/payment/enrichment tests and verify save boundaries.
5. Run live-policy blackbox, architecture/type gates and write the handoff
   with call counts, coverage examples and known limitations.

## DOD

- Exact-chat results all belong to the requested chat and use the chat-scoped
  method; global top-N filtering is absent from the active path.
- Global fallback uses `tools/tg.sh`, is labeled `coverage=limited`, and never
  pays Stars or claims exhaustive results.
- Local/valid-cache results avoid live calls; live requires explicit consent,
  budget and a closed circuit.
- Every live result exposes source, coverage, freshness, call count and typed
  errors/continuation where known.
- Candidate deduplication is stable; partial enrichment retains all candidates
  and reports counts; score provenance is auditable.
- No raw TDLib/wrapper payload or unchecked JSON reaches domain/application/
  repository/export code.

## DOD Traceability

| DOD item | Evaluator | Expected observable result |
|---|---|---|
| exact-chat semantics | `bash tests/blackbox/tg-discover-live-policy.sh` | fake TDLib sees `searchChatMessages(chat_id)`; unrelated global row is absent |
| wrapper/coverage | same evaluator | fake `tools/tg.sh` call is observed; envelope says `tg-cli` and `limited` |
| zero-cost guard | same evaluator | Stars/payment call count and `costStars` remain zero |
| planner ordering | same evaluator plus cache blackbox | DB/cache hit has zero live calls; refresh requires opt-in/budget |
| dedup/enrichment | same evaluator | unique identities survive; attempted/succeeded/failed counts reconcile |
| wire isolation | `bash tests/fitness/tg-architecture.sh --live` | raw DTOs are confined to adapters and guards |

## Validation

```bash
bash tests/blackbox/tg-discover-live-policy.sh
bash tests/blackbox/tg-discover-cache.sh
bash tests/blackbox/tg-discover-enrichment.sh
bash tests/fitness/tg-architecture.sh --live
(cd tg-discover && npm run check)
```

No command in this validation set may use the operational session or network.

## Rollback

Disable the live-adapter wiring and restore discovery/cache fixtures and
manifests. Revert only client/server/planner/envelope changes in the development
worktree. Preserve all local indexes, raw cache and ledger evidence; no live
data rollback is needed unless an explicitly authorized save was separately
recorded.

## Execution Contract

Implementation may edit only acquisition adapters, planner integration,
validated DTOs/exporters, named evaluators and documentation. Acceptance owns
the fake-call trace, payment guard, coverage wording and protected-artifact
review. Any hidden live call, payment attempt, coverage overclaim or raw-wire
leak blocks the phase.

## Final verdict

Ready for implementation: no

The adapter implementation is present, but independent Phase 00–03
acceptance evidence remains a prerequisite.

Phase 00 through Phase 03 accepted handoffs are prerequisites.
