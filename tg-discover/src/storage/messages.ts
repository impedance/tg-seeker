import type Database from 'better-sqlite3';
import type { Message } from '../models/index.js';

export function upsertMessage(db: Database.Database, msg: Message): boolean {
  const r = db
    .prepare(
      `INSERT OR IGNORE INTO messages
    (chat_id, message_id, published_at, text, views, forwards, replies_count, post_url)
    VALUES (?,?,?,?,?,?,?,?)`,
    )
    .run(
      msg.chatId,
      msg.messageId,
      msg.publishedAt,
      msg.text,
      msg.views,
      msg.forwards,
      msg.repliesCount,
      msg.postUrl,
    );
  return r.changes > 0;
}

export function searchFts5(
  db: Database.Database,
  query: string,
  limit = 50,
): (Message & { rank: number })[] {
  const safe = query.replace(/"/g, '""');
  return db
    .prepare(
      `SELECT m.*, rank FROM messages_fts f
    JOIN messages m ON m.rowid = f.rowid
    WHERE messages_fts MATCH ?
    ORDER BY rank LIMIT ?`,
    )
    .all(`"${safe}"`, limit) as (Message & { rank: number })[];
}

export function getChannelMessages(db: Database.Database, chatId: number, limit = 50): Message[] {
  return db
    .prepare('SELECT * FROM messages WHERE chat_id = ? ORDER BY published_at DESC LIMIT ?')
    .all(chatId, limit) as Message[];
}
