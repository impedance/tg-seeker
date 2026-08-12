import type { Channel, ScoreResult } from '../models/index.js';
import { tierFromScore } from '../models/index.js';

export function jsonFormat(results: readonly { channel: Channel; score: ScoreResult }[]): string {
  return JSON.stringify(
    results.map(({ channel, score }) => ({
      id: channel.id,
      username: channel.username,
      title: channel.title,
      subscriberCount: channel.subscriberCount,
      isVerified: channel.isVerified,
      score: score.total,
      tier: tierFromScore(score.total),
      explanation: score.explanation,
    })),
    null,
    2,
  );
}

export function jsonlFormat(results: readonly { channel: Channel; score: ScoreResult }[]): string {
  return results
    .map(({ channel, score }) =>
      JSON.stringify({
        id: channel.id,
        username: channel.username,
        title: channel.title,
        subscriberCount: channel.subscriberCount,
        score: score.total,
        breakdown: score.breakdown,
      }),
    )
    .join('\n');
}
