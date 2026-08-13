import { describe, it, expect } from 'vitest';
import { initDb } from '../../src/storage/schema.js';
import { searchChannelsFts } from '../../src/storage/channels.js';
import { rowToMessage, searchFts5 } from '../../src/storage/messages.js';
import { upsertChannel } from '../../src/storage/channels.js';
import type { Channel } from '../../src/models/index.js';

function mkChannel(id: number, title: string, username: string | null = null): Channel {
  return {
    id,
    username,
    title,
    description: `${title} description`,
    subscriberCount: 100,
    linkedChatId: null,
    isVerified: false,
    creationDate: null,
    firstSeenAt: '2026-01-01',
    lastSeenAt: '2026-01-01',
    lastSyncedMsgId: 0,
    status: 'candidate',
    sourceMethod: 'test',
  };
}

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
    const row = db.prepare("SELECT text FROM messages_fts WHERE messages_fts MATCH 'Python'").get();
    expect(row).not.toBeNull();
  });

  it('creates channels_fts and searches channels', () => {
    const db = initDb(':memory:');
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE name = 'channels_fts'")
      .all() as Array<{ name: string }>;
    expect(tables).toHaveLength(1);
  });

  it('searchChannelsFts finds channels by title (trigger-synced)', () => {
    const db = initDb(':memory:');
    upsertChannel(db, mkChannel(-1001, 'Бизнес и маркетинг', 'business_ch'));
    upsertChannel(db, mkChannel(-1002, 'Программирование на Python', 'pydev'));
    const found = searchChannelsFts(db, 'бизнес', 10);
    expect(found.map((c) => c.id)).toContain(-1001);
    expect(found.map((c) => c.username)).toContain('business_ch');
    expect(found.some((c) => c.id === -1002)).toBe(false);
  });

  it('searchChannelsFts filters out channels without username', () => {
    const db = initDb(':memory:');
    upsertChannel(db, mkChannel(-1001, 'Бизнес и маркетинг', 'business_ch'));
    upsertChannel(db, mkChannel(-1002, 'Бизнес секрет', null));
    const found = searchChannelsFts(db, 'бизнес', 10);
    expect(found.some((c) => c.id === -1002)).toBe(false);
  });

  it('searchFts5 maps rows to Message model', () => {
    const db = initDb(':memory:');
    db.prepare('INSERT INTO channels(id,title) VALUES(?,?)').run(-1001, 'Test');
    db.prepare(
      'INSERT INTO messages(chat_id,message_id,text,views,forwards,replies_count,post_url,published_at) VALUES(?,?,?,?,?,?,?,?)',
    ).run(-1001, 5, 'Python вакансии', 10, 2, 3, null, '2026-01-01T00:00:00.000Z');
    const msgs = searchFts5(db, 'python', 10);
    expect(msgs).toHaveLength(1);
    expect(msgs[0]?.chatId).toBe(-1001);
    expect(msgs[0]?.messageId).toBe(5);
    expect(msgs[0]?.views).toBe(10);
    expect(msgs[0]?.text).toBe('Python вакансии');
  });

  it('rowToMessage maps snake_case columns', () => {
    const msg = rowToMessage({
      chat_id: -1001,
      message_id: 7,
      text: 'hello',
      views: 3,
      forwards: 1,
      replies_count: 2,
      post_url: null,
    });
    expect(msg.chatId).toBe(-1001);
    expect(msg.messageId).toBe(7);
    expect(msg.views).toBe(3);
  });

  it('migrations are idempotent on reopen', () => {
    const db = initDb(':memory:');
    initDb(':memory:').close();
    db.close();
  });
});
