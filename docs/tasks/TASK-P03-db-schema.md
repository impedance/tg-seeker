# TASK-P03: Database Schema

## Goal

Создать DDL-скрипты для `discover.db`: 7 таблиц, FTS5 external-content, триггеры auto-sync, PRAGMAs. Плюс лёгкая миграция (добавление колонок по необходимости).

## Prerequisites

- TASK-P02 completed

## Gherkin Scenarios

```gherkin
Feature: Database Schema
  As a developer
  I want a well-structured SQLite database
  So that channels, messages, and scores are reliably stored

  Scenario: Init creates all tables
    Given discover.db does not exist
    When I call init_db("discover.db")
    Then all 7 tables exist (search_queries, channels, messages, messages_fts, channel_query_hits, channel_scores, discovery_runs)
    And all indexes exist
    And WAL mode is enabled

  Scenario: Init is idempotent
    Given discover.db already exists
    When I call init_db("discover.db") again
    Then no errors occur
    And tables are not duplicated

  Scenario: FTS5 triggers auto-sync
    Given a row is inserted into messages
    Then the same text appears in messages_fts without manual sync
```

## Contracts: `discover/schema.py`

```python
import sqlite3

SCHEMA_VERSION = 1

PRAGMAS = """
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA cache_size = -8000;
"""

DDL = """
CREATE TABLE IF NOT EXISTS search_queries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    query_text TEXT NOT NULL,
    source_method TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now')),
    status TEXT DEFAULT 'done',
    next_offset TEXT,
    cost_stars INTEGER DEFAULT 0,
    total_results INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS channels (
    id INTEGER PRIMARY KEY,
    username TEXT,
    title TEXT NOT NULL,
    description TEXT,
    subscriber_count INTEGER,
    linked_chat_id INTEGER,
    is_verified INTEGER DEFAULT 0,
    creation_date TEXT,
    first_seen_at TEXT DEFAULT (datetime('now')),
    last_seen_at TEXT DEFAULT (datetime('now')),
    last_synced_msg_id INTEGER DEFAULT 0,
    status TEXT DEFAULT 'candidate',
    source_method TEXT,
    source_query_id INTEGER REFERENCES search_queries(id)
);

CREATE INDEX IF NOT EXISTS idx_channels_username ON channels(username);
CREATE INDEX IF NOT EXISTS idx_channels_status ON channels(status);

CREATE TABLE IF NOT EXISTS messages (
    chat_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    message_id INTEGER NOT NULL,
    published_at TEXT,
    text TEXT,
    views INTEGER DEFAULT 0,
    forwards INTEGER DEFAULT 0,
    replies_count INTEGER DEFAULT 0,
    reactions_json TEXT,
    post_url TEXT,
    discovered_by_query_id INTEGER REFERENCES search_queries(id),
    collected_at TEXT DEFAULT (datetime('now')),
    PRIMARY KEY (chat_id, message_id)
);

CREATE INDEX IF NOT EXISTS idx_messages_published ON messages(published_at);

CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
    text,
    content='messages',
    content_rowid='rowid',
    tokenize='unicode61 remove_diacritics 0'
);

CREATE TABLE IF NOT EXISTS channel_query_hits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    query_id INTEGER NOT NULL REFERENCES search_queries(id),
    chat_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    matched_message_id INTEGER,
    source_method TEXT,
    telegram_rank INTEGER,
    local_score REAL,
    first_seen_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_query_hits_query ON channel_query_hits(query_id);
CREATE INDEX IF NOT EXISTS idx_query_hits_chat ON channel_query_hits(chat_id);

CREATE TABLE IF NOT EXISTS channel_scores (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    query_id INTEGER REFERENCES search_queries(id),
    total_score REAL NOT NULL,
    keyword_score REAL DEFAULT 0,
    subscriber_score REAL DEFAULT 0,
    activity_score REAL DEFAULT 0,
    engagement_score REAL DEFAULT 0,
    verification_score REAL DEFAULT 0,
    penalty_score REAL DEFAULT 0,
    explanation_json TEXT,
    scored_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_scores_chat ON channel_scores(chat_id);
CREATE INDEX IF NOT EXISTS idx_scores_total ON channel_scores(total_score);

CREATE TABLE IF NOT EXISTS discovery_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    started_at TEXT DEFAULT (datetime('now')),
    finished_at TEXT,
    queries_count INTEGER DEFAULT 0,
    channels_found INTEGER DEFAULT 0,
    channels_new INTEGER DEFAULT 0,
    status TEXT DEFAULT 'running'
);
"""

TRIGGERS = """
CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
    INSERT INTO messages_fts(rowid, text) VALUES (new.rowid, COALESCE(new.text, ''));
END;

CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
    INSERT INTO messages_fts(messages_fts, rowid, text)
    VALUES ('delete', old.rowid, COALESCE(old.text, ''));
END;

CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE ON messages BEGIN
    INSERT INTO messages_fts(messages_fts, rowid, text)
    VALUES ('delete', old.rowid, COALESCE(old.text, ''));
    INSERT INTO messages_fts(rowid, text) VALUES (new.rowid, COALESCE(new.text, ''));
END;
"""


def init_db(path: str = "discover.db") -> sqlite3.Connection:
    """Инициализировать базу данных. Идемпотентно."""
    conn = sqlite3.connect(path)
    conn.executescript(PRAGMAS)
    conn.executescript(DDL)
    conn.executescript(TRIGGERS)
    conn.execute("CREATE TABLE IF NOT EXISTS schema_version (version INTEGER)")
    conn.execute("INSERT OR IGNORE INTO schema_version (version) VALUES (?)", (SCHEMA_VERSION,))
    conn.commit()
    return conn


def ensure_column(conn: sqlite3.Connection, table: str, column: str, col_type: str) -> None:
    """Добавить колонку, если отсутствует. Для миграций."""
    cols = [row[1] for row in conn.execute(f"PRAGMA table_info({table})")]
    if column not in cols:
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {col_type}")
        conn.commit()
```

## Implementation Steps

### Step 1: Create `discover/schema.py`

### Step 2: Test

```bash
python3 -c "
from discover.schema import init_db
conn = init_db('/tmp/test_discover.db')
tables = conn.execute(\"SELECT name FROM sqlite_master WHERE type='table' ORDER BY name\").fetchall()
print([t[0] for t in tables])
assert len(tables) >= 7
# Test idempotency
conn2 = init_db('/tmp/test_discover.db')
assert conn2 is not None
print('OK')
"
```

### Step 3: Test FTS5 sync

```bash
python3 -c "
from discover.schema import init_db
conn = init_db('/tmp/test_fts.db')
conn.execute('INSERT INTO channels(id,title) VALUES(?,?)', (-1001, 'Test Channel'))
conn.execute('INSERT INTO messages(chat_id,message_id,text) VALUES(?,?,?)', (-1001, 1, 'hello world'))
conn.commit()
result = conn.execute(\"SELECT text FROM messages_fts WHERE messages_fts MATCH 'hello'\").fetchone()
assert result is not None
assert 'hello world' in str(result)
print('FTS5 OK')
"
```

## Acceptance Criteria

- [ ] `init_db()` создаёт все 7 таблиц + индексы + FTS5 + триггеры
- [ ] `init_db()` идемпотентна (повторный вызов не ломает)
- [ ] FTS5 синхронизируется с `messages` через триггеры
- [ ] `PRAGMA journal_mode=WAL` активирован
- [ ] Каскадное удаление работает (удаление канала → удаление его сообщений и скоров)

## Estimated Time

30 минут.
