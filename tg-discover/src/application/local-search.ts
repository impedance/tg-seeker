import { randomUUID } from 'node:crypto';
import type { ArchiveSearchPort, CachePort, DiscoverySearchPort } from './ports.js';
import type {
  AppError,
  Result,
  SearchEnvelope,
  SearchHit,
  SearchRequest,
} from '../contracts/search.js';

export interface LocalSearchDeps {
  readonly archive: ArchiveSearchPort;
  readonly discovery: DiscoverySearchPort;
  readonly cache: CachePort;
  readonly paths: SearchEnvelope['paths'];
  readonly now?: () => number;
}

function errorResult(error: AppError): Result<SearchEnvelope> {
  return { ok: false, error };
}

export async function localSearch(
  request: SearchRequest,
  deps: LocalSearchDeps,
): Promise<Result<SearchEnvelope>> {
  const observedAt = new Date((deps.now ?? Date.now)()).toISOString();
  if (request.mode !== 'local')
    return errorResult({
      code: 'INVALID_ARGUMENT',
      message: 'live mode is not enabled in Phase 01',
      retryable: false,
      context: {},
    });
  if (request.query.trim().length < 2)
    return errorResult({
      code: 'INVALID_ARGUMENT',
      message: 'query must contain at least 2 characters',
      retryable: false,
      context: {},
    });

  const errors: AppError[] = [];
  const hits: SearchHit[] = [];
  if (request.scope === 'all' || request.scope === 'archive' || request.scope === 'posts') {
    const result = await deps.archive.search(request);
    if (result.ok && result.value) hits.push(...result.value);
    else if (result.error) errors.push(result.error);
  }
  if (
    request.scope === 'all' ||
    request.scope === 'discovery' ||
    request.scope === 'channels' ||
    request.scope === 'posts'
  ) {
    const result = await deps.discovery.search(request);
    if (result.ok && result.value) hits.push(...result.value);
    else if (result.error) errors.push(result.error);
  }
  const cacheResult = await deps.cache.read(request, (deps.now ?? Date.now)());
  if (cacheResult.ok && cacheResult.value) hits.push(...cacheResult.value);
  else if (cacheResult.error && cacheResult.error.code !== 'NOT_FOUND')
    errors.push(cacheResult.error);

  const unique = new Map<string, SearchHit>();
  for (const hit of hits) {
    const id = `${hit.kind}:${String(hit.chatId)}:${String(hit.messageId ?? 'channel')}`;
    if (!unique.has(id)) unique.set(id, hit);
  }
  const results = [...unique.values()]
    .sort((a, b) => {
      const sourceRank = (hit: SearchHit): number =>
        hit.kind === 'archive-message'
          ? 0
          : hit.kind === 'discovery-message'
            ? 1
            : hit.kind === 'discovery-channel'
              ? 2
              : 3;
      const rank = sourceRank(a) - sourceRank(b);
      if (rank !== 0) return rank;
      const relevance = a.rank - b.rank;
      if (relevance !== 0) return relevance;
      return `${a.kind}:${String(a.chatId)}:${String(a.messageId ?? 0)}`.localeCompare(
        `${b.kind}:${String(b.chatId)}:${String(b.messageId ?? 0)}`,
      );
    })
    .slice(0, request.limit);
  const dated = results
    .map((hit) => hit.publishedAt ?? hit.observedAt)
    .filter((value): value is string => value !== null);
  const stale = results.some((hit) => hit.kind === 'cache-message' && hit.stale);
  const source =
    results.length === 0
      ? 'db'
      : results.every((hit) => hit.kind === 'cache-message')
        ? 'cache'
        : results.some((hit) => hit.kind === 'cache-message')
          ? 'mixed'
          : 'db';
  const envelope: SearchEnvelope = {
    schemaVersion: '1.0',
    requestId: request.requestId ?? randomUUID(),
    query: request.query.trim(),
    scope: request.scope,
    mode: 'local',
    results,
    source,
    coverage: 'local-complete',
    freshness: {
      observedAt,
      newestAt: dated.length ? ([...dated].sort().at(-1) ?? null) : null,
      oldestAt: dated.length ? ([...dated].sort()[0] ?? null) : null,
      stale,
      refreshSuggested: stale,
    },
    liveCalls: 0,
    budget: { requested: request.limit, used: 0, remaining: request.limit },
    next: { cursor: null, hasMore: hits.length > request.limit },
    errors,
    paths: deps.paths,
  };
  return { ok: true, value: envelope };
}
