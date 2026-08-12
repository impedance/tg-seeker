import type { Channel, ScoreResult } from '../models/index.js';
import { tierFromScore } from '../models/index.js';

export function mdFormat(
  results: readonly { channel: Channel; score: ScoreResult }[],
  query: string,
): string {
  const rows = [
    `# tg-discover results: "${query}"`,
    '',
    '| # | Channel | Title | Subs | Score | Tier |',
    '|---|---------|-------|------|-------|------|',
  ];

  for (const [i, { channel, score }] of results.entries()) {
    rows.push(
      [
        `| ${String(i + 1)}`,
        `@${channel.username ?? '—'}`,
        channel.title.slice(0, 40),
        channel.subscriberCount?.toLocaleString() ?? '?',
        String(score.total),
        tierFromScore(score.total),
      ].join(' | ') + ' |',
    );
  }

  return rows.join('\n');
}
