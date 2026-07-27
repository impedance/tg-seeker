import type { Channel, ChannelFull, Message, SearchQuota, SearchResult } from '../models/index.js';
import { RATE_LIMITS } from './rate-limiter.js';

const BASE: string = process.env['TELEGRAM_API_URL'] ?? 'http://localhost:8081';

// ─── Raw TDLib response interfaces ─────────────

interface RawChat {
  id: number;
  username?: string;
  title: string;
  description?: string;
  member_count?: number;
  linked_chat_id?: number;
  is_verified?: boolean;
  creation_date?: number;
  photo?: { small?: { remote?: { id: string } } };
}

interface RawMessage {
  id: number;
  chat_id: number;
  date: number;
  content?: { text?: { text: string }; caption?: { text: string } };
  views?: number;
  forwards?: number;
  reply_count?: number;
}

interface RawMessages {
  messages?: RawMessage[];
}

interface RawSearchChats {
  chat_ids?: number[];
  total_count?: number;
}

interface RawSearchPosts {
  messages?: RawMessage[];
  total_count?: number;
  next_offset?: string;
  remains?: number;
  total_daily?: number;
  wait_till?: number;
  stars_amount?: number;
  query_is_free?: boolean;
}

interface RawSimilarChats {
  chat_ids: number[];
}

// ─── HTTP helper ────────────────────────────────

async function tdlibCall<T>(method: string, params: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${BASE}/api/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`TDLib ${method} failed: ${String(res.status)} ${err}`);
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
  const raw = await tdlibCall<RawSearchChats>('searchPublicChats', { query, limit });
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

export async function checkSearchQuota(query = ''): Promise<SearchQuota> {
  const raw = await tdlibCall<RawSearchPosts>('searchPublicPosts', {
    query,
    limit: 1,
    offset: '',
    star_count: 0,
  });
  return {
    remains: raw.remains ?? 0,
    totalDaily: raw.total_daily ?? 0,
    waitTill: raw.wait_till ?? null,
    starsAmount: raw.stars_amount ?? 0,
    queryIsFree: raw.query_is_free ?? false,
  };
}
