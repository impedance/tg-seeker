import { describe, it, expect } from 'vitest';
import { extractMentionsFromMessages } from '../../src/cross-promo/extract.js';
import type { Message } from '../../src/models/index.js';

function msg(text: string | null): Message {
  return {
    chatId: -1001,
    messageId: 1,
    text,
    publishedAt: '2026-01-01T00:00:00.000Z',
    views: 0,
    forwards: 0,
    repliesCount: 0,
    reactions: [],
    postUrl: null,
  };
}

describe('extractMentionsFromMessages', () => {
  it('extracts @mentions from text', () => {
    const messages = [msg('hello @testchannel and @another_channel check it out')];
    const result = extractMentionsFromMessages(messages);
    expect(result).toHaveLength(2);
    expect(result[0]!.username).toBe('testchannel');
    expect(result[1]!.username).toBe('another_channel');
  });

  it('ignores short mentions (< 5 chars)', () => {
    const messages = [msg('hello @ab and @testchannel')];
    const result = extractMentionsFromMessages(messages);
    expect(result).toHaveLength(1);
    expect(result[0]!.username).toBe('testchannel');
  });

  it('deduplicates same mention', () => {
    const messages = [msg('@testchannel here'), msg('@testchannel there')];
    const result = extractMentionsFromMessages(messages);
    expect(result).toHaveLength(1);
  });

  it('handles empty text', () => {
    const result = extractMentionsFromMessages([msg(null), msg('')]);
    expect(result).toHaveLength(0);
  });

  it('handles empty messages', () => {
    const result = extractMentionsFromMessages([]);
    expect(result).toHaveLength(0);
  });

  it('sets source to mention', () => {
    const messages = [msg('follow @cool_channel')];
    const result = extractMentionsFromMessages(messages);
    expect(result[0]!.source).toBe('mention');
  });
});
