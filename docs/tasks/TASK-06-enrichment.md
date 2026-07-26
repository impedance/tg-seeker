# TASK-06: Enrichment Pipeline

## Goal

Build the enrichment layer: resolveChannel, getFullChannel, getChannelHistory. Batch mode with chunked parallelism + rate limiting. Output typed `Channel` + `ChannelFull` models.

## Prerequisites

- TASK-03 (tdlib-client)
- TASK-04 (search)

## Module Boundary

```
src/enrich/
├── resolver.ts     # resolveChannel (username→id), getFullChannel
├── history.ts      # getLatestMessages, computeActivityMetrics
├── pipeline.ts     # enrichBatch — chunked parallel orchestration
└── index.ts        # barrel
```

**Rule**: `enrich/` imports `client/` and `models/`. Never from `storage/` or `score/`.

## Gherkin Scenarios (Pareto)

```gherkin
Feature: Enrichment
  Scenario: resolveChannel finds by username
    Given channel @durov exists
    When resolveChannel(client, "@durov")
    Then returns Channel with id < 0 and title "Durov"

  Scenario: resolveChannel returns null for nonexistent
    Given username "@definitely_not_exist_12345"
    When resolveChannel(...)
    Then returns null — no exception

  Scenario: getFullChannel returns subscriber_count
    Given a public channel id
    When getFullChannel(client, id)
    Then result.subscriberCount > 0
    And result.description is set

  Scenario: getLatestMessages computes activity
    Given 10 recent posts with views
    When getLatestMessages(client, chatId, 10)
    Then computeActivityMetrics returns avgViews and lastPostDate

  Scenario: Batch enrichment respects chunk delay
    Given 15 channels to enrich with chunkSize=5, delay=2
    When enrichBatch is called
    Then total time >= 4 seconds (2 chunks × 2s delay)
    And all channels are processed
```

## Contracts

### `src/enrich/resolver.ts`

```typescript
import type { Channel, ChannelFull } from '../models/index.js';
import { getChannel, getSimilarChannels } from '../client/index.js';

export async function resolveChannel(channelId: number): Promise<ChannelFull | null> {
  try {
    return await getChannel(channelId);
  } catch {
    return null;
  }
}

export async function getFullChannel(channelId: number): Promise<ChannelFull | null> {
  return resolveChannel(channelId);
}

export async function getSimilarChannelsBatch(
  channelId: number, limit: number = 20,
): Promise<ChannelFull[]> {
  return getSimilarChannels(channelId, limit);
}
```

### `src/enrich/history.ts`

```typescript
import type { Message } from '../models/index.js';
import { getChatHistory } from '../client/index.js';

export interface ActivityMetrics {
  readonly avgViews: number;
  readonly postsLast7d: number;
  readonly lastPostDate: string | null;
  readonly totalPosts: number;
}

export async function getLatestMessages(
  chatId: number, limit: number = 10,
): Promise<Message[]> {
  return getChatHistory(chatId, 0, limit);
}

export function computeActivityMetrics(messages: readonly Message[]): ActivityMetrics {
  if (messages.length === 0) {
    return { avgViews: 0, postsLast7d: 0, lastPostDate: null, totalPosts: 0 };
  }

  const views = messages.filter(m => m.views > 0).map(m => m.views);
  const avgViews = views.length > 0 ? views.reduce((a, b) => a + b, 0) / views.length : 0;

  const now = new Date();
  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  let postsLast7d = 0;
  let latestDate: string | null = null;

  for (const m of messages) {
    if (!m.publishedAt) continue;
    const d = new Date(m.publishedAt);
    if (isNaN(d.getTime())) continue;
    if (d >= weekAgo) postsLast7d++;
    if (!latestDate || d > new Date(latestDate)) latestDate = m.publishedAt;
  }

  return { avgViews: Math.round(avgViews * 10) / 10, postsLast7d, lastPostDate: latestDate, totalPosts: messages.length };
}
```

### `src/enrich/pipeline.ts`

```typescript
import type { Channel, ChannelFull } from '../models/index.js';
import { resolveChannel, getFullChannel } from './resolver.js';
import { getLatestMessages, computeActivityMetrics, type ActivityMetrics } from './history.js';

export interface EnrichedChannel {
  readonly channel: Channel;
  readonly full: ChannelFull | null;
  readonly messages: ReadonlyArray<import('../models/index.js').Message>;
  readonly metrics: ActivityMetrics;
}

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}

export async function enrichBatch(
  channelIds: readonly number[],
  chunkSize: number = 5,
  chunkDelayMs: number = 2000,
): Promise<EnrichedChannel[]> {
  const results: EnrichedChannel[] = [];

  for (let i = 0; i < channelIds.length; i += chunkSize) {
    const chunk = channelIds.slice(i, i + chunkSize);
    const chunkResults = await Promise.allSettled(
      chunk.map(id => enrichOne(id))
    );

    for (const r of chunkResults) {
      if (r.status === 'fulfilled' && r.value) results.push(r.value);
    }

    if (i + chunkSize < channelIds.length) {
      await sleep(chunkDelayMs);
    }
  }

  return results;
}

async function enrichOne(channelId: number): Promise<EnrichedChannel | null> {
  const full = await getFullChannel(channelId);
  if (!full) return null;

  const messages = await getLatestMessages(channelId, 10).catch(() => []);
  const metrics = computeActivityMetrics(messages);

  const channel: Channel = {
    id: full.id, username: full.username, title: full.title,
    description: full.description || null,
    subscriberCount: full.subscriberCount || null,
    linkedChatId: full.linkedChatId,
    isVerified: full.isVerified,
    creationDate: full.creationDate,
    firstSeenAt: new Date().toISOString(),
    lastSeenAt: new Date().toISOString(),
    lastSyncedMsgId: 0,
    status: 'candidate',
    sourceMethod: 'enrichment',
  };

  return { channel, full, messages, metrics };
}
```

### `src/enrich/index.ts`

```typescript
export { resolveChannel, getFullChannel, getSimilarChannelsBatch } from './resolver.js';
export { getLatestMessages, computeActivityMetrics } from './history.js';
export type { ActivityMetrics } from './history.js';
export { enrichBatch } from './pipeline.js';
export type { EnrichedChannel } from './pipeline.js';
```

## Implementation Steps

### Step 1: Create `src/enrich/resolver.ts`, `history.ts`, `pipeline.ts`, `index.ts`
### Step 2: Write test `tests/enrich/history.test.ts`

```typescript
import { describe, it, expect } from 'vitest';
import { computeActivityMetrics } from '../../src/enrich/history.js';
import type { Message } from '../../src/models/index.js';

function msg(date: string, views: number): Message {
  return { chatId: -1, messageId: 1, text: '', publishedAt: date, views,
    forwards: 0, repliesCount: 0, reactions: [], postUrl: null };
}

describe('computeActivityMetrics', () => {
  it('handles empty', () => {
    expect(computeActivityMetrics([]).avgViews).toBe(0);
  });
  it('computes avg views', () => {
    const msgs = [msg('2026-07-20T00:00:00Z', 100), msg('2026-07-21T00:00:00Z', 200)];
    expect(computeActivityMetrics(msgs).avgViews).toBe(150);
  });
  it('detects recent posts', () => {
    const today = new Date().toISOString();
    expect(computeActivityMetrics([msg(today, 10)]).postsLast7d).toBe(1);
  });
});
```

## Acceptance Criteria

- [ ] `resolveChannel` returns `ChannelFull` for valid ID, null for nonexistent
- [ ] `computeActivityMetrics` correctly counts 7-day window
- [ ] `enrichBatch` processes in chunks with delay
- [ ] Failed channels skipped, successful ones returned (no all-or-nothing)
- [ ] `npm test` — history tests pass

## Estimated Time

30 minutes.
