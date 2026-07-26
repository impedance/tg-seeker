# TASK-04: Search Commands

## Goal

Implement three search primitives + `searchAll` combinator. Pure functions: take `TdlibClient` methods + query → return `SearchResult`. Dedup by channel ID. Never auto-pay Stars.

## Prerequisites

- TASK-02 (models)
- TASK-03 (tdlib-client)

## Module Boundary

```
src/commands/
├── search.ts      # searchPublicChats, searchPublicPosts, searchAll, dedup
└── index.ts       # barrel
```

**Rule**: `commands/` calls `client/` and uses `models/`. No DB calls — search is network-only.

## Gherkin Scenarios (Pareto)

```gherkin
Feature: Search Commands
  Scenario: Empty query is rejected early
    When buildSearchQuery({ query: '', limit: 50 })
    Then throws "QUERY_TOO_SHORT" — no HTTP call made

  Scenario: searchAll deduplicates by channel ID
    Given query1 returns channels [-1001, -1002]
    And   query2 returns channels [-1002, -1003]
    When searchAll(client, ["q1", "q2"])
    Then result.channels has exactly 3 unique IDs

  Scenario: searchAll sorts by subscriberCount desc
    Given channels with subscribers [0, 1000, null, 500]
    When searchAll completed
    Then order is: 1000, 500, 0, null

  Scenario: searchAll limits to 10 queries max
    Given 15 queries passed
    When searchAll executes
    Then only first 10 are sent to protect from flood

  Scenario: searchPublicPosts respects zero-stars
    Given starCount=0
    When searchPublicPosts(client, "query", 100, 0)
    Then never pays Stars
```

## Contracts

### `src/commands/search.ts`

```typescript
import type { SearchQuery, SearchResult, SearchFilter, SearchScope } from '../models/index.js';
import type { Channel, Message } from '../models/index.js';
import {
  searchPublicChats as clientSearchChats,
  searchPublicPosts as clientSearchPosts,
  getChatHistory,
} from '../client/index.js';

// ─── Query Builder ──────────────────────────────

export function buildSearchQuery(params: {
  query: string;
  limit?: number;
  filter?: SearchFilter;
  scope?: SearchScope;
  minDate?: Date | null;
  maxDate?: Date | null;
}): SearchQuery {
  const trimmed = params.query.trim();
  if (trimmed.length < 2) {
    throw new Error(`QUERY_TOO_SHORT: query "${params.query}" must be >= 2 characters`);
  }
  return {
    query: trimmed,
    limit: Math.min(params.limit ?? 50, 200),
    filter: params.filter ?? 'empty',
    scope: params.scope ?? 'channels',
    minDate: params.minDate ?? null,
    maxDate: params.maxDate ?? null,
  };
}

// ─── Search Commands ────────────────────────────

export async function discoverChannels(query: string, limit: number = 50): Promise<SearchResult> {
  const validated = buildSearchQuery({ query, limit });
  return clientSearchChats(validated.query, validated.limit);
}

export async function searchPosts(
  query: string, limit: number = 100, offset: string = '', starCount: number = 0,
): Promise<SearchResult> {
  if (starCount > 0) throw new Error('STARS_NOT_ALLOWED: automatic Stars payment is disabled');
  const validated = buildSearchQuery({ query, limit: Math.min(limit, 100) });
  return clientSearchPosts(validated.query, validated.limit, offset, starCount);
}

// ─── searchAll — Multi-query dedup ──────────────

const MAX_QUERIES = 10;

export async function searchAll(queries: readonly string[], limit: number = 50): Promise<SearchResult> {
  if (queries.length === 0) throw new Error('EMPTY_QUERY_LIST');
  const capped = queries.slice(0, MAX_QUERIES);

  const seenIds = new Set<number>();
  const allChannels: Channel[] = [];
  const allMessages: Message[] = [];
  let totalCount = 0;
  let hasMore = false;
  let nextOffset: string | null = null;
  let costStars = 0;

  for (const q of capped) {
    try {
      const result = await discoverChannels(q, limit);

      for (const channel of result.channels) {
        if (!seenIds.has(channel.id)) {
          seenIds.add(channel.id);
          allChannels.push(channel);
        }
      }
      for (const message of result.messages) allMessages.push(message);

      totalCount += result.totalCount;
      hasMore ||= result.hasMore;
      nextOffset = result.nextOffset;
      costStars += result.costStars;
    } catch (err) {
      // skip individual query errors, continue with remaining
      console.error(`Search failed for "${q}":`, err);
    }
  }

  allChannels.sort((a, b) => (b.subscriberCount ?? -1) - (a.subscriberCount ?? -1));

  return {
    query: buildSearchQuery({ query: capped.join('; '), limit }),
    channels: allChannels,
    messages: allMessages,
    totalCount,
    hasMore,
    nextOffset,
    sourceMethod: 'searchAll',
    costStars,
  };
}

// ─── Text normalization ─────────────────────────

export function normalizeChannelTitle(title: string): string {
  return title.replace(/\s+/g, ' ').trim();
}

export function dedupChannels(channels: readonly Channel[]): Channel[] {
  const seen = new Map<number, Channel>();
  for (const ch of channels) {
    if (!seen.has(ch.id)) seen.set(ch.id, ch);
  }
  return [...seen.values()];
}
```

## Implementation Steps

### Step 1: Create `src/commands/search.ts`
### Step 2: Create `src/commands/index.ts`
### Step 3: Write test `tests/commands/search.test.ts`

```typescript
import { describe, it, expect } from 'vitest';
import { buildSearchQuery, dedupChannels, normalizeChannelTitle } from '../../src/commands/search.js';
import type { Channel } from '../../src/models/index.js';

describe('buildSearchQuery', () => {
  it('rejects empty', () => expect(() => buildSearchQuery({ query: '' })).toThrow('QUERY_TOO_SHORT'));
  it('rejects single char', () => expect(() => buildSearchQuery({ query: 'a' })).toThrow());
  it('trims whitespace', () => expect(buildSearchQuery({ query: '  hi  ' }).query).toBe('hi'));
  it('caps limit at 200', () => expect(buildSearchQuery({ query: 't', limit: 500 }).limit).toBe(200));
  it('defaults', () => {
    const q = buildSearchQuery({ query: 'test' });
    expect(q.filter).toBe('empty');
    expect(q.scope).toBe('channels');
    expect(q.limit).toBe(50);
  });
});

describe('dedupChannels', () => {
  const mk = (id: number): Channel => ({
    id, username: null, title: 'T', description: null, subscriberCount: 0,
    linkedChatId: null, isVerified: false, creationDate: null,
    firstSeenAt: '', lastSeenAt: '', lastSyncedMsgId: 0,
    status: 'candidate', sourceMethod: 'test',
  });
  it('removes duplicates by ID', () => {
    expect(dedupChannels([mk(1), mk(2), mk(1)])).toHaveLength(2);
  });
});

describe('normalizeChannelTitle', () => {
  it('collapses whitespace', () => {
    expect(normalizeChannelTitle('  A   B  ')).toBe('A B');
  });
});
```

## Acceptance Criteria

- [ ] `buildSearchQuery` rejects < 2 chars without network call
- [ ] `searchAll` deduplicates by channel ID
- [ ] `searchAll` sorts by `subscriberCount` descending (nulls last)
- [ ] `searchAll` limits to 10 queries max
- [ ] `searchPosts` throws if `starCount > 0`
- [ ] All functions pure — no side effects beyond client calls
- [ ] `npm test` passes all query builder + dedup tests

## Estimated Time

30 minutes.
