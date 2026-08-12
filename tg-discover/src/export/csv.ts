import type { Channel, ScoreResult } from '../models/index.js';
import { tierFromScore } from '../models/index.js';

function csvEscape(value: string): string {
  if (value.includes(',') || value.includes('"') || value.includes('\n')) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function csvFormat(results: readonly { channel: Channel; score: ScoreResult }[]): string {
  const header = 'id,username,title,subscribers,score,tier';
  const rows = [header];

  for (const { channel, score } of results) {
    rows.push(
      [
        String(channel.id),
        csvEscape(channel.username ?? ''),
        csvEscape(channel.title),
        channel.subscriberCount?.toString() ?? '',
        String(score.total),
        tierFromScore(score.total),
      ].join(','),
    );
  }

  return rows.join('\n');
}
