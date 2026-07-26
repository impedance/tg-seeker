# TASK-03: TDLib REST Client

## Goal

Build a fully typed HTTP client that wraps `telegram-rest-api`. Every API method has an exact TypeScript signature. Every error variant is enumerated. No runtime type errors possible.

## Prerequisites

- TASK-01 completed (project builds)
- TASK-02 completed (models compile)
- `telegram-rest-api` Docker container running (see `docker-compose.yml` or `make up`)

## Architecture

```
┌────────────────┐     HTTP JSON     ┌──────────────────────┐     MTProto     ┌──────────────┐
│  tg-discover   │ ────────────────► │  telegram-rest-api   │ ──────────────► │  Telegram    │
│  (TypeScript)  │ ◄──────────────── │  (TDLib + Go/Rust)   │ ◄────────────── │  API         │
│                │   typed responses  │  localhost:8081      │                 │              │
└────────────────┘                   └──────────────────────┘                 └──────────────┘
```

## Gherkin Scenarios

```gherkin
Feature: TDLib Client
  As a developer
  I want a typed HTTP client for telegram-rest-api
  So that I can call Telegram API methods without writing raw HTTP

  Scenario: Calling a method with wrong parameter types fails at compile time
    Given the client method signature is:
      """typescript
      searchPublicChats(query: string, limit: number): Promise<SearchResult>
      """
    When I try to call "client.searchPublicChats(42, 50)"
    Then TypeScript reports an error because 42 is not a string

  Scenario: Unknown method name is caught at compile time
    Given the client only exposes documented methods
    When I try "client.nonExistentMethod()"
    Then TypeScript reports "Property 'nonExistentMethod' does not exist"

  Scenario: Server returns error code
    Given the telegram-rest-api returns {ok: false, error: "CHANNEL_INVALID"}
    When I call "client.getFullChannel(-999)"
    Then the client throws TdlibApiError with code 'CHANNEL_INVALID'

  Scenario: Network timeout
    Given the telegram-rest-api is unreachable
    When I call any method
    Then the client throws TdlibConnectionError after the configured timeout

  Scenario: FLOOD_WAIT response
    Given the server returns FLOOD_WAIT_32
    When the rate limiter is active
    Then the client waits 32 seconds before retrying
    And retries up to 3 times before giving up

  Scenario: Token bucket rate limiter enforces limits
    Given a rate limiter configured for 2 req/sec with burst 5
    When I fire 10 requests simultaneously
    Then only 5 fire immediately (the burst)
    And the remaining 5 are spread across the next few seconds
    And all 10 eventually succeed
```

## Contracts: Error Types

### File: `src/client/errors.ts`

```typescript
/**
 * All errors thrown by the TDLib client extend this base class.
 */
export abstract class TdlibError extends Error {
  public abstract readonly code: string;
  public abstract readonly retryable: boolean;

  constructor(message: string) {
    super(message);
    this.name = this.constructor.name;
  }
}

/**
 * Telegram API returned an error (e.g., CHANNEL_INVALID, QUERY_TOO_SHORT).
 */
export class TdlibApiError extends TdlibError {
  public readonly code: string;
  public readonly retryable: boolean;
  public readonly details: unknown;

  constructor(code: string, message: string, retryable: boolean, details: unknown = null) {
    super(`API error [${code}]: ${message}`);
    this.code = code;
    this.retryable = retryable;
    this.details = details;
  }
}

/**
 * The telegram-rest-api server is unreachable or returned a non-success HTTP status.
 */
export class TdlibConnectionError extends TdlibError {
  public readonly code = 'CONNECTION_ERROR';
  public readonly retryable = true;

  constructor(message: string) {
    super(`Connection error: ${message}`);
  }
}

/**
 * The telegram-rest-api returned a malformed response.
 */
export class TdlibParseError extends TdlibError {
  public readonly code = 'PARSE_ERROR';
  public readonly retryable = false;

  constructor(message: string) {
    super(`Parse error: ${message}`);
  }
}

/**
 * A FLOOD_WAIT response was received and all retries were exhausted.
 */
export class TdlibFloodError extends TdlibError {
  public readonly code: string;
  public readonly retryable = true;
  public readonly waitSeconds: number;

  constructor(waitSeconds: number) {
    super(`Flood wait: ${waitSeconds}s`);
    this.code = `FLOOD_WAIT_${waitSeconds}`;
    this.waitSeconds = waitSeconds;
  }
}

/**
 * Map of known Telegram error codes to their retryability.
 */
export const TELEGRAM_ERROR_CODES: Readonly<Record<string, boolean>> = {
  CHANNEL_INVALID: false,
  CHANNEL_PRIVATE: false,
  CHAT_NOT_MODIFIED: false,
  QUERY_TOO_SHORT: false,
  SEARCH_QUERY_EMPTY: false,
  FOLDER_ID_INVALID: false,
  INPUT_FILTER_INVALID: false,
  MSG_ID_INVALID: false,
  PEER_ID_INVALID: false,
  FLOOD_WAIT: true,
  FLOOD_PREMIUM_WAIT: true,
  INTERNAL: true,
  TIMEOUT: true,
  CONNECTION_NOT_INITED: true,
};

/**
 * Determine if a Telegram error code is retryable.
 */
export function isRetryable(code: string): boolean {
  if (code.startsWith('FLOOD_WAIT_')) return true;
  return TELEGRAM_ERROR_CODES[code] ?? false;
}

/**
 * Parse error code from raw API response.
 */
export function parseErrorCode(response: Record<string, unknown>): string {
  if (typeof response.error === 'string') return response.error;
  if (
    typeof response.error === 'object' &&
    response.error !== null &&
    typeof (response.error as Record<string, unknown>).code === 'string'
  ) {
    return (response.error as Record<string, string>).code;
  }
  return 'UNKNOWN';
}
```

## Contracts: Rate Limiter

### File: `src/client/rate-limiter.ts`

```typescript
import { setTimeout as sleep } from 'node:timers/promises';

/**
 * Token bucket rate limiter.
 *
 * - maxTokens: maximum burst size (how many requests can fire simultaneously)
 * - refillRate: tokens added per second (sustained rate)
 *
 * Example: new RateLimiter(5, 0.5) means burst of 5 requests,
 * then 1 request every 2 seconds.
 */
export class RateLimiter {
  private tokens: number;
  private lastRefill: number;
  private pending: Array<() => void>;

  constructor(
    private readonly maxTokens: number,
    private readonly refillRate: number,
  ) {
    this.tokens = maxTokens;
    this.lastRefill = Date.now();
    this.pending = [];
  }

  /** Refill tokens based on elapsed time. */
  private refill(): void {
    const now = Date.now();
    const elapsed = (now - this.lastRefill) / 1000;
    this.tokens = Math.min(this.maxTokens, this.tokens + elapsed * this.refillRate);
    this.lastRefill = now;
  }

  /**
   * Acquire a token. Resolves when a token is available.
   * If tokens are available, resolves immediately.
   * Otherwise, queues the caller.
   */
  async acquire(): Promise<void> {
    this.refill();
    if (this.tokens >= 1) {
      this.tokens -= 1;
      return;
    }
    return new Promise<void>((resolve) => {
      this.pending.push(() => {
        this.tokens -= 1;
        resolve();
      });
    });
  }

  /**
   * Try to acquire a token. Returns true if acquired, false if not.
   * Never blocks.
   */
  tryAcquire(): boolean {
    this.refill();
    if (this.tokens >= 1) {
      this.tokens -= 1;
      return true;
    }
    return false;
  }

  /**
   * Release pending waiters if tokens are available.
   * Call this periodically or after each acquire.
   */
  drain(): void {
    this.refill();
    while (this.tokens >= 1 && this.pending.length > 0) {
      const resolve = this.pending.shift()!;
      resolve();
    }
  }
}

/**
 * Per-method rate limit presets.
 * Based on observed Telegram flood limits (conservative).
 */
export const RATE_LIMIT_PRESETS: Readonly<Record<string, RateLimiter>> = {
  'searchPublicChats': new RateLimiter(3, 0.5),   // 1 per 2s, burst 3
  'searchPublicPosts': new RateLimiter(1, 0.1),    // 1 per 10s
  'searchPublicStories': new RateLimiter(1, 0.1),
  'getFullChannel': new RateLimiter(5, 1.0),       // 1 per 1s, burst 5
  'getHistory': new RateLimiter(5, 1.0),            // 1 per 1s, burst 5
  'getChannelRecommendations': new RateLimiter(1, 0.2), // 1 per 5s
  'getSuggestedPosts': new RateLimiter(2, 0.33),   // 1 per 3s, burst 2
  'resolveUsername': new RateLimiter(10, 1.0),     // 1 per 1s, burst 10
  'default': new RateLimiter(1, 0.2),               // 1 per 5s
} as const;
```

## Contracts: TDLib Client

### File: `src/client/tdlib-client.ts`

```typescript
import {
  TdlibApiError,
  TdlibConnectionError,
  TdlibParseError,
  TdlibFloodError,
  parseErrorCode,
  isRetryable,
} from './errors.js';
import { RateLimiter, RATE_LIMIT_PRESETS } from './rate-limiter.js';
import type {
  Channel,
  ChannelFull,
  ChannelType,
  Message,
  SearchResult,
  SearchQuery,
  SearchQuota,
  ChannelStats,
} from '../models/index.js';
import type { DiscoverFromResult } from '../models/graph.js';
import type { PipelineConfig } from '../models/pipeline.js';

// ─── Configuration ──────────────────────────────────────────

export interface TdlibClientConfig {
  readonly baseUrl: string;       // e.g. "http://localhost:8081"
  readonly timeout: number;       // ms, default 30000
  readonly maxRetries: number;    // default 3
  readonly retryDelay: number;    // ms base, default 1000
}

const DEFAULT_CONFIG: TdlibClientConfig = {
  baseUrl: 'http://localhost:8081',
  timeout: 30_000,
  maxRetries: 3,
  retryDelay: 1000,
} as const;

// ─── Response Types ─────────────────────────────────────────

interface TdlibOkResponse<T> {
  ok: true;
  data: T;
}

interface TdlibErrorResponse {
  ok: false;
  error: string | { code: string; message: string };
}

type TdlibResponse<T> = TdlibOkResponse<T> | TdlibErrorResponse;

// ─── Client Class ───────────────────────────────────────────

export class TdlibClient {
  private readonly config: TdlibClientConfig;
  private readonly rateLimiters: Readonly<Record<string, RateLimiter>>;

  constructor(config: Partial<TdlibClientConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.rateLimiters = RATE_LIMIT_PRESETS;
  }

  // ─── Core HTTP ──────────────────────────────────────────────

  /**
   * Make a typed request to the telegram-rest-api.
   * Handles: rate limiting, retries, flood_wait, error parsing.
   */
  private async request<T>(
    method: string,
    params: Readonly<Record<string, unknown>>,
    signal?: AbortSignal,
  ): Promise<T> {
    const limiter = this.rateLimiters[method] ?? this.rateLimiters.default;
    let lastError: Error | null = null;

    for (let attempt = 0; attempt <= this.config.maxRetries; attempt++) {
      if (attempt > 0) {
        const delay = this.config.retryDelay * Math.pow(2, attempt - 1);
        await new Promise((r) => setTimeout(r, delay));
      }

      await limiter.acquire();

      try {
        const url = new URL(`/api/${method}`, this.config.baseUrl);
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), this.config.timeout);
        signal?.addEventListener('abort', () => controller.abort(), { once: true });

        const response = await fetch(url.toString(), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(params),
          signal: controller.signal,
        });

        clearTimeout(timeout);

        if (!response.ok) {
          throw new TdlibConnectionError(
            `HTTP ${response.status}: ${response.statusText}`,
          );
        }

        const raw: unknown = await response.json();
        if (!this.isTdlibResponse(raw)) {
          throw new TdlibParseError('Response is not a valid TDLib envelope');
        }

        if (!raw.ok) {
          const code = parseErrorCode(raw);
          const message =
            typeof raw.error === 'string'
              ? raw.error
              : (raw.error as Record<string, string>).message ?? 'Unknown error';

          if (code.startsWith('FLOOD_WAIT_')) {
            const waitSeconds = Number.parseInt(code.split('_')[2] ?? '0', 10);
            if (attempt < this.config.maxRetries) {
              await new Promise((r) => setTimeout(r, waitSeconds * 1000 + Math.random() * 2000));
              continue;
            }
            throw new TdlibFloodError(waitSeconds);
          }

          throw new TdlibApiError(code, message, isRetryable(code), raw);
        }

        return raw.data as T;
      } catch (error) {
        if (error instanceof TdlibApiError && !error.retryable) {
          throw error; // Don't retry non-retryable errors
        }
        if (error instanceof TdlibFloodError) {
          throw error; // Already handled above
        }
        if (error instanceof TdlibConnectionError && attempt >= this.config.maxRetries) {
          throw error;
        }
        if (error instanceof TdlibParseError) {
          throw error; // Don't retry parse errors
        }
        lastError = error instanceof Error ? error : new Error(String(error));
        // Continue to next attempt for connection errors
      }
    }

    throw lastError ?? new Error('Unknown error');
  }

  private isTdlibResponse(
    value: unknown,
  ): value is TdlibOkResponse<unknown> | TdlibErrorResponse {
    return (
      typeof value === 'object' &&
      value !== null &&
      'ok' in value &&
      typeof (value as Record<string, unknown>).ok === 'boolean'
    );
  }

  // ─── Search Methods ────────────────────────────────────────

  /**
   * Search for public chats by name/query string.
   * Uses TDLib's searchPublicChats under the hood.
   */
  async searchPublicChats(
    query: string,
    limit: number = 50,
  ): Promise<SearchResult> {
    if (query.length < 2) {
      throw new TdlibApiError('QUERY_TOO_SHORT', 'Query must be at least 2 characters', false);
    }
    return this.request<SearchResult>('searchPublicChats', { query, limit });
  }

  /**
   * Search for public posts across all channels.
   * Uses TDLib's searchPublicPosts — FREE, no Premium required.
   * Pass star_count=0 to refuse Stars payment.
   */
  async searchPublicPosts(
    query: string,
    limit: number = 100,
    offset: string = '',
    starCount: number = 0,
  ): Promise<SearchResult> {
    if (query.length < 2) {
      throw new TdlibApiError('QUERY_TOO_SHORT', 'Query must be at least 2 characters', false);
    }
    return this.request<SearchResult>('searchPublicPosts', {
      query,
      limit,
      offset,
      star_count: starCount,
    });
  }

  /**
   * Search messages in a specific chat.
   */
  async searchMessages(
    chatId: number,
    query: string,
    limit: number = 50,
  ): Promise<{ messages: readonly Message[]; totalCount: number }> {
    return this.request('searchChatMessages', {
      chat_id: chatId,
      query,
      limit,
    });
  }

  // ─── Channel Methods ───────────────────────────────────────

  /**
   * Get full channel info including participant count, description, etc.
   */
  async getFullChannel(chatId: number): Promise<ChannelFull> {
    const result = await this.request<ChannelFull>('getFullChannel', {
      chat_id: chatId,
    });
    return result;
  }

  /**
   * Get basic channel info (lighter than getFullChannel).
   */
  async getChannelInfo(chatId: number): Promise<Channel> {
    const result = await this.request<Channel>('getChat', {
      chat_id: chatId,
    });
    return result;
  }

  /**
   * Get message history from a channel.
   */
  async getHistory(
    chatId: number,
    limit: number = 50,
    offsetId: number = 0,
    offsetDate: number = 0,
  ): Promise<{ messages: readonly Message[]; totalCount: number }> {
    return this.request('getChatHistory', {
      chat_id: chatId,
      limit,
      from_message_id: offsetId,
      offset_date: offsetDate,
    });
  }

  /**
   * Get channel statistics from recent messages.
   */
  async getChannelStats(
    chatId: number,
    sampleSize: number = 10,
  ): Promise<ChannelStats> {
    const history = await this.getHistory(chatId, sampleSize);
    const messages = history.messages;

    if (messages.length === 0) {
      return {
        channelId: chatId,
        totalMessages: history.totalCount,
        lastPostDate: null,
        avgViews: 0,
        avgForwards: 0,
        avgReactions: 0,
        postsPerDay: 0,
        sampleSize: 0,
      };
    }

    const totalViews = messages.reduce((sum, m) => sum + m.views, 0);
    const totalForwards = messages.reduce((sum, m) => sum + m.forwards, 0);
    const totalReactions = messages.reduce(
      (sum, m) => sum + (m.reactions?.total ?? 0),
      0,
    );
    const dates = messages.map((m) => m.date.getTime());
    const newest = Math.max(...dates);
    const oldest = Math.min(...dates);
    const daySpan = (newest - oldest) / (24 * 60 * 60 * 1000) || 1;

    return {
      channelId: chatId,
      totalMessages: history.totalCount,
      lastPostDate: messages[0]?.date ?? null,
      avgViews: totalViews / messages.length,
      avgForwards: totalForwards / messages.length,
      avgReactions: totalReactions / messages.length,
      postsPerDay: messages.length / daySpan,
      sampleSize: messages.length,
    };
  }

  /**
   * Get similar channel recommendations.
   * Without chatId, returns channels similar to user's joined channels.
   */
  async getChannelRecommendations(
    chatId?: number,
  ): Promise<readonly Channel[]> {
    return this.request<readonly Channel[]>('getChannelRecommendations', {
      ...(chatId !== undefined ? { chat_id: chatId } : {}),
    });
  }

  /**
   * Resolve a username (@xxx) to a chat ID.
   */
  async resolveUsername(username: string): Promise<number> {
    const clean = username.replace(/^@/, '');
    const result = await this.request<{ id: number }>('searchPublicChat', {
      username: clean,
    });
    return result.id;
  }

  /**
   * Resolve a username to a full Channel object.
   * Returns null if the username doesn't exist.
   */
  async resolveChannel(username: string): Promise<Channel | null> {
    try {
      const id = await this.resolveUsername(username);
      return this.getChannelInfo(id);
    } catch (error) {
      if (
        error instanceof TdlibApiError &&
        (error.code === 'CHANNEL_INVALID' || error.code === 'USERNAME_NOT_OCCUPIED')
      ) {
        return null;
      }
      throw error;
    }
  }

  // ─── Cross-Promotion Methods ───────────────────────────────

  /**
   * Get paid suggested posts from a channel.
   */
  async getSuggestedPosts(
    chatId: number,
    limit: number = 50,
  ): Promise<readonly Message[]> {
    const result = await this.request<{ messages: readonly Message[] }>(
      'getSuggestedPosts',
      { chat_id: chatId, limit },
    );
    return result.messages;
  }

  // ─── Search Quota ──────────────────────────────────────────

  /**
   * Check remaining free search slots for channels.searchPosts.
   */
  async checkSearchQuota(): Promise<SearchQuota> {
    return this.request<SearchQuota>('checkSearchPostsFlood', {});
  }

  // ─── Batch Operations ──────────────────────────────────────

  /**
   * Get full info for multiple channels in parallel.
   * Respects rate limits automatically.
   */
  async batchGetFullChannels(
    chatIds: readonly number[],
    chunkSize: number = 20,
    delayMs: number = 3000,
  ): Promise<ReadonlyMap<number, ChannelFull>> {
    const results = new Map<number, ChannelFull>();

    for (let i = 0; i < chatIds.length; i += chunkSize) {
      const chunk = chatIds.slice(i, i + chunkSize);
      const promises = chunk.map(async (id) => {
        try {
          const full = await this.getFullChannel(id);
          results.set(id, full);
        } catch (error) {
          // Skip failed channels, don't fail the whole batch
          console.warn(`Failed to get full channel ${id}:`, error instanceof Error ? error.message : error);
        }
      });
      await Promise.all(promises);

      if (i + chunkSize < chatIds.length) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }

    return results;
  }
}
```

## Contracts: Factory Function

### File: `src/client/index.ts`

```typescript
export { TdlibClient } from './tdlib-client.js';
export type { TdlibClientConfig } from './tdlib-client.js';
export {
  TdlibError,
  TdlibApiError,
  TdlibConnectionError,
  TdlibParseError,
  TdlibFloodError,
  isRetryable,
} from './errors.js';
export { RateLimiter, RATE_LIMIT_PRESETS } from './rate-limiter.js';
```

## Implementation Steps

### Step 1: Create client files

Create:
- `src/client/errors.ts`
- `src/client/rate-limiter.ts`
- `src/client/tdlib-client.ts`
- `src/client/index.ts`

Copy content from Contracts above.

### Step 2: Install test dependency

```bash
npm install --save-dev undici  # Fetch API for tests
```

### Step 3: Write a simple connectivity test

Create `tests/client.test.ts`:

```typescript
import { describe, it, expect } from 'vitest';
import { TdlibClient } from '../src/client/index.js';

describe('TdlibClient', () => {
  it('should throw connection error when API is not running', async () => {
    const client = new TdlibClient({ baseUrl: 'http://localhost:19999', timeout: 1000 });
    await expect(client.resolveUsername('does_not_exist')).rejects.toThrow();
  });
});
```

### Step 4: Verify compilation

```bash
npm run typecheck
```

Must pass with zero errors.

### Step 5: Verify lint

```bash
npm run lint
```

## Acceptance Criteria

- [ ] `npm run typecheck` passes
- [ ] Every public method has an exact return type (no `Promise<any>`)
- [ ] Every error variant is enumerated in `errors.ts`
- [ ] `RateLimiter` passes a simple token bucket test:
  - With `new RateLimiter(3, 1.0)` (burst 3, 1/sec)
  - 10 sequential acquires take approximately 10 seconds (not instantaneous)
- [ ] `isTdlibResponse` type guard correctly identifies valid response envelopes
- [ ] `parseErrorCode` handles both string and object error formats
- [ ] `batchGetFullChannels` processes in chunks with delays
- [ ] All API methods pass the `query.length < 2` guard before making HTTP calls

## Common Mistakes

- ❌ Do NOT use `any` in response types — use `unknown` and narrow
- ❌ Do NOT skip the rate limiter — `await limiter.acquire()` before every `this.request`
- ❌ Do NOT catch errors silently in `batchGetFullChannels` — log them but don't rethrow
- ❌ Do NOT hardcode `star_count` — make it a parameter with default 0

## Estimated Time

1 hour for a junior agent.
