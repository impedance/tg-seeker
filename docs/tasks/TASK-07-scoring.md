# TASK-07: Scoring Engine

## Goal

Implement 6-factor weighted scoring for channels. Pure functions: `scoreChannel(channel, query, metrics) → ScoreResult`. Explainable breakdown — every score point accounted for.

## Prerequisites

- TASK-02 (models — specifically `ScoreResult`, `ScoreBreakdown`, `Tier`)
- TASK-06 (enrichment — `EnrichedChannel`, `ActivityMetrics`)

## Module Boundary

```
src/score/
├── factors.ts     # Individual scoring functions (keyword, subscriber, activity, etc.)
├── engine.ts      # scoreChannel, scoreChannels — main entry
└── index.ts       # barrel
```

**Rule**: `score/` imports only `models/` and `enrich/`. Pure computation, no I/O.

## Scoring Formula

| Factor | Weight | Max Points | Description |
|--------|--------|-----------|-------------|
| Keyword | 0.30 | 25 | Exact/partial match in title + description |
| Subscriber | 0.25 | 25 | log₂(subs) normalized to 0..100 |
| Activity | 0.20 | 20 | Recent posts + posting frequency |
| Engagement | 0.15 | 15 | avgViews / subs ratio (ERR) |
| Verification | 0.05 | 5 | Verified badge + description quality |
| Penalty | −0.10 | — | Ad keywords, dead channel, tiny subs |

Base = 50. Total = 50 + weighted_sum + penalty. Clamp [0..100].

## Gherkin Scenarios (Pareto)

```gherkin
Feature: Scoring
  Scenario: Exact title match gets max keyword score
    Given query="Python вакансии"
    And   channel title="Python вакансии"
    When  scoreChannel(channel, query)
    Then  breakdown.keywordScore is in range [22..25]

  Scenario: Dead channel is heavily penalized
    Given lastPostDate is 120 days ago
    When  scoreChannel(channel, query)
    Then  penaltyScore <= -70
    And   total score is low

  Scenario: High-subscriber verified channel gets A
    Given channel with 500K subs, verified, fresh posts
    When  scoreChannel(channel, query)
    Then  total >= 80
    And   tier is 'A'

  Scenario: Tiny channel with no description gets C/D
    Given subs < 100, no description, no username
    When  scoreChannel(channel, query)
    Then  total < 60

  Scenario: Explanation is never empty
    Given any valid channel + query
    When  scoreChannel(channel, query)
    Then  explanation.length >= 3
```

## Contracts

### `src/score/factors.ts`

```typescript
import type { ScoreBreakdown } from '../models/index.js';
import type { ActivityMetrics } from '../enrich/index.js';
import type { Channel } from '../models/index.js';

const AD_KEYWORDS = ['реклама', 'размещение', 'прайс', 'расценки', 'купить рекламу', 'заказать рекламу'];

export interface FactorInput {
  readonly channel: Channel;
  readonly query: string;
  readonly metrics: ActivityMetrics | null;
}

export interface FactorOutput {
  readonly score: number;
  readonly reasons: readonly string[];
}

export function keywordFactor(input: FactorInput): FactorOutput {
  const q = input.query.toLowerCase();
  const title = (input.channel.title || '').toLowerCase();
  const desc = (input.channel.description || '').toLowerCase();
  let score = 0;
  const reasons: string[] = [];

  if (q === title) { score += 25; reasons.push('exact title match'); }
  else if (title.includes(q)) { score += 20; reasons.push('title contains query'); }
  else {
    const qWords = q.split(/\s+/);
    const matched = qWords.filter(w => title.includes(w));
    if (matched.length >= 2) { score += 15; reasons.push(`title matched ${matched.length} keywords`); }
    else if (matched.length === 1) { score += 8; reasons.push('partial title match'); }
  }

  if (desc.includes(q)) { score += 5; reasons.push('description match'); }
  else {
    const qWords = q.split(/\s+/);
    const matched = qWords.filter(w => desc.includes(w));
    if (matched.length >= 2) { score += 3; reasons.push('description partial match'); }
  }

  return { score: Math.min(25, score), reasons };
}

export function subscriberFactor(subs: number | null): FactorOutput {
  if (!subs || subs <= 0) return { score: 0, reasons: ['no subscriber data'] };
  const raw = Math.min(100, (Math.log2(Math.max(subs, 1)) / Math.log2(1_000_000)) * 100);
  const score = Math.round(raw * 10) / 10;
  return { score, reasons: [`subs: ${subs.toLocaleString()}`] };
}

export function activityFactor(metrics: ActivityMetrics | null): FactorOutput {
  if (!metrics || !metrics.lastPostDate) {
    return { score: 10, reasons: ['no activity data'] };
  }
  const days = daysSince(metrics.lastPostDate);
  if (days <= 2) return { score: 100, reasons: [`last post: ${days}d ago — very active`] };
  if (days <= 7) return { score: 80, reasons: [`last post: ${days}d ago — active`] };
  if (days <= 30) return { score: 50, reasons: [`last post: ${days}d ago — moderate`] };
  if (days <= 90) return { score: 20, reasons: [`last post: ${days}d ago — slow`] };
  return { score: 0, reasons: [`last post: ${days}d ago — idle`] };
}

export function engagementFactor(subs: number | null, avgViews: number | null): FactorOutput {
  if (!subs || !avgViews || subs <= 0) return { score: 10, reasons: ['no engagement data'] };
  const err = (avgViews / subs) * 100;
  const score = Math.min(100, (err / 30) * 100);
  return { score: Math.round(score * 10) / 10, reasons: [`ERR: ${err.toFixed(1)}%`] };
}

export function verificationFactor(ch: Channel): FactorOutput {
  let score = 0;
  const reasons: string[] = [];
  if (ch.isVerified) { score += 40; reasons.push('verified'); }
  const desc = ch.description || '';
  if (desc.length > 200) score += 40;
  else if (desc.length > 100) score += 25;
  else if (desc.length > 20) score += 10;
  if (ch.username) score += 20;
  else { score -= 10; reasons.push('no username'); }
  if (desc.length > 0) reasons.push(`desc: ${desc.length} chars`);
  return { score: Math.min(100, score), reasons };
}

export function penaltyFactor(ch: Channel): FactorOutput {
  let score = 0;
  const reasons: string[] = [];
  const text = `${ch.title || ''} ${ch.description || ''}`.toLowerCase();
  const adHits = AD_KEYWORDS.filter(kw => text.includes(kw));
  if (adHits.length > 0) {
    score -= Math.min(30, adHits.length * 10);
    reasons.push(`ad words: ${adHits.join(', ')}`);
  }
  if (ch.lastSeenAt) {
    const days = daysSince(ch.lastSeenAt);
    if (days > 90) { score -= 80; reasons.push(`dead: ${days}d since seen`); }
  }
  const subs = ch.subscriberCount ?? 0;
  if (subs > 0 && subs < 100) { score -= 15; reasons.push('tiny (<100 subs)'); }
  return { score: Math.max(-100, score), reasons };
}

function daysSince(iso: string): number {
  return Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
}
```

### `src/score/engine.ts`

```typescript
import type { Channel } from '../models/index.js';
import type { ScoreResult, ScoreBreakdown } from '../models/index.js';
import { tierFromScore } from '../models/index.js';
import { keywordFactor, subscriberFactor, activityFactor, engagementFactor, verificationFactor, penaltyFactor } from './factors.js';
import type { FactorInput } from './factors.js';
import type { ActivityMetrics } from '../enrich/index.js';

const WEIGHTS = {
  keyword: 0.30, subscriber: 0.25, activity: 0.20,
  engagement: 0.15, verification: 0.05, penalty: -0.10,
} as const;

export function scoreChannel(channel: Channel, query: string, metrics: ActivityMetrics | null = null): ScoreResult {
  const input: FactorInput = { channel, query, metrics };

  const kw = keywordFactor(input);
  const sub = subscriberFactor(channel.subscriberCount);
  const act = activityFactor(metrics);
  const eng = engagementFactor(channel.subscriberCount, metrics?.avgViews ?? null);
  const ver = verificationFactor(channel);
  const pen = penaltyFactor(channel);

  const breakdown: ScoreBreakdown = {
    keywordScore: Math.round(kw.score * 10) / 10,
    subscriberScore: Math.round(sub.score * 10) / 10,
    activityScore: Math.round(act.score * 10) / 10,
    engagementScore: Math.round(eng.score * 10) / 10,
    verificationScore: Math.round(ver.score * 10) / 10,
    penaltyScore: Math.round(pen.score * 10) / 10,
  };

  let total = 50.0;
  total += kw.score * WEIGHTS.keyword;
  total += sub.score * WEIGHTS.subscriber;
  total += act.score * WEIGHTS.activity;
  total += eng.score * WEIGHTS.engagement;
  total += ver.score * WEIGHTS.verification;
  total += pen.score * WEIGHTS.penalty;
  total = Math.max(0, Math.min(100, total));

  const explanation = [...kw.reasons, ...sub.reasons, ...act.reasons, ...eng.reasons, ...ver.reasons, ...pen.reasons];

  return { total: Math.round(total * 10) / 10, breakdown, explanation };
}

export function scoreChannels(
  channels: readonly Channel[], query: string, metricsMap?: Map<number, ActivityMetrics>,
): ReadonlyArray<{ channel: Channel; score: ScoreResult }> {
  const results = channels.map(ch => ({
    channel: ch,
    score: scoreChannel(ch, query, metricsMap?.get(ch.id) ?? null),
  }));
  results.sort((a, b) => b.score.total - a.score.total);
  return results;
}

export function getTier(score: ScoreResult): ReturnType<typeof tierFromScore> {
  return tierFromScore(score.total);
}
```

### `src/score/index.ts`

```typescript
export { scoreChannel, scoreChannels, getTier } from './engine.js';
export { keywordFactor, subscriberFactor, activityFactor, engagementFactor, verificationFactor, penaltyFactor } from './factors.js';
export type { FactorInput, FactorOutput } from './factors.js';
```

## Implementation Steps

### Step 1: Create `src/score/factors.ts`, `engine.ts`, `index.ts`
### Step 2: Write test `tests/score/engine.test.ts`

```typescript
import { describe, it, expect } from 'vitest';
import { scoreChannel } from '../../src/score/engine.js';
import type { Channel } from '../../src/models/index.js';

function mkChannel(overrides: Partial<Channel> = {}): Channel {
  return {
    id: -1001, username: 'test', title: 'Test', description: 'A test channel',
    subscriberCount: 10000, linkedChatId: null, isVerified: false,
    creationDate: null, firstSeenAt: '2026-01-01', lastSeenAt: '2026-07-25',
    lastSyncedMsgId: 0, status: 'candidate', sourceMethod: 'test',
    ...overrides,
  };
}

describe('scoreChannel', () => {
  it('good channel scores high', () => {
    const ch = mkChannel({ title: 'Python вакансии', subscriberCount: 50000, isVerified: true });
    const result = scoreChannel(ch, 'Python вакансии', { avgViews: 15000, postsLast7d: 5, lastPostDate: new Date().toISOString(), totalPosts: 10 });
    expect(result.total).toBeGreaterThanOrEqual(75);
    expect(result.explanation.length).toBeGreaterThanOrEqual(3);
  });

  it('dead channel scores low', () => {
    const ch = mkChannel({ lastSeenAt: '2025-01-01', subscriberCount: 50 });
    const result = scoreChannel(ch, 'test');
    expect(result.total).toBeLessThan(50);
  });

  it('output is always in [0, 100]', () => {
    const ch = mkChannel();
    const result = scoreChannel(ch, 'test');
    expect(result.total).toBeGreaterThanOrEqual(0);
    expect(result.total).toBeLessThanOrEqual(100);
  });
});
```

## Acceptance Criteria

- [ ] `scoreChannel` возвращает `ScoreResult` с total в [0..100]
- [ ] `breakdown` содержит все 6 sub-scores
- [ ] Веса в сумме дают 1.0 (keyword=0.30, sub=0.25, act=0.20, eng=0.15, ver=0.05, pen=-0.10)
- [ ] Хороший канал (много subs, verified, свежий) → A (>=80)
- [ ] Мёртвый канал → C или D (<60)
- [ ] `explanation` не пуст, минимум 3 строки
- [ ] Все функции чистые (нет I/O, нет DB, нет сети)
- [ ] `npm test` — scoring tests pass

## Estimated Time

35 minutes.
