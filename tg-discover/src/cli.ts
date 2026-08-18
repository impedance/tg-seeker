#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { readFileSync, writeFileSync, existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  Channel,
  ChannelStatus,
  CliResult,
  Message,
  ScoreResult,
  SearchQuota,
} from './models/index.js';
import type { ToonMessage } from './models/index.js';
import { discoverChannels, searchPosts, runHarvest } from './commands/index.js';
import { enrichBatch, mergeEnriched } from './enrich/index.js';
import type { EnrichedChannel } from './enrich/index.js';
import { scoreChannels } from './score/index.js';
import {
  initDb,
  upsertChannel,
  listChannels,
  searchFts5,
  searchChannelsFts,
  saveScore,
  saveSearchQuery,
  saveQueryHit,
  startDiscoveryRun,
  finishDiscoveryRun,
  rebuildFts,
} from './storage/index.js';
import {
  checkSearchQuota,
  getChatHistory,
  searchPostsInChat,
  searchPublicChatsTg,
} from './client/index.js';
import { resolveChannel } from './enrich/index.js';
import {
  formatChannels,
  formatChannelsUnscored,
  formatMessages,
  toToonChannel,
  toToonMessage,
} from './export/index.js';
import type { FormatName } from './export/index.js';
import { discoverFrom, buildCrossPromoGraph } from './cross-promo/index.js';
import type Database from 'better-sqlite3';
import { localSearch } from './application/local-search.js';
import type { SearchRequest, SearchScope } from './contracts/search.js';
import {
  defaultSearchPaths,
  JsonlCacheSearch,
  SqliteArchiveSearch,
  SqliteDiscoverySearch,
} from './storage/local-search.js';
import { formatSearchEnvelope } from './export/facade.js';
import {
  CircuitBreaker,
  FixedLiveBudget,
  InMemoryInFlight,
  QueryPlanner,
  SystemClock,
} from './application/query-planner.js';
import { SqlitePlannerLedger } from './storage/planner-ledger.js';
import type { PlannerEntry } from './application/query-planner.js';
import { TelegramLiveSearchAdapter } from './client/index.js';

type Output = { ok: true; data: unknown } | { ok: false; error: string };

async function cmdAgentSearch(
  query: string | undefined,
  values: Record<string, unknown>,
): Promise<Output> {
  const paths = defaultSearchPaths();
  const rawScope = typeof values['scope'] === 'string' ? values['scope'] : 'all';
  const scope = (['all', 'archive', 'discovery', 'channels', 'posts'] as const).includes(
    rawScope as SearchScope,
  )
    ? (rawScope as SearchScope)
    : null;
  const mode = typeof values['mode'] === 'string' ? values['mode'] : 'local';
  const limitRaw = typeof values['limit'] === 'string' ? parseInt(values['limit'], 10) : 50;
  const allowLive = values['allow-live'] === true;
  const refresh = values['refresh'] === true;
  const chatIdRaw = typeof values['chat-id'] === 'string' ? values['chat-id'] : undefined;
  const chatId = chatIdRaw === undefined ? null : Number(chatIdRaw);
  if (
    !query ||
    !scope ||
    !['local', 'live'].includes(mode) ||
    !Number.isFinite(limitRaw) ||
    limitRaw < 1 ||
    (chatId !== null && (!Number.isInteger(chatId) || chatId === 0))
  )
    return err('INVALID_ARGUMENT: expected query, mode, valid scope, chat id and positive limit');
  const request: SearchRequest = {
    query,
    scope,
    mode: 'local',
    limit: Math.min(limitRaw, 200),
    chatId,
    includeStale: true,
  };
  const result = await localSearch(request, {
    archive: new SqliteArchiveSearch(paths.archive),
    discovery: new SqliteDiscoverySearch(paths.discovery),
    cache: new JsonlCacheSearch(paths.cache),
    paths,
  });
  if (!result.ok || !result.value) return err(result.error?.message ?? 'search failed');
  if (mode === 'local') return ok(result.value);
  if (!allowLive || !refresh) {
    return ok({
      ...result.value,
      errors: [
        ...result.value.errors,
        {
          code: 'PERMISSION_DENIED' as const,
          message: 'Live search requires --mode live --allow-live --refresh.',
          retryable: false,
          context: { costStars: 0 },
        },
      ],
    });
  }
  const budgetRaw = typeof values['budget'] === 'string' ? parseInt(values['budget'], 10) : 1;
  const budget = new FixedLiveBudget(
    Number.isFinite(budgetRaw) ? Math.max(1, budgetRaw) : 1,
    request.limit,
  );
  let liveReport: Awaited<ReturnType<TelegramLiveSearchAdapter['search']>>['value'];
  const temporaryLedgerDir = process.env['TG_PLANNER_LEDGER_PATH']
    ? null
    : mkdtempSync(join(tmpdir(), 'tg-seeker-planner-'));
  const ledgerPath =
    process.env['TG_PLANNER_LEDGER_PATH'] ?? join(temporaryLedgerDir ?? tmpdir(), 'ledger.db');
  const ledger = new SqlitePlannerLedger(ledgerPath);
  const planner = new QueryPlanner({
    clock: new SystemClock(),
    inFlight: new InMemoryInFlight(),
    budget,
    ledger,
    circuit: new CircuitBreaker(),
    readDb: (): Promise<PlannerEntry | null> => Promise.resolve(null),
    readCache: (): Promise<PlannerEntry | null> => Promise.resolve(null),
    live: async (): Promise<PlannerEntry> => {
      const live = await new TelegramLiveSearchAdapter().search({
        query: request.query,
        scope: scope === 'channels' ? 'channels' : 'posts',
        chatId: request.chatId,
        limit: request.limit,
        allowLive,
        refresh,
        budget,
        budgetReserved: true,
      });
      if (!live.ok || !live.value) {
        const failure = live.error ?? {
          code: 'UPSTREAM_UNAVAILABLE' as const,
          message: 'Live adapter failed',
        };
        const error = new Error(failure.message);
        Object.assign(error, { code: failure.code });
        throw error;
      }
      liveReport = live.value;
      return {
        records: live.value.results,
        observedAt: Date.parse(live.value.freshness.observedAt),
        stale: false,
        negative: live.value.results.length === 0,
        source: 'live' as const,
      };
    },
    ttlMs: 0,
  });
  let plan: Awaited<ReturnType<QueryPlanner['plan']>>;
  try {
    plan = await planner.plan({
      schemaVersion: 2,
      operation: 'agent-search',
      query: request.query,
      scope,
      chatId: request.chatId,
      limit: request.limit,
      profile: null,
      sourcePolicy: 'live',
      cursor: null,
      allowLive,
      refresh,
      includeStale: request.includeStale,
    });
  } finally {
    ledger.close();
  }
  if (!plan.entry || !liveReport)
    return ok({
      ...result.value,
      errors: [
        ...result.value.errors,
        plan.error
          ? { ...plan.error, context: { ...plan.error.context, costStars: 0 } }
          : undefined,
      ].filter((e): e is NonNullable<typeof e> => e !== undefined),
    });
  return ok({
    ...result.value,
    mode: 'live',
    results: liveReport.results,
    source: liveReport.source,
    coverage: liveReport.coverage,
    liveCalls: plan.liveCalls,
    budget: {
      requested: budget.maxCalls,
      used: budget.snapshot().calls,
      remaining: budget.snapshot().remainingCalls,
    },
    freshness: {
      ...result.value.freshness,
      observedAt: liveReport.freshness.observedAt,
      stale: false,
    },
    errors: [],
  });
}

function ok(data: unknown): Output {
  return { ok: true, data };
}

function err(msg: string): Output {
  return { ok: false, error: msg };
}

const USAGE = `tg-discover — Telegram channel discovery & research

Usage: node dist/cli.js <command> [options]

Commands:
  agent-search <query>     Stable local-first search facade (--format json|toon)
                           --mode local|live --allow-live --refresh --budget N
                           --scope all|archive|discovery|channels|posts --chat-id ID
                           Local mode performs zero live calls; live mode is bounded and opt-in.
  search <query>            Global channel search (--scope posts for messages)
  discover <query>          Full pipeline (search → enrich → score)
  channel <@username|id>    Channel info
  search-in-chat <chat> <q> Messages inside one channel
  research <topic> [kw]     DB-first channels + in-chat messages
  harvest                   Gather messages (global search + channel history) → cache/DB
  db <init|search|stats|list|sync|index>
  export <file>             Convert formats
  quota                     Daily searchPublicPosts quota
  cross-promo ...           Cross-promo graph

harvest options:
  --queries "a,b"           Comma-separated global search queries
  --channels "@ch1,@ch2"    Comma-separated channels to read history from
  --grep "regex"            Extra match patterns
  --limit N                 Results per query/channel (default 50, max 200)
  --cache DIR               Cache directory (default "cache")
  --cache-ttl SECONDS       Cache TTL (default 3600; 0 = never expire)
  --refresh                 Always fetch live and atomically overwrite cache
  --profile NAME            Output filter profile, e.g. vacancies-noise (default: none)
  --save                    Also import into discover.db
  --format F                toon|json|jsonl|csv|md

Cache-first: a repeated harvest with the same params/limit reads the valid
manifest-backed cache without a Telegram call. Result reports source
(cache|live|mixed), cacheAgeMs and filteredCount (profile filtering never
touches the raw cache files).
`;

function parseLimit(raw?: string): number {
  const n = parseInt(raw ?? '50', 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 200) : 50;
}

function validateFormat(raw: string | undefined): FormatName {
  const valid: readonly FormatName[] = ['json', 'jsonl', 'csv', 'md', 'toon'];
  if (raw && valid.includes(raw as FormatName)) return raw as FormatName;
  return 'toon';
}

function toonData(messages: readonly Message[]): ToonMessage[] {
  return messages.map((m) => toToonMessage(m));
}

async function cmdSearch(
  query: string,
  limit: number,
  scope: string | undefined,
  fmt: FormatName,
): Promise<Output> {
  if (scope === 'posts') {
    const result = await searchPosts(query, limit);
    const content = formatMessages(result.messages, fmt, query, result.sourceMethod);
    return ok({
      channels: result.channels,
      messages: toonData(result.messages),
      totalCount: result.totalCount,
      format: fmt,
      content,
    });
  }
  const result = await discoverChannels(query, limit);
  const content = formatChannelsUnscored(result.channels, fmt, query, result.sourceMethod);
  return ok({
    channels: result.channels,
    totalCount: result.totalCount,
    hasMore: result.hasMore,
    format: fmt,
    content,
  });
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

async function resolveChannelId(idOrUsername: string): Promise<number> {
  if (idOrUsername.startsWith('@')) {
    const name = idOrUsername.slice(1).toLowerCase();
    const db = initDb();
    try {
      const row = db
        .prepare('SELECT id FROM channels WHERE lower(username) = ? LIMIT 1')
        .get(name) as { id: number } | undefined;
      if (row) return row.id;
    } finally {
      db.close();
    }
    const result = await searchPublicChatsTg(name, 10);
    const found = result.channels.find((ch) => ch.username?.toLowerCase() === name);
    if (!found) throw new Error(`channel not found: ${idOrUsername}`);
    return found.id;
  }
  const id = parseInt(idOrUsername, 10);
  if (!Number.isFinite(id)) throw new Error(`invalid channel id: ${idOrUsername}`);
  return id;
}

async function cmdSearchInChat(
  chatRef: string,
  query: string,
  limit: number,
  fmt: FormatName,
): Promise<Output> {
  if (query.trim().length < 2) return err('missing query (>= 2 chars)');
  const chatId = await resolveChannelId(chatRef);
  const result = await searchPostsInChat(query, chatId, limit);
  const content = formatMessages(result.messages, fmt, query, result.sourceMethod);
  return ok({
    chatId,
    query,
    messages: toonData(result.messages),
    totalCount: result.totalCount,
    format: fmt,
    content,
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

function cmdDbSearch(query: string, limit: number, fmt: FormatName): Output {
  const db = initDb();
  try {
    const messages = searchFts5(db, query, limit);
    const content = formatMessages(messages, fmt, query, 'db-search');
    return ok({ messages: toonData(messages), count: messages.length, format: fmt, content });
  } finally {
    db.close();
  }
}

async function cmdDbIndex(queriesRaw: readonly string[]): Promise<Output> {
  const queries = queriesRaw
    .flatMap((q) => q.split(','))
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);
  if (queries.length === 0) {
    return err('no queries provided (e.g. db index "бизнес,маркетинг")');
  }
  const db = initDb(undefined, { preindex: true });
  try {
    let channelsTotal = 0;
    let channelsNew = 0;
    const errors: string[] = [];
    for (const q of queries) {
      const queryId = saveSearchQuery(db, q, 'preindex', 0);
      try {
        const result = await searchPublicChatsTg(q, 50);
        for (const ch of result.channels) {
          if (upsertChannel(db, ch)) channelsNew++;
          channelsTotal++;
          saveQueryHit(db, queryId, ch.id, 'preindex', 0);
        }
        db.prepare('UPDATE search_queries SET total_results = ? WHERE id = ?').run(
          result.channels.length,
          queryId,
        );
      } catch (e) {
        errors.push(`${q}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    rebuildFts(db);
    return ok({
      queries: queries.length,
      channelsTotal,
      channelsNew,
      errors,
      enrichmentStatus: 'unavailable',
      attempted: 0,
      succeeded: 0,
      failed: 0,
    });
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
  if (!quota) {
    return ok({ available: false, reason: 'TDLib server unreachable (tg fallback has no quota)' });
  }
  return ok({
    available: true,
    remains: quota.remains,
    totalDaily: quota.totalDaily,
    waitTill: quota.waitTill,
    starsAmount: quota.starsAmount,
    queryIsFree: quota.queryIsFree,
  });
}

async function cmdResearch(
  channelQuery: string,
  messageQuery: string | undefined,
  limit: number,
  fmt: FormatName,
): Promise<Output> {
  const quota: SearchQuota | null = await checkSearchQuota();
  const lowQuota =
    quota !== null &&
    quota.totalDaily > 0 &&
    quota.remains < Math.max(1, Math.round(quota.totalDaily * 0.1));

  const db = initDb();
  let channels: Channel[];
  let source: 'db' | 'live' | 'mixed' = 'db';
  try {
    channels = searchChannelsFts(db, channelQuery, limit);

    if (channels.length < limit && !lowQuota) {
      const live = await discoverChannels(channelQuery, limit);
      const seen = new Set(channels.map((c) => c.id));
      const merged = [...channels];
      for (const ch of live.channels) {
        if (!seen.has(ch.id) && merged.length < limit) {
          seen.add(ch.id);
          merged.push(ch);
        }
      }
      source = merged.length > channels.length ? (channels.length > 0 ? 'mixed' : 'live') : 'db';
      channels = merged;
    }
  } finally {
    db.close();
  }

  const messages: Message[] = [];
  const messageSearch =
    messageQuery && messageQuery.trim().length >= 2 ? messageQuery.trim() : null;
  const serverAvailable = quota !== null;
  const canSearchMessages = serverAvailable && !lowQuota;
  if (messageSearch && canSearchMessages) {
    const top = channels.slice(0, 10);
    for (const ch of top) {
      try {
        const result = await searchPostsInChat(messageSearch, ch.id, 10);
        messages.push(...result.messages);
      } catch {
        // skip channels that fail message search
      }
    }
  }

  const contentParts: string[] = [];
  if (fmt === 'toon') {
    contentParts.push(
      formatChannelsUnscored(channels, 'toon', channelQuery, 'research'),
      messageSearch && messages.length > 0
        ? formatMessages(messages, 'toon', messageSearch, 'research')
        : '',
    );
  }

  const data: Record<string, unknown> = {
    channels: channels.map((c) => toToonChannel(c, null)),
    messages: toonData(messages),
    source,
  };
  if (quota) {
    data['quota'] = {
      available: true,
      remains: quota.remains,
      totalDaily: quota.totalDaily,
      lowQuota,
    };
  } else {
    data['quota'] = { available: false };
  }
  if (messageSearch && !canSearchMessages) {
    data['messagesSkipped'] = serverAvailable
      ? 'Search quota below 10% — in-chat message search skipped (DB channels only).'
      : 'TDLib server unavailable — in-chat message search requires the server (searchPublicPosts).';
  }
  if (fmt === 'toon') {
    data['content'] = contentParts.filter((p) => p.length > 0).join('\n');
  }
  return ok(data);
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
  let db: Database.Database | null = null;
  let channels: Channel[];
  let source: 'db' | 'live' | 'mixed' = 'db';
  try {
    db = initDb();
    channels = searchChannelsFts(db, query, limit);
  } finally {
    db?.close();
    db = null;
  }

  if (channels.length < limit) {
    const live = await discoverChannels(query, limit);
    const seen = new Set(channels.map((c) => c.id));
    const merged = [...channels];
    for (const ch of live.channels) {
      if (!seen.has(ch.id) && merged.length < limit) {
        seen.add(ch.id);
        merged.push(ch);
      }
    }
    source = merged.length > channels.length ? (channels.length > 0 ? 'mixed' : 'live') : 'db';
    channels = merged;
  }

  const channelIds = channels.map((ch) => ch.id);
  let enriched: EnrichedChannel[] = [];
  if (channelIds.length > 0) {
    enriched = await enrichBatch(channelIds);
  }

  const merged = mergeEnriched(channels, enriched);
  const { summary } = merged;
  const scored = scoreChannels(merged.channels, query, merged.metricsMap);
  const enrichmentMeta = {
    enrichmentStatus: summary.status,
    attempted: summary.attempted,
    succeeded: summary.succeeded,
    failed: summary.failed,
  };
  console.error(
    `[discover] enrichment: ${summary.status} (attempted=${String(summary.attempted)} succeeded=${String(summary.succeeded)} failed=${String(summary.failed)})`,
  );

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
        source,
        ...enrichmentMeta,
        scored: JSON.parse(formatted) as unknown,
      });
    }
    return ok({ written: true, path: outputPath, count: scored.length, source, ...enrichmentMeta });
  }

  if (fmt === 'json') {
    return ok({ source, ...enrichmentMeta, results: JSON.parse(formatted) as unknown });
  }

  return ok({ format: fmt, content: formatted, count: scored.length, source, ...enrichmentMeta });
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    options: {
      limit: { type: 'string' as const },
      scope: { type: 'string' as const },
      format: { type: 'string' as const, default: 'toon' as const },
      output: { type: 'string' as const },
      status: { type: 'string' as const },
      score: { type: 'boolean' as const, default: false },
      save: { type: 'boolean' as const, default: false },
      selected: { type: 'boolean' as const, default: false },
      seeds: { type: 'string' as const },
      depth: { type: 'string' as const },
      queries: { type: 'string' as const },
      channels: { type: 'string' as const },
      grep: { type: 'string' as const },
      cache: { type: 'string' as const },
      'cache-ttl': { type: 'string' as const },
      refresh: { type: 'boolean' as const, default: false },
      profile: { type: 'string' as const },
      mode: { type: 'string' as const, default: 'local' as const },
      'chat-id': { type: 'string' as const },
      'allow-live': { type: 'boolean' as const, default: false },
      budget: { type: 'string' as const },
      help: { type: 'boolean' as const, default: false },
    },
    allowPositionals: true as const,
  });

  if (values.help) {
    process.stdout.write(USAGE);
    return;
  }

  const sub = positionals[0];
  let result: Output;

  try {
    switch (sub) {
      case 'help': {
        result = ok({ help: true, usage: USAGE });
        break;
      }
      case 'search': {
        const query = positionals[1];
        if (!query) {
          result = err('missing query');
          break;
        }
        const limit = parseLimit(values.limit);
        const scope = values.scope;
        result = await cmdSearch(query, limit, scope, validateFormat(values.format));
        break;
      }
      case 'agent-search': {
        result = await cmdAgentSearch(positionals[1], values);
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
      case 'search-in-chat': {
        const chatRef = positionals[1];
        const query = positionals[2];
        if (!chatRef || !query) {
          result = err(
            'usage: search-in-chat <@username|chat_id> "<query>" [--limit N] [--format F]',
          );
          break;
        }
        result = await cmdSearchInChat(
          chatRef,
          query,
          parseLimit(values.limit),
          validateFormat(values.format),
        );
        break;
      }
      case 'research': {
        const channelQuery = positionals[1];
        const messageQuery = positionals[2];
        if (!channelQuery) {
          result = err('missing channel query (usage: research "<topic>" ["<in-chat keyword>"])');
          break;
        }
        result = await cmdResearch(
          channelQuery,
          messageQuery,
          parseLimit(values.limit),
          validateFormat(values.format),
        );
        break;
      }
      case 'harvest': {
        const queries = (values.queries ?? '')
          .split(',')
          .map((s) => s.trim())
          .filter((s) => s.length >= 2);
        const channels = (values.channels ?? '')
          .split(',')
          .map((s) => s.trim())
          .filter((s) => s.length > 0);
        const grep = (values.grep ?? '')
          .split(',')
          .map((s) => s.trim())
          .filter((s) => s.length > 0);
        if (queries.length === 0 && channels.length === 0) {
          result = err('harvest needs --queries or --channels (comma-separated)');
          break;
        }
        const ttlRaw = values['cache-ttl'];
        const ttlSec = ttlRaw ? parseInt(ttlRaw, 10) : NaN;
        const cacheTtlMs = Number.isFinite(ttlSec) && ttlSec > 0 ? ttlSec * 1000 : 0;
        result = ok(
          await runHarvest({
            queries,
            channels,
            limit: parseLimit(values.limit),
            cacheDir: values.cache && values.cache.length > 0 ? values.cache : 'cache',
            saveDb: values.save,
            grep,
            cacheTtlMs,
            refresh: values.refresh,
            profile: values.profile,
          }),
        );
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
            result = cmdDbSearch(q, parseLimit(values.limit), validateFormat(values.format));
            break;
          }
          case 'index':
            result = await cmdDbIndex(positionals.slice(2));
            break;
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
            result = err(
              'no db subcommand specified. Available: init, search, stats, list, sync, index',
            );
            break;
          default:
            result = err(
              `unknown db subcommand: ${dbSub}. Available: init, search, stats, list, sync, index`,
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
          'no command specified. Available: search, discover, channel, search-in-chat, research, harvest, db, export, quota, cross-promo',
        );
        break;
      default:
        result = err(
          `unknown command: ${sub}. Available: search, discover, channel, search-in-chat, research, harvest, db, export, quota, cross-promo`,
        );
    }
  } catch (e: unknown) {
    result = err(e instanceof Error ? e.message : String(e));
  }

  if (sub === 'agent-search' && result.ok && result.data && values.format === 'toon') {
    process.stdout.write(
      formatSearchEnvelope(result.data as Parameters<typeof formatSearchEnvelope>[0], 'toon') +
        '\n',
    );
    return;
  }
  const output: CliResult =
    sub === undefined
      ? result.ok
        ? { ok: true, data: result.data }
        : { ok: false, error: result.error }
      : result.ok
        ? { ok: true, command: sub, data: result.data }
        : { ok: false, command: sub, error: result.error };
  process.stdout.write(JSON.stringify(output) + '\n');
}

main().catch((e: unknown) => {
  const output: CliResult = { ok: false, error: e instanceof Error ? e.message : String(e) };
  console.error(JSON.stringify(output));
  process.exit(1);
});
