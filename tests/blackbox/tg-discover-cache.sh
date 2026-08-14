#!/usr/bin/env bash
# Blackbox evaluator for Phase 02: cache-first harvest/research.
#
# Three Gherkin scenarios, no network (fake `tg` in PATH):
#   1. a fresh cache excludes the second live call  -> source=cache, 1 tg call
#   2. --refresh bypasses the cache, atomically updates it
#   3. the vacancies-noise profile filters output but keeps the raw cache
#
# Usage: bash tests/blackbox/tg-discover-cache.sh
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CLI_DIR="$REPO_ROOT/tg-discover"

PASS=0
FAIL=0

ok()   { PASS=$((PASS + 1)); printf 'PASS: %s\n' "$1"; }
fail() { FAIL=$((FAIL + 1)); printf 'FAIL: %s\n' "$1"; }

# ─── build once (deterministic, self-contained evaluator) ──────────────────
(cd "$CLI_DIR" && npm run build >/dev/null 2>&1)
[ -f "$CLI_DIR/dist/cli.js" ] || { echo "BUILD FAILED: dist/cli.js missing"; exit 1; }

# ─── helpers ────────────────────────────────────────────────────────────────
# fake tg: logs every invocation to $FAKE_TG_LOG, counts into $FAKE_TG_COUNT,
# and returns scripted outputs. Scenario 3 returns one denylist + one normal
# record; otherwise call #1 returns "первая выдача", later calls "вторая выдача".
make_fake_tg() {
    mkdir -p "$TMP/bin"
    cat > "$TMP/bin/tg" <<'FAKE_EOF'
#!/usr/bin/env bash
set -u
echo "CALL $*" >> "${FAKE_TG_LOG:?}"
n=0
[ -f "${FAKE_TG_COUNT:?}" ] && n=$(cat "${FAKE_TG_COUNT:?}")
n=$((n + 1))
echo "$n" > "${FAKE_TG_COUNT:?}"
if [ "${FAKE_TG_MODE:-default}" = "scenario3" ]; then
  printf '%s\n' '{"data":{"total":2,"messages":[{"id":1,"text":"вакансия в агрегаторе","date":"2026-08-13T00:00:00.000Z","chatId":100,"chatTitle":"Эйч Вакансии","views":1,"forwards":0},{"id":2,"text":"обычная запись про маркетинг","date":"2026-08-13T00:00:00.000Z","chatId":200,"chatTitle":"Канал Один","views":1,"forwards":0}]}}'
  exit 0
fi
case "$*" in
  *"message search"*)
    if [ "$n" -eq 1 ]; then
      printf '%s\n' '{"data":{"total":1,"messages":[{"id":1,"text":"первая выдача","date":"2026-08-13T00:00:00.000Z","chatId":100,"chatTitle":"Канал Один","views":1,"forwards":0}]}}'
    else
      printf '%s\n' '{"data":{"total":1,"messages":[{"id":2,"text":"вторая выдача","date":"2026-08-13T00:00:00.000Z","chatId":100,"chatTitle":"Канал Один","views":1,"forwards":0}]}}'
    fi
    ;;
  *"chat info"*)
    printf '%s\n' '{"data":{"id":100,"title":"Канал Один","username":null,"type":"channel"}}'
    ;;
  *)
    printf '%s\n' '{"data":{}}'
    ;;
esac
FAKE_EOF
    chmod +x "$TMP/bin/tg"
}

harvest() {
    local cache="$1"
    shift
    (cd "$CLI_DIR" && PATH="$TMP/bin:$PATH" node dist/cli.js harvest --cache "$cache" "$@")
}

# jval <path/a/b/0/c> <file.json> — extracts a value by slash path
jval() {
    python3 - "$1" "$2" <<'PY'
import sys, json
expr = sys.argv[1]
d = json.load(open(sys.argv[2], encoding="utf-8"))
v = d
for part in expr.split("/"):
    if isinstance(v, list):
        v = v[int(part)]
    else:
        v = v[part]
print(v)
PY
}

tg_calls() { grep -c '^CALL' "$TMP/tg.log" || true; }

# ─── Scenario 1: a fresh cache excludes the second live call ────────────────
printf '== Scenario 1: a fresh cache excludes the second live call ==\n'
TMP="$(mktemp -d)"
export FAKE_TG_LOG="$TMP/tg.log" FAKE_TG_COUNT="$TMP/tg.count" FAKE_TG_MODE="default"
make_fake_tg
CACHE="$TMP/cache"

harvest "$CACHE" --queries "бизнес" --limit 10 --cache-ttl 3600 > "$TMP/run1.json"
harvest "$CACHE" --queries "бизнес" --limit 10 --cache-ttl 3600 > "$TMP/run2.json"

calls=$(tg_calls)
if [ "$calls" -eq 1 ]; then
    ok "fake tg called once (got: $calls)"
else
    fail "fake tg called $calls times (expected 1)"
fi

src2=$(jval "data/source" "$TMP/run2.json")
if [ "$src2" = "cache" ]; then
    ok "second run reports source=cache"
else
    fail "second run source=$src2 (expected cache)"
fi

age=$(jval "data/cacheAgeMs" "$TMP/run2.json")
if [ -n "$age" ] && [ "$age" != "None" ]; then
    ok "cache age in output: ${age}ms"
else
    fail "cacheAgeMs missing from output"
fi

rm -rf "$TMP"

# ─── Scenario 2: refresh bypasses the cache without corrupting it ───────────
printf '== Scenario 2: refresh bypasses the cache without corrupting it ==\n'
TMP="$(mktemp -d)"
export FAKE_TG_LOG="$TMP/tg.log" FAKE_TG_COUNT="$TMP/tg.count" FAKE_TG_MODE="default"
make_fake_tg
CACHE="$TMP/cache"

harvest "$CACHE" --queries "бизнес" --limit 10 > "$TMP/run1.json"
harvest "$CACHE" --queries "бизнес" --limit 10 --refresh > "$TMP/run2.json"
harvest "$CACHE" --queries "бизнес" --limit 10 > "$TMP/run3.json"

calls=$(tg_calls)
if [ "$calls" -eq 2 ]; then
    ok "fake tg called twice (first live + refresh)"
else
    fail "fake tg called $calls times (expected 2)"
fi

src2=$(jval "data/source" "$TMP/run2.json")
if [ "$src2" = "live" ]; then
    ok "--refresh goes live (source=live)"
else
    fail "refresh source=$src2 (expected live)"
fi

txt3=$(jval "data/messages/0/text" "$TMP/run3.json")
if [ "$txt3" = "вторая выдача" ]; then
    ok "a repeat read returns the second output"
else
    fail "read returned: '$txt3' (expected вторая выдача)"
fi

src3=$(jval "data/source" "$TMP/run3.json")
if [ "$src3" = "cache" ]; then
    ok "third read reports source=cache"
else
    fail "third read source=$src3 (expected cache)"
fi

if [ -f "$CACHE/manifest.json" ] && grep -q 'вторая выдача' "$CACHE/global-бизнес.jsonl"; then
    ok "cache file and manifest are valid after refresh"
else
    fail "cache file or manifest corrupted after refresh"
fi

rm -rf "$TMP"

# ─── Scenario 3: the noise profile does not destroy the raw result ──────────
printf '== Scenario 3: the noise profile does not destroy the raw result ==\n'
TMP="$(mktemp -d)"
export FAKE_TG_LOG="$TMP/tg.log" FAKE_TG_COUNT="$TMP/tg.count" FAKE_TG_MODE="scenario3"
make_fake_tg
CACHE="$TMP/cache"

harvest "$CACHE" --queries "вакансии" --limit 10 --profile vacancies-noise > "$TMP/run1.json"
harvest "$CACHE" --queries "вакансии" --limit 10 --profile vacancies-noise > "$TMP/run2.json"

fc=$(jval "data/filteredCount" "$TMP/run1.json")
if [ "$fc" -eq 1 ]; then
    ok "filteredCount=1 (got: $fc)"
else
    fail "filteredCount=$fc (expected 1)"
fi

if python3 - "$TMP/run1.json" <<'PY'
import json, sys
d = json.load(open(sys.argv[1], encoding="utf-8"))["data"]
msgs = d["messages"]
assert len(msgs) == 1, f"expected 1 kept, got {len(msgs)}"
assert msgs[0]["title"] == "Канал Один", f"wrong record: {msgs[0]}"
assert any("вакансии" in c.lower() for c in d.get("filteredChannels", [])), "denylist channel not listed in filteredChannels"
PY
then
    ok "output keeps the normal record, filteredChannels explains the filter"
else
    fail "output does not match the denylist filter"
fi

rawcount=$(wc -l < "$CACHE/global-вакансии.jsonl" | tr -d ' ')
if [ "$rawcount" -eq 2 ]; then
    ok "raw cache keeps both records ($rawcount lines)"
else
    fail "raw cache has $rawcount lines (expected 2)"
fi

calls=$(tg_calls)
fc2=$(jval "data/filteredCount" "$TMP/run2.json")
if [ "$calls" -eq 1 ] && [ "$fc2" -eq 1 ]; then
    ok "second cache read keeps the filter (calls=$calls, filtered=$fc2)"
else
    fail "second read: calls=$calls filtered=$fc2"
fi

rm -rf "$TMP"

# ─── summary ────────────────────────────────────────────────────────────────
printf '\nResults: %d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
