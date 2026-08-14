#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
DB="$TMP/archive.db"
BACKUP="$TMP/archive-before.db"
MANIFEST="$TMP/manifest.json"

python3 - "$DB" <<'PY'
import sqlite3, sys
db = sqlite3.connect(sys.argv[1])
db.executescript('''
CREATE TABLE messages (id INTEGER, chat_id INTEGER, chat_title TEXT, text TEXT, date TEXT);
INSERT INTO messages VALUES (7, 101, 'one', 'fixture alpha', '2026-08-14T00:00:00Z');
INSERT INTO messages VALUES (7, 202, 'two', 'fixture beta', '2026-08-14T00:01:00Z');
INSERT INTO messages VALUES (7, 101, 'one', 'duplicate fixture', '2026-08-14T00:02:00Z');
''')
db.commit(); db.close()
PY

BEFORE_HASH="$(sha256sum "$DB" | awk '{print $1}')"
python3 "$ROOT/tg_storage.py" migrate-identity --db "$DB" --backup "$BACKUP" --manifest "$MANIFEST" >"$TMP/report.json"
python3 - "$DB" "$MANIFEST" "$BACKUP" <<'PY'
import hashlib, json, sqlite3, sys
db_path, manifest_path, backup_path = sys.argv[1:]
m = json.load(open(manifest_path, encoding='utf-8'))
assert m['status'] == 'complete'
assert m['before']['cross_chat_id_collisions'] == 1
assert m['before']['intra_chat_duplicates'] == 1
assert m['backupSha256'] == hashlib.sha256(open(backup_path, 'rb').read()).hexdigest()
db = sqlite3.connect(db_path)
assert db.execute('select count(*) from messages').fetchone()[0] == 2
assert db.execute('select count(*) from messages where id=7').fetchone()[0] == 2
assert db.execute("select count(*) from messages_fts f join messages m on m.rowid=f.rowid where messages_fts match 'alpha'").fetchone()[0] == 1
assert db.execute('select integrity_check from pragma_integrity_check').fetchone()[0] == 'ok'
assert 'primary key (chat_id, id)' in db.execute("select sql from sqlite_master where name='messages'").fetchone()[0].lower()
db.close()
print('PASS: archive identity, collision report, backup hash and FTS integrity')
PY

python3 "$ROOT/tg_storage.py" migrate-identity --db "$DB" --backup "$TMP/archive-before-2.db" --manifest "$TMP/manifest-2.json" >/dev/null
python3 - "$DB" <<'PY'
import sqlite3, sys
db = sqlite3.connect(sys.argv[1])
assert db.execute('select count(*) from messages').fetchone()[0] == 2
assert db.execute('select count(*) from messages_fts').fetchone()[0] == 2
db.close()
print('PASS: second migration is idempotent')
PY

cp "$DB" "$TMP/failure-source.db"
if python3 "$ROOT/tg_storage.py" migrate-identity --db "$DB" --backup "$TMP/failure-backup.db" --manifest "$TMP/failure.json" --fail-after 1 >/dev/null 2>&1; then
  echo 'FAIL: injected migration failure unexpectedly succeeded' >&2
  exit 1
fi
cmp -s "$DB" "$TMP/failure-source.db"
python3 - "$TMP/failure.json" <<'PY'
import json, sys
report = json.load(open(sys.argv[1], encoding='utf-8'))
assert report['status'] == 'failed'
assert report['error']['type'] == 'RuntimeError'
print('PASS: failed transaction leaves source recoverable and typed')
PY
