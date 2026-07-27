import type Database from 'better-sqlite3';
import type { Channel, ChannelStatus } from '../models/index.js';

export function upsertChannel(db: Database.Database, ch: Channel): boolean {
  const existing = db.prepare('SELECT id FROM channels WHERE id = ?').get(ch.id);
  if (existing) {
    db.prepare(
      `UPDATE channels SET username=?, title=?, description=?, subscriber_count=?,
      is_verified=?, linked_chat_id=?, last_seen_at=datetime('now'), source_method=?
      WHERE id=?`,
    ).run(
      ch.username,
      ch.title,
      ch.description,
      ch.subscriberCount,
      Number(ch.isVerified),
      ch.linkedChatId,
      ch.sourceMethod,
      ch.id,
    );
    return false;
  }
  db.prepare(
    `INSERT INTO channels (id, username, title, description, subscriber_count,
    is_verified, linked_chat_id, first_seen_at, last_seen_at, source_method, status)
    VALUES (?,?,?,?,?,?,?,datetime('now'),datetime('now'),?,?)`,
  ).run(
    ch.id,
    ch.username,
    ch.title,
    ch.description,
    ch.subscriberCount,
    Number(ch.isVerified),
    ch.linkedChatId,
    ch.sourceMethod,
    ch.status,
  );
  return true;
}

export function getChannel(db: Database.Database, id: number): Channel | undefined {
  return db.prepare('SELECT * FROM channels WHERE id = ?').get(id) as Channel | undefined;
}

export function listChannels(
  db: Database.Database,
  status?: ChannelStatus,
  limit = 100,
): Channel[] {
  const sql = status
    ? 'SELECT * FROM channels WHERE status = ? ORDER BY subscriber_count DESC LIMIT ?'
    : 'SELECT * FROM channels ORDER BY subscriber_count DESC LIMIT ?';
  const params = status ? [status, limit] : [limit];
  return db.prepare(sql).all(...params) as Channel[];
}
