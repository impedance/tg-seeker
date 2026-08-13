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

export function rowToMessage(row: Record<string, unknown>): Message {
  return {
    chatId: Number(row['chat_id']),
    messageId: Number(row['message_id']),
    text: (row['text'] as string | null) ?? null,
    publishedAt: (row['published_at'] as string | null) ?? null,
    views: Number(row['views'] ?? 0),
    forwards: Number(row['forwards'] ?? 0),
    repliesCount: Number(row['replies_count'] ?? 0),
    reactions: [],
    postUrl: (row['post_url'] as string | null) ?? null,
  };
}

export function searchFts5(
  db: Database.Database,
  query: string,
  limit = 50,
): (Message & { rank: number })[] {
  const safe = query.replace(/"/g, '""');
  const rows = db
    .prepare(
      `SELECT m.*, rank FROM messages_fts f
    JOIN messages m ON m.rowid = f.rowid
    WHERE messages_fts MATCH ?
    ORDER BY rank LIMIT ?`,
    )
    .all(`"${safe}"`, limit) as (Record<string, unknown> & { rank: number })[];
  return rows.map((row) => ({ ...rowToMessage(row), rank: row.rank }));
}

export function getChannelMessages(db: Database.Database, chatId: number, limit = 50): Message[] {
  const rows = db
    .prepare('SELECT * FROM messages WHERE chat_id = ? ORDER BY published_at DESC LIMIT ?')
    .all(chatId, limit) as Record<string, unknown>[];
  return rows.map(rowToMessage);
}
