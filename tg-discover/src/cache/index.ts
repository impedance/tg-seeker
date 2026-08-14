import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

/**
 * Cache-first storage for `harvest`. Each cache directory holds JSONL data
 * files (`global-*.jsonl` / `history-*.jsonl`) plus a `manifest.json` that
 * records schema version, request parameters, createdAt and source. A cache
 * entry is only valid when its manifest entry matches the current request
 * key (type + normalized param + limit + schema version), the data file
 * exists and the TTL has not expired. Old sprint2 files without a manifest
 * are never considered a valid new cache.
 *
 * Writes are atomic: the temp file is written in the same directory and then
 * renamed over the target, so a crash never leaves a torn cache entry.
 */
export const CACHE_SCHEMA_VERSION = 2;

export interface CacheManifestEntry {
  readonly key: string;
  readonly type: 'global' | 'history';
  readonly param: string;
  readonly limit: number;
  readonly schemaVersion: number;
  readonly createdAt: string;
  readonly file: string;
  readonly source: string;
  readonly expiresAt: string | null;
  readonly count: number;
  readonly negative: boolean;
  readonly request: Readonly<Record<string, string | number | boolean | null>>;
}

export interface CacheManifest {
  readonly schemaVersion: number;
  readonly entries: readonly CacheManifestEntry[];
}

export interface CacheHit {
  readonly records: readonly unknown[];
  readonly createdAtMs: number;
  readonly key: string;
  readonly file: string;
  readonly expiresAtMs: number | null;
  readonly stale: boolean;
  readonly negative: boolean;
  readonly refreshSuggested: boolean;
}

export interface CacheWriteMeta {
  readonly type: 'global' | 'history';
  readonly param: string;
  readonly limit: number;
  readonly schemaVersion: number;
  readonly source: string;
  readonly expiresAt?: string | null;
  readonly negative?: boolean;
  readonly request?: Readonly<Record<string, string | number | boolean | null>>;
}

export interface CacheRequest {
  readonly schemaVersion: number;
  readonly operation: string;
  readonly query: string;
  readonly scope?: string;
  readonly chatId?: number | null;
  readonly limit: number;
  readonly profile?: string | null;
  readonly sourcePolicy?: string;
  readonly cursor?: string | null;
}

function normalizeQuery(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizeChannel(channel: string): string {
  return channel.trim().toLowerCase().replace(/^@/, '').replace(/\s+/g, ' ');
}

function cacheSlug(param: string): string {
  const out = param
    .replace(/[^a-zA-Z0-9а-яА-ЯёЁ_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  return out || 'x';
}

function cacheFileName(type: 'global' | 'history', param: string): string {
  return `${type}-${cacheSlug(param)}.jsonl`;
}

function buildCacheKey(
  type: 'global' | 'history',
  param: string,
  limit: number,
  schemaVersion: number,
): string {
  return canonicalCacheKey({
    schemaVersion,
    operation: type,
    query: type === 'global' ? normalizeQuery(param) : normalizeChannel(param),
    scope: type === 'global' ? 'global' : 'chat',
    limit,
    sourcePolicy: 'live-or-cache',
  });
}

/** Canonical, secret-free key for planner/cache requests. */
export function canonicalCacheKey(request: CacheRequest): string {
  const normalized: Record<string, string | number | boolean | null> = {
    schemaVersion: request.schemaVersion,
    operation: request.operation.trim().toLowerCase(),
    query: normalizeQuery(request.query),
    scope: request.scope?.trim().toLowerCase() ?? null,
    chatId: request.chatId ?? null,
    limit: request.limit,
    profile: request.profile?.trim().toLowerCase() ?? null,
    sourcePolicy: request.sourcePolicy?.trim().toLowerCase() ?? null,
    cursor: request.cursor?.trim() ?? null,
  };
  const payload = JSON.stringify(
    Object.keys(normalized)
      .sort()
      .reduce<Record<string, string | number | boolean | null>>((out, key) => {
        out[key] = normalized[key] ?? null;
        return out;
      }, {}),
  );
  return `v${String(request.schemaVersion)}-${createHash('sha256').update(payload).digest('hex').slice(0, 32)}`;
}

function manifestPath(cacheDir: string): string {
  return join(cacheDir, 'manifest.json');
}

function readManifest(cacheDir: string): CacheManifest | null {
  const file = manifestPath(cacheDir);
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf-8')) as CacheManifest;
    if (!Array.isArray(parsed.entries)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function readCacheManifest(cacheDir: string): CacheManifest | null {
  return readManifest(cacheDir);
}

function readJsonLines(file: string): unknown[] {
  let raw: string;
  try {
    raw = readFileSync(file, 'utf-8');
  } catch {
    return [];
  }
  const records: unknown[] = [];
  for (const line of raw.split('\n')) {
    if (line.trim().length === 0) continue;
    try {
      records.push(JSON.parse(line) as unknown);
    } catch {
      /* skip corrupt line */
    }
  }
  return records;
}

/** Atomically replace `file` with `content` (temp file in same dir + rename). */
export function atomicWriteFile(file: string, content: string): void {
  const tmp = `${file}.tmp-${String(process.pid)}-${Date.now().toString(36)}`;
  writeFileSync(tmp, content, 'utf-8');
  renameSync(tmp, file);
}

function atomicWriteLines(file: string, lines: readonly string[]): void {
  atomicWriteFile(file, lines.length > 0 ? `${lines.join('\n')}\n` : '');
}

function atomicWriteJson(file: string, data: unknown): void {
  atomicWriteFile(file, `${JSON.stringify(data, null, 2)}\n`);
}

/**
 * Look up a valid cache entry. Returns `null` when the cache is absent,
 * schema/params mismatch, the data file is missing or the TTL expired.
 * `ttlMs <= 0` disables the TTL check (never expire).
 */
export function readCache(
  cacheDir: string,
  type: 'global' | 'history',
  param: string,
  limit: number,
  ttlMs: number,
  schemaVersion: number,
): CacheHit | null {
  const state = readCacheState(cacheDir, type, param, limit, schemaVersion);
  if (!state || state.stale || (ttlMs > 0 && Date.now() - state.createdAtMs > ttlMs)) return null;
  return state;
}

/** Read an entry even after expiry so callers can make an explicit stale decision. */
export function readCacheState(
  cacheDir: string,
  type: 'global' | 'history',
  param: string,
  limit: number,
  schemaVersion: number,
  now = Date.now(),
): CacheHit | null {
  const manifest = readManifest(cacheDir);
  if (!manifest) return null;
  const key = buildCacheKey(type, param, limit, schemaVersion);
  const entry = manifest.entries.find((e) => e.key === key);
  if (!entry) return null;
  if (entry.schemaVersion !== schemaVersion || entry.limit !== limit) return null;
  const file = join(cacheDir, entry.file);
  if (!existsSync(file)) return null;
  const createdAtMs = Date.parse(entry.createdAt);
  if (Number.isNaN(createdAtMs)) return null;
  const expiresAtMs = entry.expiresAt ? Date.parse(entry.expiresAt) : null;
  const stale = expiresAtMs !== null && !Number.isNaN(expiresAtMs) && now >= expiresAtMs;
  const records = readJsonLines(file);
  return {
    records,
    createdAtMs,
    key,
    file,
    expiresAtMs: expiresAtMs !== null && !Number.isNaN(expiresAtMs) ? expiresAtMs : null,
    stale,
    negative: entry.negative,
    refreshSuggested: stale,
  };
}

/**
 * Atomically write records and upsert their manifest entry. Returns the path
 * of the written JSONL file.
 */
export function writeCache(
  cacheDir: string,
  meta: CacheWriteMeta,
  records: readonly unknown[],
  createdAt?: string,
): string {
  mkdirSync(cacheDir, { recursive: true });
  const name = cacheFileName(meta.type, meta.param);
  const file = join(cacheDir, name);
  atomicWriteLines(
    file,
    records.map((r) => JSON.stringify(r)),
  );

  const existing = readManifest(cacheDir);
  const manifest: CacheManifest = existing ?? { schemaVersion: meta.schemaVersion, entries: [] };
  const key = buildCacheKey(meta.type, meta.param, meta.limit, meta.schemaVersion);
  const entry: CacheManifestEntry = {
    key,
    type: meta.type,
    param: meta.param,
    limit: meta.limit,
    schemaVersion: meta.schemaVersion,
    createdAt: createdAt ?? new Date().toISOString(),
    file: name,
    source: meta.source,
    expiresAt: meta.expiresAt ?? null,
    count: records.length,
    negative: meta.negative ?? records.length === 0,
    request: meta.request ?? { operation: meta.type, query: meta.param, limit: meta.limit },
  };
  const entries = [...manifest.entries.filter((e) => e.key !== key), entry];
  atomicWriteJson(manifestPath(cacheDir), { schemaVersion: meta.schemaVersion, entries });
  return file;
}
