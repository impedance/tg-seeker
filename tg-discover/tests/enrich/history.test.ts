import { describe, it, expect } from 'vitest';
import { computeActivityMetrics } from '../../src/enrich/history.js';
import type { Message } from '../../src/models/index.js';

function msg(date: string, views: number): Message {
  return {
    chatId: -1,
    messageId: 1,
    text: '',
    publishedAt: date,
    views,
    forwards: 0,
    repliesCount: 0,
    reactions: [],
    postUrl: null,
  };
}

describe('computeActivityMetrics', () => {
  it('handles empty', () => {
    expect(computeActivityMetrics([]).avgViews).toBe(0);
  });
  it('computes avg views', () => {
    const msgs = [msg('2026-07-20T00:00:00Z', 100), msg('2026-07-21T00:00:00Z', 200)];
    expect(computeActivityMetrics(msgs).avgViews).toBe(150);
  });
  it('detects recent posts', () => {
    const today = new Date().toISOString();
    expect(computeActivityMetrics([msg(today, 10)]).postsLast7d).toBe(1);
  });
});
