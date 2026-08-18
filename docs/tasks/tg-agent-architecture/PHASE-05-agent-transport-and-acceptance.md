# PHASE-05 — Thin agent transport, performance gate and handoff

## Outcome

Expose the proven search facade through the stable launcher and, if useful,
one thin local agent transport. Finish with an independent acceptance path that
proves local zero-call behavior, explicit live consent, index/cache integrity,
budgets and honest coverage. The transport owns no search logic and can be
omitted if the CLI is the only demonstrated consumer.

This phase adds no new search capability. It starts only after Phase 00–04
handoffs are accepted.

## Anchor Context

```bash
rg -n "tg-agent|search facade|schemaVersion|liveCalls|allow-live|refresh|budget|MCP|stdio" \
  tools tg-discover/src tests docs Makefile
git status --short
git worktree list --porcelain
```

Review all accepted phase handoffs, `CONTRACTS.md`, `AGENTS.md`, existing
blackbox/fitness evaluators, `tools/tg-agent.sh`, CLI/export code and the
TypeScript check. Review the MCP transport specification only if a local stdio
adapter is selected; it must use the existing application port.

## Anchor Edits

- Update `tools/tg-agent.sh` and launcher help with the stable search command,
  mode/consent/budget flags and safe diagnostics.
- Add a thin stdio/MCP adapter only if an acceptance fixture demonstrates an
  actual agent integration need; it may translate requests to the facade but
  may not import storage, acquisition or business policy directly.
- Add `tests/blackbox/tg-agent-acceptance.sh` only for cross-phase traces not
  already covered by focused evaluators.
- Add a small deterministic benchmark fixture/script for local latency,
  result count and zero-call assertions; do not use production data as a
  benchmark artifact.
- Update `README.md`, `HANDOFF.md`, `BACKLOG.md`, `docs/architecture.md`,
  `docs/operations.md` and any agent skill command references with final
  limits, restore steps and evidence.

## Change surface and invariants

CLI and optional stdio transport call the same application facade. The final
JSON envelope is stable across transports and includes request ID, mode,
source, coverage, freshness, live calls, budget, errors and continuation.
Human diagnostics stay on stderr; secrets, sessions and raw upstream errors do
not enter responses.

Acceptance must run from the approved development worktree and prove that the
operational worktree/protected artifacts are unchanged. It must use temporary
DB/cache/ledger/session/output paths, fake clocks and fake upstreams. Live
smoke evidence is optional and is reported separately from the hermetic gate.

## Assumptions / open questions

- The CLI is the required transport. MCP/stdio is a conditional addition,
  not a reason to delay the acceptance gate.
- Performance thresholds are fixture-relative and recorded with hardware,
  dataset size and command; do not invent production SLOs from one run.
- A failed optional transport experiment leaves the CLI facade as the product
  surface and moves the transport to the backlog with evidence.

## In scope

- final launcher contract and agent-readable help;
- optional thin stdio/MCP translation over the facade;
- end-to-end hermetic acceptance and regression gate;
- local latency/call-count baseline and documented limitations;
- restore/runbook, phase evidence and backlog separation.

## Out of scope

- new search semantics, new stores, Premium, vector search or remote HTTP;
- production migration/resync during acceptance;
- weakening tests, hiding failures, broad cleanup or worktree mutation;
- a second business-logic implementation in the transport.

## Implementation steps

1. Freeze the envelope/CLI contract and verify all prior phase handoff IDs and
   protected-artifact evidence.
2. Add launcher/transport contract tests; if MCP is selected, test only request
   translation, error propagation and stdout framing over a fake facade.
3. Run the Pareto acceptance trace: local search, stale/negative cache,
   explicit live budget, exact-chat, wrapper fallback, identity/FTS, dedupe,
   circuit and restore checks.
4. Run TypeScript, shell, architecture, isolation and SQLite gates; capture
   counts, timings, call traces and exit codes.
5. Write the final handoff and move deferred features to `BACKLOG.md`; stop
   without claiming exhaustive Telegram coverage.

## DOD

- CLI and any selected stdio transport use the same facade and stable envelope.
- The end-to-end default search performs zero live calls and reports this;
  explicit live refresh shows consent, budget and source evidence.
- Identity/FTS, cache key/freshness, negative cache, in-flight dedupe, quota and
  circuit evaluators pass together without protected-artifact changes.
- Exact-chat and limited global coverage semantics remain correct in the final
  envelope; no Premium payment is attempted.
- Local benchmark records reproducible dataset size, latency, result count and
  call count; no unmeasured optimization is promoted to active scope.
- Restore/runbook instructions work from the recorded manifest/backup without
  rediscovery, and backlog boundaries are explicit.

## DOD Traceability

| DOD item | Evaluator | Expected observable result |
|---|---|---|
| final CLI/transport | `bash tests/blackbox/tg-agent-acceptance.sh` | both selected surfaces produce equivalent typed envelope; framing is valid |
| default zero-call | same evaluator | fake upstream count is `0` without `--allow-live` |
| live safety | same evaluator | calls never exceed request budget; ledger/circuit evidence is present |
| cross-phase search | focused blackboxes plus acceptance | exact-chat, coverage, FTS, stale/cache/dedupe traces remain green |
| isolation | `bash tests/fitness/tg-worktree-isolation.sh` | protected-artifact diff is empty; no credentials/network/live call |
| regression/performance | TypeScript check + fixture benchmark | exit `0`; dataset/latency/result/call metrics recorded |

## Validation

```bash
bash tests/blackbox/tg-agent-acceptance.sh
bash tests/blackbox/tg-agent-search-local.sh
bash tests/blackbox/tg-discover-planner.sh
bash tests/blackbox/tg-discover-live-policy.sh
bash tests/fitness/tg-architecture.sh --all
bash tests/fitness/tg-worktree-isolation.sh
(cd tg-discover && npm run check)
```

SQLite integrity and foreign-key checks run against temporary or explicitly
backed-up fixtures. Optional live smoke output is labeled and cannot turn a
limited result into an exhaustive claim.

## Rollback

Revert launcher/transport/docs/evaluator changes in reverse phase order. Restore
databases and cache only from the phase-specific manifest/backup. Retain all
evidence and legacy sources; never use cleanup or reset to manufacture a green
gate.

## Execution Contract

Implementation may edit only launcher/transport, acceptance/benchmark fixtures
and named documentation in the accepted development worktree. Acceptance is
independent and owns the final verdict, evaluator-integrity review and phase
transition. Any protected-artifact diff, hidden live call, unstable envelope,
missing trace or undocumented exception blocks completion.

## Final verdict

Ready for implementation: no

The CLI is the selected transport; MCP/stdio remains deferred. Independent
cross-phase acceptance and Phase 00 isolation evidence are still pending.

Phase 00 through Phase 04 accepted handoffs are prerequisites.
