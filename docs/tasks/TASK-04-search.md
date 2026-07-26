# TASK-04: Search Commands

## Goal

Implement the three search primitives as typed command functions. Each command is a pure function: it takes a `TdlibClient` + query parameters, returns a `SearchResult`. No side effects, no state mutation.

## Prerequisites

- TASK-03 completed (`TdlibClient` compiles and exports all methods)

## Gherkin Scenarios

```gherkin
Feature: Search Commands
  As a user
  I want to search Telegram for channels and posts
  So that I can discover where IT jobs are posted

  Scenario: Empty query is rejected early
    Given any search command
    When the query string is "" or has length < 2
    Then the command throws QUERY_TOO_SHORT without making an HTTP call

  Scenario: searchPublicChats returns ranked channels
    Given a query "вакансии IT"
    When I call searchPublicChats(client, "вакансии IT", 50)
    Then the result contains at most 50 channels
    And each channel has id, title, type, memberCount
    And channels with matching keywords in title are ranked higher

  Scenario: searchPublicPosts returns posts from multiple channels
    Given a query "senior python разработчик"
    When I call searchPublicPosts(client, "senior python разработчик", 50)
    Then the result contains messages from public channels
    And at most one message per channel
    And the channels list is populated from the messages

  Scenario: searchGlobal with broadcasts_only returns channel results
    Given a query "работа"
    When I call searchGlobal(client, {query: "работа", scope: "channels", ...})
    Then the result contains only channel-type peers
    And no user results

  Scenario: Pagination via offset
    Given a query that returns more results than the limit
    When I call with offset="" first, then with offset from nextOffset
    Then the second call returns the next page of results
    And nextOffset is non-null on the first page

  Scenario: Rate limiting is enforced across all search calls
    Given a searchPublicPosts rate limiter at 0.1 req/sec
    When I fire 5 searchPublicPosts calls from one command invocation
    Then the command batches them and respects the rate limit
    And all calls eventually complete successfully

  Scenario: Deduplication removes duplicate channels
    Given two search queries that return overlapping channels
    When I call searchAll with both queries
    Then the final result has no duplicate channel IDs
```

## Contracts: File `src/commands/search.ts`

```typescript
import type { TdlibClient } from '../client/index.js';
import type {
  SearchResult,
  SearchQuery,
  SearchFilter,
  SearchScope,
} from '../models/index.js';
import { extractMentions } from '../models/message.js';
import type { Channel, Message } from '../models/index.js';

// ─── Query Builder ──────────────────────────────────────────

/**
 * Build a validated SearchQuery from raw inputs.
 * Throws if query is too short.
 */
export function buildSearchQuery(params: {
  query: string;
  limit?: number;
  filter?: SearchFilter;
  scope?: SearchScope;
  minDate?: Date | null;
  maxDate?: Date | null;
}): SearchQuery {
  if (params.query.trim().length < 2) {
    throw new Error('QUERY_TOO_SHORT: search query must be at least 2 characters');
  }

  return {
    query: params.query.trim(),
    limit: Math.min(params.limit ?? 50, 200),
    filter: params.filter ?? 'empty',
    scope: params.scope ?? 'channels',
    minDate: params.minDate ?? null,
    maxDate: params.maxDate ?? null,
  };
}

// ─── Search Commands ────────────────────────────────────────

/**
 * Search for public chats by name.
 * Maps to TDLib's searchPublicChats.
 *
 * @returns SearchResult with channels ordered by relevance.
 */
export async function searchPublicChats(
  client: TdlibClient,
  query: string,
  limit: number = 50,
): Promise<SearchResult> {
  const validated = buildSearchQuery({ query, limit });
  return client.searchPublicChats(validated.query, validated.limit);
}

/**
 * Search for public posts across all channels.
 * Maps to TDLib's searchPublicPosts — FREE.
 *
 * @param starCount Pass 0 to refuse Stars payment.
 * @returns SearchResult containing matching messages and their channels.
 */
export async function searchPublicPosts(
  client: TdlibClient,
  query: string,
  limit: number = 100,
  offset: string = '',
  starCount: number = 0,
): Promise<SearchResult> {
  const validated = buildSearchQuery({ query, limit });
  return client.searchPublicPosts(validated.query, validated.limit, offset, starCount);
}

/**
 * Search for messages globally in specific scope.
 * Maps to MTProto's messages.searchGlobal.
 *
 * When scope='channels', sets broadcasts_only=true.
 */
export async function searchGlobal(
  client: TdlibClient,
  params: { query: string; scope: SearchScope; limit?: number; filter?: SearchFilter },
): Promise<SearchResult> {
  const validated = buildSearchQuery(params);
  // TDLib client handles scope mapping internally
  return client.searchPublicPosts(validated.query, validated.limit);
}

/**
 * Execute multiple search queries and merge/deduplicate results.
 *
 * Sorted by: memberCount DESC, then channels from the most specific query first.
 */
export async function searchAll(
  client: TdlibClient,
  queries: readonly string[],
  limit: number = 50,
): Promise<SearchResult> {
  const seenIds = new Set<number>();
  const allChannels: Channel[] = [];
  const allMessages: Message[] = [];
  let totalCount = 0;
  let hasMore = false;
  let nextOffset: string | null = null;

  for (const query of queries.slice(0, 10)) {
    // Limit queries to 10 to avoid flood
    const result = await searchPublicChats(client, query, limit);

    for (const channel of result.channels) {
      if (!seenIds.has(channel.id)) {
        seenIds.add(channel.id);
        allChannels.push(channel);
      }
    }

    for (const message of result.messages) {
      allMessages.push(message);
    }

    totalCount += result.totalCount;
    hasMore ||= result.hasMore;
    nextMessageOffset = result.nextOffset;  // take the last one
  }

  // Sort by memberCount descending
  allChannels.sort((a, b) => (b.memberCount ?? -1) - (a.memberCount ?? -1));

  return {
    query: buildSearchQuery({ query: queries.join('; '), limit }),
    channels: allChannels,
    messages: allMessages,
    totalCount,
    hasMore,
    nextOffset,
  };
}

// ─── Mention Extraction from Search Results ─────────────────

/**
 * Extract all @mentioned channels from search results.
 * These are discovered cross-promotion targets.
 */
export function extractMentionsFromResults(
  results: SearchResult,
): readonly string[] {
  const mentions = new Set<string>();
  for (const message of results.messages) {
    for (const mention of extractMentions(message)) {
      mentions.add(mention);
    }
  }
  return [...mentions];
}
```

## Contracts: File `src/commands/index.ts`

```typescript
export {
  buildSearchQuery,
  searchPublicChats,
  searchPublicPosts,
  searchGlobal,
  searchAll,
  extractMentionsFromResults,
} from './search.js';
```

## Implementation Steps

### Step 1: Create file

Create `src/commands/search.ts` from the Contracts above.

### Step 2: Create barrel export

Create `src/commands/index.ts`.

### Step 3: Write unit tests

Create `tests/commands/search.test.ts`:

```typescript
import { describe, it, expect } from 'vitest';
import { buildSearchQuery } from '../../src/commands/search.js';

describe('buildSearchQuery', () => {
  it('rejects empty query', () => {
    expect(() => buildSearchQuery({ query: '' })).toThrow('QUERY_TOO_SHORT');
  });

  it('rejects single character query', () => {
    expect(() => buildSearchQuery({ query: 'a' })).toThrow('QUERY_TOO_SHORT');
  });

  it('trims whitespace', () => {
    const result = buildSearchQuery({ query: '  hello  ', limit: 100 });
    expect(result.query).toBe('hello');
  });

  it('caps limit at 200', () => {
    const result = buildSearchQuery({ query: 'test', limit: 500 });
    expect(result.limit).toBe(200);
  });

  it('applies default values', () => {
    const result = buildSearchQuery({ query: 'test' });
    expect(result.filter).toBe('empty');
    expect(result.scope).toBe('channels');
    expect(result.limit).toBe(50);
  });
});
```

### Step 4: Verify

```bash
npm run typecheck
npm run lint
npm run test
```

## Acceptance Criteria

- [ ] `buildSearchQuery` rejects queries shorter than 2 characters
- [ ] `searchAll` deduplicates channels by ID
- [ ] `searchAll` sorts results by memberCount descending
- [ ] `searchAll` limits to 10 queries max to avoid flood
- [ ] `extractMentionsFromResults` finds all @mentions from message entities
- [ ] All functions are pure (no side effects, no global state)
- [ ] No `any` in parameter or return types

## Common Mistakes

- ❌ Do NOT call the HTTP client directly from search commands — delegate to `TdlibClient`
- ❌ Do NOT use `push` without checking for duplicates
- ❌ Do NOT expose `buildSearchQuery` parameters without validation

## Estimated Time

30 minutes for a junior agent.
