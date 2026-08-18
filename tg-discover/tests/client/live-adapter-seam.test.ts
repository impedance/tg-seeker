import { describe, expect, it, vi } from 'vitest';
import type { Message } from '../../src/models/message.js';
import type { SearchResult } from '../../src/models/search.js';
import { FixedLiveBudget } from '../../src/application/query-planner.js';

const seams = vi.hoisted(() => ({
  searchPostsInChat: vi.fn(),
  searchGlobalMessagesTg: vi.fn(),
  searchPublicChats: vi.fn(),
}));

vi.mock('../../src/client/tdlib-client.js', () => seams);

import { TelegramLiveSearchAdapter } from '../../src/client/live-adapters.js';

function message(chatId: number, messageId: number): Message {
  return {
    chatId,
    messageId,
    text: 'fixture',
    publishedAt: '2026-08-14T00:00:00.000Z',
    views: 0,
    forwards: 0,
    repliesCount: 0,
    reactions: [],
    postUrl: null,
  };
}

function result(messages: Message[], sourceMethod = 'search-in-chat'): SearchResult {
  return {
    query: {
      query: 'fixture',
      limit: 10,
      filter: 'empty',
      scope: 'posts',
      minDate: null,
      maxDate: null,
    },
    channels: [],
    messages,
    totalCount: messages.length,
    hasMore: false,
    nextOffset: null,
    sourceMethod,
    costStars: 0,
  };
}

describe('live adapter fake seams', () => {
  it('propagates exact-chat scope and keeps only adapter results', async () => {
    seams.searchPostsInChat.mockResolvedValueOnce(result([message(42, 1), message(42, 1)]));
    const budget = new FixedLiveBudget(1, 10);
    const response = await new TelegramLiveSearchAdapter().search({
      query: 'fixture',
      scope: 'posts',
      chatId: 42,
      limit: 10,
      allowLive: true,
      refresh: true,
      budget,
    });

    expect(seams.searchPostsInChat).toHaveBeenCalledWith('fixture', 42, 10);
    expect(response.ok).toBe(true);
    expect(response.value?.results).toHaveLength(1);
    expect(response.value?.results[0]?.chatId).toBe(42);
  });

  it('labels global wrapper fallback as limited and preserves zero cost', async () => {
    seams.searchGlobalMessagesTg.mockResolvedValueOnce({
      messages: [message(7, 3)],
      total: 1,
      queryIsFree: true,
      starsAmount: 0,
    });
    const response = await new TelegramLiveSearchAdapter().search({
      query: 'fixture',
      scope: 'posts',
      chatId: null,
      limit: 10,
      allowLive: true,
      refresh: true,
      budget: new FixedLiveBudget(1, 10),
    });

    expect(response.ok).toBe(true);
    expect(response.value?.source).toBe('tg-cli');
    expect(response.value?.coverage).toBe('limited');
    expect(response.value?.costStars).toBe(0);
  });
});
