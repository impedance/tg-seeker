import { canonicalCacheKey, type CacheRequest } from '../cache/index.js';
import type {
  CircuitPort,
  ClockPort,
  InFlightPort,
  LiveBudgetPort,
  QuotaLedgerPort,
} from './ports.js';

export type PlannerErrorCode =
  | 'BUDGET_EXHAUSTED'
  | 'CIRCUIT_OPEN'
  | 'UPSTREAM_UNAVAILABLE'
  | 'PREMIUM_REQUIRED'
  | 'PERMISSION_DENIED'
  | 'INVALID_WIRE_RESPONSE';

export interface PlannerError {
  readonly code: PlannerErrorCode;
  readonly message: string;
  readonly retryable: boolean;
  readonly context: Readonly<Record<string, number | string | boolean | null>>;
}

function isPlannerErrorCode(value: unknown): value is PlannerErrorCode {
  return (
    value === 'BUDGET_EXHAUSTED' ||
    value === 'CIRCUIT_OPEN' ||
    value === 'UPSTREAM_UNAVAILABLE' ||
    value === 'PREMIUM_REQUIRED' ||
    value === 'PERMISSION_DENIED' ||
    value === 'INVALID_WIRE_RESPONSE'
  );
}

export interface PlannerRequest extends CacheRequest {
  readonly allowLive: boolean;
  readonly refresh: boolean;
  readonly includeStale: boolean;
}

export interface PlannerEntry {
  readonly records: readonly unknown[];
  readonly observedAt: number;
  readonly stale: boolean;
  readonly negative: boolean;
  readonly source: 'db' | 'cache' | 'live';
}

export interface PlannerResult {
  readonly key: string;
  readonly decision: 'db' | 'fresh-cache' | 'stale-cache' | 'negative-cache' | 'live' | 'blocked';
  readonly entry: PlannerEntry | null;
  readonly refreshSuggested: boolean;
  readonly liveCalls: number;
  readonly error: PlannerError | null;
}

export interface PlannerDependencies {
  readonly clock: ClockPort;
  readonly inFlight: InFlightPort;
  readonly budget: LiveBudgetPort;
  readonly ledger: QuotaLedgerPort;
  readonly circuit: CircuitPort;
  readonly readDb: (request: PlannerRequest) => Promise<PlannerEntry | null>;
  readonly readCache: (request: PlannerRequest, now: number) => Promise<PlannerEntry | null>;
  readonly live: (request: PlannerRequest) => Promise<PlannerEntry>;
  readonly ttlMs: number;
}

export class QueryPlanner {
  public constructor(private readonly deps: PlannerDependencies) {}

  public async plan(request: PlannerRequest): Promise<PlannerResult> {
    const key = canonicalCacheKey(request);
    const db = await this.deps.readDb(request);
    if (db) return this.result(key, 'db', db, false);

    const now = this.deps.clock.now();
    const cached = await this.deps.readCache(request, now);
    if (cached && !cached.stale && !request.refresh) {
      return this.result(key, cached.negative ? 'negative-cache' : 'fresh-cache', cached, false);
    }
    if (cached?.stale && request.includeStale && !request.refresh && !request.allowLive) {
      return this.result(key, 'stale-cache', cached, true);
    }
    if (!request.allowLive || !request.refresh) {
      return this.blocked(key, 'BUDGET_EXHAUSTED', 'Live refresh is not explicitly allowed', false);
    }
    if (this.deps.circuit.isOpen(request.operation, now)) {
      return this.blocked(
        key,
        'CIRCUIT_OPEN',
        'Live calls are blocked by the circuit breaker',
        true,
      );
    }
    const existing = this.deps.inFlight.get<PlannerResult>(key);
    if (existing) return existing;
    if (!this.deps.budget.reserveCall()) {
      return this.blocked(key, 'BUDGET_EXHAUSTED', 'Live call budget exhausted', true);
    }
    const work = this.runLive(key, request);
    this.deps.inFlight.set(key, work);
    try {
      return await work;
    } finally {
      this.deps.inFlight.delete(key);
    }
  }

  private async runLive(key: string, request: PlannerRequest): Promise<PlannerResult> {
    const started = this.deps.clock.now();
    let result: PlannerResult;
    try {
      const entry = await this.deps.live(request);
      const elapsed = this.deps.clock.now() - started;
      if (this.deps.budget.deadlineMs !== null && elapsed > this.deps.budget.deadlineMs) {
        result = this.blocked(key, 'BUDGET_EXHAUSTED', 'Live deadline exceeded', true);
      } else if (!this.deps.budget.addRows(entry.records.length)) {
        result = this.blocked(key, 'BUDGET_EXHAUSTED', 'Live row budget exhausted', true);
      } else {
        this.deps.ledger.record({
          key,
          operation: request.operation,
          ok: true,
          rows: entry.records.length,
          at: this.deps.clock.now(),
        });
        this.deps.circuit.onSuccess(request.operation, this.deps.clock.now());
        result = this.result(key, 'live', { ...entry, source: 'live' }, false);
      }
    } catch (error: unknown) {
      this.deps.ledger.record({
        key,
        operation: request.operation,
        ok: false,
        rows: 0,
        at: this.deps.clock.now(),
      });
      this.deps.circuit.onFailure(request.operation, this.deps.clock.now());
      const code =
        error && typeof error === 'object' && 'code' in error && isPlannerErrorCode(error.code)
          ? error.code
          : undefined;
      result = this.blocked(
        key,
        code ?? 'UPSTREAM_UNAVAILABLE',
        error && typeof error === 'object' && 'message' in error
          ? String(error.message)
          : 'Live adapter failed',
        code !== 'PERMISSION_DENIED' && code !== 'PREMIUM_REQUIRED',
      );
    }
    return result;
  }

  private result(
    key: string,
    decision: PlannerResult['decision'],
    entry: PlannerEntry,
    refreshSuggested: boolean,
  ): PlannerResult {
    return {
      key,
      decision,
      entry,
      refreshSuggested,
      liveCalls: decision === 'live' ? 1 : 0,
      error: null,
    };
  }

  private blocked(
    key: string,
    code: PlannerErrorCode,
    message: string,
    retryable: boolean,
  ): PlannerResult {
    return {
      key,
      decision: 'blocked',
      entry: null,
      refreshSuggested: true,
      liveCalls: 0,
      error: { code, message, retryable, context: { key } },
    };
  }
}

export class SystemClock implements ClockPort {
  public now(): number {
    return Date.now();
  }
}

export class InMemoryInFlight implements InFlightPort {
  private readonly values = new Map<string, Promise<unknown>>();
  public get<T>(key: string): Promise<T> | undefined {
    return this.values.get(key) as Promise<T> | undefined;
  }
  public set<T>(key: string, work: Promise<T>): void {
    this.values.set(key, work);
  }
  public delete(key: string): void {
    this.values.delete(key);
  }
}

export class FixedLiveBudget implements LiveBudgetPort {
  private calls = 0;
  private rows = 0;
  public constructor(
    public readonly maxCalls: number,
    public readonly maxRows: number,
    public readonly deadlineMs: number | null = null,
  ) {}
  public reserveCall(): boolean {
    if (this.calls >= this.maxCalls) return false;
    this.calls += 1;
    return true;
  }
  public addRows(count: number): boolean {
    if (this.rows + count > this.maxRows) return false;
    this.rows += count;
    return true;
  }
  public snapshot(): { calls: number; rows: number; remainingCalls: number } {
    return { calls: this.calls, rows: this.rows, remainingCalls: this.maxCalls - this.calls };
  }
}

export class InMemoryQuotaLedger implements QuotaLedgerPort {
  private readonly events: { operation: string; ok: boolean; rows: number; at: number }[] = [];
  public record(event: {
    key: string;
    operation: string;
    ok: boolean;
    rows: number;
    at: number;
  }): void {
    this.events.push(event);
  }
  public count(operation: string, since: number): number {
    return this.events.filter((event) => event.operation === operation && event.at >= since).length;
  }
  public get size(): number {
    return this.events.length;
  }
}

export class CircuitBreaker implements CircuitPort {
  private readonly failures = new Map<string, { count: number; openedAt: number | null }>();
  public constructor(
    private readonly threshold = 3,
    private readonly cooldownMs = 60_000,
  ) {}
  public isOpen(operation: string, now: number): boolean {
    const state = this.failures.get(operation);
    if (!state?.openedAt) return false;
    if (now - state.openedAt >= this.cooldownMs) {
      this.failures.set(operation, { count: 0, openedAt: null });
      return false;
    }
    return true;
  }
  public onSuccess(operation: string): void {
    this.failures.set(operation, { count: 0, openedAt: null });
  }
  public onFailure(operation: string, now: number): void {
    const state = this.failures.get(operation) ?? { count: 0, openedAt: null };
    const count = state.count + 1;
    this.failures.set(operation, { count, openedAt: count >= this.threshold ? now : null });
  }
}
