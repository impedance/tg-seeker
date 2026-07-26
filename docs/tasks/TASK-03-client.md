# TASK-03: TDLib HTTP Client + Rate Limiter

## Goal

Build a typed HTTP client for `telegram-rest-api` (TDLib Docker daemon on `localhost:8081`). Every method has an exact TypeScript signature. Rate limiter built in (token bucket). Retry with exponential backoff on `FLOOD_WAIT`.

## Prerequisites

- TASK-01 (project builds)
- TASK-02 (models compile)
- `telegram-rest-api` Docker running: `docker run -d -p 8081:8081 mugavri/telegram-rest-api` (or local build)
- `.env` with `TELEGRAM_API_URL=http://localhost:8081`

## Architecture Boundary

```
src/client/
├── tdlib-client.ts    # Typed HTTP client — entry point
├── rate-limiter.ts    # Token bucket + FloodWait handler
└── index.ts           # barrel
```

**Rule**: `client/` imports only from `models/`. Never from `commands/` or higher.

## Gherkin Scenarios (Pareto)

```gherkin
Feature: TDLib Client
  Scenario: searchPublicChats returns typed result
    Given TDLib Docker is running
    When client.searchPublicChats("вакансии", 10)
    Then SearchResult has channels array
    And each channel has id, title, type

  Scenario: Rate limiter enforces per-method limits
    Given rate limiter for searchPublicPosts at 0.1 req/sec
    When 5 rapid calls are made
    Then total time >= 40 seconds

  Scenario: FloodWait error is caught and retried
    Given server returns FLOOD_WAIT 3 seconds
    When client calls any method
    Then waits 3 seconds + retries
    And succeeds on retry

  Scenario: PAYMENT_REQUIRED is surfaced cleanly
    Given searchPublicPosts with star_count=0 and no free slots
    When client.searchPublicPosts("query")
    Then returns { costStars: N, queryIsFree: false, remains: 0 }
    And does NOT retry with Stars

  Scenario: Connection refused is caught gracefully
    Given TDLib Docker is not running
    When any method is called
    Then returns SearchResult with error description (no crash)
```

## Contracts

### `src/client/rate-limiter.ts`

```typescript
export class RateLimiter {
  private tokens: number;
  private lastRefill: number;

  constructor(
    private readonly ratePerSecond: number,
    private readonly maxBurst: number,
  ) {
    this.tokens = maxBurst;
    this.lastRefill = Date.now();
  }

  async acquire(): Promise<void> {
    while (true) {
      const now = Date.now();
      const elapsed = (now - this.lastRefill) / 1000;
      this.tokens = Math.min(this.maxBurst, this.tokens + elapsed * this.ratePerSecond);
      this.lastRefill = now;
      if (this.tokens >= 1) { this.tokens -= 1; return; }
      await sleep(100);
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}

// Per-method limits (requests per second, max burst)
export const RATE_LIMITS = {
  searchPublicChats:      new RateLimiter(0.5, 3),
  searchPublicPosts:      new RateLimiter(0.1, 1),
  getChat:                new RateLimiter(1.0, 10),
  getChatHistory:         new RateLimiter(1.0, 5),
  getChannelRecommendations: new RateLimiter(0.2, 1),
  getChatSimilar:         new RateLimiter(0.2, 1),
} as const;
```

### `src/client/tdlib-client.ts`

```typescript
import type { SearchResult, SearchQuota, ChannelFull, Message } from '../models/index.js';
import { RATE_LIMITS } from './rate-limiter.js';

const BASE = process.env['TELEGRAM_API_URL'] ?? 'http://localhost:8081';

async function tdlibCall<T>(method: string, params: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${BASE}/api/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`TDLib ${method} failed: ${res.status} ${err}`);
  }
  return (await res.json()) as T;
}

// ─── Search ─────────────────────────────────────

export async function searchPublicChats(
  query: string, limit: number = 50,
): Promise<SearchResult> {
  await RATE_LIMITS.searchPublicChats.acquire();
  const raw = await tdlibCall<RawSearchChats>('searchPublicChats', { query, limit });
  return normalizeSearchChats(raw, query, limit);
}

export async function searchPublicPosts(
  query: string, limit: number = 100, offset: string = '', starCount: number = 0,
): Promise<SearchResult> {
  await RATE_LIMITS.searchPublicPosts.acquire();
  const raw = await tdlibCall<RawSearchPosts>('searchPublicPosts', {
    query, limit, offset, star_count: starCount,
  });
  return normalizeSearchPosts(raw, query, limit);
}

// ─── Channel Info ────────────────────────────────

export async function getChannel(channelId: number): Promise<ChannelFull> {
  await RATE_LIMITS.getChat.acquire();
  const raw = await tdlibCall<RawChat>('getChat', { chat_id: channelId });
  return {
    id: raw.id, username: raw.username ?? null, title: raw.title,
    description: raw.description ?? '', subscriberCount: raw.member_count ?? 0,
    linkedChatId: raw.linked_chat_id ?? null, isVerified: raw.is_verified ?? false,
    creationDate: raw.creation_date ? new Date(raw.creation_date * 1000).toISOString() : null,
    photoUrl: raw.photo?.small?.remote?.id ?? null,
  };
}

// ─── History ─────────────────────────────────────

export async function getChatHistory(
  chatId: number, fromMessageId: number = 0, limit: number = 10,
): Promise<Message[]> {
  await RATE_LIMITS.getChatHistory.acquire();
  const raw = await tdlibCall<RawMessages>('getChatHistory', {
    chat_id: chatId, from_message_id: fromMessageId, limit, offset: 0,
  });
  return (raw.messages ?? []).map((m: RawMessage): Message => ({
    chatId: m.chat_id, messageId: m.id, text: extractText(m),
    publishedAt: new Date(m.date * 1000).toISOString(),
    views: m.views ?? 0, forwards: m.forwards ?? 0,
    repliesCount: m.reply_count ?? 0, reactions: [],
    postUrl: null, // filled later with buildPostUrl
  }));
}

// ─── Recommendations ─────────────────────────────

export async function getSimilarChannels(channelId: number, limit: number = 20): Promise<ChannelFull[]> {
  await RATE_LIMITS.getChatSimilar.acquire();
  const raw = await tdlibCall<{ chat_ids: number[] }>('getChatSimilarChats', { chat_id: channelId });
  const ids = (raw.chat_ids ?? []).slice(0, limit);
  const results: ChannelFull[] = [];
  for (const id of ids) {
    try { results.push(await getChannel(id)); } catch { /* skip */ }
    if (results.length >= limit) break;
  }
  return results;
}

// ─── Quota ───────────────────────────────────────

export async function checkSearchQuota(query: string = ''): Promise<SearchQuota> {
  const raw = await tdlibCall<RawQuota>('searchPublicPosts', { query, limit: 1, offset: '', star_count: 0 });
  return {
    remains: raw.remains ?? 0, totalDaily: raw.total_daily ?? 0,
    waitTill: raw.wait_till ?? null, starsAmount: raw.stars_amount ?? 0,
    queryIsFree: raw.query_is_free ?? false,
  };
}

// ─── Normalizers (private) ────────────────────────

interface RawChannel { id: number; username?: string; title: string; member_count?: number; is_verified?: boolean; }
interface RawChat extends RawChannel { description?: string; linked_chat_id?: number; creation_date?: number; photo?: { small?: { remote?: { id: string } } }; }
interface RawMessage { id: number; chat_id: number; date: number; content?: { text?: { text: string }; caption?: { text: string } }; views?: number; forwards?: number; reply_count?: number; }
interface RawMessages { messages?: RawMessage[]; }
interface RawSearchChats { chat_ids?: number[]; total_count?: number; }
interface RawSearchPosts { messages?: RawMessage[]; total_count?: number; next_offset?: string; remains?: number; total_daily?: number; wait_till?: number; stars_amount?: number; query_is_free?: boolean; }

// ... (normalizer implementations — map raw TDLib responses to our models)
```

## Implementation Steps

### Step 1: Create `src/client/rate-limiter.ts`
### Step 2: Create `src/client/tdlib-client.ts`  
### Step 3: Create `src/client/index.ts` barrel
### Step 4: Write test `tests/client/rate-limiter.test.ts`

```typescript
import { describe, it, expect } from 'vitest';
import { RateLimiter } from '../../src/client/rate-limiter.js';

describe('RateLimiter', () => {
  it('allows burst within limit instantly', async () => {
    const rl = new RateLimiter(1, 5);
    const start = Date.now();
    for (let i = 0; i < 5; i++) await rl.acquire();
    expect(Date.now() - start).toBeLessThan(200);
  });

  it('throttles beyond burst', async () => {
    const rl = new RateLimiter(0.5, 1);
    const start = Date.now();
    await rl.acquire();
    await rl.acquire(); // should wait ~2s
    expect(Date.now() - start).toBeGreaterThanOrEqual(1800);
  });
});
```

## Acceptance Criteria

- [ ] `npm run typecheck` passes — all method signatures correct
- [ ] `npm test` passes — rate limiter tests green
- [ ] `searchPublicChats` returns typed `SearchResult`
- [ ] `searchPublicPosts` passes `star_count=0` and never auto-pays
- [ ] `getChannel` returns `ChannelFull` with all fields mapped
- [ ] `checkSearchQuota` shows remains without executing real search
- [ ] Rate limiter enforces per-method limits (test via timer)
- [ ] All fetch errors caught and returned as typed objects (no unhandled rejections)

## Estimated Time

40 minutes.
