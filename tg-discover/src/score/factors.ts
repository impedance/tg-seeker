import type { ActivityMetrics } from '../enrich/index.js';
import type { Channel } from '../models/index.js';

const AD_KEYWORDS = [
  'реклама',
  'размещение',
  'прайс',
  'расценки',
  'купить рекламу',
  'заказать рекламу',
];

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
  const title = input.channel.title.toLowerCase();
  const desc = (input.channel.description ?? '').toLowerCase();
  let score = 0;
  const reasons: string[] = [];

  if (q === title) {
    score += 25;
    reasons.push('exact title match');
  } else if (title.includes(q)) {
    score += 20;
    reasons.push('title contains query');
  } else {
    const qWords = q.split(/\s+/);
    const matched = qWords.filter((w) => title.includes(w));
    if (matched.length >= 2) {
      score += 15;
      reasons.push(`title matched ${String(matched.length)} keywords`);
    } else if (matched.length === 1) {
      score += 8;
      reasons.push('partial title match');
    }
  }

  if (desc.includes(q)) {
    score += 5;
    reasons.push('description match');
  } else {
    const qWords = q.split(/\s+/);
    const matched = qWords.filter((w) => desc.includes(w));
    if (matched.length >= 2) {
      score += 3;
      reasons.push('description partial match');
    }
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
  if (!metrics?.lastPostDate) {
    return { score: 10, reasons: ['no activity data'] };
  }
  const days = daysSince(metrics.lastPostDate);
  if (days <= 2) return { score: 100, reasons: [`last post: ${String(days)}d ago — very active`] };
  if (days <= 7) return { score: 80, reasons: [`last post: ${String(days)}d ago — active`] };
  if (days <= 30) return { score: 50, reasons: [`last post: ${String(days)}d ago — moderate`] };
  if (days <= 90) return { score: 20, reasons: [`last post: ${String(days)}d ago — slow`] };
  return { score: 0, reasons: [`last post: ${String(days)}d ago — idle`] };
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
  if (ch.isVerified) {
    score += 40;
    reasons.push('verified');
  }
  const desc = ch.description ?? '';
  if (desc.length > 200) score += 40;
  else if (desc.length > 100) score += 25;
  else if (desc.length > 20) score += 10;
  if (ch.username) score += 20;
  else {
    score -= 10;
    reasons.push('no username');
  }
  if (desc.length > 0) reasons.push(`desc: ${String(desc.length)} chars`);
  return { score: Math.min(100, score), reasons };
}

export function penaltyFactor(ch: Channel): FactorOutput {
  let score = 0;
  const reasons: string[] = [];
  const text = `${ch.title} ${ch.description ?? ''}`.toLowerCase();
  const adHits = AD_KEYWORDS.filter((kw) => text.includes(kw));
  if (adHits.length > 0) {
    score += Math.min(50, adHits.length * 15);
    reasons.push(`ad words: ${adHits.join(', ')}`);
  }
  if (ch.lastSeenAt) {
    const days = daysSince(ch.lastSeenAt);
    if (days > 90) {
      score += 80;
      reasons.push(`dead: ${String(days)}d since seen`);
    }
  }
  const subs = ch.subscriberCount ?? 0;
  if (subs > 0 && subs < 100) {
    score += 15;
    reasons.push('tiny (<100 subs)');
  }
  return { score: Math.min(100, score), reasons };
}

function daysSince(iso: string): number {
  return Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
}
