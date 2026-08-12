#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import type { Channel, ChannelStatus, ScoreResult } from './models/index.js';
import { searchAll, discoverChannels, searchPosts } from './commands/index.js';
import { enrichBatch } from './enrich/index.js';
import type { EnrichedChannel } from './enrich/index.js';
import { scoreChannels } from './score/index.js';
import {
  initDb,
  upsertChannel,
  listChannels,
  searchFts5,
  saveScore,
  saveSearchQuery,
  saveQueryHit,
  startDiscoveryRun,
  finishDiscoveryRun,
} from './storage/index.js';
import { checkSearchQuota, getChatHistory } from './client/index.js';
import { resolveChannel } from './enrich/index.js';
import { formatChannels } from './export/index.js';
import type { FormatName } from './export/index.js';
import { discoverFrom, buildCrossPromoGraph } from './cross-promo/index.js';
import type Database from 'better-sqlite3';

type Output = { ok: true; data: unknown } | { ok: false; error: string };

function ok(data: unknown): Output {
  return { ok: true, data };
}

function err(msg: string): Output {
  return { ok: false, error: msg };
}

function parseLimit(raw?: string): number {
  const n = parseInt(raw ?? '50', 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 200) : 50;
}

function validateFormat(raw: string | undefined): FormatName {
  const valid: readonly FormatName[] = ['json', 'jsonl', 'csv', 'md', 'toon'];
  if (raw && valid.includes(raw as FormatName)) return raw as FormatName;
  return 'toon';
}

async function cmdSearch(query: string, limit: number, scope: string | undefined): Promise<Output> {
  if (scope === 'posts') {
    const result = await searchPosts(query, limit);
    return ok({
      channels: result.channels,
      messages: result.messages,
      totalCount: result.totalCount,
    });
  }
  const result = await discoverChannels(query, limit);
  return ok({ channels: result.channels, totalCount: result.totalCount, hasMore: result.hasMore });
}

async function cmdChannel(idOrUsername: string): Promise<Output> {
  let channelId: number;

  if (idOrUsername.startsWith('@')) {
    const searchResult = await discoverChannels(idOrUsername.slice(1), 10);
    const found = searchResult.channels.find(
      (ch) => ch.username?.toLowerCase() === idOrUsername.slice(1).toLowerCase(),
    );
    if (!found) return err(`channel not found: ${idOrUsername}`);
    channelId = found.id;
  } else {
    channelId = parseInt(idOrUsername, 10);
    if (!Number.isFinite(channelId)) return err(`invalid channel id: ${idOrUsername}`);
  }

  const full = await resolveChannel(channelId);
  if (!full) return err(`channel not found: ${idOrUsername}`);

  return ok({
    id: full.id,
    username: full.username,
    title: full.title,
    description: full.description,
    subscriberCount: full.subscriberCount,
    isVerified: full.isVerified,
    creationDate: full.creationDate,
    photoUrl: full.photoUrl,
  });
}

function cmdDbInit(): Output {
  const db = initDb();
  db.close();
  return ok({ initialized: true, path: 'discover.db' });
}

function cmdDbList(rawStatus?: string, limit?: number): Output {
  const db = initDb();
  try {
    const validStatuses: readonly ChannelStatus[] = [
      'candidate',
      'selected',
      'ignored',
      'unavailable',
    ];
    let status: ChannelStatus | undefined;
    if (rawStatus && validStatuses.includes(rawStatus as ChannelStatus)) {
      status = rawStatus as ChannelStatus;
    }
    const channels = listChannels(db, status, limit ?? 100);
    return ok({ channels, count: channels.length });
  } finally {
    db.close();
  }
}

function cmdDbStats(): Output {
  const db = initDb();
  try {
    const channelCount = db.prepare('SELECT COUNT(*) as cnt FROM channels').get() as {
      cnt: number;
    };
    const messageCount = db.prepare('SELECT COUNT(*) as cnt FROM messages').get() as {
      cnt: number;
    };
    const queryCount = db.prepare('SELECT COUNT(*) as cnt FROM search_queries').get() as {
      cnt: number;
    };
    const runCount = db.prepare('SELECT COUNT(*) as cnt FROM discovery_runs').get() as {
      cnt: number;
    };
    const byStatus = db
      .prepare('SELECT status, COUNT(*) as cnt FROM channels GROUP BY status')
      .all() as { status: string; cnt: number }[];

    return ok({
      channels: channelCount.cnt,
      messages: messageCount.cnt,
      queries: queryCount.cnt,
      runs: runCount.cnt,
      byStatus,
    });
  } finally {
    db.close();
  }
}

function cmdDbSearch(query: string, limit: number): Output {
  const db = initDb();
  try {
    const messages = searchFts5(db, query, limit);
    return ok({ messages, count: messages.length });
  } finally {
    db.close();
  }
}

async function cmdDbSync(selected: boolean): Promise<Output> {
  const db = initDb();
  try {
    const status: ChannelStatus | undefined = selected ? 'selected' : undefined;
    const channels = listChannels(db, status, 500);
    let syncedMessages = 0;

    for (const ch of channels) {
      try {
        const messages = await getChatHistory(ch.id, 0, 50);
        for (const msg of messages) {
          const { upsertMessage } = await import('./storage/messages.js');
          if (upsertMessage(db, msg)) syncedMessages++;
        }
      } catch {
        // skip channels that fail to sync
      }
    }

    return ok({ syncedMessages, channelsChecked: channels.length });
  } finally {
    db.close();
  }
}

function cmdExport(filePath: string, fmt: FormatName, outputPath?: string): Output {
  if (!existsSync(filePath)) return err(`file not found: ${filePath}`);

  const raw = readFileSync(filePath, 'utf-8');
  const lines = raw.split('\n').filter((l) => l.trim().length > 0);

  const entries: { channel: Channel; score: ScoreResult }[] = [];
  for (const line of lines) {
    try {
      const parsed = JSON.parse(line) as Partial<{ channel: Channel; score: ScoreResult }>;
      if (typeof parsed.channel?.id !== 'number') continue;
      const channel = parsed.channel;
      entries.push({
        channel,
        score: parsed.score ?? {
          total: 0,
          breakdown: {
            keywordScore: 0,
            subscriberScore: 0,
            activityScore: 0,
            engagementScore: 0,
            verificationScore: 0,
            penaltyScore: 0,
          },
          explanation: [],
        },
      });
    } catch {
      // skip invalid lines
    }
  }

  const formatted = formatChannels(entries, fmt, 'export', 'file');

  if (outputPath) {
    writeFileSync(outputPath, formatted, 'utf-8');
    return ok({ written: true, path: outputPath, count: entries.length });
  }

  return ok({ format: fmt, content: formatted, count: entries.length });
}

async function cmdQuota(): Promise<Output> {
  const quota = await checkSearchQuota();
  return ok({
    remains: quota.remains,
    totalDaily: quota.totalDaily,
    waitTill: quota.waitTill,
    starsAmount: quota.starsAmount,
    queryIsFree: quota.queryIsFree,
  });
}

async function cmdCrossPromoDiscoverFrom(idOrUsername: string, limit: number): Promise<Output> {
  let channelId: number;
  let username: string;

  if (idOrUsername.startsWith('@')) {
    username = idOrUsername.slice(1);
    const searchResult = await discoverChannels(username, 10);
    const found = searchResult.channels.find(
      (ch) => ch.username?.toLowerCase() === username.toLowerCase(),
    );
    if (!found) return err(`channel not found: ${idOrUsername}`);
    channelId = found.id;
  } else {
    channelId = parseInt(idOrUsername, 10);
    if (!Number.isFinite(channelId)) return err(`invalid channel id: ${idOrUsername}`);
    username = String(channelId);
  }

  const nodes = await discoverFrom(channelId, username, limit);
  return ok({ discovered: nodes, count: nodes.length });
}

async function cmdCrossPromoGraph(
  seedsRaw: string,
  depth: number,
  limit: number,
  outputPath?: string,
): Promise<Output> {
  const seedNames = seedsRaw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (seedNames.length === 0) return err('no valid seeds in --seeds option');

  const seeds = new Map<string, number>();

  for (const seed of seedNames) {
    if (!seed.startsWith('@')) return err(`invalid seed: ${seed} (must start with @)`);
    const name = seed.slice(1);
    const searchResult = await discoverChannels(name, 5);
    const found = searchResult.channels.find(
      (ch) => ch.username?.toLowerCase() === name.toLowerCase(),
    );
    if (!found) return err(`seed channel not found: ${seed}`);
    seeds.set(name, found.id);
  }

  const result = await buildCrossPromoGraph(seeds, depth, limit);

  const json = JSON.stringify(result, null, 2);

  if (outputPath) {
    writeFileSync(outputPath, json, 'utf-8');
    return ok({
      written: true,
      path: outputPath,
      nodeCount: result.graph.nodes.length,
      edgeCount: result.graph.edges.length,
      spamClusters: result.spamClusters.length,
    });
  }

  return ok(JSON.parse(json) as unknown);
}

async function cmdDiscover(
  query: string,
  limit: number,
  fmt: FormatName,
  save: boolean,
  outputPath?: string,
): Promise<Output> {
  const searchResult = await searchAll([query], limit);

  const channelIds = searchResult.channels.map((ch) => ch.id);
  let enriched: EnrichedChannel[] = [];
  if (channelIds.length > 0) {
    enriched = await enrichBatch(channelIds);
  }

  const metricsMap = new Map(enriched.map((ec) => [ec.channel.id, ec.metrics] as const));
  const scoredChannels =
    enriched.length > 0 ? enriched.map((ec) => ec.channel) : searchResult.channels;
  const scored = scoreChannels(scoredChannels, query, metricsMap);

  let db: Database.Database | null = null;
  if (save) {
    db = initDb();
    const queryId = saveSearchQuery(db, query, 'discover', scored.length);
    const runId = startDiscoveryRun(db, 1);
    let newCount = 0;

    for (const [i, { channel, score: scoreRes }] of scored.entries()) {
      const isNew = upsertChannel(db, channel);
      if (isNew) newCount++;
      saveScore(db, channel.id, queryId, scoreRes);
      saveQueryHit(db, queryId, channel.id, 'discover', i);
    }

    finishDiscoveryRun(db, runId, scored.length, newCount);
    db.close();
  }

  const formatted = formatChannels(scored, fmt, query, 'searchAll');

  if (outputPath) {
    writeFileSync(outputPath, formatted, 'utf-8');
    if (fmt === 'json') {
      return ok({
        written: true,
        path: outputPath,
        count: scored.length,
        scored: JSON.parse(formatted) as unknown,
      });
    }
    return ok({ written: true, path: outputPath, count: scored.length });
  }

  if (fmt === 'json') {
    return ok(JSON.parse(formatted) as unknown);
  }

  return ok({ format: fmt, content: formatted, count: scored.length });
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    options: {
      limit: { type: 'string' as const },
      scope: { type: 'string' as const },
      format: { type: 'string' as const, default: 'json' as const },
      output: { type: 'string' as const },
      status: { type: 'string' as const },
      score: { type: 'boolean' as const, default: false },
      save: { type: 'boolean' as const, default: false },
      selected: { type: 'boolean' as const, default: false },
      seeds: { type: 'string' as const },
      depth: { type: 'string' as const },
    },
    allowPositionals: true as const,
  });

  const sub = positionals[0];
  let result: Output;

  try {
    switch (sub) {
      case 'search': {
        const query = positionals[1];
        if (!query) {
          result = err('missing query');
          break;
        }
        const limit = parseLimit(values.limit);
        const scope = values.scope;
        result = await cmdSearch(query, limit, scope);
        break;
      }
      case 'discover': {
        const query = positionals[1];
        if (!query) {
          result = err('missing query');
          break;
        }
        const limit = parseLimit(values.limit);
        const fmt = validateFormat(values.format);
        const shouldSave = values.save;
        const outputPath = values.output;
        result = await cmdDiscover(query, limit, fmt, shouldSave, outputPath);
        break;
      }
      case 'channel': {
        const id = positionals[1];
        if (!id) {
          result = err('missing channel id or @username');
          break;
        }
        result = await cmdChannel(id);
        break;
      }
      case 'db': {
        const dbSub = positionals[1];
        switch (dbSub) {
          case 'init':
            result = cmdDbInit();
            break;
          case 'search': {
            const q = positionals[2];
            if (!q) {
              result = err('missing search query');
              break;
            }
            result = cmdDbSearch(q, parseLimit(values.limit));
            break;
          }
          case 'stats':
            result = cmdDbStats();
            break;
          case 'list':
            result = cmdDbList(values.status, parseLimit(values.limit));
            break;
          case 'sync':
            result = await cmdDbSync(values.selected);
            break;
          case undefined:
            result = err('no db subcommand specified. Available: init, search, stats, list, sync');
            break;
          default:
            result = err(
              `unknown db subcommand: ${dbSub}. Available: init, search, stats, list, sync`,
            );
        }
        break;
      }
      case 'export': {
        const filePath = positionals[1];
        if (!filePath) {
          result = err('missing file path');
          break;
        }
        result = cmdExport(filePath, validateFormat(values.format), values.output);
        break;
      }
      case 'quota':
        result = await cmdQuota();
        break;
      case 'cross-promo': {
        const sub = positionals[1];
        switch (sub) {
          case 'discover-from': {
            const channel = positionals[2];
            if (!channel) {
              result = err('missing channel @username or id');
              break;
            }
            result = await cmdCrossPromoDiscoverFrom(channel, parseLimit(values.limit));
            break;
          }
          case 'graph': {
            const seedsRaw = values.seeds;
            if (!seedsRaw) {
              result = err('missing --seeds option (comma-separated @usernames)');
              break;
            }
            const depth = values.depth ? Math.min(parseInt(values.depth, 10), 3) : 2;
            if (Number.isNaN(depth) || depth < 1) {
              result = err('--depth must be a positive integer (max 3)');
              break;
            }
            result = await cmdCrossPromoGraph(
              seedsRaw,
              depth,
              parseLimit(values.limit),
              values.output,
            );
            break;
          }
          case undefined:
            result = err('no cross-promo subcommand. Available: discover-from, graph');
            break;
          default:
            result = err(`unknown cross-promo subcommand: ${sub}. Available: discover-from, graph`);
        }
        break;
      }
      case undefined:
        result = err(
          'no command specified. Available: search, discover, channel, db, export, quota, cross-promo',
        );
        break;
      default:
        result = err(
          `unknown command: ${sub}. Available: search, discover, channel, db, export, quota, cross-promo`,
        );
    }
  } catch (e: unknown) {
    result = err(e instanceof Error ? e.message : String(e));
  }

  const json = JSON.stringify(result);
  process.stdout.write(json + '\n');
}

main().catch((e: unknown) => {
  console.error(JSON.stringify({ ok: false, error: e instanceof Error ? e.message : String(e) }));
  process.exit(1);
});
