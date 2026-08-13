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
  const row = db.prepare('SELECT * FROM channels WHERE id = ?').get(id) as
    Record<string, unknown> | undefined;
  return row ? rowToChannel(row) : undefined;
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
  const rows = db.prepare(sql).all(...params) as Record<string, unknown>[];
  return rows.map(rowToChannel);
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

export function rowToChannel(row: Record<string, unknown>): Channel {
  return {
    id: Number(row['id']),
    username: (row['username'] as string | null) ?? null,
    title: str(row['title'], ''),
    description: (row['description'] as string | null) ?? null,
    subscriberCount: (row['subscriber_count'] as number | null) ?? null,
    linkedChatId: (row['linked_chat_id'] as number | null) ?? null,
    isVerified: Number(row['is_verified'] ?? 0) === 1,
    creationDate: (row['creation_date'] as string | null) ?? null,
    firstSeenAt: str(row['first_seen_at'], new Date().toISOString()),
    lastSeenAt: str(row['last_seen_at'], new Date().toISOString()),
    lastSyncedMsgId: Number(row['last_synced_msg_id'] ?? 0),
    status: (row['status'] as ChannelStatus | undefined) ?? 'candidate',
    sourceMethod: (row['source_method'] as string | null) ?? 'db',
  };
}

export function searchChannelsFts(db: Database.Database, query: string, limit = 50): Channel[] {
  const terms = query
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
  if (terms.length === 0) return [];
  const match = terms.map((t) => `"${t.replace(/"/g, '""')}"`).join(' AND ');
  const rows = db
    .prepare(
      `SELECT c.*, rank FROM channels_fts f
    JOIN channels c ON c.rowid = f.rowid
    WHERE channels_fts MATCH ? AND c.username IS NOT NULL
    ORDER BY rank LIMIT ?`,
    )
    .all(match, limit) as Record<string, unknown>[];
  return rows.map(rowToChannel);
}
