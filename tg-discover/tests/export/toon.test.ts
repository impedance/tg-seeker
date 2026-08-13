import { describe, it, expect } from 'vitest';
import { toonFormat, fmtSubs, toonMessage, toonMessages } from '../../src/export/toon.js';
import { jsonFormat, jsonlFormat } from '../../src/export/json.js';
import { formatMessages } from '../../src/export/index.js';
import type { Channel, Message, ScoreResult } from '../../src/models/index.js';

function mkChannel(overrides: Partial<Channel> = {}): Channel {
  return {
    id: -1001,
    username: 'test_channel',
    title: 'Test Channel',
    description: 'A test channel for export formatting',
    subscriberCount: 5000,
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

function mkScore(overrides: Partial<ScoreResult> = {}): ScoreResult {
  return {
    total: 75,
    breakdown: {
      keywordScore: 20,
      subscriberScore: 15,
      activityScore: 18,
      engagementScore: 12,
      verificationScore: 10,
      penaltyScore: 0,
    },
    explanation: ['exact title match', 'subs: 5K', 'last post: 2d ago'],
    ...overrides,
  };
}

const scored = [
  {
    channel: mkChannel({
      id: -1001,
      username: 'ch1',
      title: 'Channel One',
      subscriberCount: 50000,
      isVerified: true,
    }),
    score: mkScore({ total: 85 }),
  },
  {
    channel: mkChannel({
      id: -1002,
      username: 'ch2',
      title: 'Channel Two',
      subscriberCount: 12000,
    }),
    score: mkScore({ total: 62 }),
  },
  {
    channel: mkChannel({
      id: -1003,
      username: 'ch3',
      title: 'Channel Three',
      subscriberCount: 1500,
    }),
    score: mkScore({ total: 41 }),
  },
  {
    channel: mkChannel({ id: -1004, username: 'ch4', title: 'Channel Four', subscriberCount: 100 }),
    score: mkScore({ total: 18 }),
  },
  {
    channel: mkChannel({
      id: -1005,
      username: 'ch5',
      title: 'Channel Five',
      subscriberCount: 1000000,
    }),
    score: mkScore({ total: 90 }),
  },
];

describe('TOON format', () => {
  it('TOON is more compact than JSON', () => {
    const toon = toonFormat(scored, 'test query', 'searchAll');
    const json = jsonFormat(scored);
    expect(toon.length).toBeLessThan(json.length);
  });

  it('TOON contains header with query and count', () => {
    const toon = toonFormat(scored, 'python jobs', 'searchAll');
    expect(toon).toContain('--- search: "python jobs"');
    expect(toon).toContain('found: 5');
    expect(toon).toContain('method: searchAll');
  });

  it('TOON includes channel usernames and links', () => {
    const toon = toonFormat(scored, 'test', 'searchAll');
    expect(toon).toContain('@ch1');
    expect(toon).toContain('https://t.me/ch1');
    expect(toon).toContain('@ch5');
  });

  it('TOON shows verified badge', () => {
    const toon = toonFormat(scored, 'test', 'searchAll');
    expect(toon).toContain('✓');
  });

  it('TOON shows tier and score', () => {
    const toon = toonFormat(scored, 'test', 'searchAll');
    expect(toon).toContain('tier: A');
    expect(toon).toContain('total=85');
  });
});

describe('JSON format', () => {
  it('JSON is valid parseable JSON', () => {
    const json = jsonFormat(scored);
    const parsed = JSON.parse(json) as unknown[];
    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed.length).toBe(5);
  });

  it('JSONL has one line per result', () => {
    const jsonl = jsonlFormat(scored);
    const lines = jsonl.split('\n').filter(Boolean);
    expect(lines.length).toBe(5);
    for (const line of lines) {
      const parsed = JSON.parse(line) as Record<string, unknown>;
      expect(parsed.id).toBeDefined();
      expect(parsed.username).toBeDefined();
      expect(parsed.score).toBeDefined();
    }
  });
});

describe('fmtSubs', () => {
  it('formats subscriber counts', () => {
    expect(fmtSubs(null)).toBe('?');
    expect(fmtSubs(0)).toBe('0');
    expect(fmtSubs(500)).toBe('500');
    expect(fmtSubs(1500)).toBe('1.5K');
    expect(fmtSubs(50000)).toBe('50.0K');
    expect(fmtSubs(1500000)).toBe('1.5M');
  });
});

function mkMessage(overrides: Partial<Message> = {}): Message {
  return {
    chatId: -1001,
    messageId: 523393,
    text: 'Нужно понять откуда они пришли в канал',
    publishedAt: '2025-09-22T10:00:00.000Z',
    views: 1200,
    forwards: 0,
    repliesCount: 0,
    reactions: [],
    postUrl: null,
    ...overrides,
  };
}

describe('message TOON format', () => {
  it('renders one compact MSG line per message', () => {
    const line = toonMessage(mkMessage());
    expect(line).toBe('MSG | 523393 | 2025-09-22 | Нужно понять откуда они пришли в канал');
  });

  it('truncates text to 120 chars and collapses newlines', () => {
    const long = 'x'.repeat(200);
    const line = toonMessage(mkMessage({ messageId: 1, text: `${long}\nsecond` }));
    expect(line).toHaveLength(`MSG | 1 | 2025-09-22 | ${'x'.repeat(120)}`.length);
    expect(line).not.toContain('\n');
  });

  it('renders header with query and count', () => {
    const out = toonMessages(
      [mkMessage(), mkMessage({ messageId: 2 })],
      'таблица',
      'search-in-chat',
    );
    expect(out).toContain('--- messages: "таблица"');
    expect(out).toContain('found: 2');
    expect(out).toContain('method: search-in-chat');
  });

  it('formatMessages json uses ToonMessage contract', () => {
    const out = formatMessages([mkMessage()], 'json', 'q', 'm');
    const parsed = JSON.parse(out) as Array<{ messageId: number; chatId: number; views: number }>;
    expect(parsed[0]).toEqual({
      messageId: 523393,
      chatId: -1001,
      date: '2025-09-22T10:00:00.000Z',
      text: 'Нужно понять откуда они пришли в канал',
      views: 1200,
    });
  });

  it('formatMessages jsonl has one line per message', () => {
    const out = formatMessages([mkMessage(), mkMessage({ messageId: 2 })], 'jsonl', 'q', 'm');
    const lines = out.split('\n').filter(Boolean);
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      const parsed = JSON.parse(line) as { messageId: number };
      expect(parsed.messageId).toBeDefined();
    }
  });
});
