import { describe, expect, it } from 'vitest';
import { canonicalCacheKey } from '../../src/cache/index.js';
import {
  CircuitBreaker,
  FixedLiveBudget,
  InMemoryInFlight,
  InMemoryQuotaLedger,
  QueryPlanner,
  type PlannerEntry,
  type PlannerRequest,
} from '../../src/application/query-planner.js';

class FakeClock { public value = 1_000; public now(): number { return this.value; } }

function request(overrides: Partial<PlannerRequest> = {}): PlannerRequest {
  return {
    schemaVersion: 3, operation: 'search', query: '  Foo   Bar ', scope: 'all', chatId: null,
    limit: 10, profile: 'default', sourcePolicy: 'local-first', cursor: null,
    allowLive: false, refresh: false, includeStale: true, ...overrides,
  };
}

function planner(live: (req: PlannerRequest) => Promise<PlannerEntry>, readCache: (req: PlannerRequest) => Promise<PlannerEntry | null> = async () => null) {
  const clock = new FakeClock();
  const ledger = new InMemoryQuotaLedger();
  const calls = { value: 0 };
  return { clock, ledger, calls, planner: new QueryPlanner({
    clock, inFlight: new InMemoryInFlight(), budget: new FixedLiveBudget(3, 10), ledger,
    circuit: new CircuitBreaker(2, 100), readDb: async () => null,
    readCache: async (req) => readCache(req), live: async (req) => { calls.value += 1; return live(req); }, ttlMs: 100,
  }) };
}

describe('canonical cache key', () => {
  it('is stable and changes on material policy fields', () => {
    expect(canonicalCacheKey(request())).toBe(canonicalCacheKey(request({ query: 'foo bar' })));
    expect(canonicalCacheKey(request())).not.toBe(canonicalCacheKey(request({ profile: 'other' })));
    expect(canonicalCacheKey(request())).not.toContain('Foo');
  });
});

describe('QueryPlanner', () => {
  it('returns stale evidence locally without a live call', async () => {
    const state = planner(async () => ({ records: ['live'], observedAt: 1_000, stale: false, negative: false, source: 'live' }), async () => ({ records: [], observedAt: 1, stale: true, negative: false, source: 'cache' }));
    const result = await state.planner.plan(request());
    expect(result.decision).toBe('stale-cache');
    expect(result.refreshSuggested).toBe(true);
    expect(state.calls.value).toBe(0);
  });

  it('coalesces concurrent equal refreshes and records one outcome', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const state = planner(async () => { await gate; return { records: [1], observedAt: 1_000, stale: false, negative: false, source: 'live' }; });
    const a = state.planner.plan(request({ allowLive: true, refresh: true }));
    const b = state.planner.plan(request({ allowLive: true, refresh: true }));
    release();
    const results = await Promise.all([a, b]);
    expect(results[0]?.decision).toBe('live');
    expect(results[1]?.decision).toBe('live');
    expect(state.calls.value).toBe(1);
    expect(state.ledger.size).toBe(1);
  });

  it('opens the circuit after consecutive failures and cools down', async () => {
    const state = planner(async () => { throw new Error('offline'); });
    const live = request({ allowLive: true, refresh: true });
    expect((await state.planner.plan(live)).error?.code).toBe('UPSTREAM_UNAVAILABLE');
    expect((await state.planner.plan(live)).error?.code).toBe('UPSTREAM_UNAVAILABLE');
    expect((await state.planner.plan(live)).error?.code).toBe('CIRCUIT_OPEN');
    expect(state.calls.value).toBe(2);
    state.clock.value += 100;
    expect((await state.planner.plan(live)).error?.code).toBe('UPSTREAM_UNAVAILABLE');
    expect(state.calls.value).toBe(3);
  });
});
