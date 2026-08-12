import type { Channel, ScoreResult } from '../models/index.js';
import { tierFromScore } from '../models/index.js';

export function fmtSubs(n: number | null): string {
  if (n === null) return '?';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export function toonChannel(ch: Channel, sc: ScoreResult | null): string {
  const l: string[] = [];
  const subs = fmtSubs(ch.subscriberCount);
  const verified = ch.isVerified ? ' ✓' : '';
  const scoreStr = sc ? ` | score: ${String(sc.total)} | tier: ${tierFromScore(sc.total)}` : '';

  l.push(`CHANNEL | @${ch.username ?? '—'} | ${ch.title} | subs: ${subs}${verified}${scoreStr}`);
  if (ch.description) {
    l.push(`  desc: ${ch.description.slice(0, 120).replace(/\n/g, ' ')}`);
  }
  if (sc) {
    l.push(
      `  score: kw=${String(sc.breakdown.keywordScore)} sub=${String(sc.breakdown.subscriberScore)} act=${String(sc.breakdown.activityScore)} eng=${String(sc.breakdown.engagementScore)} ver=${String(sc.breakdown.verificationScore)} pen=${String(sc.breakdown.penaltyScore)} → total=${String(sc.total)}`,
    );
    if (sc.explanation.length > 0) {
      l.push(`  why: ${sc.explanation.slice(0, 5).join(' | ')}`);
    }
  }
  if (ch.username) {
    l.push(`  link: https://t.me/${ch.username}`);
  }
  l.push('');
  return l.join('\n');
}

export function toonFormat(
  scored: readonly { channel: Channel; score: ScoreResult }[],
  query: string,
  method: string,
): string {
  return [
    `--- search: "${query}" | found: ${String(scored.length)} | method: ${method} ---`,
    '',
    ...scored.map(({ channel, score }) => toonChannel(channel, score)),
  ].join('\n');
}
