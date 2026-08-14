import Database from 'better-sqlite3';
import type { QuotaLedgerPort } from '../application/ports.js';

/** Safe planner metadata only: no credentials, payloads or message content. */
export class SqlitePlannerLedger implements QuotaLedgerPort {
  private readonly db: Database.Database;
  public constructor(path: string) {
    this.db = new Database(path);
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS planner_events (id INTEGER PRIMARY KEY, request_key TEXT NOT NULL, operation TEXT NOT NULL, ok INTEGER NOT NULL, rows INTEGER NOT NULL, occurred_at INTEGER NOT NULL)',
    );
  }
  public record(event: {
    readonly key: string;
    readonly operation: string;
    readonly ok: boolean;
    readonly rows: number;
    readonly at: number;
  }): void {
    this.db
      .prepare(
        'INSERT INTO planner_events (request_key, operation, ok, rows, occurred_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(event.key, event.operation, event.ok ? 1 : 0, event.rows, event.at);
  }
  public count(operation: string, since: number): number {
    const row = this.db
      .prepare(
        'SELECT count(*) AS count FROM planner_events WHERE operation = ? AND occurred_at >= ?',
      )
      .get(operation, since) as { count: number };
    return row.count;
  }
  public close(): void {
    this.db.close();
  }
}
