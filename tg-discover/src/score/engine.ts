import type { Channel } from '../models/index.js';
import type { ActivityMetrics } from '../enrich/index.js';
import type { ScoreBreakdown, ScoreResult } from '../models/index.js';
import { tierFromScore } from '../models/index.js';
import {
  keywordFactor,
  subscriberFactor,
  activityFactor,
  engagementFactor,
  verificationFactor,
  penaltyFactor,
} from './factors.js';
import type { FactorInput } from './factors.js';

const WEIGHTS = {
  keyword: 0.3,
  subscriber: 0.25,
  activity: 0.2,
  engagement: 0.15,
  verification: 0.05,
} as const;

export function scoreChannel(
  channel: Channel,
  query: string,
  metrics: ActivityMetrics | null = null,
): ScoreResult {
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
    penaltyScore: Math.round(-pen.score * 10) / 10,
  };

  let total = 50.0;
  total += kw.score * WEIGHTS.keyword;
  total += sub.score * WEIGHTS.subscriber;
  total += act.score * WEIGHTS.activity;
  total += eng.score * WEIGHTS.engagement;
  total += ver.score * WEIGHTS.verification;
  total -= pen.score;
  total = Math.max(0, Math.min(100, total));

  const explanation = [
    ...kw.reasons,
    ...sub.reasons,
    ...act.reasons,
    ...eng.reasons,
    ...ver.reasons,
    ...pen.reasons,
  ];

  return { total: Math.round(total * 10) / 10, breakdown, explanation };
}

export function scoreChannels(
  channels: readonly Channel[],
  query: string,
  metricsMap?: Map<number, ActivityMetrics>,
): readonly { channel: Channel; score: ScoreResult }[] {
  const results = channels.map((ch) => ({
    channel: ch,
    score: scoreChannel(ch, query, metricsMap?.get(ch.id) ?? null),
  }));
  results.sort((a, b) => b.score.total - a.score.total);
  return results;
}

export function getTier(score: ScoreResult): ReturnType<typeof tierFromScore> {
  return tierFromScore(score.total);
}
