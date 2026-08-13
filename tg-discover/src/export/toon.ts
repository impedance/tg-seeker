import type { Channel, Message, ScoreResult } from '../models/index.js';
import type { ToonChannel, ToonMessage } from '../models/export.js';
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

export function toToonChannel(ch: Channel, sc: ScoreResult | null): ToonChannel {
  return {
    username: ch.username,
    title: ch.title,
    subscribers: ch.subscriberCount,
    verified: ch.isVerified,
    score: sc ? sc.total : null,
    tier: sc ? tierFromScore(sc.total) : null,
    description: ch.description,
  };
}

export function toToonMessage(m: Message): ToonMessage {
  return {
    messageId: m.messageId,
    chatId: m.chatId,
    date: m.publishedAt ?? '',
    text: m.text ?? '',
    views: m.views,
  };
}

export function toonFormat(
  scored: readonly { channel: Channel; score: ScoreResult | null }[],
  query: string,
  method: string,
): string {
  return [
    `--- search: "${query}" | found: ${String(scored.length)} | method: ${method} ---`,
    '',
    ...scored.map(({ channel, score }) => toonChannel(channel, score)),
  ].join('\n');
}

export function toonMessage(m: Message): string {
  const date = m.publishedAt ? m.publishedAt.slice(0, 10) : '?';
  const text = (m.text ?? '').replace(/\n/g, ' ').slice(0, 120);
  return `MSG | ${String(m.messageId)} | ${date} | ${text}`;
}

export function toonMessages(messages: readonly Message[], query: string, method: string): string {
  return [
    `--- messages: "${query}" | found: ${String(messages.length)} | method: ${method} ---`,
    '',
    ...messages.map(toonMessage),
  ].join('\n');
}
