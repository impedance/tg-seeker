import { describe, it, expect } from 'vitest';
import { buildSearchQuery, dedupChannels, normalizeChannelTitle } from '../../src/commands/search.js';
import type { Channel } from '../../src/models/index.js';

describe('buildSearchQuery', () => {
  it('rejects empty', () =>
    expect(() => buildSearchQuery({ query: '' })).toThrow('QUERY_TOO_SHORT'));
  it('rejects single char', () =>
    expect(() => buildSearchQuery({ query: 'a' })).toThrow());
  it('trims whitespace', () =>
    expect(buildSearchQuery({ query: '  hi  ' }).query).toBe('hi'));
  it('caps limit at 200', () =>
    expect(buildSearchQuery({ query: 'te', limit: 500 }).limit).toBe(200));
  it('defaults', () => {
    const q = buildSearchQuery({ query: 'test' });
    expect(q.filter).toBe('empty');
    expect(q.scope).toBe('channels');
    expect(q.limit).toBe(50);
  });
});

describe('dedupChannels', () => {
  const mk = (id: number): Channel => ({
    id,
    username: null,
    title: 'T',
    description: null,
    subscriberCount: 0,
    linkedChatId: null,
    isVerified: false,
    creationDate: null,
    firstSeenAt: '',
    lastSeenAt: '',
    lastSyncedMsgId: 0,
    status: 'candidate',
    sourceMethod: 'test',
  });
  it('removes duplicates by ID', () => {
    expect(dedupChannels([mk(1), mk(2), mk(1)])).toHaveLength(2);
  });
});

describe('normalizeChannelTitle', () => {
  it('collapses whitespace', () => {
    expect(normalizeChannelTitle('  A   B  ')).toBe('A B');
  });
});
