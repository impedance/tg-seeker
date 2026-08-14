#!/usr/bin/env python3
"""
Telegram Chat Archiver - Incremental message storage
Stores messages in SQLite for efficient querying and analysis
"""

import sqlite3
import json
import sys
import argparse
import hashlib
import os
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

DB_PATH = Path(os.environ.get('TG_DB_PATH', Path(__file__).parent / 'telegram_data.db'))


def database_path(path=None):
    """Resolve an explicit database path without making CWD part of it."""
    return Path(path or os.environ.get('TG_DB_PATH', DB_PATH))


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, 'rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def backup_database(source, target):
    """Create a consistent SQLite backup, returning its hash."""
    source = database_path(source)
    target = Path(target)
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists():
        raise FileExistsError(f'backup already exists: {target}')
    src = sqlite3.connect(source)
    dst = sqlite3.connect(target)
    try:
        src.backup(dst)
    finally:
        dst.close()
        src.close()
    return sha256_file(target)


def _archive_columns(cursor):
    return [row[1] for row in cursor.execute('PRAGMA table_info(messages)')]


def _migration_report(conn):
    cursor = conn.cursor()
    columns = _archive_columns(cursor)
    if not columns:
        raise RuntimeError('messages table is missing')
    rows = cursor.execute('SELECT rowid, * FROM messages ORDER BY rowid').fetchall()
    id_index = columns.index('id') + 1
    chat_index = columns.index('chat_id') + 1
    identities = Counter((row[chat_index], row[id_index]) for row in rows)
    global_ids = Counter(row[id_index] for row in rows)
    cross_chat = sum(1 for message_id, count in global_ids.items() if count > 1 and
                     len({row[chat_index] for row in rows if row[id_index] == message_id}) > 1)
    intra_chat = sum(value - 1 for value in identities.values() if value > 1)
    return {
        'schema': columns,
        'rows': len(rows),
        'unique_identities': len(identities),
        'cross_chat_id_collisions': cross_chat,
        'intra_chat_duplicates': intra_chat,
        'accepted': len(identities),
        'duplicates': intra_chat,
        'rejected': 0,
    }


def migrate_archive_identity(db_path, backup_path, manifest_path, dry_run=False, fail_after=None):
    """Repair archive identity and install an idempotent external-content FTS5 index."""
    db_path = database_path(db_path).resolve()
    backup_path = Path(backup_path).resolve()
    manifest_path = Path(manifest_path).resolve()
    if not db_path.exists():
        raise FileNotFoundError(f'database does not exist: {db_path}')
    backup_hash = backup_database(db_path, backup_path)
    conn = sqlite3.connect(db_path)
    try:
        before = _migration_report(conn)
    finally:
        conn.close()
    manifest = {
        'schemaVersion': 2,
        'operation': 'archive-identity-fts',
        'database': str(db_path),
        'backup': str(backup_path),
        'backupSha256': backup_hash,
        'dryRun': dry_run,
        'before': before,
        'status': 'dry-run' if dry_run else 'planned',
    }
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    if dry_run:
        return manifest

    conn = sqlite3.connect(db_path)
    conn.execute('PRAGMA foreign_keys=ON')
    try:
        conn.execute('BEGIN IMMEDIATE')
        columns = before['schema']
        # This stable superset retains compatibility with the existing scripts.
        target_columns = ['id', 'chat_id', 'chat_title', 'text', 'date', 'sender_id',
                          'sender_name', 'reply_to_msg_id', 'forward_from', 'media_type',
                          'message_type', 'views', 'forwards', 'edit_date', 'thread_id',
                          'created_at', 'media_local_path']
        select_expr = ', '.join(c if c in columns else 'NULL' for c in target_columns)
        conn.execute('''CREATE TABLE messages_v2 (
            id INTEGER NOT NULL, chat_id INTEGER NOT NULL, chat_title TEXT, text TEXT,
            date TEXT NOT NULL, sender_id INTEGER, sender_name TEXT, reply_to_msg_id INTEGER,
            forward_from TEXT, media_type TEXT, message_type TEXT, views INTEGER,
            forwards INTEGER, edit_date TEXT, thread_id INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            media_local_path TEXT, PRIMARY KEY (chat_id, id)
        )''')
        conn.execute(f'''INSERT INTO messages_v2 ({', '.join(target_columns)})
            SELECT {select_expr} FROM messages m WHERE m.rowid IN
            (SELECT MIN(rowid) FROM messages GROUP BY chat_id, id)''')
        if fail_after is not None:
            count = conn.execute('SELECT COUNT(*) FROM messages_v2').fetchone()[0]
            if count >= fail_after:
                raise RuntimeError('INJECTED_WRITE_FAILURE')
        conn.execute('DROP TABLE messages')
        conn.execute('ALTER TABLE messages_v2 RENAME TO messages')
        conn.executescript('''
            CREATE INDEX IF NOT EXISTS idx_messages_date ON messages(date);
            CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id);
            CREATE INDEX IF NOT EXISTS idx_messages_sender ON messages(sender_id);
            CREATE INDEX IF NOT EXISTS idx_messages_text ON messages(text);
            CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id);
            DROP TABLE IF EXISTS messages_fts;
            CREATE VIRTUAL TABLE messages_fts USING fts5(
              text, content='messages', content_rowid='rowid',
              tokenize='unicode61 remove_diacritics 0'
            );
            CREATE TRIGGER messages_ai AFTER INSERT ON messages BEGIN
              INSERT INTO messages_fts(rowid, text) VALUES (new.rowid, COALESCE(new.text, ''));
            END;
            CREATE TRIGGER messages_ad AFTER DELETE ON messages BEGIN
              INSERT INTO messages_fts(messages_fts, rowid, text) VALUES ('delete', old.rowid, COALESCE(old.text, ''));
            END;
            CREATE TRIGGER messages_au AFTER UPDATE ON messages BEGIN
              INSERT INTO messages_fts(messages_fts, rowid, text) VALUES ('delete', old.rowid, COALESCE(old.text, ''));
              INSERT INTO messages_fts(rowid, text) VALUES (new.rowid, COALESCE(new.text, ''));
            END;
            INSERT INTO messages_fts(messages_fts) VALUES ('rebuild');
        ''')
        integrity = conn.execute("SELECT integrity_check FROM pragma_integrity_check").fetchone()[0]
        fts_integrity = conn.execute("INSERT INTO messages_fts(messages_fts) VALUES('integrity-check')").fetchone()
        if integrity != 'ok':
            raise RuntimeError(f'DB_INTEGRITY:{integrity}')
        conn.commit()
        after = _migration_report(conn)
        manifest.update({'status': 'complete', 'after': after, 'integrity': integrity,
                         'ftsIntegrity': 'ok' if fts_integrity is None else str(fts_integrity)})
    except Exception as error:
        conn.rollback()
        manifest.update({'status': 'failed', 'error': {'type': type(error).__name__, 'message': str(error)}})
        manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        raise
    finally:
        conn.close()
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    return manifest


def clean_surrogates(text):
    """Remove lone surrogate characters, keep valid surrogate pairs"""
    if not isinstance(text, str):
        return text
    result = []
    i = 0
    while i < len(text):
        cp = ord(text[i])
        if 0xD800 <= cp <= 0xDBFF:
            if i + 1 < len(text) and 0xDC00 <= ord(text[i + 1]) <= 0xDFFF:
                result.append(text[i])
                result.append(text[i + 1])
                i += 1
        elif 0xDC00 <= cp <= 0xDFFF:
            pass
        else:
            result.append(text[i])
        i += 1
    return ''.join(result)


def init_database():
    """Initialize SQLite database with required tables"""
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()

    # Messages table
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS messages (
            id INTEGER NOT NULL,
            chat_id INTEGER NOT NULL,
            chat_title TEXT,
            text TEXT,
            date TEXT NOT NULL,
            sender_id INTEGER,
            sender_name TEXT,
            reply_to_msg_id INTEGER,
            forward_from TEXT,
            media_type TEXT,
            message_type TEXT,
            views INTEGER,
            forwards INTEGER,
            edit_date TEXT,
            thread_id INTEGER,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            media_local_path TEXT,
            PRIMARY KEY(chat_id, id)
        )
    ''')
    
    # Users table for caching user info
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY,
            username TEXT,
            first_name TEXT,
            last_name TEXT,
            phone TEXT,
            bio TEXT,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        )
    ''')
    
    # Chats table for metadata
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS chats (
            id INTEGER PRIMARY KEY,
            title TEXT,
            type TEXT,
            username TEXT,
            last_synced_msg_id INTEGER,
            last_synced_at TEXT,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        )
    ''')

    # Per-topic sync state tracking
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS sync_topics (
            chat_id INTEGER NOT NULL,
            thread_id INTEGER NOT NULL,
            title TEXT,
            last_synced_msg_id INTEGER,
            last_synced_at TEXT,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (chat_id, thread_id)
        )
    ''')

    # Create indexes for fast querying
    cursor.execute('CREATE INDEX IF NOT EXISTS idx_messages_date ON messages(date)')
    cursor.execute('CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id)')
    cursor.execute('CREATE INDEX IF NOT EXISTS idx_messages_sender ON messages(sender_id)')
    cursor.execute('CREATE INDEX IF NOT EXISTS idx_messages_text ON messages(text)')
    cursor.execute('CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id)')

    cursor.executescript('''
        CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
          text, content='messages', content_rowid='rowid',
          tokenize='unicode61 remove_diacritics 0'
        );
        CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
          INSERT INTO messages_fts(rowid, text) VALUES (new.rowid, COALESCE(new.text, ''));
        END;
        CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
          INSERT INTO messages_fts(messages_fts, rowid, text) VALUES ('delete', old.rowid, COALESCE(old.text, ''));
        END;
        CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE ON messages BEGIN
          INSERT INTO messages_fts(messages_fts, rowid, text) VALUES ('delete', old.rowid, COALESCE(old.text, ''));
          INSERT INTO messages_fts(rowid, text) VALUES (new.rowid, COALESCE(new.text, ''));
        END;
        INSERT INTO messages_fts(messages_fts) VALUES ('rebuild');
    ''')
    
    conn.commit()
    conn.close()
    print(f"✓ Database initialized at {DB_PATH}")


def import_jsonl(jsonl_path, chat_id=None, chat_title=None, thread_id=None):
    """Import messages from JSONL file. Backfills thread_id for existing rows. Returns (imported, skipped)"""
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()

    imported = 0
    skipped = 0
    backfill_ids = []

    with open(jsonl_path, 'r', encoding='utf-8') as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith('[') or line.startswith(']'):
                continue

            try:
                try:
                    msg = json.loads(line)
                except json.JSONDecodeError:
                    msg = json.loads(line.encode('utf-8', 'surrogatepass').decode('utf-8'))

                if not isinstance(msg, dict) or 'id' not in msg:
                    continue

                cid = chat_id or msg.get('chatId') or msg.get('chat_id')
                if not cid:
                    continue

                tid = thread_id or msg.get('threadId') or msg.get('thread_id')

                text = clean_surrogates(msg.get('text'))
                sender_name = clean_surrogates(msg.get('senderName') or msg.get('sender_name'))

                cursor.execute('''
                    INSERT OR IGNORE INTO messages
                    (id, chat_id, chat_title, text, date, sender_id, sender_name,
                     reply_to_msg_id, forward_from, media_type, message_type,
                     views, forwards, edit_date, thread_id)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ''', (
                    msg.get('id'),
                    cid,
                    chat_title or msg.get('chatTitle') or msg.get('chat_title'),
                    text,
                    msg.get('date'),
                    msg.get('senderId') or msg.get('sender_id'),
                    sender_name,
                    msg.get('replyToMsgId') or msg.get('reply_to_msg_id'),
                    json.dumps(msg.get('forwardFrom')) if msg.get('forwardFrom') else None,
                    msg.get('mediaType') or msg.get('media_type'),
                    msg.get('type') or msg.get('message_type'),
                    msg.get('views'),
                    msg.get('forwards'),
                    msg.get('editDate') or msg.get('edit_date'),
                    tid
                ))

                if cursor.rowcount > 0:
                    imported += 1
                else:
                    skipped += 1
                    if tid:
                        backfill_ids.append(msg.get('id'))

            except json.JSONDecodeError:
                continue
            except Exception as e:
                print(f"Error processing line: {e}")
                continue

    backfill_count = 0
    if backfill_ids and thread_id:
        placeholders = ",".join("?" * len(backfill_ids))
        cursor.execute(
            f"UPDATE messages SET thread_id = ? WHERE chat_id = ? AND thread_id IS NULL AND id IN ({placeholders})",
            (thread_id, cid, *backfill_ids),
        )
        backfill_count = cursor.rowcount

    conn.commit()
    conn.close()

    parts = ["Imported: {}".format(imported), "Skipped: {}".format(skipped)]
    if backfill_count:
        parts.append("Backfilled: {}".format(backfill_count))
    print("  " + ", ".join(parts))
    return imported, skipped


def get_topic_latest(chat_id, thread_id):
    """Get the latest message ID stored for a specific topic"""
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()
    cursor.execute(
        "SELECT MAX(id) FROM messages WHERE chat_id = ? AND thread_id = ?",
        (chat_id, thread_id),
    )
    result = cursor.fetchone()
    conn.close()
    return result[0] if result and result[0] else 0


def update_sync_state(chat_id, thread_id, last_msg_id, title=None):
    """Record sync progress for a topic"""
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    cursor.execute(
        """
        INSERT INTO sync_topics (chat_id, thread_id, title, last_synced_msg_id, last_synced_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(chat_id, thread_id) DO UPDATE SET
            last_synced_msg_id = excluded.last_synced_msg_id,
            last_synced_at = excluded.last_synced_at,
            updated_at = excluded.updated_at
        """,
        (chat_id, thread_id, title, last_msg_id, now, now),
    )
    conn.commit()
    conn.close()


def get_sync_state(chat_id):
    """Get sync state for all topics of a chat"""
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()
    cursor.execute(
        "SELECT thread_id, title, last_synced_msg_id, last_synced_at FROM sync_topics WHERE chat_id = ?",
        (chat_id,),
    )
    rows = cursor.fetchall()
    conn.close()
    return rows


def message_exists(chat_id, msg_ids):
    """Check which message IDs already exist in DB. Returns set of existing IDs."""
    if not msg_ids:
        return set()
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()
    placeholders = ",".join("?" * len(msg_ids))
    cursor.execute(
        f"SELECT id FROM messages WHERE chat_id = ? AND id IN ({placeholders})",
        (chat_id, *msg_ids),
    )
    existing = {row[0] for row in cursor.fetchall()}
    conn.close()
    return existing


def search_messages(query, chat_id=None, limit=50):
    """Search messages by text content"""
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()
    try:
        safe = query.replace('"', '""')
        sql = '''SELECT m.* FROM messages_fts f JOIN messages m ON m.rowid=f.rowid
                 WHERE messages_fts MATCH ?'''
        params = [f'"{safe}"']
        if chat_id is not None:
            sql += ' AND m.chat_id = ?'
            params.append(chat_id)
        sql += ' ORDER BY m.date DESC, m.chat_id ASC, m.id ASC LIMIT ?'
        params.append(limit)
        cursor.execute(sql, params)
        rows = cursor.fetchall()
    except sqlite3.Error:
        sql = 'SELECT * FROM messages WHERE text LIKE ? COLLATE NOCASE'
        params = [f'%{query}%']
        if chat_id is not None:
            sql += ' AND chat_id = ?'
            params.append(chat_id)
        sql += ' ORDER BY date DESC, chat_id ASC, id ASC LIMIT ?'
        params.append(limit)
        cursor.execute(sql, params)
        rows = cursor.fetchall()
    
    conn.close()
    
    return [dict(row) for row in rows]


def search_all_messages(query, limit=50):
    """Search messages across all chats"""
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()

    try:
        safe = query.replace('"', '""')
        cursor.execute('''SELECT m.* FROM messages_fts f JOIN messages m ON m.rowid=f.rowid
                          WHERE messages_fts MATCH ? ORDER BY m.date DESC, m.chat_id ASC, m.id ASC LIMIT ?''',
                       (f'"{safe}"', limit))
    except sqlite3.Error:
        cursor.execute('''SELECT * FROM messages WHERE text LIKE ? COLLATE NOCASE
                          ORDER BY date DESC, chat_id ASC, id ASC LIMIT ?''', (f'%{query}%', limit))
    rows = [dict(row) for row in cursor.fetchall()]
    conn.close()
    return rows


def get_chat_stats(chat_id=None):
    """Get statistics about stored messages"""
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()
    
    if chat_id:
        cursor.execute('''
            SELECT 
                COUNT(*) as total_messages,
                MIN(date) as earliest_message,
                MAX(date) as latest_message,
                COUNT(DISTINCT sender_id) as unique_senders
            FROM messages 
            WHERE chat_id = ?
        ''', (chat_id,))
    else:
        cursor.execute('''
            SELECT 
                COUNT(*) as total_messages,
                MIN(date) as earliest_message,
                MAX(date) as latest_message,
                COUNT(DISTINCT sender_id) as unique_senders,
                COUNT(DISTINCT chat_id) as unique_chats
            FROM messages
        ''')
    
    stats = cursor.fetchone()
    conn.close()
    
    return stats


def mark_media_downloaded(chat_id, msg_id, local_path):
    """Mark a message's media as downloaded to a local path"""
    conn = sqlite3.connect(DB_PATH)
    conn.execute(
        "UPDATE messages SET media_local_path = ? WHERE chat_id = ? AND id = ?",
        (local_path, chat_id, msg_id),
    )
    updated = conn.total_changes
    conn.commit()
    conn.close()
    return updated > 0


def get_undownloaded_media(chat_id=None):
    """Get messages with media that haven't been downloaded yet"""
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()
    sql = """SELECT id, date, media_type, thread_id, text
             FROM messages
             WHERE media_type IS NOT NULL AND media_type != ''
             AND media_local_path IS NULL"""
    params = []
    if chat_id:
        sql += " AND chat_id = ?"
        params.append(chat_id)
    sql += " ORDER BY date DESC"
    cursor.execute(sql, params)
    rows = [dict(r) for r in cursor.fetchall()]
    conn.close()
    return rows


def get_latest_message_id(chat_id):
    """Get the latest message ID for a chat (for incremental sync)"""
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()
    
    cursor.execute('''
        SELECT MAX(id) FROM messages WHERE chat_id = ?
    ''', (chat_id,))
    
    result = cursor.fetchone()
    conn.close()
    
    return result[0] if result and result[0] else 0


def export_to_jsonl(chat_id=None, output_path=None):
    """Export messages back to JSONL format"""
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()

    if chat_id:
        cursor.execute('SELECT * FROM messages WHERE chat_id = ? ORDER BY date', (chat_id,))
    else:
        cursor.execute('SELECT * FROM messages ORDER BY date')

    output_path = output_path or f"export_{datetime.now().strftime('%Y%m%d_%H%M%S')}.jsonl"

    with open(output_path, 'w', encoding='utf-8') as f:
        for row in cursor.fetchall():
            msg = {
                'id': row[0],
                'chat_id': row[1],
                'chat_title': row[2],
                'text': row[3],
                'date': row[4],
                'sender_id': row[5],
                'sender_name': row[6],
                'reply_to_msg_id': row[7],
                'forward_from': json.loads(row[8]) if row[8] else None,
                'media_type': row[9],
                'message_type': row[10],
                'views': row[11],
                'forwards': row[12],
                'edit_date': row[13],
                'thread_id': row[14]
            }
            f.write(json.dumps(msg, ensure_ascii=False) + '\n')

    conn.close()
    print(f"✓ Exported to {output_path}")


def main():
    if len(sys.argv) < 2:
        print("Usage:")
        print("  python3 tg_storage.py init                          - Initialize database")
        print("  python3 tg_storage.py import <file.jsonl>           - Import JSONL file")
        print("    [chat_id] [chat_title] [thread_id]")
        print("  python3 tg_storage.py search <query>                - Search messages")
        print("  python3 tg_storage.py search_all <query>            - Search across all chats")
        print("  python3 tg_storage.py stats [chat_id]               - Show statistics")
        print("  python3 tg_storage.py export [chat_id]              - Export to JSONL")
        print("  python3 tg_storage.py latest <chat_id>              - Get latest message ID")
        print("  python3 tg_storage.py topic-latest <chat_id> <thread> - Latest ID per topic")
        print("  python3 tg_storage.py sync-state <chat_id>          - Show sync progress")
        print("  python3 tg_storage.py update-sync <chat_id> <thread> <title> <max_id>")
        print("  python3 tg_storage.py mark-downloaded <chat_id> <msg_id> <local_path>")
        print("  python3 tg_storage.py undownloaded [chat_id]  - list undownloaded media")
        print("  python3 tg_storage.py migrate-identity --db DB --backup FILE --manifest FILE [--dry-run]")
        sys.exit(1)

    command = sys.argv[1]

    if command in ('migrate-identity', 'archive-migrate'):
        parser = argparse.ArgumentParser(prog=f'python3 tg_storage.py {command}')
        parser.add_argument('--db', required=True)
        parser.add_argument('--backup', required=True)
        parser.add_argument('--manifest', required=True)
        parser.add_argument('--dry-run', action='store_true')
        parser.add_argument('--fail-after', type=int, default=None)
        args = parser.parse_args(sys.argv[2:])
        try:
            report = migrate_archive_identity(args.db, args.backup, args.manifest,
                                              args.dry_run, args.fail_after)
            print(json.dumps(report, ensure_ascii=False, indent=2))
        except Exception as error:
            print(json.dumps({'status': 'failed', 'error': {
                'type': type(error).__name__, 'message': str(error)}}, ensure_ascii=False), file=sys.stderr)
            sys.exit(2)
        return

    if command == 'init':
        init_database()

    elif command == 'import':
        if len(sys.argv) < 3:
            print("Usage: python3 tg_storage.py import <file.jsonl> [chat_id] [chat_title] [thread_id]")
            sys.exit(1)

        jsonl_path = sys.argv[2]
        chat_id = int(sys.argv[3]) if len(sys.argv) > 3 else None
        chat_title = sys.argv[4] if len(sys.argv) > 4 else None
        thread_id = int(sys.argv[5]) if len(sys.argv) > 5 else None

        import_jsonl(jsonl_path, chat_id, chat_title, thread_id)

    elif command == 'search':
        if len(sys.argv) < 3:
            print("Usage: python3 tg_storage.py search <query> [chat_id] [limit]")
            sys.exit(1)

        query = sys.argv[2]
        chat_id = int(sys.argv[3]) if len(sys.argv) > 3 else None
        limit = int(sys.argv[4]) if len(sys.argv) > 4 else 50

        results = search_messages(query, chat_id, limit)
        print(f"\nFound {len(results)} messages:\n")
        for msg in results:
            print(f"[{msg['date']}] {msg.get('sender_name', 'Unknown')}:")
            print(f"  {msg['text'][:200]}{'...' if len(msg['text'] or '') > 200 else ''}")
            print()

    elif command == 'search_all':
        if len(sys.argv) < 3:
            print("Usage: python3 tg_storage.py search_all <query> [limit]")
            sys.exit(1)

        query = sys.argv[2]
        limit = int(sys.argv[3]) if len(sys.argv) > 3 else 50

        results = search_all_messages(query, limit)
        print(f"\nFound {len(results)} messages across all chats:\n")
        for msg in results:
            print(f"[{msg['date']}] {msg.get('chat_title', '??')} / {msg.get('sender_name', 'Unknown')}:")
            print(f"  {msg['text'][:200]}{'...' if len(msg['text'] or '') > 200 else ''}")
            print()

    elif command == 'stats':
        chat_id = int(sys.argv[2]) if len(sys.argv) > 2 else None
        stats = get_chat_stats(chat_id)

        if chat_id:
            print(f"\nStatistics for chat {chat_id}:")
        else:
            print("\nOverall statistics:")

        print(f"  Total messages: {stats[0]}")
        print(f"  Earliest: {stats[1]}")
        print(f"  Latest: {stats[2]}")
        print(f"  Unique senders: {stats[3]}")
        if len(stats) > 4:
            print(f"  Unique chats: {stats[4]}")

        # Per-topic breakdown
        if chat_id:
            conn = sqlite3.connect(DB_PATH)
            cursor = conn.cursor()
            cursor.execute("""
                SELECT COALESCE(thread_id, 0), COUNT(*) as cnt, MIN(date), MAX(date)
                FROM messages WHERE chat_id = ?
                GROUP BY COALESCE(thread_id, 0)
                ORDER BY cnt DESC
            """, (chat_id,))
            rows = cursor.fetchall()
            conn.close()
            if rows:
                print(f"\n  Per-topic breakdown:")
                for row in rows:
                    synced = any(
                        s[0] == row[0] and s[2] is not None
                        for s in get_sync_state(chat_id)
                    )
                    marker = "✓" if synced else " "
                    print(f"    [{marker}] topic {row[0]}: {row[1]} msgs, {row[2]} → {row[3]}")

    elif command == 'export':
        chat_id = int(sys.argv[2]) if len(sys.argv) > 2 else None
        output_path = sys.argv[3] if len(sys.argv) > 3 else None
        export_to_jsonl(chat_id, output_path)

    elif command == 'latest':
        if len(sys.argv) < 3:
            print("Usage: python3 tg_storage.py latest <chat_id>")
            sys.exit(1)

        chat_id = int(sys.argv[2])
        latest = get_latest_message_id(chat_id)
        print(f"Latest message ID for chat {chat_id}: {latest}")

    elif command == 'topic-latest':
        if len(sys.argv) < 4:
            print("Usage: python3 tg_storage.py topic-latest <chat_id> <thread_id>")
            sys.exit(1)
        chat_id = int(sys.argv[2])
        thread_id = int(sys.argv[3])
        latest = get_topic_latest(chat_id, thread_id)
        print(latest)

    elif command == 'sync-state':
        chat_id = int(sys.argv[2]) if len(sys.argv) > 2 else None
        if not chat_id:
            print("Usage: python3 tg_storage.py sync-state <chat_id>")
            sys.exit(1)
        rows = get_sync_state(chat_id)
        if rows:
            print(f"\nSync state for chat {chat_id}:")
            for row in rows:
                print(f"  topic {row[0]}: {row[1] or 'unnamed'} → last id {row[2]} at {row[3]}")
        else:
            print(f"No sync state for chat {chat_id}")

    elif command == 'update-sync':
        if len(sys.argv) < 5:
            print("Usage: python3 tg_storage.py update-sync <chat_id> <thread_id> <title> <max_msg_id>")
            sys.exit(1)
        chat_id = int(sys.argv[2])
        thread_id = int(sys.argv[3])
        title = sys.argv[4]
        max_msg_id = int(sys.argv[5])
        update_sync_state(chat_id, thread_id, max_msg_id, title)
        print(f"✓ Updated sync state: chat={chat_id} topic={thread_id} ({title}) → {max_msg_id}")

    elif command == 'mark-downloaded':
        if len(sys.argv) < 4:
            print("Usage: python3 tg_storage.py mark-downloaded <chat_id> <msg_id> <local_path>")
            sys.exit(1)
        chat_id = int(sys.argv[2])
        msg_id = int(sys.argv[3])
        local_path = sys.argv[4]
        if mark_media_downloaded(chat_id, msg_id, local_path):
            print(f"✓ Marked msg {msg_id} as downloaded → {local_path}")
        else:
            print(f"✗ Message {msg_id} not found")

    elif command == 'undownloaded':
        chat_id = int(sys.argv[2]) if len(sys.argv) > 2 else None
        rows = get_undownloaded_media(chat_id)
        if rows:
            print(f"\nUndownloaded media: {len(rows)} messages\n")
            for r in rows:
                ts = (r['date'] or '')[:10]
                text = (r['text'] or '')[:80]
                print(f"  [{ts}] msg={r['id']} ({r['media_type']}) topic={r['thread_id']}  {text}")
        else:
            print("All media downloaded!")

    else:
        print(f"Unknown command: {command}")
        sys.exit(1)


if __name__ == '__main__':
    main()
