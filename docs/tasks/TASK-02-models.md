# TASK-02: Models & Type Contracts

## Goal

Define every TypeScript interface, type alias, and discriminant union. Zero `any`. Every field documented. These are the **single source of truth** — all other modules import from here.

## Prerequisites

- TASK-01 completed (`npm run check` passes)

## Module Boundaries

```
src/models/
├── channel.ts     # Channel, ChannelFull, ChannelStatus
├── message.ts     # Message, post URL builder
├── search.ts      # SearchQuery, SearchResult, SearchScope
├── score.ts       # ScoreResult, ScoreBreakdown, Tier
├── pipeline.ts    # DiscoveryRun, PipelineState
├── query.ts       # SavedQuery, QueryHit
└── index.ts       # barrel re-exports
```

## Gherkin Scenarios (Pareto)

```gherkin
Feature: Models
  Scenario: Channel requires id + title
    When I write: const c: Channel = { id: -1001 }
    Then TypeScript errors — missing title

  Scenario: ChannelStatus is discriminated union
    When I try: const s: ChannelStatus = 'archived'
    Then TypeScript errors — not in union

  Scenario: ScoreResult tier is derived from total
    Given ScoreResult with total=82
    When accessing .tier
    Then returns 'A'

  Scenario: SearchResult discriminates by sourceMethod
    Given result.sourceMethod = 'searchGlobal'
    When accessing result.channels
    Then type narrows correctly

  Scenario: Tier type is computed from literal union
    Given tier: Tier
    When comparing tier >= 'B'
    Then TypeScript allows comparison
```

## Contracts

### `src/models/channel.ts`

```typescript
export type ChannelStatus = 'candidate' | 'selected' | 'ignored' | 'unavailable';

export interface Channel {
  readonly id: number;               // Telegram numeric ID (negative)
  readonly username: string | null;
  readonly title: string;
  readonly description: string | null;
  readonly subscriberCount: number | null;
  readonly linkedChatId: number | null;
  readonly isVerified: boolean;
  readonly creationDate: string | null;       // ISO 8601
  readonly firstSeenAt: string;               // ISO 8601
  readonly lastSeenAt: string;                // ISO 8601
  readonly lastSyncedMsgId: number;
  readonly status: ChannelStatus;
  readonly sourceMethod: string;
}

export interface ChannelFull {
  readonly id: number;
  readonly username: string | null;
  readonly title: string;
  readonly description: string;
  readonly subscriberCount: number;
  readonly linkedChatId: number | null;
  readonly isVerified: boolean;
  readonly creationDate: string | null;
  readonly photoUrl: string | null;
}

export const CHANNEL_STATUS = {
  CANDIDATE: 'candidate',
  SELECTED: 'selected',
  IGNORED: 'ignored',
  UNAVAILABLE: 'unavailable',
} as const satisfies Record<string, ChannelStatus>;
```

### `src/models/message.ts`

```typescript
export interface Message {
  readonly chatId: number;
  readonly messageId: number;
  readonly text: string | null;
  readonly publishedAt: string | null;        // ISO 8601
  readonly views: number;
  readonly forwards: number;
  readonly repliesCount: number;
  readonly reactions: ReactionCount[];
  readonly postUrl: string | null;
}

export interface ReactionCount {
  readonly emoji: string;
  readonly count: number;
}

export function buildPostUrl(username: string | null, messageId: number): string | null {
  if (!username) return null;
  return `https://t.me/${username}/${messageId}`;
}

export function extractMentions(text: string): readonly string[] {
  const re = /@([a-zA-Z0-9_]{5,})/g;
  const mentions: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) mentions.push(m[1]);
  return [...new Set(mentions)];
}
```

### `src/models/search.ts`

```typescript
export type SearchScope = 'channels' | 'posts' | 'global';
export type SearchFilter = 'empty' | 'photo' | 'video' | 'document' | 'url';

export interface SearchQuery {
  readonly query: string;
  readonly limit: number;
  readonly filter: SearchFilter;
  readonly scope: SearchScope;
  readonly minDate: Date | null;
  readonly maxDate: Date | null;
}

export interface SearchResult {
  readonly query: SearchQuery;
  readonly channels: Channel[];
  readonly messages: Message[];
  readonly totalCount: number;
  readonly hasMore: boolean;
  readonly nextOffset: string | null;
  readonly sourceMethod: string;
  readonly costStars: number;
}

export interface SearchQuota {
  readonly remains: number;
  readonly totalDaily: number;
  readonly waitTill: number | null;
  readonly starsAmount: number;
  readonly queryIsFree: boolean;
}
```

### `src/models/score.ts`

```typescript
export type Tier = 'A' | 'B' | 'C' | 'D';

export interface ScoreBreakdown {
  readonly keywordScore: number;       // 0..25
  readonly subscriberScore: number;    // 0..25
  readonly activityScore: number;      // 0..20
  readonly engagementScore: number;    // 0..15
  readonly verificationScore: number;  // 0..5
  readonly penaltyScore: number;       // -20..0 (always ≤0)
}

export interface ScoreResult {
  readonly total: number;              // 0..100
  readonly breakdown: ScoreBreakdown;
  readonly explanation: readonly string[];
}

export function tierFromScore(total: number): Tier {
  if (total >= 80) return 'A';
  if (total >= 60) return 'B';
  if (total >= 40) return 'C';
  return 'D';
}

export const TIER_THRESHOLDS: Readonly<Record<Tier, number>> = {
  A: 80, B: 60, C: 40, D: 0,
};
```

### `src/models/query.ts`

```typescript
export interface SavedQuery {
  readonly id: number;
  readonly queryText: string;
  readonly sourceMethod: string;
  readonly createdAt: string;
  readonly status: 'done' | 'failed' | 'rate_limited' | 'payment_required';
  readonly totalResults: number;
}

export interface QueryHit {
  readonly queryId: number;
  readonly chatId: number;
  readonly matchedMessageId: number | null;
  readonly sourceMethod: string;
  readonly telegramRank: number | null;
  readonly localScore: number | null;
}
```

### `src/models/pipeline.ts`

```typescript
export type PipelinePhase = 'idle' | 'searching' | 'enriching' | 'scoring' | 'saving' | 'done';

export interface DiscoveryRun {
  readonly id: number;
  readonly startedAt: string;
  readonly finishedAt: string | null;
  readonly queriesCount: number;
  readonly channelsFound: number;
  readonly channelsNew: number;
  readonly status: 'running' | 'done' | 'failed';
  readonly error: string | null;
}

export interface DiscoveryResult {
  readonly runId: number;
  readonly query: string;
  readonly channelsScored: ReadonlyArray<{
    readonly channel: import('./channel.js').Channel;
    readonly score: import('./score.js').ScoreResult;
  }>;
  readonly totalFound: number;
  readonly newChannels: number;
}
```

### `src/models/index.ts` (barrel)

```typescript
export type { Channel, ChannelFull, ChannelStatus } from './channel.js';
export type { Message, ReactionCount } from './message.js';
export { buildPostUrl, extractMentions } from './message.js';
export type { SearchQuery, SearchResult, SearchScope, SearchFilter, SearchQuota } from './search.js';
export type { ScoreResult, ScoreBreakdown, Tier } from './score.js';
export { tierFromScore, TIER_THRESHOLDS } from './score.js';
export type { SavedQuery, QueryHit } from './query.js';
export type { DiscoveryRun, PipelinePhase, DiscoveryResult } from './pipeline.js';
```

## Implementation Steps

### Step 1: Create all files under `src/models/`
### Step 2: Verify compiles

```bash
npx tsc --noEmit
```

### Step 3: Run lint

```bash
npm run lint
```

### Step 4: Write unit test `tests/models/score.test.ts`

```typescript
import { describe, it, expect } from 'vitest';
import { tierFromScore } from '../../src/models/score.js';

describe('tierFromScore', () => {
  it('returns A for >= 80', () => { expect(tierFromScore(87)).toBe('A'); });
  it('returns B for >= 60', () => { expect(tierFromScore(72)).toBe('B'); });
  it('returns C for >= 40', () => { expect(tierFromScore(55)).toBe('C'); });
  it('returns D for < 40', () => { expect(tierFromScore(20)).toBe('D'); });
  it('handles boundary 80', () => { expect(tierFromScore(80)).toBe('A'); });
  it('handles boundary 0', () => { expect(tierFromScore(0)).toBe('D'); });
  it('handles boundary 100', () => { expect(tierFromScore(100)).toBe('A'); });
});
```

## Acceptance Criteria

- [ ] `npx tsc --noEmit` passes — zero type errors
- [ ] `npm run lint` passes
- [ ] `npm test` passes (score tests)
- [ ] No file imports from outside `models/` (barrel only)
- [ ] All interfaces use `readonly` fields — immutable by contract
- [ ] Every interface has jsdoc comment
- [ ] `ChannelStatus` is a discriminant union — `'candidate' | 'selected' | 'ignored' | 'unavailable'`
- [ ] `Tier` is computed via `tierFromScore()`, never hardcoded

## Estimated Time

25 minutes.
