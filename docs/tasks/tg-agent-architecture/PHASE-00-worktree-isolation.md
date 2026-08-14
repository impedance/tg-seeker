# PHASE-00 — Worktree isolation and operational safety

## Outcome

Define and verify a safe development boundary before the local-search product
changes the repository. Development must happen in a separate Git worktree and
branch while the current operational worktree, Telegram sessions, live
databases, cache, media and pipeline remain usable and unchanged.

This phase does not implement product behavior. Its implementation may create
the approved development worktree and hermetic evaluator, but it must not
migrate data, change the operational tool or remove local skills.

## Anchor Context

Discovery commands:

```bash
git status --short
git worktree list --porcelain
rg -n "telegram_data\.db|discover\.db|cache|media|session|\.env|tg\.sh|npm run check" \
  AGENTS.md Makefile tools tg-discover docs
```

Review:

- `AGENTS.md` for operational and data-protection rules;
- `docs/tasks/tg-agent-architecture/README.md` for phase order and readiness;
- `docs/tasks/tg-agent-architecture/HANDOFF.md` for source-of-truth and handoff rules;
- `docs/tasks/tg-agent-architecture/CONTRACTS.md` for DB, cache and process boundaries;
- `Makefile`, `tools/tg.sh`, `tools/tg-save.sh` and `tg-discover/` entrypoints;
- the current Git status and worktree list before any implementation begins.

## Anchor Edits

- Update `docs/tasks/tg-agent-architecture/README.md` and `HANDOFF.md` with a
  Phase 00 gate before the local-search facade phase.
- Add worktree, protected-artifact and hermetic-test contracts to
  `docs/tasks/tg-agent-architecture/CONTRACTS.md`.
- Add `tests/fitness/tg-worktree-isolation.sh` as the independent safety
  evaluator.
- Add no product code, migration scripts, cleanup commands or live-data changes
  in this phase. The roadmap-only redesign is not Phase 00 implementation.

## In scope

- Define the main, development and integration worktree responsibilities.
- Use a dedicated development path and branch, proposed as
  `../tg-seeker-agent` and `codex/tg-agent-architecture`.
- Use clean `HEAD` as the default development baseline. Existing dirty and
  untracked files in the operational worktree are not copied unless a separate
  checkpoint is explicitly approved.
- List protected artifacts: `telegram_data.db`, `discover.db`, nested legacy
  discovery DBs, `cache/`, media, Telegram sessions, `.env`, credentials and
  unrelated user changes.
- Require temporary DB, cache, session and output paths for hermetic tests.
- Define no-secret-copy, no-live-call and no-main-worktree-mutation rules.
- Define evidence, rollback and the handoff required before Phase 01.

## Out of scope

- Creating or deleting any worktree or branch other than the explicitly
  approved development worktree.
- Implementing the launcher, contracts, migrations, reconciliation or search.
- Running Telegram commands, migrations or tests against live user data.
- Copying `.env`, Telegram session files, media or databases into the
  development worktree.
- Deleting or relocating any skill directory.
- Using `git stash`, `git reset --hard`, broad `git restore`, recursive delete
  or any destructive cleanup as an implicit workaround.

## Execution Contract

### Allowed change surface

The implementation of this phase may change only roadmap documents and small
hermetic evaluator fixtures explicitly named by the synchronized roadmap. It
must not change product code, operational scripts, databases, cache, media,
sessions, credentials or unrelated user files.

### Protected artifacts

The operational worktree and its existing dirty/untracked state are preserved.
The following remain outside the development worktree unless a file is an
explicit, sanitized fixture:

- `.env` and all credential material;
- Telegram session files and authentication state;
- `telegram_data.db`, root `discover.db` and legacy discovery databases;
- `cache/`, media and raw JSONL/export files;
- unrelated changes already present in the main worktree.

### Ownership

- The implementation owner creates and works only in the approved development
  worktree after this phase is accepted.
- An independent acceptance owner checks the baseline, worktree path, branch,
  protected-artifact diff and evaluator integrity.
- The acceptance owner, not the implementation owner, records the phase as
  accepted and permits Phase 01 to start.

### Baseline and transition

The default baseline is clean repository `HEAD` from the current branch. If
implementation needs selected dirty changes, they must be listed explicitly,
captured in an approved checkpoint or patch, and reviewed before use. The main
worktree must never be made clean by destructive or implicit operations.

Phase 00 transitions only after the evidence bundle records the exact worktree
path, branch, baseline revision, protected paths, temporary test paths and
commands with exit codes. Until then, all later phases remain blocked.

## Implementation steps

1. Record the pre-change `git status --short`, `git worktree list --porcelain`
   and baseline revision without altering the main worktree.
2. Document the approved development worktree path, branch and clean-`HEAD`
   baseline; record any explicitly approved checkpoint if the default is not
   used.
3. Define environment overrides and temporary fixture directories so tests
   cannot resolve the operational DB, cache, session or media paths by default.
4. Add a small hermetic safety evaluator that proves the test process uses
   temporary paths, does not require Telegram credentials, does not call live
   Telegram and does not modify protected artifacts.
5. Add the worktree and protected-artifact contracts and link their fitness
   functions from the roadmap and the Phase 01 entry criteria.
6. Run the evaluator, inspect the protected-artifact diff and write the Phase
   00 handoff. Stop if the baseline, path ownership or isolation proof is
   ambiguous.

## DOD

- A dedicated development worktree and branch are specified without changing
  the current operational worktree.
- The baseline policy is explicit: clean `HEAD` by default, with selected
  dirty changes requiring a separate approval and checkpoint.
- Protected databases, cache, media, sessions, credentials and unrelated user
  changes are explicitly named and excluded from development mutations.
- Hermetic tests have temporary paths and cannot require live Telegram access
  or secrets.
- The roadmap states that Phase 01 is blocked until Phase 00 evidence is
  accepted.
- The handoff contains paths, branch, baseline revision, protected-artifact
  status, commands, exit codes and rollback instructions.

## DOD Traceability

| DOD item | Evaluator or evidence | Expected observable result |
|---|---|---|
| Separate worktree and baseline | `git worktree list --porcelain` and recorded handoff | approved dev path and branch are distinct from the operational worktree |
| Main-worktree preservation | before/after `git status --short` plus protected-artifact diff | no unapproved operational or user-file changes |
| Protected data isolation | hermetic safety evaluator with temporary paths | live DB, cache, media and session paths are not opened or modified |
| Secret and live-call isolation | evaluator with unset credentials and fake process seams | tests pass without secrets and make zero live Telegram calls |
| Phase gating | roadmap and Phase 01 readiness markers | Phase 01 cannot be accepted before Phase 00 evidence exists |

## Validation

Fast documentation gate:

```bash
python3 tools/skills/implementation-plan-writer/scripts/check_plan_shape.py \
  docs/tasks/tg-agent-architecture/PHASE-00-worktree-isolation.md
```

Safety gate after implementation of this phase:

```bash
git status --short
git worktree list --porcelain
bash tests/fitness/tg-worktree-isolation.sh
```

The safety evaluator must use temporary fixtures and must not require live
Telegram access. A live smoke test cannot satisfy this phase.

## Rollback

Revert only the roadmap, contract and evaluator changes introduced by this
phase. Do not delete a worktree, branch, database, cache, media, session or
credential file as part of rollback. Restore any approved checkpoint only by
the explicit, separately reviewed procedure that created it.

## Final verdict

Ready for implementation: yes

Implementation is authorized only within the approved development worktree.
The operational worktree, protected artifacts and live data remain out of
scope. Phase 01 remains blocked until the isolation evidence bundle is
independently accepted.
