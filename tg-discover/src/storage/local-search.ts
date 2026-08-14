import Database from 'better-sqlite3';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type {
  ArchiveHit,
  CacheHit,
  DiscoveryHit,
  Result,
  SearchRequest,
} from '../contracts/search.js';
import type { ArchiveSearchPort, CachePort, DiscoverySearchPort } from '../application/ports.js';

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const failure = <T>(
  code: 'NOT_FOUND' | 'DB_INTEGRITY' | 'INTERNAL',
  message: string,
): Result<T> => ({
  ok: false,
  error: { code, message, retryable: code === 'INTERNAL', context: {} },
});

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}
function nullableText(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export class SqliteArchiveSearch implements ArchiveSearchPort {
  constructor(readonly path: string) {}
  async search(request: SearchRequest): Promise<Result<readonly ArchiveHit[]>> {
    await Promise.resolve();
    if (!existsSync(this.path)) return failure('NOT_FOUND', 'archive database is unavailable');
    try {
      const db = new Database(this.path, { readonly: true, fileMustExist: true });
      try {
        const safe = request.query.replace(/"/g, '""');
        const ftsWhere = request.chatId === null ? '' : ' AND m.chat_id = ?';
        const ftsArgs =
          request.chatId === null
            ? [`"${safe}"`, request.limit]
            : [`"${safe}"`, request.chatId, request.limit];
        let rows: Record<string, unknown>[];
        try {
          rows = db
            .prepare(
              `SELECT m.chat_id, m.id, c.title, m.text, m.date FROM messages_fts f JOIN messages m ON m.rowid=f.rowid LEFT JOIN chats c ON c.id=m.chat_id WHERE messages_fts MATCH ?${ftsWhere} ORDER BY m.date DESC, m.chat_id ASC, m.id ASC LIMIT ?`,
            )
            .all(...ftsArgs) as Record<string, unknown>[];
        } catch {
          const where =
            request.chatId === null
              ? 'WHERE m.text LIKE ? COLLATE NOCASE'
              : 'WHERE m.chat_id = ? AND m.text LIKE ? COLLATE NOCASE';
          const args =
            request.chatId === null
              ? [`%${request.query}%`, request.limit]
              : [request.chatId, `%${request.query}%`, request.limit];
          rows = db
            .prepare(
              `SELECT m.chat_id, m.id, c.title, m.text, m.date FROM messages m LEFT JOIN chats c ON c.id=m.chat_id ${where} ORDER BY m.date DESC, m.chat_id ASC, m.id ASC LIMIT ?`,
            )
            .all(...args) as Record<string, unknown>[];
        }
        return ok(
          rows.map(
            (row, index) =>
              ({
                kind: 'archive-message',
                chatId: Number(row['chat_id']),
                messageId: Number(row['id']),
                chatTitle: nullableText(row['title']),
                text: text(row['text']),
                observedAt: nullableText(row['date']),
                publishedAt: nullableText(row['date']),
                rank: index,
              }) satisfies ArchiveHit,
          ),
        );
      } finally {
        db.close();
      }
    } catch {
      return failure('DB_INTEGRITY', 'archive database could not be read');
    }
  }
}

export class SqliteDiscoverySearch implements DiscoverySearchPort {
  constructor(readonly path: string) {}
  async search(request: SearchRequest): Promise<Result<readonly DiscoveryHit[]>> {
    await Promise.resolve();
    if (!existsSync(this.path)) return failure('NOT_FOUND', 'discovery database is unavailable');
    try {
      const db = new Database(this.path, { readonly: true, fileMustExist: true });
      try {
        const hits: DiscoveryHit[] = [];
        if (request.scope === 'all' || request.scope === 'discovery' || request.scope === 'posts') {
          const safe = request.query.replace(/"/g, '""');
          const rows = db
            .prepare(
              `SELECT m.chat_id, m.message_id, c.title, c.username, m.text, m.published_at FROM messages_fts f JOIN messages m ON m.rowid=f.rowid LEFT JOIN channels c ON c.id=m.chat_id WHERE messages_fts MATCH ? ORDER BY m.published_at DESC, m.chat_id ASC, m.message_id ASC LIMIT ?`,
            )
            .all(`"${safe}"`, request.limit) as Record<string, unknown>[];
          rows.forEach((row, index) =>
            hits.push({
              kind: 'discovery-message',
              chatId: Number(row['chat_id']),
              messageId: Number(row['message_id']),
              title: nullableText(row['title']),
              username: nullableText(row['username']),
              text: text(row['text']),
              observedAt: nullableText(row['published_at']),
              publishedAt: nullableText(row['published_at']),
              rank: index,
            }),
          );
        }
        if (
          request.scope === 'all' ||
          request.scope === 'discovery' ||
          request.scope === 'channels'
        ) {
          const rows = db
            .prepare(
              'SELECT id, title, username, description, last_seen_at FROM channels WHERE title LIKE ? OR description LIKE ? OR username LIKE ? ORDER BY last_seen_at DESC, id ASC LIMIT ?',
            )
            .all(
              `%${request.query}%`,
              `%${request.query}%`,
              `%${request.query}%`,
              request.limit,
            ) as Record<string, unknown>[];
          rows.forEach((row, index) =>
            hits.push({
              kind: 'discovery-channel',
              chatId: Number(row['id']),
              messageId: null,
              title: nullableText(row['title']),
              username: nullableText(row['username']),
              text: text(row['description']) || text(row['title']),
              observedAt: nullableText(row['last_seen_at']),
              publishedAt: nullableText(row['last_seen_at']),
              rank: index,
            }),
          );
        }
        return ok(hits);
      } finally {
        db.close();
      }
    } catch {
      return failure('DB_INTEGRITY', 'discovery database could not be read');
    }
  }
}

interface CacheRecord {
  readonly id?: number;
  readonly messageId?: number;
  readonly chatId?: number;
  readonly chatTitle?: string;
  readonly text?: string;
  readonly date?: string;
  readonly publishedAt?: string;
}
export class JsonlCacheSearch implements CachePort {
  constructor(readonly path: string) {}
  async read(request: SearchRequest, now: number): Promise<Result<readonly CacheHit[]>> {
    await Promise.resolve();
    if (!existsSync(this.path)) return failure('NOT_FOUND', 'cache is unavailable');
    try {
      const entries = existsSync(join(this.path, 'manifest.json'))
        ? (JSON.parse(readFileSync(join(this.path, 'manifest.json'), 'utf8')) as {
            entries?: readonly { file?: string; createdAt?: string; expiresAt?: string }[];
          })
        : { entries: [] };
      const hits: CacheHit[] = [];
      for (const entry of entries.entries ?? []) {
        if (!entry.file) continue;
        const file = join(this.path, entry.file);
        if (!existsSync(file)) continue;
        const stale = entry.expiresAt ? Date.parse(entry.expiresAt) < now : false;
        if (stale && !request.includeStale) continue;
        for (const line of readFileSync(file, 'utf8').split('\n')) {
          if (!line.trim()) continue;
          const row = JSON.parse(line) as CacheRecord;
          if (!text(row.text).toLocaleLowerCase().includes(request.query.toLocaleLowerCase()))
            continue;
          hits.push({
            kind: 'cache-message',
            chatId: row.chatId ?? 0,
            messageId: row.messageId ?? row.id ?? 0,
            chatTitle: nullableText(row.chatTitle),
            text: text(row.text),
            observedAt: nullableText(entry.createdAt),
            publishedAt: nullableText(row.publishedAt ?? row.date),
            rank: hits.length,
            stale,
          });
        }
      }
      return ok(hits);
    } catch {
      return failure('INTERNAL', 'cache evidence could not be read');
    }
  }
}

export function defaultSearchPaths(): { archive: string; discovery: string; cache: string } {
  const repo = resolve(join(import.meta.dirname, '..', '..', '..'));
  return {
    archive: resolve(process.env['TG_DB_PATH'] ?? join(repo, 'telegram_data.db')),
    discovery: resolve(process.env['TG_DISCOVER_DB_PATH'] ?? join(repo, 'discover.db')),
    cache: resolve(process.env['TG_CACHE_PATH'] ?? join(repo, 'cache')),
  };
}
