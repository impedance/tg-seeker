export type SearchMode = 'local' | 'live';
export type SearchScope = 'all' | 'archive' | 'discovery' | 'channels' | 'posts';
export type DataSource = 'db' | 'cache' | 'tdlib' | 'tg-cli' | 'mixed';
export type Coverage = 'local-complete' | 'limited' | 'unknown';

export type ErrorCode =
  | 'INVALID_ARGUMENT'
  | 'INVALID_WIRE_RESPONSE'
  | 'AUTH_REQUIRED'
  | 'PERMISSION_DENIED'
  | 'NOT_FOUND'
  | 'CACHE_MISS'
  | 'DB_CONFLICT'
  | 'DB_INTEGRITY'
  | 'RATE_LIMITED'
  | 'BUDGET_EXHAUSTED'
  | 'CIRCUIT_OPEN'
  | 'PREMIUM_REQUIRED'
  | 'UPSTREAM_UNAVAILABLE'
  | 'INTERNAL';

export interface AppError {
  readonly code: ErrorCode;
  readonly message: string;
  readonly retryable: boolean;
  readonly context: Readonly<Record<string, number | string | boolean | null>>;
}

export interface SearchRequest {
  readonly query: string;
  readonly scope: SearchScope;
  readonly mode: SearchMode;
  readonly limit: number;
  readonly chatId: number | null;
  readonly includeStale: boolean;
  readonly requestId?: string;
}

export interface ArchiveHit {
  readonly kind: 'archive-message';
  readonly chatId: number;
  readonly messageId: number;
  readonly chatTitle: string | null;
  readonly text: string;
  readonly observedAt: string | null;
  readonly publishedAt: string | null;
  readonly rank: number;
}

export interface DiscoveryHit {
  readonly kind: 'discovery-message' | 'discovery-channel';
  readonly chatId: number;
  readonly messageId: number | null;
  readonly title: string | null;
  readonly username: string | null;
  readonly text: string;
  readonly observedAt: string | null;
  readonly publishedAt: string | null;
  readonly rank: number;
}

export interface CacheHit {
  readonly kind: 'cache-message';
  readonly chatId: number;
  readonly messageId: number;
  readonly chatTitle: string | null;
  readonly text: string;
  readonly observedAt: string | null;
  readonly publishedAt: string | null;
  readonly rank: number;
  readonly stale: boolean;
}

export type SearchHit = ArchiveHit | DiscoveryHit | CacheHit;

export interface Freshness {
  readonly observedAt: string;
  readonly newestAt: string | null;
  readonly oldestAt: string | null;
  readonly stale: boolean;
  readonly refreshSuggested: boolean;
}

export interface SearchEnvelope {
  readonly schemaVersion: '1.0';
  readonly requestId: string;
  readonly query: string;
  readonly scope: SearchScope;
  readonly mode: SearchMode;
  readonly results: readonly SearchHit[];
  readonly source: DataSource;
  readonly coverage: Coverage;
  readonly freshness: Freshness;
  readonly liveCalls: number;
  readonly budget: {
    readonly requested: number;
    readonly used: number;
    readonly remaining: number;
  };
  readonly next: { readonly cursor: null; readonly hasMore: boolean };
  readonly errors: readonly AppError[];
  readonly paths: { readonly archive: string; readonly discovery: string; readonly cache: string };
}

export interface Result<T> {
  readonly ok: boolean;
  readonly value?: T;
  readonly error?: AppError;
}

export function isSearchMode(value: unknown): value is SearchMode {
  return value === 'local' || value === 'live';
}

export function isSearchScope(value: unknown): value is SearchScope {
  return (
    value === 'all' ||
    value === 'archive' ||
    value === 'discovery' ||
    value === 'channels' ||
    value === 'posts'
  );
}

export function invalidArgument(message: string): AppError {
  return { code: 'INVALID_ARGUMENT', message, retryable: false, context: {} };
}
