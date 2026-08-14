import type { LiveSearchPort, LiveSearchRequest, LiveReport } from '../application/ports.js';
import type { DiscoveryHit, Result } from '../contracts/search.js';
import { searchGlobalMessagesTg, searchPostsInChat, searchPublicChats } from './tdlib-client.js';

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const fail = <T>(
  code: 'PREMIUM_REQUIRED' | 'UPSTREAM_UNAVAILABLE' | 'PERMISSION_DENIED',
  message: string,
): Result<T> => ({
  ok: false,
  error: { code, message, retryable: code === 'UPSTREAM_UNAVAILABLE', context: { costStars: 0 } },
});

function report(
  request: LiveSearchRequest,
  results: readonly DiscoveryHit[],
  source: LiveReport['source'],
): LiveReport {
  return {
    source,
    coverage: source === 'tg-cli' ? 'limited' : 'unknown',
    freshness: { observedAt: new Date().toISOString(), stale: false },
    liveCalls: 1,
    costStars: 0,
    attempted: 1,
    succeeded: 1,
    failed: 0,
    results: deduplicate(results).slice(0, request.limit),
    error: null,
  };
}

function deduplicate(results: readonly DiscoveryHit[]): DiscoveryHit[] {
  const seen = new Set<string>();
  const unique: DiscoveryHit[] = [];
  for (const result of results) {
    const identity = `${String(result.chatId)}:${String(result.messageId ?? 'channel')}`;
    if (seen.has(identity)) continue;
    seen.add(identity);
    unique.push(result);
  }
  return unique;
}

export function guardNoPremium(input: {
  readonly queryIsFree?: boolean;
  readonly starsAmount?: number;
  readonly premiumRequired?: boolean;
}): Result<null> {
  if (input.queryIsFree === false || input.premiumRequired === true || (input.starsAmount ?? 0) > 0)
    return fail<null>(
      'PREMIUM_REQUIRED',
      'Global live search is unavailable without Premium; no Stars payment is attempted.',
    );
  return ok<null>(null);
}

export class TelegramLiveSearchAdapter implements LiveSearchPort {
  public async search(request: LiveSearchRequest): Promise<Result<LiveReport>> {
    if (!request.allowLive || !request.refresh)
      return fail('PERMISSION_DENIED', 'Live search requires explicit consent and refresh.');
    if (!request.budgetReserved && !request.budget.reserveCall())
      return fail('UPSTREAM_UNAVAILABLE', 'Live call budget exhausted.');
    try {
      if (request.scope === 'channels') {
        const result = await searchPublicChats(request.query, request.limit);
        const hits: DiscoveryHit[] = result.channels.map((channel, rank) => ({
          kind: 'discovery-channel',
          chatId: channel.id,
          messageId: null,
          title: channel.title,
          username: channel.username,
          text: channel.description ?? channel.title,
          observedAt: channel.lastSeenAt,
          publishedAt: channel.lastSeenAt,
          rank,
        }));
        return ok(report(request, hits, result.sourceMethod === 'tg-cli' ? 'tg-cli' : 'tdlib'));
      }
      if (request.chatId !== null) {
        const result = await searchPostsInChat(request.query, request.chatId, request.limit);
        const hits: DiscoveryHit[] = result.messages.map((message, rank) => ({
          kind: 'discovery-message',
          chatId: message.chatId,
          messageId: message.messageId,
          title: null,
          username: null,
          text: message.text ?? '',
          observedAt: message.publishedAt,
          publishedAt: message.publishedAt,
          rank,
        }));
        return ok(report(request, hits, 'tdlib'));
      }
      const result = await searchGlobalMessagesTg(request.query, request.limit);
      const premium = guardNoPremium({
        queryIsFree: result.queryIsFree,
        starsAmount: result.starsAmount,
      });
      if (!premium.ok)
        return premium.error
          ? { ok: false, error: premium.error }
          : fail<LiveReport>('PREMIUM_REQUIRED', 'Premium is required.');
      const hits: DiscoveryHit[] = result.messages.map((message, rank) => ({
        kind: 'discovery-message',
        chatId: Number(message.chatId ?? 0),
        messageId: message.id,
        title: message.chatTitle ?? null,
        username: null,
        text: message.text ?? '',
        observedAt: message.date ?? null,
        publishedAt: message.date ?? null,
        rank,
      }));
      return ok(report(request, hits, 'tg-cli'));
    } catch {
      return fail('UPSTREAM_UNAVAILABLE', 'Live adapter is unavailable.');
    }
  }
}
