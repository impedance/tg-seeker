#!/usr/bin/env python3
"""
Telegram Chat Archiver - Incremental message storage
Stores messages in SQLite for efficient querying and analysis
"""

import sqlite3
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

DB_PATH = Path(__file__).parent / "telegram_data.db"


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
            id INTEGER PRIMARY KEY,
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
            UNIQUE(chat_id, id)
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
    
    sql = '''
        SELECT * FROM messages 
        WHERE text LIKE ? 
    '''
    params = [f'%{query}%']
    
    if chat_id:
        sql += ' AND chat_id = ?'
        params.append(chat_id)
    
    sql += ' ORDER BY date DESC LIMIT ?'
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

    cursor.execute('''
        SELECT * FROM messages
        WHERE text LIKE ?
        ORDER BY date DESC
        LIMIT ?
    ''', (f'%{query}%', limit))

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
        sys.exit(1)

    command = sys.argv[1]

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
