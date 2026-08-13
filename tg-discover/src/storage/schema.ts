import Database from 'better-sqlite3';
import { runMigrations, rebuildFts } from './migrate.js';

export interface InitDbOptions {
  readonly preindex?: boolean;
}

/**
 * Open (or create) the DB, apply pending migrations and set pragmas.
 *
 * `preindex` is the "scheduled mode" used by the background index job
 * (`make tg-discover-index`): it rebuilds the FTS indexes so rows that
 * already exist in the content tables become searchable immediately.
 */
export function initDb(path = 'discover.db', opts?: InitDbOptions): Database.Database {
  const db = new Database(path);
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('cache_size = -8000');
  runMigrations(db);
  if (opts?.preindex) {
    rebuildFts(db);
  }
  return db;
}

export { rebuildFts } from './migrate.js';
