#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
ARCHIVE="$TMP/archive.db"
DISCOVERY="$TMP/discover.db"
CACHE="$TMP/cache"
mkdir -p "$CACHE"

(cd "$ROOT/tg-discover" && npm run build >/dev/null)
(
cd "$ROOT/tg-discover"
ARCHIVE="$ARCHIVE" DISCOVERY="$DISCOVERY" node - <<'NODE'
const Database = require(process.cwd() + '/node_modules/better-sqlite3');
const archive = new Database(process.env.ARCHIVE);
archive.exec("CREATE TABLE messages (id INTEGER PRIMARY KEY, chat_id INTEGER, chat_title TEXT, text TEXT, date TEXT); CREATE TABLE chats (id INTEGER PRIMARY KEY, title TEXT); INSERT INTO chats VALUES (7, 'Archive chat'); INSERT INTO messages VALUES (11, 7, 'Archive chat', 'local бизнес archive', '2026-08-14T00:00:00Z');");
archive.close();
const discovery = new Database(process.env.DISCOVERY);
discovery.exec("CREATE TABLE channels (id INTEGER PRIMARY KEY, username TEXT, title TEXT, description TEXT, last_seen_at TEXT); CREATE TABLE messages (chat_id INTEGER, message_id INTEGER, text TEXT, published_at TEXT, PRIMARY KEY(chat_id,message_id)); CREATE VIRTUAL TABLE messages_fts USING fts5(text, content='messages', content_rowid='rowid'); INSERT INTO channels VALUES (8, 'disc', 'Discovery', '', '2026-08-14T00:00:00Z'); INSERT INTO messages VALUES (8, 12, 'local бизнес discovery', '2026-08-13T00:00:00Z'); INSERT INTO messages_fts(rowid,text) SELECT rowid,text FROM messages;");
discovery.close();
NODE
)

run() {
  (cd "$1" && env -u TG_API_ID -u TG_API_HASH -u TG_PHONE TG_DB_PATH="$ARCHIVE" TG_DISCOVER_DB_PATH="$DISCOVERY" TG_CACHE_PATH="$CACHE" "$ROOT/tools/tg-agent.sh" бизнес --format json)
}

OUT1="$TMP/root.json"; run "$ROOT" >"$OUT1"
OUT2="$TMP/discover.json"; run "$ROOT/tg-discover" >"$OUT2"
OUT3="$TMP/tmp.json"; run "$TMP" >"$OUT3"
python3 - "$OUT1" "$OUT2" "$OUT3" <<'PY'
import json, sys
items = [json.load(open(p)) for p in sys.argv[1:]]
assert all(x['data']['mode'] == 'local' and x['data']['liveCalls'] == 0 for x in items)
assert all(x['data']['paths'] == items[0]['data']['paths'] for x in items)
assert len(items[0]['data']['results']) == 2
assert len({(r['kind'], r['chatId'], r['messageId']) for r in items[0]['data']['results']}) == 2
print('PASS: local facade is CWD-independent, federated and zero-call')
PY

OUT="$TMP/empty.json"
(cd "$TMP" && env -u TG_API_ID -u TG_API_HASH -u TG_PHONE TG_DB_PATH="$TMP/missing-a.db" TG_DISCOVER_DB_PATH="$TMP/missing-d.db" TG_CACHE_PATH="$TMP/missing-cache" "$ROOT/tools/tg-agent.sh" missing --format json >"$OUT")
python3 - "$OUT" <<'PY'
import json, sys
x=json.load(open(sys.argv[1]))['data']
assert x['results'] == [] and x['liveCalls'] == 0 and x['errors']
print('PASS: empty/unavailable local response remains typed and zero-call')
PY
