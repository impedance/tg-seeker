#!/usr/bin/env python3
"""One-shot migration: add thread_id column and sync_topics table"""
import sqlite3
from pathlib import Path

DB_PATH = Path(__file__).parent / "telegram_data.db"


def migrate():
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()

    # 1. Add thread_id column to messages (if not exists)
    try:
        cursor.execute("ALTER TABLE messages ADD COLUMN thread_id INTEGER")
        print("✓ Added thread_id column to messages")
    except sqlite3.OperationalError as e:
        if "duplicate column name" in str(e).lower():
            print("• thread_id column already exists, skipping")
        else:
            raise

    # 2. Create index for thread queries
    cursor.execute(
        "CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id)"
    )
    print("✓ Created idx_messages_thread index")

    # 3. Create sync_topics table for per-topic sync tracking
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS sync_topics (
            chat_id INTEGER NOT NULL,
            thread_id INTEGER NOT NULL,
            title TEXT,
            last_synced_msg_id INTEGER,
            last_synced_at TEXT,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (chat_id, thread_id)
        )
    """)
    print("✓ Created sync_topics table")

    conn.commit()
    conn.close()
    print("\nMigration complete.")


if __name__ == "__main__":
    migrate()
