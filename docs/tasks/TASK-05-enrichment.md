# TASK-05: Channel Enrichment & Scoring

## Goal

Enrich discovered channels with full metadata (getFullChannel) and activity stats (getHistory sampling), then score and rank them.

## Prerequisites

- TASK-03 (`TdlibClient` methods: `getFullChannel`, `getHistory`, `getChannelStats`)
- TASK-04 (search commands return `SearchResult` with `Channel[]`)

## Gherkin Scenarios

```gherkin
Feature: Channel Enrichment
  As a user who found candidate channels
  I want to get full info and activity metrics for each channel
  So that I can rank them by usefulness

  Scenario: Enrich a single channel
    Given a Channel with id=1531120804 (myresume_ru)
    When I call enrichChannel(client, channel)
    Then the result includes:
      - full channel info (about, participantCount, photoId)
      - stats (avgViews, avgForwards, postsPerDay, lastPostDate)
      - score breakdown with all components > 0

  Scenario: Batch enrichment respects rate limits
    Given 50 candidate channels
    When I call enrichBatch(client, channels, {chunkSize: 20, delay: 3000})
    Then channels are processed in chunks of 20
    And there is a 3-second delay between chunks
    And failed channels are skipped with a warning, not an error

  Scenario: Enrichment filters out non-channels
    Given a candidate list containing a 'group' type peer and a 'user' type peer
    When enrichment runs
    Then only 'channel' and 'supergroup' types proceed to getFullChannel
    And groups/users are dropped with a debug log

  Scenario: Scoring composite calculation
    Given a channel with:
      - 10000 members
      - avgViews: 5000
      - keywordRelevance: 0.8
      - authorityScore: 3.2
      - pageRank: 0.05
    When I score the channel
    Then the result is approximately:
      log(10000) * 5000 * 0.5 + 0.8 * 100 + 3.2 * 10 + 0.05 * 50

  Scenario: Spam penalty reduces score
    Given a channel marked as spam (spamPenalty > 0)
    When the score is computed
    Then the final score is reduced by the spam penalty

  Scenario: Keyword bonus for IT job channels
    Given a channel titled "Вакансии в IT и Digital"
    When keyword relevance is calculated for ["вакансии", "IT", "разработчик", "удаленно"]
    Then the channel gets a high keyword score (0.6+)

  Scenario: Zero-message channel gets zero stats
    Given a channel with no messages
    When stats are computed
    Then avgViews, avgForwards, postsPerDay are all 0
    And lastPostDate is null
    And sampleSize is 0
```

## Contracts: File `src/pipeline/scorer.ts`

```typescript
import type { Channel, ChannelFull, ChannelStats } from '../models/index.js';
import type { ScoreBreakdown, RankedChannel, DiscoverySource } from '../models/pipeline.js';

/**
 * Calculate keyword relevance score for a channel (0..1).
 * Checks title, description, and about text against target keywords.
 */
export function keywordRelevance(
  channel: Channel,
  full: ChannelFull | null,
  keywords: readonly string[],
): number {
  const texts = [
    channel.title.toLowerCase(),
    channel.description?.toLowerCase() ?? '',
    full?.about.toLowerCase() ?? '',
  ];

  const lowerKeywords = keywords.map((k) => k.toLowerCase());
  let score = 0;

  for (const keyword of lowerKeywords) {
    for (const text of texts) {
      if (text.includes(keyword)) {
        score += 1.0 / keywords.length;
        break;
      }
    }
  }

  // Bonus: title match is worth double
  const titleLower = channel.title.toLowerCase();
  for (const keyword of lowerKeywords) {
    if (titleLower.includes(keyword)) {
      score += 0.5 / keywords.length;
    }
  }

  return Math.min(score, 1.0);
}

/**
 * Compute full score breakdown for a channel.
 *
 * Formula:
 *   score = memberScore + keywordScore + authorityScore + pageRankScore - spamPenalty
 *
 * Where:
 *   memberScore = log10(memberCount + 1) * (avgViews + 1) * 0.5
 *   keywordScore = keywordRelevance * 100
 *   authorityScore = authority * 10
 *   pageRankScore = pageRank * 50
 *   spamPenalty = isSpam ? 200 : 0
 */
export function scoreChannel(params: {
  channel: Channel;
  full: ChannelFull | null;
  stats: ChannelStats | null;
  keywords: readonly string[];
  authorityScore: number;
  pageRank: number;
  isSpam: boolean;
}): ScoreBreakdown {
  const memberScore =
    Math.log10((params.channel.memberCount ?? 0) + 1) *
    ((params.stats?.avgViews ?? 0) + 1) *
    0.5;

  const keywordScore = keywordRelevance(
    params.channel,
    params.full,
    params.keywords,
  ) * 100;

  const authorityScore = params.authorityScore * 10;
  const pageRankScore = params.pageRank * 50;
  const spamPenalty = params.isSpam ? 200 : 0;

  return {
    memberScore,
    keywordScore,
    authorityScore,
    pageRankScore,
    spamPenalty,
  };
}

/**
 * Compute total score from breakdown.
 */
export function totalScore(breakdown: ScoreBreakdown): number {
  return (
    breakdown.memberScore +
    breakdown.keywordScore +
    breakdown.authorityScore +
    breakdown.pageRankScore -
    breakdown.spamPenalty
  );
}

/**
 * Rank a list of channels and return sorted RankedChannel[].
 */
export function rankChannels(params: {
  channels: readonly Channel[];
  fullMap: ReadonlyMap<number, ChannelFull>;
  statsMap: ReadonlyMap<number, ChannelStats>;
  keywords: readonly string[];
  authorityScores: ReadonlyMap<number, number>;
  pageRanks: ReadonlyMap<number, number>;
  spamChannelIds: ReadonlySet<number>;
  source: DiscoverySource;
}): readonly RankedChannel[] {
  const scored: RankedChannel[] = params.channels.map((channel, index) => {
    const breakdown = scoreChannel({
      channel,
      full: params.fullMap.get(channel.id) ?? null,
      stats: params.statsMap.get(channel.id) ?? null,
      keywords: params.keywords,
      authorityScore: params.authorityScores.get(channel.id) ?? 0,
      pageRank: params.pageRanks.get(channel.id) ?? 0,
      isSpam: params.spamChannelIds.has(channel.id),
    });

    return {
      channel,
      full: params.fullMap.get(channel.id) ?? null,
      stats: params.statsMap.get(channel.id) ?? null,
      score: totalScore(breakdown),
      scoreBreakdown: breakdown,
      rank: 0, // filled after sort
      source: params.source,
    };
  });

  // Sort descending by score
  scored.sort((a, b) => b.score - a.score);

  // Assign ranks (1-based)
  for (let i = 0; i < scored.length; i++) {
    scored[i] = { ...scored[i]!, rank: i + 1 };
  }

  return scored;
}
```

## Contracts: File `src/pipeline/filter.ts`

```typescript
import type { Channel } from '../models/index.js';
import type { PipelineConfig } from '../models/pipeline.js';

/**
 * Filter predicate: should this channel proceed to enrichment?
 *
 * Filters out:
 * - Channels with member count below threshold
 * - Non-channel types (groups, users)
 * - Channels with no username (private channels — can't discover from them)
 */
export function isEnrichableCandidate(
  channel: Channel,
  config: PipelineConfig,
): boolean {
  if (channel.type !== 'channel' && channel.type !== 'supergroup') {
    return false;
  }
  if ((channel.memberCount ?? 0) < config.minMemberThreshold) {
    return false;
  }
  return true;
}

/**
 * Filter predicate: is this channel too stale?
 * Stale = last post older than minDaysSinceLastPost.
 */
export function isActiveChannel(
  lastPostDate: Date | null,
  config: PipelineConfig,
): boolean {
  if (lastPostDate === null) return false;
  const daysSince = (Date.now() - lastPostDate.getTime()) / (24 * 60 * 60 * 1000);
  return daysSince <= config.minDaysSinceLastPost;
}

/**
 * Deduplicate channels by ID. Keeps the first occurrence.
 */
export function deduplicateChannels(
  channels: readonly Channel[],
): readonly Channel[] {
  const seen = new Set<number>();
  return channels.filter((c) => {
    if (seen.has(c.id)) return false;
    seen.add(c.id);
    return true;
  });
}
```

## Contracts: File `src/commands/enrich.ts`

```typescript
import type { TdlibClient } from '../client/index.js';
import type {
  Channel,
  ChannelFull,
  ChannelStats,
  RankedChannel,
  DiscoverySource,
} from '../models/index.js';
import type { PipelineConfig } from '../models/pipeline.js';
import { isEnrichableCandidate, deduplicateChannels } from '../pipeline/filter.js';
import { rankChannels } from '../pipeline/scorer.js';

/**
 * Enrich a single channel with full info and stats.
 */
export async function enrichChannel(
  client: TdlibClient,
  channel: Channel,
  sampleSize: number = 10,
): Promise<{ full: ChannelFull | null; stats: ChannelStats | null }> {
  let full: ChannelFull | null = null;
  let stats: ChannelStats | null = null;

  try {
    full = await client.getFullChannel(channel.id);
  } catch (error) {
    // Non-fatal: channel may be private or blocked
    console.warn(
      `Failed to get full channel ${channel.id}:`,
      error instanceof Error ? error.message : error,
    );
  }

  try {
    stats = await client.getChannelStats(channel.id, sampleSize);
  } catch (error) {
    console.warn(
      `Failed to get stats for ${channel.id}:`,
      error instanceof Error ? error.message : error,
    );
  }

  return { full, stats };
}

/**
 * Enrich a batch of channels.
 * Filters, deduplicates, enriches, scores, ranks.
 *
 * @returns RankedChannel[] sorted by score descending.
 */
export async function enrichBatch(
  client: TdlibClient,
  channels: readonly Channel[],
  config: PipelineConfig,
  keywords: readonly string[],
  source: DiscoverySource,
  signal?: AbortSignal,
): Promise<readonly RankedChannel[]> {
  // Step 1: Deduplicate
  const unique = deduplicateChannels(channels);

  // Step 2: Filter
  const candidates = unique.filter((c) => isEnrichableCandidate(c, config));

  // Step 3: Enrich in batches
  const fullMap = await client.batchGetFullChannels(
    candidates.map((c) => c.id),
    20,
    3000,
  );

  const statsMap = new Map<number, ChannelStats>();
  for (const channel of candidates) {
    if (signal?.aborted) break;
    try {
      const stats = await client.getChannelStats(channel.id, config.historySampleSize);
      statsMap.set(channel.id, stats);
    } catch {
      // Skip for stats — non-fatal
    }
  }

  // Step 4: Score and rank
  // Authority and pageRank are zero unless cross-promotion graph was built (TASK-06)
  const authorityScores = new Map<number, number>();
  const pageRanks = new Map<number, number>();
  const spamSet = new Set<number>();

  return rankChannels({
    channels: candidates,
    fullMap,
    statsMap,
    keywords,
    authorityScores,
    pageRanks,
    spamChannelIds: spamSet,
    source,
  });
}
```

## Contracts: File `src/pipeline/index.ts` (barrel)

```typescript
export { scoreChannel, totalScore, rankChannels, keywordRelevance } from './scorer.js';
export { isEnrichableCandidate, isActiveChannel, deduplicateChannels } from './filter.js';
```

## Contracts: File `src/commands/index.ts` (add)

```typescript
export { enrichChannel, enrichBatch } from './enrich.js';
```

## Implementation Steps

### Step 1: Create files

- `src/pipeline/scorer.ts`
- `src/pipeline/filter.ts`
- `src/pipeline/index.ts`
- `src/commands/enrich.ts`

Copy from Contracts above.

### Step 2: Update `src/commands/index.ts`

Add the enrich exports.

### Step 3: Write tests

Create `tests/pipeline/scorer.test.ts`:

```typescript
import { describe, it, expect } from 'vitest';
import { scoreChannel, keywordRelevance } from '../../src/pipeline/scorer.js';
import type { Channel, ChannelFull, ChannelStats } from '../../src/models/index.js';

const mockChannel: Channel = {
  id: 1,
  username: 'test',
  title: 'Вакансии в IT',
  type: 'channel',
  memberCount: 10000,
  description: 'Лучшие IT вакансии каждый день',
  creationDate: null,
};

const mockFull: ChannelFull = {
  ...mockChannel,
  about: 'Agregator IT вакансий с зарплатами',
  memberCount: 10000,
  participantCount: 10000,
  adminCount: 5,
  onlineCount: 200,
  linkedChatId: null,
  inviteLink: null,
  hasScheduled: true,
  canViewStats: false,
  photoId: null,
};

const mockStats: ChannelStats = {
  channelId: 1,
  totalMessages: 5000,
  lastPostDate: new Date(),
  avgViews: 5000,
  avgForwards: 20,
  avgReactions: 15,
  postsPerDay: 5,
  sampleSize: 10,
};

describe('keywordRelevance', () => {
  it('returns 0 for no matches', () => {
    const score = keywordRelevance(mockChannel, null, ['python', 'javascript']);
    expect(score).toBe(0);
  });

  it('returns high score for matching title and description', () => {
    const score = keywordRelevance(mockChannel, mockFull, ['вакансии', 'IT']);
    expect(score).toBeGreaterThan(0.6);
  });

  it('returns higher score for title match', () => {
    const titleScore = keywordRelevance(
      { ...mockChannel, description: null },
      null,
      ['вакансии'],
    );
    const descScore = keywordRelevance(
      { ...mockChannel, title: 'Something else', description: 'вакансии' },
      null,
      ['вакансии'],
    );
    expect(titleScore).toBeGreaterThan(descScore);
  });
});

describe('scoreChannel', () => {
  it('computes positive scores for active channels', () => {
    const breakdown = scoreChannel({
      channel: mockChannel,
      full: mockFull,
      stats: mockStats,
      keywords: ['вакансии', 'IT'],
      authorityScore: 1.5,
      pageRank: 0.03,
      isSpam: false,
    });
    expect(breakdown.memberScore).toBeGreaterThan(0);
    expect(breakdown.keywordScore).toBeGreaterThan(0);
    expect(breakdown.authorityScore).toBe(1.5 * 10);
    expect(breakdown.pageRankScore).toBeCloseTo(1.5, 1);
    expect(breakdown.spamPenalty).toBe(0);
  });

  it('applies spam penalty', () => {
    const breakdown = scoreChannel({
      channel: mockChannel,
      full: mockFull,
      stats: mockStats,
      keywords: ['вакансии', 'IT'],
      authorityScore: 0,
      pageRank: 0,
      isSpam: true,
    });
    expect(breakdown.spamPenalty).toBe(200);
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

- [ ] `keywordRelevance` returns 0..1 inclusive
- [ ] `scoreChannel` formula matches: `log10(m+1) * (avgV+1) * 0.5 + kw*100 + auth*10 + pr*50 - spam`
- [ ] `isEnrichableCandidate` filters out non-channel types and low-member channels
- [ ] `isActiveChannel` returns false for null lastPostDate
- [ ] `deduplicateChannels` preserves order, keeps first occurrence
- [ ] `enrichBatch` processes in chunks with delays between chunks
- [ ] `enrichChannel` never throws — returns null for failed enrichments
- [ ] `rankChannels` returns results sorted by score descending, with 1-based ranks
- [ ] Tests cover: empty channels, maxed-out scores, zero member counts

## Common Mistakes

- ❌ Do NOT use `Math.log` — use `Math.log10` for the member score formula
- ❌ Do NOT throw from `enrichChannel` — failures should produce null, not crash
- ❌ Do NOT calculate memberScore as `log(0)` — always `log10(members + 1)`
- ❌ Do NOT ignore the `signal` parameter in `enrichBatch` — check `signal?.aborted` in loops

## Estimated Time

45 minutes for a junior agent.
