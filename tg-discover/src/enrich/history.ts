import type { Message } from '../models/index.js';
import { getChatHistory } from '../client/index.js';

export interface ActivityMetrics {
  readonly avgViews: number;
  readonly postsLast7d: number;
  readonly lastPostDate: string | null;
  readonly totalPosts: number;
}

export async function getLatestMessages(chatId: number, limit = 10): Promise<Message[]> {
  return getChatHistory(chatId, 0, limit);
}

export function computeActivityMetrics(messages: readonly Message[]): ActivityMetrics {
  if (messages.length === 0) {
    return { avgViews: 0, postsLast7d: 0, lastPostDate: null, totalPosts: 0 };
  }

  const views = messages.filter((m) => m.views > 0).map((m) => m.views);
  const avgViews = views.length > 0 ? views.reduce((a, b) => a + b, 0) / views.length : 0;

  const now = new Date();
  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  let postsLast7d = 0;
  let latestDate: string | null = null;

  for (const m of messages) {
    if (!m.publishedAt) continue;
    const d = new Date(m.publishedAt);
    if (isNaN(d.getTime())) continue;
    if (d >= weekAgo) postsLast7d++;
    if (!latestDate || d > new Date(latestDate)) latestDate = m.publishedAt;
  }

  return {
    avgViews: Math.round(avgViews * 10) / 10,
    postsLast7d,
    lastPostDate: latestDate,
    totalPosts: messages.length,
  };
}
