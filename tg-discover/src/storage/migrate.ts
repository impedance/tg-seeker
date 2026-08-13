import type Database from 'better-sqlite3';

interface Migration {
  readonly version: number;
  readonly apply: (db: Database.Database) => void;
}

const DDL_V1 = `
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

const TRIGGERS_V1 = `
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

const DDL_V2 = `
CREATE VIRTUAL TABLE IF NOT EXISTS channels_fts USING fts5(
    title,
    description,
    content='channels',
    content_rowid='rowid',
    tokenize='unicode61 remove_diacritics 0'
);

CREATE TRIGGER IF NOT EXISTS channels_ai AFTER INSERT ON channels BEGIN
    INSERT INTO channels_fts(rowid, title, description)
    VALUES (new.rowid, COALESCE(new.title, ''), COALESCE(new.description, ''));
END;
CREATE TRIGGER IF NOT EXISTS channels_ad AFTER DELETE ON channels BEGIN
    INSERT INTO channels_fts(channels_fts, rowid, title, description)
    VALUES ('delete', old.rowid, COALESCE(old.title, ''), COALESCE(old.description, ''));
END;
CREATE TRIGGER IF NOT EXISTS channels_au AFTER UPDATE ON channels BEGIN
    INSERT INTO channels_fts(channels_fts, rowid, title, description)
    VALUES ('delete', old.rowid, COALESCE(old.title, ''), COALESCE(old.description, ''));
    INSERT INTO channels_fts(rowid, title, description)
    VALUES (new.rowid, COALESCE(new.title, ''), COALESCE(new.description, ''));
END;
`;

const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    apply: (db: Database.Database): void => {
      db.exec(DDL_V1);
      db.exec(TRIGGERS_V1);
    },
  },
  {
    version: 2,
    apply: (db: Database.Database): void => {
      db.exec(DDL_V2);
    },
  },
];

export function runMigrations(db: Database.Database): void {
  const current = db.pragma('user_version', { simple: true }) as number;
  for (const migration of MIGRATIONS) {
    if (migration.version > current) {
      db.transaction(() => {
        migration.apply(db);
      })();
      db.pragma(`user_version = ${String(migration.version)}`);
    }
  }
}

/**
 * Rebuild both FTS indexes so rows already present in the tables become
 * searchable. Run by the pre-index job (`db index`).
 */
export function rebuildFts(db: Database.Database): void {
  db.exec("INSERT INTO messages_fts(messages_fts) VALUES('rebuild');");
  db.exec("INSERT INTO channels_fts(channels_fts) VALUES('rebuild');");
}
