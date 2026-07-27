import { describe, it, expect } from 'vitest';
import { initDb } from '../../src/storage/schema.js';

describe('initDb', () => {
  it('creates all tables', () => {
    const db = initDb(':memory:');
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all() as Array<{ name: string }>;
    const names = tables.map((t) => t.name);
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
    db.prepare('INSERT INTO messages(chat_id,message_id,text) VALUES(?,?,?)').run(
      -1001,
      1,
      'Python вакансии',
    );
    const row = db
      .prepare("SELECT text FROM messages_fts WHERE messages_fts MATCH 'Python'")
      .get();
    expect(row).not.toBeNull();
  });
});
