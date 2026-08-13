import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import type { Message } from '../models/index.js';
import {
  getChatHistoryTg,
  getChatInfoTg,
  searchGlobalMessagesTg,
  type TgCliMessage,
} from '../client/index.js';
import { initDb, upsertMessage } from '../storage/index.js';

export interface HarvestOptions {
  readonly queries: readonly string[];
  readonly channels: readonly string[];
  readonly limit: number;
  readonly cacheDir: string;
  readonly saveDb: boolean;
  readonly grep: readonly string[];
}

export interface HarvestMatch {
  readonly pattern: string;
  readonly count: number;
}

export interface HarvestResult {
  readonly queries: number;
  readonly channels: number;
  readonly messagesCollected: number;
  readonly messagesImported: number;
  readonly cacheFiles: string[];
  readonly matches: HarvestMatch[];
  readonly errors: string[];
}

interface Pattern {
  readonly name: string;
  readonly re: RegExp;
}

const PRESETS: readonly Pattern[] = [
  {
    name: 'money',
    re: /([0-9]+[.,]?[0-9]*\s?(?:тыс|к|млн|₽|руб|\$|€)|CPM|CPF|CPL|ROI|бюджет|за подписчика|за лида|стоимость размещения)/i,
  },
  {
    name: 'pain',
    re: /(слили бюджет|как проверить канал|ищу специалиста|ищу закупщик|готов заплатить|считаем руками|таблица устаревает|TGStat|Telemetr|накрутк|откуда пришли|не знаю куда размещаться|кто может помочь|посев)/i,
  },
];

interface CachedMsg {
  chatId: number | null;
  chat: string;
  title: string;
  msgId: number;
  date: string;
  sender: string | null;
  text: string;
  views: number | null;
  forwards: number | null;
  source: string;
  matched?: string[];
}

function slug(s: string): string {
  const out = s.replace(/[^a-zA-Z0-9а-яА-ЯёЁ_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
  return out || 'x';
}

function toMessage(m: TgCliMessage, chatId: number): Message {
  return {
    chatId,
    messageId: m.id,
    text: m.text ?? null,
    publishedAt: m.date ?? null,
    views: m.views ?? 0,
    forwards: m.forwards ?? 0,
    repliesCount: 0,
    reactions: (m.reactions ?? []).map((r) => ({ emoji: r.emoji, count: r.count })),
    postUrl: null,
  };
}

function ensureChannel(db: Database.Database, id: number, title: string): void {
  db.prepare('INSERT OR IGNORE INTO channels (id, title, source_method, status) VALUES (?,?,?,?)').run(
    id,
    title || String(id),
    'harvest',
    'candidate',
  );
}

export async function runHarvest(opts: HarvestOptions): Promise<HarvestResult> {
  const patterns: Pattern[] = [
    ...PRESETS,
    ...opts.grep.map((g) => ({ name: `grep:${g}`, re: new RegExp(g, 'i') })),
  ];
  mkdirSync(opts.cacheDir, { recursive: true });

  const cacheFiles: string[] = [];
  const all: CachedMsg[] = [];
  const errors: string[] = [];
  let imported = 0;

  const db = opts.saveDb ? initDb() : null;
  const seen = new Set<string>();
  const patternCounts = new Map<string, number>();

  const push = (c: CachedMsg): void => {
    const key = `${String(c.chatId ?? c.chat)}:${String(c.msgId)}`;
    if (seen.has(key)) return;
    seen.add(key);
    all.push(c);
    const text = c.text;
    for (const p of patterns) {
      if (p.re.test(text)) {
        c.matched = c.matched ?? [];
        c.matched.push(p.name);
        patternCounts.set(p.name, (patternCounts.get(p.name) ?? 0) + 1);
      }
    }
  };

  try {
    for (const q of opts.queries) {
      try {
        const { messages } = await searchGlobalMessagesTg(q, opts.limit);
        const file = join(opts.cacheDir, `global-${slug(q)}.jsonl`);
        const lines: string[] = [];
        for (const m of messages) {
          const chatId = m.chatId != null ? Number(m.chatId) : null;
          const title = m.chatTitle ?? String(m.chatId ?? '');
          const c: CachedMsg = {
            chatId,
            chat: title,
            title,
            msgId: m.id,
            date: m.date ?? '',
            sender: m.senderName ?? null,
            text: m.text ?? '',
            views: m.views ?? null,
            forwards: m.forwards ?? null,
            source: `global:${q}`,
          };
          lines.push(JSON.stringify(c));
          push(c);
          if (db && chatId) {
            ensureChannel(db, chatId, title);
            if (upsertMessage(db, toMessage(m, chatId))) imported++;
          }
        }
        if (lines.length > 0) {
          writeFileSync(file, `${lines.join('\n')}\n`, 'utf-8');
          cacheFiles.push(file);
        }
      } catch (e) {
        errors.push(`global "${q}": ${e instanceof Error ? e.message : String(e)}`);
      }
    }

    for (const ch of opts.channels) {
      try {
        const messages = await getChatHistoryTg(ch, opts.limit);
        const info = await getChatInfoTg(ch);
        const chatId = info?.id ?? 0;
        const title = info?.title ?? ch;
        const file = join(opts.cacheDir, `history-${slug(ch)}.jsonl`);
        const lines: string[] = [];
        for (const m of messages) {
          const c: CachedMsg = {
            chatId: chatId || null,
            chat: ch,
            title,
            msgId: m.id,
            date: m.date ?? '',
            sender: m.senderName ?? null,
            text: m.text ?? '',
            views: m.views ?? null,
            forwards: m.forwards ?? null,
            source: `history:${ch}`,
          };
          lines.push(JSON.stringify(c));
          push(c);
          if (db && chatId) {
            ensureChannel(db, chatId, title);
            if (upsertMessage(db, toMessage(m, chatId))) imported++;
          }
        }
        if (lines.length > 0) {
          writeFileSync(file, `${lines.join('\n')}\n`, 'utf-8');
          cacheFiles.push(file);
        }
      } catch (e) {
        errors.push(`history "${ch}": ${e instanceof Error ? e.message : String(e)}`);
      }
    }

    const matched = all.filter((c) => c.matched && c.matched.length > 0);
    if (matched.length > 0) {
      const file = join(opts.cacheDir, 'matches.jsonl');
      writeFileSync(file, `${matched.map((c) => JSON.stringify(c)).join('\n')}\n`, 'utf-8');
      cacheFiles.push(file);
    }
  } finally {
    db?.close();
  }

  const matches: HarvestMatch[] = [...patternCounts.entries()]
    .map(([pattern, count]) => ({ pattern, count }))
    .sort((a, b) => b.count - a.count);

  return {
    queries: opts.queries.length,
    channels: opts.channels.length,
    messagesCollected: all.length,
    messagesImported: imported,
    cacheFiles,
    matches,
    errors,
  };
}
