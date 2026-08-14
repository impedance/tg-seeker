# Handoff todo-1

Planning handoff for repository `tg-seeker`.

## 1) Objective

- **Task:** Synchronize the architecture roadmap around safe development in a
  separate Git worktree, while protecting the current operational tool and its
  data.
- **Definition of Done:** Phase 00 is the mandatory first gate; the roadmap,
  contract registry, phase plans and handoff all agree on the development
  worktree, clean-`HEAD` baseline, protected artifacts, hermetic tests and
  acceptance evidence.
- **Out of Scope:** Product implementation, worktree creation during this
  documentation pass, database migration, live Telegram calls, skill cleanup,
  destructive Git operations and changes to the current pipeline.

## 2) Current State

- **Status:** Planning synchronized; implementation has not started.
- Phase 00 is present at
  `docs/tasks/tg-agent-architecture/PHASE-00-worktree-isolation.md`.
- `README.md` and `HANDOFF.md` put Phase 00 before all product phases and
  block readiness until its evidence is accepted.
- `CONTRACTS.md` defines `C-WORKTREE`, `C-TEST-ISOLATION`,
  `FF-WORKTREE-01` and `FF-TEST-ISOLATION-01`.
- Phase 01–05 reference the Phase 00 prerequisite and protected-artifact
  rules.
- The current operational worktree remains dirty and contains user data and
  untracked material. No worktree, branch, migration or cleanup was created.

## 3) Next Steps

1. Review the synchronized plan files and run the plan-shape checker.
2. In a separately approved implementation pass, create the development
   worktree from clean `HEAD` at `../tg-seeker-agent` on branch
   `codex/tg-agent-architecture`, unless an explicitly approved checkpoint is
   selected instead.
3. Implement and independently accept Phase 00's worktree and hermetic-test
   evidence before starting Phase 01.

## 4) Safety Rules

- Never stash, reset, broadly restore, commit over, or delete current user
  changes without explicit authorization.
- Do not copy `.env`, credentials, Telegram sessions, live databases, cache,
  media or raw exports into the development worktree.
- Tests must use temporary DB/cache/session/output paths and must not require
  Telegram credentials, network access or live Telegram calls.
- Keep `telegram_data.db` as the archive source of truth and `discover.db` as
  the discovery index; do not merge their schemas.
- Do not remove or relocate any local skill directory as part of this roadmap.

## 5) Validation

- **Not run after synchronization:**
  `python3 tools/skills/implementation-plan-writer/scripts/check_plan_shape.py docs/tasks/tg-agent-architecture/*.md`
- **Intentionally not run:** `git worktree add`, migrations, live Telegram
  commands and destructive cleanup.
- The Phase 00 evaluator `tests/fitness/tg-worktree-isolation.sh` is planned,
  not yet implemented.

## 6) Key Decisions

- Development uses a separate worktree and branch; the current worktree remains
  the operational one.
- Clean `HEAD` is the default development baseline. Selected dirty changes
  require a separately reviewed checkpoint or patch.
- Protected artifacts remain outside the development worktree.
- Worktree/test isolation is a prerequisite for all implementation phases.

## 7) Ready Prompt For Next Agent

```text
Continue from this handoff.

Read AGENTS.md, docs/tasks/tg-agent-architecture/README.md,
HANDOFF.md, CONTRACTS.md, PHASE-00-worktree-isolation.md and this file.

First run the plan-shape checker without changing product code or live data.
Then, only in an explicitly approved implementation pass, create the separate
development worktree from clean HEAD, preserve the current dirty/untracked
worktree, keep secrets/sessions/databases/cache/media outside it, and implement
Phase 00's hermetic safety evaluator. Do not start Phase 01 until the Phase 00
evidence bundle is independently accepted.
```
