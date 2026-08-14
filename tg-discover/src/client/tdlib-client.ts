import { execFile, spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import type { Channel, ChannelFull, Message, SearchQuota, SearchResult } from '../models/index.js';
import type {
  RawChat,
  RawMessage,
  RawMessages,
  RawSearchChats,
  RawSearchPosts,
  RawSearchChatMessages,
  RawSimilarChats,
} from '../models/tdlib.js';
import { isRawSearchChats, isRawSearchPosts } from '../models/tdlib.js';
import { RATE_LIMITS } from './rate-limiter.js';
import { loadTgEnv } from '../config.js';

const PORT_FILE = '/tmp/tg-discover.port';
const DEFAULT_PORT = 8081;
const SERVER_BOOT_TIMEOUT_MS = 30_000;

// ─── Server bootstrap (auto-port + health-check + spawn) ─────────

let basePromise: Promise<string | null> | null = null;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function isHealthy(base: string): Promise<boolean> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      ctrl.abort();
    }, 1500);
    const res = await fetch(`${base}/api/health`, { signal: ctrl.signal });
    clearTimeout(timer);
    return res.ok;
  } catch {
    return false;
  }
}

function candidateBases(): string[] {
  const bases: string[] = [];
  const envBase = process.env['TELEGRAM_API_URL'];
  if (envBase) bases.push(envBase.replace(/\/$/, ''));
  try {
    if (existsSync(PORT_FILE)) {
      const port = parseInt(readFileSync(PORT_FILE, 'utf-8').trim(), 10);
      if (Number.isFinite(port)) bases.push(`http://localhost:${String(port)}`);
    }
  } catch {
    /* ignore unreadable port file */
  }
  bases.push(`http://localhost:${String(DEFAULT_PORT)}`);
  return bases;
}

function findFreePort(start: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', (err) => {
      if (err.message.includes('EADDRINUSE')) {
        resolve(findFreePort(start + 1).then((p) => p));
      } else {
        reject(err);
      }
    });
    srv.listen(start, () => {
      const address = srv.address();
      const port = typeof address === 'object' && address ? address.port : start;
      srv.close(() => {
        resolve(port);
      });
    });
  });
}

async function spawnServer(): Promise<string | null> {
  const here = dirname(fileURLToPath(import.meta.url));
  const serverPath = join(here, '..', 'server.js');
  const port = await findFreePort(DEFAULT_PORT).catch(() => DEFAULT_PORT);
  const base = `http://localhost:${String(port)}`;

  const child = spawn(process.execPath, [serverPath], {
    env: { ...process.env, TELEGRAM_API_PORT: String(port) },
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();

  const deadline = Date.now() + SERVER_BOOT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (await isHealthy(base)) {
      try {
        writeFileSync(PORT_FILE, String(port), 'utf-8');
      } catch {
        /* ignore */
      }
      return base;
    }
    if (child.exitCode !== null || child.signalCode !== null) return null;
    await sleep(500);
  }
  try {
    child.kill();
  } catch {
    /* already gone */
  }
  return null;
}

async function ensureServer(): Promise<string | null> {
  basePromise ??= (async (): Promise<string | null> => {
    for (const base of candidateBases()) {
      if (await isHealthy(base)) return base;
    }
    return spawnServer();
  })();
  return basePromise;
}

// ─── tg CLI fallback ─────────────────────────────

interface TgCliChat {
  id: string;
  title: string;
  username?: string | null;
  membersCount?: number;
}

function runTgJson(args: readonly string[]): Promise<string> {
  const creds = loadTgEnv();
  const wrapper = resolve(dirname(fileURLToPath(import.meta.url)), '../../../tools/tg.sh');
  return new Promise((resolve, reject) => {
    execFile(
      wrapper,
      [...args, '--json'],
      {
        env: {
          ...process.env,
          TG_API_ID: String(creds.apiId),
          TG_API_HASH: creds.apiHash,
        },
        timeout: 60_000,
        maxBuffer: 32 * 1024 * 1024,
      },
      (err, stdout) => {
        if (err) {
          reject(new Error(`tg ${args[0] ?? ''} ${args[1] ?? ''} failed: ${err.message}`));
          return;
        }
        resolve(stdout);
      },
    );
  });
}

function parseTgChatsJson(output: string): TgCliChat[] {
  const start = output.indexOf('{');
  const end = output.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(output.slice(start, end + 1)) as {
        ok?: boolean;
        data?: { chats?: TgCliChat[] };
      };
      const chats = parsed.data?.chats;
      if (Array.isArray(chats)) return chats;
    } catch {
      /* not a single JSON object — fall through to line scan */
    }
  }
  const lines = output
    .split('\n')
    .filter((l) => l.trim().startsWith('{'))
    .map((l) => {
      try {
        return JSON.parse(l) as TgCliChat;
      } catch {
        return null;
      }
    })
    .filter((x): x is TgCliChat => x !== null);
  return lines;
}

/**
 * Channels search via the `tg` CLI (gramJS). Slow (~30–60s per call) but
 * reliable — used as the mandatory fallback when the TDLib server is down
 * and by the background pre-index job (`db index`).
 */
export async function searchPublicChatsTg(query: string, limit = 50): Promise<SearchResult> {
  const output = await runTgJson(['chat', 'search', query, '--limit', String(limit)]);
  const chats = parseTgChatsJson(output);
  const channels: Channel[] = chats.map((c): Channel => ({
    id: parseInt(c.id, 10),
    username: c.username ?? null,
    title: c.title,
    description: null,
    subscriberCount: c.membersCount ?? null,
    linkedChatId: null,
    isVerified: false,
    creationDate: null,
    firstSeenAt: new Date().toISOString(),
    lastSeenAt: new Date().toISOString(),
    lastSyncedMsgId: 0,
    status: 'candidate',
    sourceMethod: 'tg-cli',
  }));
  return {
    query: makeSearchQuery(query, limit),
    channels,
    messages: [],
    totalCount: channels.length,
    hasMore: false,
    nextOffset: null,
    sourceMethod: 'tg-cli',
    costStars: 0,
  };
}

// ─── tg CLI message search / history (gramJS, no Premium needed) ───

export interface TgCliMessage {
  id: number;
  text?: string | null;
  date?: string | null;
  senderId?: string | number | null;
  senderName?: string | null;
  chatId?: string | number | null;
  chatTitle?: string | null;
  views?: number | null;
  forwards?: number | null;
  mediaType?: string | null;
  type?: string | null;
  editDate?: string | null;
  reactions?: { emoji: string; count: number }[];
}

export interface TgChatInfo {
  id: number;
  title: string;
  username: string | null;
  type: string;
}

/**
 * The `tg` CLI writes gramJS log lines (with ANSI codes) to stdout *around*
 * the JSON payload, so we slice from the first `{` to the last `}` before
 * parsing. Log lines carry no braces, so this is safe.
 */
function extractJsonObject(output: string): string {
  const start = output.indexOf('{');
  const end = output.lastIndexOf('}');
  if (start < 0 || end <= start) return '';
  return output.slice(start, end + 1);
}

function parseTgMessages(output: string): TgCliMessage[] {
  const obj = extractJsonObject(output);
  if (!obj) return [];
  try {
    const parsed = JSON.parse(obj) as { data?: { messages?: unknown } };
    if (parsed.data?.messages === undefined) return [];
    if (!Array.isArray(parsed.data.messages)) throw new Error('INVALID_WIRE_RESPONSE: tg messages');
    if (
      !parsed.data.messages.every((message) => {
        if (!message || typeof message !== 'object') return false;
        return Number.isInteger((message as Record<string, unknown>)['id']);
      })
    )
      throw new Error('invalid message row');
    return parsed.data.messages as TgCliMessage[];
  } catch {
    throw new Error('INVALID_WIRE_RESPONSE: tg messages');
  }
}

/** Global post search via gramJS — works without Telegram Premium. */
export async function searchGlobalMessagesTg(
  query: string,
  limit = 100,
): Promise<{ messages: TgCliMessage[]; total: number; queryIsFree: boolean; starsAmount: number }> {
  const output = await runTgJson(['message', 'search', '--query', query, '--limit', String(limit)]);
  const obj = extractJsonObject(output);
  if (!obj) throw new Error('INVALID_WIRE_RESPONSE: tg search envelope');
  let total = 0;
  let queryIsFree = false;
  let starsAmount = 0;
  try {
    const data = (
      JSON.parse(obj) as {
        data?: {
          total?: number;
          queryIsFree?: boolean;
          query_is_free?: boolean;
          starsAmount?: number;
          stars_amount?: number;
        };
      }
    ).data;
    if (!data) throw new Error('invalid data');
    if (data.total !== undefined && typeof data.total !== 'number')
      throw new Error('invalid total');
    total = data.total ?? 0;
    queryIsFree = data.queryIsFree ?? data.query_is_free ?? false;
    starsAmount = data.starsAmount ?? data.stars_amount ?? 0;
  } catch {
    throw new Error('INVALID_WIRE_RESPONSE: tg search envelope');
  }
  return { messages: parseTgMessages(output), total, queryIsFree, starsAmount };
}

/** Read history of a public channel/chat — works without joining. */
export async function getChatHistoryTg(chatRef: string, limit = 200): Promise<TgCliMessage[]> {
  const output = await runTgJson(['message', 'history', chatRef, '--limit', String(limit)]);
  return parseTgMessages(output);
}

export async function getChatInfoTg(chatRef: string): Promise<TgChatInfo | null> {
  const output = await runTgJson(['chat', 'info', chatRef]);
  const obj = extractJsonObject(output);
  if (!obj) return null;
  try {
    const d = JSON.parse(obj) as {
      data?: { id?: string | number; title?: string; username?: string; type?: string };
    };
    if (!d.data) return null;
    return {
      id: Number(d.data.id ?? 0),
      title: d.data.title ?? '',
      username: d.data.username ?? null,
      type: d.data.type ?? '',
    };
  } catch {
    return null;
  }
}

// ─── HTTP helper ────────────────────────────────

async function tdlibCall<T>(method: string, params: Record<string, unknown>): Promise<T> {
  const base = await ensureServer();
  if (!base) throw new Error(`TDLib server unavailable for ${method}`);
  const res = await fetch(`${base}/api/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`TDLib ${method} failed: ${String(res.status)} ${errText}`);
  }
  return (await res.json()) as T;
}

// ─── Normalizers ────────────────────────────────

function extractText(m: RawMessage): string | null {
  return m.content?.text?.text ?? m.content?.caption?.text ?? null;
}

function mapRawToMessage(raw: RawMessage): Message {
  return {
    chatId: raw.chat_id,
    messageId: raw.id,
    text: extractText(raw),
    publishedAt: new Date(raw.date * 1000).toISOString(),
    views: raw.views ?? 0,
    forwards: raw.forwards ?? 0,
    repliesCount: raw.reply_count ?? 0,
    reactions: [],
    postUrl: null,
  };
}

function makeSearchQuery(query: string, limit: number): import('../models/search.js').SearchQuery {
  return { query, limit, filter: 'empty', scope: 'global', minDate: null, maxDate: null };
}

// ─── Search ─────────────────────────────────────

export async function searchPublicChats(query: string, limit = 50): Promise<SearchResult> {
  await RATE_LIMITS.searchPublicChats.acquire();
  let raw: RawSearchChats;
  try {
    raw = await tdlibCall<RawSearchChats>('searchPublicChats', { query, limit });
    if (!isRawSearchChats(raw)) throw new Error('INVALID_WIRE_RESPONSE: searchPublicChats');
  } catch {
    return searchPublicChatsTg(query, limit);
  }
  const channels: Channel[] = (raw.chat_ids ?? []).map((id: number): Channel => ({
    id,
    username: null,
    title: String(id),
    description: null,
    subscriberCount: null,
    linkedChatId: null,
    isVerified: false,
    creationDate: null,
    firstSeenAt: new Date().toISOString(),
    lastSeenAt: new Date().toISOString(),
    lastSyncedMsgId: 0,
    status: 'candidate',
    sourceMethod: 'searchPublicChats',
  }));
  const totalCount = raw.total_count ?? channels.length;
  return {
    query: makeSearchQuery(query, limit),
    channels,
    messages: [],
    totalCount,
    hasMore: channels.length >= limit,
    nextOffset: null,
    sourceMethod: 'searchPublicChats',
    costStars: 0,
  };
}

export async function searchPublicPosts(
  query: string,
  limit = 100,
  offset = '',
  starCount = 0,
): Promise<SearchResult> {
  await RATE_LIMITS.searchPublicPosts.acquire();
  const raw = await tdlibCall<RawSearchPosts>('searchPublicPosts', {
    query,
    limit,
    offset,
    star_count: starCount,
  });
  if (!isRawSearchPosts(raw)) throw new Error('INVALID_WIRE_RESPONSE: searchPublicPosts');
  const messages: Message[] = (raw.messages ?? []).map((m: RawMessage) => mapRawToMessage(m));
  const totalCount = raw.total_count ?? messages.length;
  return {
    query: makeSearchQuery(query, limit),
    channels: [],
    messages,
    totalCount,
    hasMore: typeof raw.next_offset === 'string' && raw.next_offset.length > 0,
    nextOffset: raw.next_offset ?? null,
    sourceMethod: 'searchPublicPosts',
    costStars: 0,
  };
}

/**
 * Search messages inside one chat using TDLib's chat-scoped method. It is not
 * emulated by filtering global results.
 */
export async function searchPostsInChat(
  query: string,
  chatId: number,
  limit = 20,
): Promise<SearchResult> {
  await RATE_LIMITS.searchPublicPosts.acquire();
  const raw = await tdlibCall<RawSearchChatMessages>('searchChatMessages', {
    query,
    limit: Math.min(limit, 200),
    offset: 0,
    from_message_id: 0,
    chat_id: chatId,
  });
  if (!isRawSearchPosts(raw)) throw new Error('INVALID_WIRE_RESPONSE: searchChatMessages');
  if ((raw.messages ?? []).some((message) => message.chat_id !== chatId))
    throw new Error('INVALID_WIRE_RESPONSE: searchChatMessages chat mismatch');
  const messages: Message[] = (raw.messages ?? []).map((m: RawMessage) => mapRawToMessage(m));
  return {
    query: makeSearchQuery(query, limit),
    channels: [],
    messages,
    totalCount: raw.total_count ?? messages.length,
    hasMore: false,
    nextOffset: null,
    sourceMethod: 'search-in-chat',
    costStars: 0,
  };
}

// ─── Channel Info ───────────────────────────────

export async function getChannel(channelId: number): Promise<ChannelFull> {
  await RATE_LIMITS.getChat.acquire();
  const raw = await tdlibCall<RawChat>('getChat', { chat_id: channelId });
  return {
    id: raw.id,
    username: raw.username ?? null,
    title: raw.title,
    description: raw.description ?? '',
    subscriberCount: raw.member_count ?? 0,
    linkedChatId: raw.linked_chat_id ?? null,
    isVerified: raw.is_verified ?? false,
    creationDate: raw.creation_date ? new Date(raw.creation_date * 1000).toISOString() : null,
    photoUrl: raw.photo?.small?.remote?.id ?? null,
  };
}

// ─── History ────────────────────────────────────

export async function getChatHistory(
  chatId: number,
  fromMessageId = 0,
  limit = 10,
): Promise<Message[]> {
  await RATE_LIMITS.getChatHistory.acquire();
  const raw = await tdlibCall<RawMessages>('getChatHistory', {
    chat_id: chatId,
    from_message_id: fromMessageId,
    limit,
    offset: 0,
  });
  return (raw.messages ?? []).map((m: RawMessage) => mapRawToMessage(m));
}

// ─── Recommendations ────────────────────────────

export async function getSimilarChannels(channelId: number, limit = 20): Promise<ChannelFull[]> {
  await RATE_LIMITS.getChatSimilar.acquire();
  const raw = await tdlibCall<RawSimilarChats>('getChatSimilarChats', {
    chat_id: channelId,
  });
  const ids = raw.chat_ids.slice(0, limit);
  const results: ChannelFull[] = [];
  for (const id of ids) {
    try {
      results.push(await getChannel(id));
    } catch {
      /* skip unavailable */
    }
    if (results.length >= limit) break;
  }
  return results;
}

// ─── Quota ──────────────────────────────────────

/**
 * Daily quota of `searchPublicPosts`. Returns `null` when the server is not
 * reachable (fallback to `tg` CLI has no quota).
 */
export async function checkSearchQuota(query = ''): Promise<SearchQuota | null> {
  let raw: RawSearchPosts;
  try {
    raw = await tdlibCall<RawSearchPosts>('searchPublicPosts', {
      query,
      limit: 1,
      offset: '',
      star_count: 0,
    });
  } catch {
    return null;
  }
  return {
    remains: raw.remains ?? 0,
    totalDaily: raw.total_daily ?? 0,
    waitTill: raw.wait_till ?? null,
    starsAmount: raw.stars_amount ?? 0,
    queryIsFree: raw.query_is_free ?? false,
  };
}
