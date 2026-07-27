import Database from 'better-sqlite3';

const SCHEMA_VERSION = 1;

const DDL = `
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
    status TEXT DEFAULT 'running',
    error TEXT
);
`;

const TRIGGERS = `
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
`;

export function initDb(path = 'discover.db'): Database.Database {
  const db = new Database(path);
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('cache_size = -8000');
  db.exec(DDL);
  db.exec(TRIGGERS);
  db.pragma('user_version = ' + String(SCHEMA_VERSION));
  return db;
}
