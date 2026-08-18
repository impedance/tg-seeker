#!/usr/bin/env bash
# Phase 00/05 safety fitness: only temporary fixtures may be written.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

before_status="$TMP/status.before"
after_status="$TMP/status.after"
(cd "$ROOT" && git status --short --untracked-files=all) >"$before_status"

protected=(
  "$ROOT/.env"
  "$ROOT/telegram_data.db"
  "$ROOT/telegram_data.db-wal"
  "$ROOT/telegram_data.db-shm"
  "$ROOT/discover.db"
  "$ROOT/discover.db-wal"
  "$ROOT/discover.db-shm"
  "$ROOT/cache"
)
snapshot="$TMP/protected.before"
for path in "${protected[@]}"; do
  if [ -e "$path" ]; then
    stat -c '%n|%F|%s|%Y|%i' "$path"
  fi
done >"$snapshot"

if ! git -C "$ROOT" worktree list --porcelain | grep -Fq 'worktree /home/spec/work/tg-seeker-agent'; then
  echo 'FAIL FF-WORKTREE-01: approved development worktree is not registered' >&2
  exit 1
fi
if ! git -C /home/spec/work/tg-seeker-agent branch --show-current | grep -Fxq 'codex/tg-agent-architecture'; then
  echo 'FAIL FF-WORKTREE-01: approved branch is not codex/tg-agent-architecture' >&2
  exit 1
fi

fixture="$TMP/fixture"
mkdir -p "$fixture/db" "$fixture/cache" "$fixture/ledger" "$fixture/session" "$fixture/output"
touch "$fixture/db/archive.db"

local_out="$fixture/output/local.json"
if ! env -u TG_API_ID -u TG_API_HASH -u TG_PHONE \
  TG_DB_PATH="$fixture/db/archive.db" TG_DISCOVER_DB_PATH="$fixture/db/discovery.db" \
  TG_CACHE_PATH="$fixture/cache" \
  "$ROOT/tools/tg-agent.sh" search isolation --format json >"$local_out"; then
  echo 'FAIL FF-TEST-ISOLATION-01: local fixture search failed' >&2
  exit 1
fi
grep -q '"liveCalls":0' "$local_out"
grep -q '"/tmp/' "$local_out"

mkdir -p "$TMP/tools" "$TMP/bin"
cp "$ROOT/tools/tg.sh" "$TMP/tools/tg.sh"
cat >"$TMP/bin/tg" <<'FAKE_TG'
#!/usr/bin/env bash
echo 'unexpected fake tg success' >&2
exit 0
FAKE_TG
chmod +x "$TMP/bin/tg" "$TMP/tools/tg.sh"
if (cd "$TMP" && env -u TG_API_ID -u TG_API_HASH PATH="$TMP/bin:$PATH" "$TMP/tools/tg.sh" chat list >/dev/null 2>"$TMP/tg.stderr"); then
  echo 'FAIL FF-TEST-ISOLATION-01: fake tg seam unexpectedly succeeded' >&2
  exit 1
fi
! grep -q 'unexpected fake tg success' "$TMP/tg.stderr"

(cd "$ROOT" && git status --short --untracked-files=all) >"$after_status"
cmp -s "$before_status" "$after_status"
for path in "${protected[@]}"; do
  if [ -e "$path" ]; then
    stat -c '%n|%F|%s|%Y|%i' "$path"
  fi
done >"$TMP/protected.after"
cmp -s "$snapshot" "$TMP/protected.after"

echo 'PASS FF-TEST-ISOLATION-01: temporary paths, unset credentials, failing live seam, liveCalls=0'
echo 'PASS FF-WORKTREE-01: approved worktree/branch present; protected status and metadata unchanged'
