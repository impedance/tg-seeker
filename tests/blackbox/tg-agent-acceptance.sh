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
ARCHIVE="$ARCHIVE" DISCOVERY="$DISCOVERY" node - <<'NODE'
const Database = require(process.cwd() + '/tg-discover/node_modules/better-sqlite3');
const archive = new Database(process.env.ARCHIVE);
archive.exec("CREATE TABLE chats (id INTEGER PRIMARY KEY, title TEXT); CREATE TABLE messages (id INTEGER, chat_id INTEGER, chat_title TEXT, text TEXT, date TEXT, PRIMARY KEY(chat_id,id)); INSERT INTO chats VALUES (7, 'Exact'); INSERT INTO messages VALUES (11, 7, 'Exact', 'agent fixture', '2026-08-14T00:00:00Z'); INSERT INTO messages VALUES (11, 8, 'Other', 'agent fixture', '2026-08-14T00:00:00Z');");
archive.close();
const discovery = new Database(process.env.DISCOVERY);
discovery.exec("CREATE TABLE channels (id INTEGER PRIMARY KEY, username TEXT, title TEXT, description TEXT, last_seen_at TEXT); CREATE TABLE messages (chat_id INTEGER, message_id INTEGER, text TEXT, published_at TEXT, PRIMARY KEY(chat_id,message_id)); CREATE VIRTUAL TABLE messages_fts USING fts5(text, content='messages', content_rowid='rowid'); INSERT INTO channels VALUES (9, 'fixture', 'Fixture', 'agent fixture', '2026-08-14T00:00:00Z'); INSERT INTO messages VALUES (9, 12, 'agent fixture discovery', '2026-08-14T00:00:00Z'); INSERT INTO messages_fts(rowid,text) SELECT rowid,text FROM messages;");
discovery.close();
NODE

run_agent() {
  env -u TG_API_ID -u TG_API_HASH -u TG_PHONE \
    TG_DB_PATH="$ARCHIVE" TG_DISCOVER_DB_PATH="$DISCOVERY" TG_CACHE_PATH="$CACHE" \
    "$ROOT/tools/tg-agent.sh" "$@"
}

run_agent agent --format json >/dev/null 2>&1 || true
LOCAL="$TMP/local.json"
run_agent search fixture --format json >"$LOCAL"
CHAT="$TMP/chat.json"
run_agent search fixture --scope archive --chat-id 7 --format json >"$CHAT"
CONSENT="$TMP/consent.json"
run_agent search fixture --mode live --format json >"$CONSENT"

python3 - "$LOCAL" "$CHAT" "$CONSENT" "$ROOT" <<'PY'
import json, sys
local, chat, consent = [json.load(open(p))['data'] for p in sys.argv[1:4]]
assert local['mode'] == 'local' and local['liveCalls'] == 0
assert local['source'] in ('db', 'mixed') and local['coverage'] == 'local-complete'
assert all(r['chatId'] == 7 for r in chat['results'])
assert chat['results'] and chat['liveCalls'] == 0
assert any(e['code'] == 'PERMISSION_DENIED' for e in consent['errors'])
assert consent['liveCalls'] == 0
assert local['paths']['archive'].startswith('/tmp/')
print('PASS: agent envelope, exact-chat scope, default zero-call and consent gate')
PY

HELP="$TMP/help.txt"
"$ROOT/tools/tg-agent.sh" --help >"$HELP"
rg -q -- '--allow-live --refresh' "$HELP"
rg -q -- '--budget N' "$HELP"
echo 'PASS: launcher help exposes explicit live policy and budget'
