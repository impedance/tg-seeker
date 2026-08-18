# PHASE-00 — Worktree isolation and operational safety

## Outcome

Define and verify a safe development boundary before the local-search product
changes the repository. Development must happen in a separate Git worktree and
branch while the current operational worktree, Telegram sessions, live
databases, cache, media and pipeline remain usable and unchanged.

This phase does not implement product behavior. Its implementation may create
the approved development worktree and hermetic evaluator, but it must not
migrate data, change the operational tool or remove local skills.

This file is the Phase 00 implementation contract, not retroactive acceptance
of product phases. A green Phase 01–05 evaluator cannot waive this gate, and a
claim in a later phase file is not evidence until the corresponding handoff
and independent evaluator result are recorded.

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

Acceptance commands are run from the approved development worktree, not from
the operational checkout. In the current audit snapshot the operational
checkout is `/home/spec/work/tg-seeker` on `master` and contains pre-existing
dirty/untracked changes; the approved development checkout is
`/home/spec/work/tg-seeker-agent` on `codex/tg-agent-architecture`. The latter
is the only place from which the Phase 00 evaluator may be accepted.

## Anchor Edits

- Update `docs/tasks/tg-agent-architecture/README.md` and `HANDOFF.md` with a
  Phase 00 gate before the local-search facade phase.
- Add worktree, protected-artifact and hermetic-test contracts to
  `docs/tasks/tg-agent-architecture/CONTRACTS.md`.
- Add `tests/fitness/tg-worktree-isolation.sh` as the independent safety
  evaluator.
- Synchronize the Phase 00 status and prerequisite wording in
  `docs/tasks/tg-agent-architecture/README.md`,
  `docs/tasks/tg-agent-architecture/HANDOFF.md`,
  `docs/tasks/tg-agent-architecture/CONTRACTS.md` and
  `docs/tasks/tg-agent-architecture/PHASE-01-local-search-facade.md` before
  acceptance;
  remove any downstream “accepted” claim that has no handoff evidence.
- During that synchronization, repair exact cross-phase references in
  `PHASE-02-archive-identity-and-fts.md` (use the registered
  `FF-DB-IDENTITY-01`/`FF-FTS-01`) and `PHASE-04-live-adapters-and-coverage.md`
  (use the registered `FF-BUDGET-01`) so every cited fitness ID exists in `CONTRACTS.md` and every
  cited evaluator path exists in the approved worktree.
- Add no product code, migration scripts, cleanup commands or live-data changes
  in this phase. The roadmap-only redesign is not Phase 00 implementation.

## In scope

- Define the main, development and integration worktree responsibilities.
- Use the dedicated development path and branch
  `/home/spec/work/tg-seeker-agent` and `codex/tg-agent-architecture`.
- Use a clean baseline commit captured before worktree creation. Existing
  dirty and untracked files in the operational worktree are not copied unless
  a separate checkpoint is explicitly approved. The current evidence records
  baseline `52bd5aebfdc1b9705514622c8ed3a8601cdaf8a1`; it must be replaced by a
  newly recorded revision if the approved worktree is recreated.
- List protected artifacts: `telegram_data.db`, `discover.db`, nested legacy
  discovery DBs, `cache/`, media, Telegram sessions, `.env`, credentials and
  unrelated user changes, including SQLite `-wal`, `-shm` and `-journal` files
  and raw JSONL/export files.
- Require temporary DB, cache, session and output paths for hermetic tests.
- Define no-secret-copy, no-live-call and no-main-worktree-mutation rules.
- Define evidence, rollback and the handoff required before Phase 01.

## Out of scope

- Creating or deleting any worktree or branch other than the explicitly
  approved development worktree; do not recreate the approved worktree merely
  to hide a dirty status or change its baseline.
- Implementing the launcher, contracts, migrations, reconciliation or search.
- Running Telegram commands, migrations or tests against live user data.
- Copying `.env`, Telegram session files, media or databases into the
  development worktree.
- Deleting or relocating any skill directory.
- Using `git stash`, `git reset --hard`, broad `git restore`, recursive delete
  or any destructive cleanup as an implicit workaround.

## Execution Contract

### Allowed change surface

The Phase 00 owner may change only the synchronized roadmap documents and the
small hermetic evaluator fixture explicitly named by the roadmap. Work is
performed in `/home/spec/work/tg-seeker-agent`; the operational checkout is
read-only for status/metadata snapshots. No product code, operational script,
database, cache, media, session, credential or unrelated user file may change.
The evaluator itself must be reviewed for shell safety and may create files
only below its `mktemp` fixture directory.

### Protected artifacts

The operational worktree and its existing dirty/untracked state are preserved.
The following remain outside the development worktree unless a file is an
explicit, sanitized fixture:

- `.env` and all credential material;
- Telegram session files and authentication state, including the global
  `~/.config/telegram-cli-nodejs/` session/config paths;
- `telegram_data.db`, root `discover.db`, their `-wal`/`-shm`/`-journal`
  sidecars and legacy discovery databases;
- `cache/`, media, raw JSONL/export files and generated reports;
- unrelated changes already present in the main worktree.

### Ownership

- The Phase 00 owner may create and prepare only the approved development
  worktree; after acceptance, all product implementation owners work there.
- An independent acceptance owner checks the baseline, worktree path, branch,
  ancestry, protected-artifact diff, evaluator integrity and synchronized
  downstream status.
- The acceptance owner, not the implementation owner, records the phase as
  accepted and permits Phase 01 to start.

### Baseline and transition

The default baseline is the clean commit captured before creating the approved
worktree, not whatever `HEAD` happens to be in the dirty operational checkout.
If implementation needs selected dirty changes, they must be listed
explicitly, captured in an approved checkpoint or patch, and reviewed before
use. The main worktree must never be made clean by destructive or implicit
operations.

Phase 00 transitions only after the evidence bundle records the exact worktree
path, branch, common ancestor/baseline revision, operational pre/post status,
protected paths including sidecars, temporary test paths and commands with
exit codes. It must also record that README, HANDOFF, CONTRACTS and Phase 01
agree that Phase 01 is blocked before this acceptance. Until then, all later
phases remain blocked, even if their code or focused tests already exist.

## Implementation steps

1. From the operational checkout, record the pre-change
   `git status --short --untracked-files=all`, `git worktree list --porcelain`
   and baseline revision without altering it. Record the complete status list,
   not just whether Git is dirty.
2. Document the approved development worktree path, branch and clean-`HEAD`
   baseline/ancestor; record any explicitly approved checkpoint if the default
   is not used, and verify the development worktree contains no copied `.env`,
   session, DB, cache or media state.
3. Define environment overrides and temporary fixture directories so tests
   cannot resolve the operational DB, cache, session or media paths by default.
4. Add a small hermetic safety evaluator that proves the test process uses
   temporary paths, does not require Telegram credentials, fails closed at a
   fake `tg` seam, does not access network/session state and does not modify
   protected artifacts. The evaluator must not claim to prove product search
   semantics; those remain Phase 01/05 evidence.
5. Add the worktree and protected-artifact contracts and link their fitness
   functions from the roadmap, all final-gate references and the Phase 01
   entry criteria. Audit every phase file for fitness IDs and evaluator paths;
   unresolved references are documentation blockers, not reasons to weaken a
   test.
6. Run the evaluator from the approved development worktree, inspect the
   protected-artifact diff, run the focused downstream checks only as a
   non-acceptance regression sample, and write the Phase 00 handoff. Stop if
   the baseline, path ownership, evaluator integrity or phase-status
   synchronization is ambiguous.

## DOD

- A dedicated development worktree and branch are specified without changing
  the current operational worktree.
- The baseline policy is explicit: clean `HEAD` by default, with selected
  dirty changes requiring a separate approval and checkpoint.
- Protected databases, cache, media, sessions, credentials and unrelated user
  changes are explicitly named and excluded from development mutations.
- The evaluator itself has temporary DB/cache/ledger/session/output paths and
  has no credentials, network access or successful live-process seam; its
  output does not overclaim product behavior.
- The roadmap states that Phase 01 is blocked until Phase 00 evidence is
  accepted.
- README, HANDOFF, CONTRACTS and Phase 01 have no contradictory readiness
  claim or missing Phase 00 prerequisite.
- The handoff contains paths, branch, baseline/common ancestor, complete
  protected-artifact status, temporary paths, commands, exit codes and rollback
  instructions.

## DOD Traceability

| DOD item | Evaluator or evidence | Expected observable result |
|---|---|---|
| Separate worktree and baseline | `cd /home/spec/work/tg-seeker-agent && git worktree list --porcelain`, `git merge-base HEAD master`, `git rev-parse HEAD` and handoff | approved dev path/branch are distinct and the recorded baseline is their common ancestor |
| Main-worktree preservation | evaluator plus before/after `git status --short --untracked-files=all` and protected-path metadata | operational status, bytes and mtimes are identical before and after |
| Protected data isolation | `bash tests/fitness/tg-worktree-isolation.sh` from approved dev worktree | only `/tmp` fixtures are created; DB/cache/media/session/credential paths are not opened or modified |
| Secret/process isolation | same evaluator with credentials unset and a failing fake `tg` seam | evaluator exits 0 without secrets; fake live seam cannot succeed and no network is used |
| Contract synchronization | `rg` audit over README/HANDOFF/CONTRACTS/PHASE-01 plus independent review | no downstream accepted/ready claim bypasses Phase 00 evidence; all referenced fitness IDs/paths resolve |
| Phase gating | roadmap and Phase 01 readiness markers | Phase 01 cannot be accepted before the evidence bundle and independent verdict |

## Validation

Fast documentation gate:

```bash
python3 /home/spec/.codex/skills/implementation-plan-writer/scripts/check_plan_shape.py \
  docs/tasks/tg-agent-architecture/PHASE-00-worktree-isolation.md
python3 /home/spec/.codex/skills/implementation-plan-writer/scripts/plan_eval.py \
  start docs/tasks/tg-agent-architecture/PHASE-00-worktree-isolation.md
```

Safety gate after implementation of this phase:

```bash
cd /home/spec/work/tg-seeker-agent
git status --short --untracked-files=all
git worktree list --porcelain
bash tests/fitness/tg-worktree-isolation.sh
cd /home/spec/work/tg-seeker
git status --short --untracked-files=all
```

The safety evaluator must use temporary fixtures and must not require live
Telegram access. A live smoke test cannot satisfy this phase. Focused Phase
01–05 tests may be run afterward as regression evidence, but they do not
replace the Phase 00 evaluator or independent handoff review.

## Rollback

Revert only the roadmap, contract and evaluator changes introduced by this
phase, from the approved development worktree. Do not delete a worktree,
branch, database, cache, media, session or credential file as part of rollback.
Do not revert or clean the operational checkout. Restore any approved
checkpoint only by the explicit, separately reviewed procedure that created it.

## Final verdict

Ready for implementation: yes

Implementation is authorized only within the approved development worktree.
The operational worktree, protected artifacts and live data remain out of
scope. The current operational checkout's product changes and later-phase
green tests are not Phase 00 evidence. Phase 01 remains blocked until the
isolation evidence bundle is independently accepted and all synchronized
roadmap status claims agree with it.
