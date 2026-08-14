#!/usr/bin/env bash
# Blackbox evaluator for Phase 03: cardinality-safe enrichment.
#
# Three Gherkin scenarios + one db-index honesty check, no Telegram network:
#   1. partial enrichment failure keeps all original channels  -> partial 3/2/1
#   2. a zero subscriber count survives enrichment             -> subscriberCount: 0
#   3. full enrichment failure degrades honestly               -> unavailable, ids kept
#   4. db index does not enrich but reports enrichmentStatus=unavailable
#
# Hermetic seams (env-driven, active only when the evaluator sets them):
#   - TELEGRAM_API_URL -> local fake TDLib HTTP server (scripted by FAKE_CONFIG)
#   - fake `tg` in PATH -> counts fallback calls (must stay zero for discover)
#
# Usage: bash tests/blackbox/tg-discover-enrichment.sh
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

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# ─── fake `tg`: logs every invocation (asserted to stay silent for discover) ──
mkdir -p "$TMP/bin"
cat > "$TMP/bin/tg" <<'FAKE_TG'
#!/usr/bin/env bash
set -u
echo "CALL $*" >> "${FAKE_TG_LOG:?}"
if [ "${FAKE_TG_MODE:-default}" = "index" ]; then
  printf '%s\n' '{"ok":true,"data":{"chats":[{"id":"400","title":"Канал Индекс А","username":"idx_a","membersCount":25},{"id":"401","title":"Канал Индекс Б","username":"idx_b","membersCount":0}]}}'
  exit 0
fi
printf '%s\n' '{"ok":true,"data":{"chats":[]}}'
FAKE_TG
chmod +x "$TMP/bin/tg"

export FAKE_TG_LOG="$TMP/tg.log"
touch "$FAKE_TG_LOG"

# ─── fake TDLib HTTP server (re-reads FAKE_CONFIG per request) ──────────────
cat > "$TMP/fake-tdlib.mjs" <<'FAKE_TDLIB'
#!/usr/bin/env node
// Hermetic fake TDLib REST server for the enrichment evaluator.
// Behavior is driven by FAKE_CONFIG (JSON), re-read on every request.
import http from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';

const port = Number(process.env.FAKE_PORT ?? 0);
const portFile = process.env.FAKE_PORT_FILE ?? '';
const configFile = process.env.FAKE_CONFIG ?? '';

function loadConfig() {
  try {
    return JSON.parse(readFileSync(configFile, 'utf-8'));
  } catch {
    return { chat_ids: [], chats: {}, fail: [], history: {} };
  }
}

function json(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        resolve({});
      }
    });
  });
}

const srv = http.createServer(async (req, res) => {
  const url = req.url ?? '/';
  const method = url.replace('/api/', '');
  if (method === 'health') {
    json(res, 200, { status: 'ready' });
    return;
  }
  const body = await readBody(req);
  const cfg = loadConfig();
  switch (method) {
    case 'searchPublicChats':
      json(res, 200, {
        chat_ids: cfg.chat_ids ?? [],
        total_count: (cfg.chat_ids ?? []).length,
      });
      break;
    case 'getChat': {
      const id = Number(body.chat_id ?? 0);
      const chat = cfg.chats ? cfg.chats[String(id)] : undefined;
      if (!chat || (cfg.fail ?? []).includes(id)) {
        json(res, 500, { error: 'fake: chat unavailable' });
        break;
      }
      json(res, 200, chat);
      break;
    }
    case 'getChatHistory': {
      const id = Number(body.chat_id ?? 0);
      const messages = (cfg.history ?? {})[String(id)] ?? [];
      json(res, 200, { messages });
      break;
    }
    default:
      json(res, 404, { error: `unknown method: ${method}` });
  }
});

srv.listen(port, () => {
  const addr = srv.address();
  const bound = typeof addr === 'object' && addr ? addr.port : port;
  if (portFile) writeFileSync(portFile, String(bound));
  console.error(`[fake-tdlib] listening on ${String(bound)}`);
});
FAKE_TDLIB

FAKE_PORT=0 FAKE_PORT_FILE="$TMP/fake.port" FAKE_CONFIG="$TMP/fake-config.json" \
  node "$TMP/fake-tdlib.mjs" &
FAKE_PID=$!
trap 'kill "$FAKE_PID" 2>/dev/null || true; rm -rf "$TMP"' EXIT

for _ in $(seq 1 50); do
  [ -s "$TMP/fake.port" ] && break
  sleep 0.1
done
[ -s "$TMP/fake.port" ] || { echo "FAKE TDLIB SERVER FAILED TO BIND"; exit 1; }

export TELEGRAM_API_URL="http://localhost:$(cat "$TMP/fake.port")"

# ─── helpers ────────────────────────────────────────────────────────────────
set_config() { printf '%s' "$1" > "$TMP/fake-config.json"; }

# discover <workdir> <args...> — run discover from a fresh dir (temp discover.db)
discover() {
  local work="$1"
  shift
  mkdir -p "$work"
  (cd "$work" && PATH="$TMP/bin:$PATH" node "$CLI_DIR/dist/cli.js" discover "$@")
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

# assert_identities <file> <expected ids comma-sep> <status> <a> <s> <f>
assert_identities() {
  local file="$1" expected="$2" status="$3" a="$4" s="$5" f="$6"
  python3 - "$file" "$expected" "$status" "$a" "$s" "$f" <<'PY'
import json, sys
d = json.load(open(sys.argv[1], encoding="utf-8"))["data"]
expected = sorted(int(x) for x in sys.argv[2].split(","))
ids = [r["id"] for r in d["results"]]
actual = sorted(ids)
assert actual == expected, f"ids mismatch: {actual} != {expected}"
assert len(ids) == len(set(ids)), f"duplicates in ids: {ids}"
assert d["enrichmentStatus"] == sys.argv[3], f"status {d['enrichmentStatus']} != {sys.argv[3]}"
assert d["attempted"] == int(sys.argv[4]), f"attempted {d['attempted']} != {sys.argv[4]}"
assert d["succeeded"] == int(sys.argv[5]), f"succeeded {d['succeeded']} != {sys.argv[5]}"
assert d["failed"] == int(sys.argv[6]), f"failed {d['failed']} != {sys.argv[6]}"
PY
}

# ─── Scenario 1: partial failure keeps every channel ────────────────────────
printf '== Scenario 1: partial failure keeps every channel ==\n'
set_config '{"chat_ids":[100,101,102],"chats":{"100":{"id":100,"username":"ch_a","title":"Канал А","description":"описание","member_count":1500,"is_verified":false},"102":{"id":102,"username":"ch_c","title":"Канал C","description":"","member_count":0,"is_verified":false}},"fail":[101],"history":{}}'
discover "$TMP/s1" "ремонт" --format json > "$TMP/s1.json"

if assert_identities "$TMP/s1.json" "100,101,102" "partial" 3 2 1 2>/dev/null; then
    ok "ids = A,B,C (100,101,102) each once; partial attempted=3 succeeded=2 failed=1"
else
    fail "cardinality broken: $(cat "$TMP/s1.json")"
fi

calls=$(tg_calls)
if [ "$calls" -eq 0 ]; then
    ok "fallback tg was not called (calls=$calls)"
else
    fail "fallback tg called $calls times (expected 0)"
fi

# ─── Scenario 2: a zero subscriber count survives ───────────────────────────
printf '== Scenario 2: a zero subscriber count survives ==\n'
set_config '{"chat_ids":[200],"chats":{"200":{"id":200,"username":"ch_zero","title":"Канал Ноль","description":"","member_count":0,"is_verified":false}},"fail":[],"history":{}}'
discover "$TMP/s2" "ноль" --format json > "$TMP/s2.json"

if python3 - "$TMP/s2.json" <<'PY'
import json, sys
d = json.load(open(sys.argv[1], encoding="utf-8"))["data"]
assert len(d["results"]) == 1, f"expected 1 channel, got {len(d['results'])}"
sc = d["results"][0]["subscriberCount"]
assert sc == 0, f"subscriberCount={sc!r} (expected 0, not null)"
PY
then
    ok "subscriberCount = 0, not null"
else
    fail "subscriberCount replaced or lost: $(cat "$TMP/s2.json")"
fi

# ─── Scenario 3: full failure keeps the original output ─────────────────────
printf '== Scenario 3: full failure keeps the original output ==\n'
set_config '{"chat_ids":[300,301,302],"chats":{},"fail":[300,301,302],"history":{}}'
discover "$TMP/s3" "поиск" --format json > "$TMP/s3.json"

if assert_identities "$TMP/s3.json" "300,301,302" "unavailable" 3 0 3 2>/dev/null; then
    ok "ids = 300,301,302 kept; enrichmentStatus=unavailable, 3/0/3"
else
    fail "full failure lost channels: $(cat "$TMP/s3.json")"
fi

# ─── Scenario 4: db index honestly reports unavailable ──────────────────────
printf '== Scenario 4: db index honestly reports unavailable ==\n'
mkdir -p "$TMP/dbindex"
(
  cd "$TMP/dbindex"
  PATH="$TMP/bin:$PATH" FAKE_TG_MODE=index node "$CLI_DIR/dist/cli.js" db index "бизнес"
) > "$TMP/dbindex.json"

total=$(jval "data/channelsTotal" "$TMP/dbindex.json")
status=$(jval "data/enrichmentStatus" "$TMP/dbindex.json")
if [ "$total" -eq 2 ] && [ "$status" = "unavailable" ]; then
    ok "db index: channelsTotal=$total, enrichmentStatus=$status"
else
    fail "db index: channelsTotal=$total enrichmentStatus=$status (expected 2 and unavailable)"
fi

# ─── summary ────────────────────────────────────────────────────────────────
printf '\nResults: %d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
