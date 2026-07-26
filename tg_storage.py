#!/usr/bin/env python3
"""
Telegram Chat Archiver - Incremental message storage
Stores messages in SQLite for efficient querying and analysis
"""

import sqlite3
import json
import sys
from datetime import datetime
from pathlib import Path

DB_PATH = Path(__file__).parent / "telegram_data.db"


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
    
    # Create indexes for fast querying
    cursor.execute('CREATE INDEX IF NOT EXISTS idx_messages_date ON messages(date)')
    cursor.execute('CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id)')
    cursor.execute('CREATE INDEX IF NOT EXISTS idx_messages_sender ON messages(sender_id)')
    cursor.execute('CREATE INDEX IF NOT EXISTS idx_messages_text ON messages(text)')
    
    conn.commit()
    conn.close()
    print(f"✓ Database initialized at {DB_PATH}")


def import_jsonl(jsonl_path, chat_id=None, chat_title=None):
    """Import messages from JSONL file"""
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()
    
    imported = 0
    skipped = 0
    
    with open(jsonl_path, 'r', encoding='utf-8') as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith('[') or line.startswith(']'):
                continue
                
            try:
                msg = json.loads(line)
                
                # Skip log lines
                if not isinstance(msg, dict) or 'id' not in msg:
                    continue
                
                # Use provided chat_id or from message
                cid = chat_id or msg.get('chatId') or msg.get('chat_id')
                if not cid:
                    continue
                
                cursor.execute('''
                    INSERT OR IGNORE INTO messages 
                    (id, chat_id, chat_title, text, date, sender_id, sender_name,
                     reply_to_msg_id, forward_from, media_type, message_type, 
                     views, forwards, edit_date)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ''', (
                    msg.get('id'),
                    cid,
                    chat_title or msg.get('chatTitle') or msg.get('chat_title'),
                    msg.get('text'),
                    msg.get('date'),
                    msg.get('senderId') or msg.get('sender_id'),
                    msg.get('senderName') or msg.get('sender_name'),
                    msg.get('replyToMsgId') or msg.get('reply_to_msg_id'),
                    json.dumps(msg.get('forwardFrom')) if msg.get('forwardFrom') else None,
                    msg.get('mediaType') or msg.get('media_type'),
                    msg.get('type') or msg.get('message_type'),
                    msg.get('views'),
                    msg.get('forwards'),
                    msg.get('editDate') or msg.get('edit_date')
                ))
                
                if cursor.rowcount > 0:
                    imported += 1
                else:
                    skipped += 1
                    
            except json.JSONDecodeError:
                continue
            except Exception as e:
                print(f"Error processing line: {e}")
                continue
    
    conn.commit()
    conn.close()
    
    print(f"✓ Imported: {imported}, Skipped (duplicates): {skipped}")
    return imported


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
                'edit_date': row[13]
            }
            f.write(json.dumps(msg, ensure_ascii=False) + '\n')
    
    conn.close()
    print(f"✓ Exported to {output_path}")


def main():
    if len(sys.argv) < 2:
        print("Usage:")
        print("  python3 tg_storage.py init                    - Initialize database")
        print("  python3 tg_storage.py import <file.jsonl>     - Import JSONL file")
        print("  python3 tg_storage.py search <query>          - Search messages")
        print("  python3 tg_storage.py stats [chat_id]         - Show statistics")
        print("  python3 tg_storage.py export [chat_id]        - Export to JSONL")
        print("  python3 tg_storage.py latest <chat_id>        - Get latest message ID")
        sys.exit(1)
    
    command = sys.argv[1]
    
    if command == 'init':
        init_database()
    
    elif command == 'import':
        if len(sys.argv) < 3:
            print("Usage: python3 tg_storage.py import <file.jsonl> [chat_id] [chat_title]")
            sys.exit(1)
        
        jsonl_path = sys.argv[2]
        chat_id = int(sys.argv[3]) if len(sys.argv) > 3 else None
        chat_title = sys.argv[4] if len(sys.argv) > 4 else None
        
        import_jsonl(jsonl_path, chat_id, chat_title)
    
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
    
    else:
        print(f"Unknown command: {command}")
        sys.exit(1)


if __name__ == '__main__':
    main()
