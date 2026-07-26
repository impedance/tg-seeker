# TASK-05: Database & Storage — SQLite + FTS5

## Goal

Create SQLite `discover.db` with 7 tables, FTS5 external-content index, auto-sync triggers, WAL mode. Typed CRUD layer: every function signature uses models from TASK-02.

## Prerequisites

- TASK-02 (models) completed
- `npm install better-sqlite3 @types/better-sqlite3`

## Module Boundary

```
src/storage/
├── schema.ts        # DDL, migrations, init
├── channels.ts      # upsertChannel, getChannel, listChannels
├── messages.ts      # upsertMessage, getMessages, searchFts5
├── scores.ts        # saveScore, getScores
├── queries.ts       # saveQuery, saveQueryHit, discovery runs
└── index.ts         # barrel
```

**Rule**: `storage/` imports only from `models/`. Never from `commands/` or `client/`. Pure data layer.

## Gherkin Scenarios (Pareto)

```gherkin
Feature: Storage
  Scenario: Init creates all tables
    Given discover.db does not exist
    When initDb(":memory:")
    Then all 7 tables exist
    And WAL mode is enabled
    And FTS5 virtual table exists

  Scenario: Upsert channel inserts then updates
    Given empty channels table
    When upsertChannel(conn, ch) with id=-1001, title="Old"
    Then channel exists with title "Old"
    When upsertChannel(conn, ch2) with same id, title="New", subscriberCount=500
    Then title is "New" and subscriberCount is 500
    And firstSeenAt is preserved

  Scenario: FTS5 auto-syncs on message insert
    Given message inserted with text "Python вакансии"
    When FTS5 search for "Python"
    Then message is found

  Scenario: FTS5 does not match unrelated text
    Given messages with text "hello world"
    When FTS5 search for "Python"
    Then result is empty

  Scenario: Save score with breakdown
    Given channel id=-1001
    When saveScore(conn, score) with total=87
    Then channel_scores has one row
    And all sub-scores stored

  Scenario: Discovery run tracks session
    Given startDiscoveryRun(conn) called
    When finishDiscoveryRun(conn, runId, 42, 15)
    Then run is 'done' with channelsFound=42, channelsNew=15
```

## Contracts

### `src/storage/schema.ts`

```typescript
import Database from 'better-sqlite3';

const SCHEMA_VERSION = 1;

const PRAGMAS = `
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA cache_size = -8000;
`;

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

export function initDb(path: string = 'discover.db'): Database.Database {
  const db = new Database(path);
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('cache_size = -8000');
  db.exec(DDL);
  db.exec(TRIGGERS);
  db.pragma('user_version = ' + SCHEMA_VERSION);
  return db;
}
```

### `src/storage/channels.ts`

```typescript
import type Database from 'better-sqlite3';
import type { Channel, ChannelFull, ChannelStatus } from '../models/index.js';

export function upsertChannel(db: Database.Database, ch: Channel): boolean {
  const existing = db.prepare('SELECT id FROM channels WHERE id = ?').get(ch.id);
  if (existing) {
    db.prepare(`UPDATE channels SET username=?, title=?, description=?, subscriber_count=?,
      is_verified=?, linked_chat_id=?, last_seen_at=datetime('now'), source_method=?
      WHERE id=?`).run(ch.username, ch.title, ch.description, ch.subscriberCount,
      Number(ch.isVerified), ch.linkedChatId, ch.sourceMethod, ch.id);
    return false;
  }
  db.prepare(`INSERT INTO channels (id, username, title, description, subscriber_count,
    is_verified, linked_chat_id, first_seen_at, last_seen_at, source_method, status)
    VALUES (?,?,?,?,?,?,?,datetime('now'),datetime('now'),?,?)`)
    .run(ch.id, ch.username, ch.title, ch.description, ch.subscriberCount,
      Number(ch.isVerified), ch.linkedChatId, ch.sourceMethod, ch.status);
  return true;
}

export function getChannel(db: Database.Database, id: number): Channel | undefined {
  return db.prepare('SELECT * FROM channels WHERE id = ?').get(id) as Channel | undefined;
}

export function listChannels(db: Database.Database, status?: ChannelStatus, limit = 100): Channel[] {
  const sql = status
    ? 'SELECT * FROM channels WHERE status = ? ORDER BY subscriber_count DESC LIMIT ?'
    : 'SELECT * FROM channels ORDER BY subscriber_count DESC LIMIT ?';
  const params = status ? [status, limit] : [limit];
  return db.prepare(sql).all(...params) as Channel[];
}
```

### `src/storage/messages.ts`

```typescript
import type Database from 'better-sqlite3';
import type { Message } from '../models/index.js';

export function upsertMessage(db: Database.Database, msg: Message): boolean {
  const r = db.prepare(`INSERT OR IGNORE INTO messages
    (chat_id, message_id, published_at, text, views, forwards, replies_count, post_url)
    VALUES (?,?,?,?,?,?,?,?)`)
    .run(msg.chatId, msg.messageId, msg.publishedAt, msg.text,
      msg.views, msg.forwards, msg.repliesCount, msg.postUrl);
  return r.changes > 0;
}

export function searchFts5(db: Database.Database, query: string, limit = 50): Array<Message & { rank: number }> {
  const safe = query.replace(/"/g, '""');
  return db.prepare(`SELECT m.*, rank FROM messages_fts f
    JOIN messages m ON m.rowid = f.rowid
    WHERE messages_fts MATCH ?
    ORDER BY rank LIMIT ?`).all(`"${safe}"`, limit) as Array<Message & { rank: number }>;
}

export function getChannelMessages(db: Database.Database, chatId: number, limit = 50): Message[] {
  return db.prepare('SELECT * FROM messages WHERE chat_id = ? ORDER BY published_at DESC LIMIT ?')
    .all(chatId, limit) as Message[];
}
```

### `src/storage/scores.ts`

```typescript
import type Database from 'better-sqlite3';
import type { ScoreResult } from '../models/index.js';

export function saveScore(db: Database.Database, chatId: number, queryId: number | null, score: ScoreResult): void {
  db.prepare(`INSERT INTO channel_scores
    (chat_id, query_id, total_score, keyword_score, subscriber_score,
     activity_score, engagement_score, verification_score, penalty_score, explanation_json)
    VALUES (?,?,?,?,?,?,?,?,?,?)`)
    .run(chatId, queryId, score.total,
      score.breakdown.keywordScore, score.breakdown.subscriberScore,
      score.breakdown.activityScore, score.breakdown.engagementScore,
      score.breakdown.verificationScore, score.breakdown.penaltyScore,
      JSON.stringify(score.explanation));
}
```

### `src/storage/queries.ts`

```typescript
import type Database from 'better-sqlite3';

export function saveSearchQuery(db: Database.Database, text: string, method: string, results: number): number {
  const r = db.prepare(`INSERT INTO search_queries (query_text, source_method, total_results)
    VALUES (?,?,?)`).run(text, method, results);
  return Number(r.lastInsertRowid);
}

export function saveQueryHit(db: Database.Database,
  queryId: number, chatId: number, method: string,
  rank?: number, msgId?: number): void {
  db.prepare(`INSERT INTO channel_query_hits (query_id, chat_id, matched_message_id, source_method, telegram_rank)
    VALUES (?,?,?,?,?)`).run(queryId, chatId, msgId ?? null, method, rank ?? null);
}

export function startDiscoveryRun(db: Database.Database, queriesCount = 0): number {
  const r = db.prepare('INSERT INTO discovery_runs (queries_count) VALUES (?)').run(queriesCount);
  return Number(r.lastInsertRowid);
}

export function finishDiscoveryRun(db: Database.Database, runId: number,
  found: number, newCh: number, error?: string): void {
  db.prepare(`UPDATE discovery_runs SET finished_at=datetime('now'),
    channels_found=?, channels_new=?, status=?, error=?
    WHERE id=?`).run(found, newCh, error ? 'failed' : 'done', error ?? null, runId);
}
```

## Implementation Steps

### Step 1: Install dependency

```bash
npm install better-sqlite3 @types/better-sqlite3
```

### Step 2: Create all files in `src/storage/`
### Step 3: Write test `tests/storage/schema.test.ts`

```typescript
import { describe, it, expect } from 'vitest';
import { initDb } from '../../src/storage/schema.js';

describe('initDb', () => {
  it('creates all tables', () => {
    const db = initDb(':memory:');
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all() as Array<{name: string}>;
    const names = tables.map(t => t.name);
    expect(names).toContain('channels');
    expect(names).toContain('messages');
    expect(names).toContain('messages_fts');
    expect(names).toContain('channel_scores');
    expect(names).toContain('channel_query_hits');
    expect(names).toContain('search_queries');
    expect(names).toContain('discovery_runs');
  });

  it('FTS5 syncs on insert', () => {
    const db = initDb(':memory:');
    db.prepare('INSERT INTO channels(id,title) VALUES(?,?)').run(-1001, 'Test');
    db.prepare('INSERT INTO messages(chat_id,message_id,text) VALUES(?,?,?)').run(-1001, 1, 'Python вакансии');
    const row = db.prepare("SELECT text FROM messages_fts WHERE messages_fts MATCH 'Python'").get();
    expect(row).not.toBeNull();
  });
});
```

## Acceptance Criteria

- [ ] `initDb` создаёт все 7 таблиц + FTS5 + триггеры — идемпотентно
- [ ] `upsertChannel` INSERT при первом, UPDATE при повторном (firstSeenAt сохранён)
- [ ] `searchFts5` возвращает результаты по keyword match
- [ ] `saveScore` сохраняет все breakdown-поля
- [ ] Каскадное удаление: удаление канала → удаление его messages и scores
- [ ] WAL mode активен (проверить через `PRAGMA journal_mode`)
- [ ] `npm test` — schema + FTS5 tests pass

## Estimated Time

35 minutes.
