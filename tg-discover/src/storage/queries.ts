import type Database from 'better-sqlite3';

export function saveSearchQuery(
  db: Database.Database,
  text: string,
  method: string,
  results: number,
): number {
  const r = db
    .prepare(
      `INSERT INTO search_queries (query_text, source_method, total_results)
    VALUES (?,?,?)`,
    )
    .run(text, method, results);
  return Number(r.lastInsertRowid);
}

export function saveQueryHit(
  db: Database.Database,
  queryId: number,
  chatId: number,
  method: string,
  rank?: number,
  msgId?: number,
): void {
  db.prepare(
    `INSERT INTO channel_query_hits (query_id, chat_id, matched_message_id, source_method, telegram_rank)
    VALUES (?,?,?,?,?)`,
  ).run(queryId, chatId, msgId ?? null, method, rank ?? null);
}

export function startDiscoveryRun(db: Database.Database, queriesCount = 0): number {
  const r = db.prepare('INSERT INTO discovery_runs (queries_count) VALUES (?)').run(queriesCount);
  return Number(r.lastInsertRowid);
}

export function finishDiscoveryRun(
  db: Database.Database,
  runId: number,
  found: number,
  newCh: number,
  error?: string,
): void {
  db.prepare(
    `UPDATE discovery_runs SET finished_at=datetime('now'),
    channels_found=?, channels_new=?, status=?, error=?
    WHERE id=?`,
  ).run(found, newCh, error ? 'failed' : 'done', error ?? null, runId);
}
