# Handoff todo-3 — full architecture-phase audit pending

## 1) Objective

- **Task:** Audit and finish the implementation represented by all active TG Seeker architecture phases (`PHASE-00` through `PHASE-05`), including code, evaluators, contracts, handoff evidence and readiness markers.
- **Definition of Done:** Every phase DOD maps to a real executable evaluator; all referenced files and fitness IDs resolve; the full hermetic gate passes; persistent planner quota behavior is wired; roadmap status does not claim acceptance without independent evidence.
- **Out of Scope:** Live Telegram calls, production database/cache/media/session changes, copying secrets, destructive Git cleanup, deleting skills, or moving/merging canonical databases.

## 2) Current State

- The current repository is `/home/spec/work/tg-seeker`, branch `master`, HEAD `8bbce6d4e9897f7322314474e9b4d7d4f9704aec`.
- The operational worktree already has pre-existing dirty/untracked changes. Preserve them; do not reset, stash, broadly restore, or clean them:
  `Makefile`, `docs/architecture.md`, `docs/operations.md`, `docs/tasks/tg-agent-architecture/BACKLOG.md`, `HANDOFF.md`, `PHASE-05-agent-transport-and-acceptance.md`, `README.md`, `tests/blackbox/tg-agent-acceptance.sh`, `tests/fitness/tg-architecture.sh`, and untracked `agent-skills/`.
- An approved development worktree exists at `/home/spec/work/tg-seeker-agent`, branch `codex/tg-agent-architecture`, HEAD `24f491cb056212f9801447643aa084134a64d9d9`, with baseline/common ancestor `52bd5aebfdc1b9705514622c8ed3a8601cdaf8a1`.
- `docs/tasks/tg-agent-architecture/PHASE-00-worktree-isolation.md` was substantially strengthened in the current worktree. It now defines the operational/development split, protected SQLite sidecars and global Telegram session paths, independent evaluator ownership, exact validation paths, cross-phase reference synchronization and the rule that downstream green tests cannot waive Phase 00.
- The Phase 00 plan shape check passed and `plan_eval.py start` was recorded in `/tmp/tg-seeker-plan-evals/` after the default sidecar location was read-only.
- The Phase 00 evaluator currently exists in the development worktree but is missing from the current operational checkout. It passed when run from the development worktree:
  `hermetic fixture paths ...`, `PASS FF-TEST-ISOLATION-01`, `PASS FF-WORKTREE-01`.
- Product implementation for later phases is present on `master`, while the approved development worktree is only the Phase 00 setup. Do not claim later phases are independently accepted until the implementation/acceptance worktree ownership is reconciled.

## 3) Audit Results

Passed checks from the previous audit:

- `bash tests/blackbox/tg-agent-search-local.sh`
- `bash tests/blackbox/tg-agent-acceptance.sh`
- `bash tests/blackbox/tg-discover-planner.sh`
- `bash tests/blackbox/tg-discover-live-policy.sh`
- `bash tests/blackbox/tg-archive-identity-fts.sh`
- `bash tests/blackbox/tg-discover-cache.sh`
- `bash tests/blackbox/tg-discover-enrichment.sh`
- `bash tests/fitness/tg-architecture.sh --all`
- `(cd tg-discover && npm run check)` — 12 test files / 72 tests passed.
- `bash tests/blackbox/tg-agent-benchmark.sh` — fixture benchmark completed with `liveCalls=0`.

Known failures and gaps:

1. `tests/blackbox/tg-wrapper.sh` fails Scenario 3 because the evaluator searches for its own fixture literals (`OLD_ID` and `OLD_HASH`). Fix the evaluator by constructing those test values without storing the full literals contiguously, then rerun it.
2. `tests/fitness/tg-worktree-isolation.sh` is absent in this checkout but referenced by Phase 00 and Phase 05. Restore/add it with protected-path before/after snapshots, temporary fixture paths, unset credentials and a failing fake `tg` seam. Run it without opening live data.
3. `PHASE-02-archive-identity-and-fts.md` references unregistered `FF-DB-DISCOVERY` and `FF-DB-INTEGRITY-01`, and its terminal marker is not recognized by `check_plan_shape.py` because it contains a suffix. Replace references with registered IDs or add explicit registry entries only if justified, and use a standalone `Ready for implementation: yes/no` line.
4. `PHASE-04-live-adapters-and-coverage.md` references unregistered `FF-LIVE-01`. Replace it with registered coverage/budget/exact-chat/payment IDs or add a justified registry entry.
5. `PHASE-05-agent-transport-and-acceptance.md` has the same non-standalone terminal marker problem. Make the marker exact and keep any explanatory status on following lines.
6. `README.md` currently says Phase 05 is implemented on an accepted Phase 00–04 foundation, while `HANDOFF.md` says Phase 00 is still the prerequisite and Phases 01–05 remain blocked. Reconcile these claims using actual evidence; do not silently mark phases accepted.
7. `tg-discover/src/cli.ts:135` wires `InMemoryQuotaLedger`, while `tg-discover/src/storage/planner-ledger.ts:5` provides the required SQLite ledger. Wire the persistent metadata-only ledger for explicit live requests using a temporary/configured discovery ledger path, close it deterministically, and add hermetic evidence. Do not write operational data during tests.
8. The Phase 03 planner blackbox only invokes four unit tests and does not explicitly cover negative cache, row/deadline budget exhaustion or persistent ledger behavior. Extend the reviewer-owned tests/evaluator before claiming the Phase 03 DOD.
9. The Phase 04 live-policy blackbox only runs guard tests and static grep. Add hermetic fake TDLib/wrapper traces for exact-chat request propagation, limited fallback coverage, deduplication, no-payment behavior and planner ordering. Do not weaken the sole evaluator.
10. PHASE-02 validation text still says the TypeScript check is blocked by a pre-existing lint error, but the current `npm run check` passes. Update stale evidence and avoid claiming a measured FTS speedup unless a deterministic fixture benchmark actually records it.

## 4) Next Steps

1. Read `AGENTS.md`, `docs/tasks/tg-agent-architecture/README.md`, `HANDOFF.md`, `CONTRACTS.md` and all six phase files. Re-run the reference/shape audit before editing.
2. Restore/add `tests/fitness/tg-worktree-isolation.sh` in the implementation checkout with exact `FF-WORKTREE-01` and `FF-TEST-ISOLATION-01` output. The evaluator may create files only below `mktemp` fixtures and must snapshot protected operational paths without modifying them.
3. Fix `tests/blackbox/tg-wrapper.sh` self-scan, then run the complete blackbox/fitness suite.
4. Repair all phase plan markers, fitness references and stale validation/evidence text. Run `check_plan_shape.py` for every `docs/tasks/tg-agent-architecture/PHASE-*.md`.
5. Add planner budget/negative/deadline/ledger tests and live adapter fake-seam tests before changing readiness claims. Keep acceptance ownership independent from implementation changes.
6. Wire `SqlitePlannerLedger` into the explicit live CLI path with a configured/temporary path, and verify local mode remains read-only and `liveCalls=0`.
7. Synchronize `README.md`, `HANDOFF.md`, `CONTRACTS.md`, `PHASE-01`, `PHASE-02`, `PHASE-04` and `PHASE-05` only after evidence is real. Record exact commands, exit codes, changed files, protected diff, limitations and rollback.
8. Run the full gate:
   - `python3 /home/spec/.codex/skills/implementation-plan-writer/scripts/check_plan_shape.py docs/tasks/tg-agent-architecture/PHASE-*.md`
   - `bash tests/blackbox/tg-wrapper.sh`
   - `bash tests/blackbox/tg-agent-search-local.sh`
   - `bash tests/blackbox/tg-archive-identity-fts.sh`
   - `bash tests/blackbox/tg-discover-cache.sh`
   - `bash tests/blackbox/tg-discover-planner.sh`
   - `bash tests/blackbox/tg-discover-live-policy.sh`
   - `bash tests/blackbox/tg-discover-enrichment.sh`
   - `bash tests/blackbox/tg-agent-acceptance.sh`
   - `bash tests/fitness/tg-architecture.sh --all`
   - `bash tests/fitness/tg-worktree-isolation.sh`
   - `(cd tg-discover && npm run check)`
   - `bash tests/blackbox/tg-agent-benchmark.sh`

## 5) Safety Rules

- Treat `/home/spec/work/tg-seeker` as operational and preserve its dirty/untracked state.
- Product implementation and acceptance belong in the approved development worktree; if that requires new filesystem authority, stop and request it rather than copying files or using destructive Git commands.
- Never copy `.env`, API credentials, Telegram sessions/config, `telegram_data.db`, `discover.db`, nested discovery DBs, cache, media, raw exports or SQLite `-wal`/`-shm`/`-journal` files.
- Use temporary DB/cache/ledger/session/output paths and unset Telegram credentials for every hermetic evaluator.
- Do not run `tg`, Telegram migrations, live smoke tests or commands that can write operational data.
- Do not weaken an evaluator to obtain green. A missing evaluator or unresolved contract is a blocker.

## 6) Validation Evidence

- Phase 00 plan shape: passed.
- Phase 00 evaluator: passed from `/home/spec/work/tg-seeker-agent`; not available from the current checkout until restored.
- TypeScript suite: passed, 12 files / 72 tests.
- All listed product blackboxes except `tests/blackbox/tg-wrapper.sh`: passed in the prior audit.
- `tests/blackbox/tg-wrapper.sh`: failed only its self-scanning credential-literal scenario; no live call was made.
- No protected operational artifact was intentionally modified by the audit.

## 7) Ready Prompt For Next Agent

```text
Continue from docs/tasks/todo-3.md.

Preserve all existing dirty/untracked user changes and read AGENTS.md first.
Audit and finish PHASE-00 through PHASE-05, starting with the missing isolation
fitness evaluator and the wrapper self-scan failure. Repair plan-shape markers,
fitness-ID references, stale handoff/readiness claims, and strengthen the
planner/live evaluators. Wire the persistent SQLite planner ledger for explicit
live requests. Use only hermetic temporary fixtures; do not call Telegram or
modify operational DB/cache/media/session/credential files. Run the full gate
listed in this handoff and record exact evidence before changing phase status.
```
