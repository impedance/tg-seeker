import type {
  Channel,
  Message,
  SearchFilter,
  SearchQuery,
  SearchResult,
  SearchScope,
} from '../models/index.js';
import {
  searchPublicChats as clientSearchChats,
  searchPublicPosts as clientSearchPosts,
} from '../client/index.js';

// ─── Query Builder ──────────────────────────────

export function buildSearchQuery(params: {
  query: string;
  limit?: number;
  filter?: SearchFilter;
  scope?: SearchScope;
  minDate?: Date | null;
  maxDate?: Date | null;
}): SearchQuery {
  const trimmed = params.query.trim();
  if (trimmed.length < 2) {
    throw new Error(`QUERY_TOO_SHORT: query "${params.query}" must be >= 2 characters`);
  }
  return {
    query: trimmed,
    limit: Math.min(params.limit ?? 50, 200),
    filter: params.filter ?? 'empty',
    scope: params.scope ?? 'channels',
    minDate: params.minDate ?? null,
    maxDate: params.maxDate ?? null,
  };
}

// ─── Search Commands ────────────────────────────

export async function discoverChannels(query: string, limit = 50): Promise<SearchResult> {
  const validated = buildSearchQuery({ query, limit });
  return clientSearchChats(validated.query, validated.limit);
}

export async function searchPosts(
  query: string,
  limit = 100,
  offset = '',
  starCount = 0,
): Promise<SearchResult> {
  if (starCount > 0) throw new Error('STARS_NOT_ALLOWED: automatic Stars payment is disabled');
  const validated = buildSearchQuery({ query, limit: Math.min(limit, 100) });
  return clientSearchPosts(validated.query, validated.limit, offset, starCount);
}

// ─── searchAll — Multi-query dedup ──────────────

const MAX_QUERIES = 10;

export async function searchAll(queries: readonly string[], limit = 50): Promise<SearchResult> {
  if (queries.length === 0) throw new Error('EMPTY_QUERY_LIST');
  const capped = queries.slice(0, MAX_QUERIES);

  const seenIds = new Set<number>();
  const allChannels: Channel[] = [];
  const allMessages: Message[] = [];
  let totalCount = 0;
  let hasMore = false;
  let nextOffset: string | null = null;
  let costStars = 0;

  for (const q of capped) {
    try {
      const result = await discoverChannels(q, limit);

      for (const channel of result.channels) {
        if (!seenIds.has(channel.id)) {
          seenIds.add(channel.id);
          allChannels.push(channel);
        }
      }
      for (const message of result.messages) allMessages.push(message);

      totalCount += result.totalCount;
      hasMore ||= result.hasMore;
      nextOffset = result.nextOffset;
      costStars += result.costStars;
    } catch (err) {
      console.error(`Search failed for "${q}":`, err);
    }
  }

  allChannels.sort((a, b) => (b.subscriberCount ?? -1) - (a.subscriberCount ?? -1));

  return {
    query: buildSearchQuery({ query: capped.join('; '), limit }),
    channels: allChannels,
    messages: allMessages,
    totalCount,
    hasMore,
    nextOffset,
    sourceMethod: 'searchAll',
    costStars,
  };
}

// ─── Text normalization ─────────────────────────

export function normalizeChannelTitle(title: string): string {
  return title.replace(/\s+/g, ' ').trim();
}

export function dedupChannels(channels: readonly Channel[]): Channel[] {
  const seen = new Map<number, Channel>();
  for (const ch of channels) {
    if (!seen.has(ch.id)) seen.set(ch.id, ch);
  }
  return [...seen.values()];
}
