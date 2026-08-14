#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
ARCHIVE="$TMP/archive.db"; DISCOVERY="$TMP/discover.db"; CACHE="$TMP/cache"
mkdir -p "$CACHE"
ARCHIVE="$ARCHIVE" DISCOVERY="$DISCOVERY" node - <<'NODE'
const Database = require(process.cwd() + '/tg-discover/node_modules/better-sqlite3');
const a = new Database(process.env.ARCHIVE);
a.exec("CREATE TABLE messages (id INTEGER PRIMARY KEY, chat_id INTEGER, chat_title TEXT, text TEXT, date TEXT); INSERT INTO messages VALUES (1, 1, 'benchmark', 'benchmark query', '2026-08-14T00:00:00Z');"); a.close();
const d = new Database(process.env.DISCOVERY);
d.exec("CREATE TABLE channels (id INTEGER PRIMARY KEY, username TEXT, title TEXT, description TEXT, last_seen_at TEXT); CREATE TABLE messages (chat_id INTEGER, message_id INTEGER, text TEXT, published_at TEXT, PRIMARY KEY(chat_id,message_id)); CREATE VIRTUAL TABLE messages_fts USING fts5(text, content='messages', content_rowid='rowid'); INSERT INTO messages VALUES (2, 2, 'benchmark query', '2026-08-14T00:00:00Z'); INSERT INTO messages_fts(rowid,text) SELECT rowid,text FROM messages;"); d.close();
NODE
start=$(date +%s%N)
OUT=$(env -u TG_API_ID -u TG_API_HASH -u TG_PHONE TG_DB_PATH="$ARCHIVE" TG_DISCOVER_DB_PATH="$DISCOVERY" TG_CACHE_PATH="$CACHE" "$ROOT/tools/tg-agent.sh" benchmark --format json)
end=$(date +%s%N)
python3 - "$OUT" "$((end-start))" <<'PY'
import json, sys
x=json.loads(sys.argv[1])['data']
assert x['liveCalls'] == 0
print('BENCHMARK dataset=2 latency_ns=%s results=%d liveCalls=%d command=tg-agent.sh benchmark --format json' % (sys.argv[2], len(x['results']), x['liveCalls']))
PY
