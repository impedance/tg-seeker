import type {
  ArchiveHit,
  AppError,
  CacheHit,
  DiscoveryHit,
  Result,
  SearchRequest,
} from '../contracts/search.js';

export interface LiveSearchRequest {
  readonly query: string;
  readonly scope: 'channels' | 'posts';
  readonly chatId: number | null;
  readonly limit: number;
  readonly allowLive: boolean;
  readonly refresh: boolean;
  readonly budget: LiveBudgetPort;
  /** Set by QueryPlanner after it has reserved the request call. */
  readonly budgetReserved?: boolean;
}

export interface LiveReport {
  readonly source: 'tdlib' | 'tg-cli';
  readonly coverage: 'limited' | 'unknown';
  readonly freshness: { readonly observedAt: string; readonly stale: false };
  readonly liveCalls: number;
  readonly costStars: 0;
  readonly attempted: number;
  readonly succeeded: number;
  readonly failed: number;
  readonly results: readonly DiscoveryHit[];
  readonly error: AppError | null;
}

export interface LiveSearchPort {
  search(request: LiveSearchRequest): Promise<Result<LiveReport>>;
}

export interface ArchiveSearchPort {
  search(request: SearchRequest): Promise<Result<readonly ArchiveHit[]>>;
}

export interface DiscoverySearchPort {
  search(request: SearchRequest): Promise<Result<readonly DiscoveryHit[]>>;
}

export interface CachePort {
  read(request: SearchRequest, now: number): Promise<Result<readonly CacheHit[]>>;
}

export interface ClockPort {
  now(): number;
}

export interface InFlightPort {
  get<T>(key: string): Promise<T> | undefined;
  set<T>(key: string, work: Promise<T>): void;
  delete(key: string): void;
}

export interface LiveBudgetPort {
  readonly maxCalls: number;
  readonly maxRows: number;
  readonly deadlineMs: number | null;
  reserveCall(): boolean;
  addRows(count: number): boolean;
  snapshot(): { readonly calls: number; readonly rows: number; readonly remainingCalls: number };
}

export interface QuotaLedgerPort {
  record(event: {
    readonly key: string;
    readonly operation: string;
    readonly ok: boolean;
    readonly rows: number;
    readonly at: number;
  }): void;
  count(operation: string, since: number): number;
}

export interface CircuitPort {
  isOpen(operation: string, now: number): boolean;
  onSuccess(operation: string, now: number): void;
  onFailure(operation: string, now: number): void;
}
