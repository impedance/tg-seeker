import { describe, it, expect } from 'vitest';
import { scoreChannel } from '../../src/score/engine.js';
import type { Channel } from '../../src/models/index.js';

function mkChannel(overrides: Partial<Channel> = {}): Channel {
  return {
    id: -1001,
    username: 'test',
    title: 'Test',
    description: 'A test channel',
    subscriberCount: 10000,
    linkedChatId: null,
    isVerified: false,
    creationDate: null,
    firstSeenAt: '2026-01-01',
    lastSeenAt: '2026-07-25',
    lastSyncedMsgId: 0,
    status: 'candidate',
    sourceMethod: 'test',
    ...overrides,
  };
}

describe('scoreChannel', () => {
  it('good channel scores high', () => {
    const ch = mkChannel({
      title: 'Python вакансии',
      subscriberCount: 50000,
      isVerified: true,
    });
    const result = scoreChannel(ch, 'Python вакансии', {
      avgViews: 15000,
      postsLast7d: 5,
      lastPostDate: new Date().toISOString(),
      totalPosts: 10,
    });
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
