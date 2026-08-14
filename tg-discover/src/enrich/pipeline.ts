import type { Channel, ChannelFull, Message } from '../models/index.js';
import { getFullChannel } from './resolver.js';
import { getLatestMessages, computeActivityMetrics } from './history.js';
import type { ActivityMetrics } from './history.js';

export interface EnrichedChannel {
  readonly channel: Channel;
  readonly full: ChannelFull | null;
  readonly messages: readonly Message[];
  readonly metrics: ActivityMetrics;
}

export type EnrichmentStatus = 'complete' | 'partial' | 'unavailable';

export interface EnrichmentSummary {
  readonly status: EnrichmentStatus;
  readonly attempted: number;
  readonly succeeded: number;
  readonly failed: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export async function enrichBatch(
  channelIds: readonly number[],
  chunkSize = 5,
  chunkDelayMs = 2000,
): Promise<EnrichedChannel[]> {
  const results: EnrichedChannel[] = [];

  for (let i = 0; i < channelIds.length; i += chunkSize) {
    const chunk = channelIds.slice(i, i + chunkSize);
    const chunkResults = await Promise.allSettled(chunk.map((id) => enrichOne(id)));

    for (const r of chunkResults) {
      if (r.status === 'fulfilled' && r.value) results.push(r.value);
    }

    if (i + chunkSize < channelIds.length) {
      await sleep(chunkDelayMs);
    }
  }

  return results;
}

async function enrichOne(channelId: number): Promise<EnrichedChannel | null> {
  const full = await getFullChannel(channelId);
  if (!full) return null;

  const messages = await getLatestMessages(channelId, 10).catch(() => [] as Message[]);
  const metrics = computeActivityMetrics(messages);

  const channel: Channel = {
    id: full.id,
    username: full.username,
    title: full.title,
    description: full.description || null,
    subscriberCount: full.subscriberCount,
    linkedChatId: full.linkedChatId,
    isVerified: full.isVerified,
    creationDate: full.creationDate,
    firstSeenAt: new Date().toISOString(),
    lastSeenAt: new Date().toISOString(),
    lastSyncedMsgId: 0,
    status: 'candidate',
    sourceMethod: 'enrichment',
  };

  return { channel, full, messages, metrics };
}

/**
 * Merge enrichment results back into the original channel list by `channel.id`.
 *
 * The original list is traversed once in order and never sorted or filtered, so
 * every source channel survives a partial or total enrichment failure with its
 * unique id and relative position intact. Successful non-empty enriched fields
 * replace the original ones; a failed channel keeps its original fields.
 */
export function mergeEnriched(
  channels: readonly Channel[],
  enriched: readonly EnrichedChannel[],
): {
  readonly channels: Channel[];
  readonly metricsMap: Map<number, ActivityMetrics>;
  readonly summary: EnrichmentSummary;
} {
  const byId = new Map<number, EnrichedChannel>();
  for (const ec of enriched) byId.set(ec.channel.id, ec);

  const merged = channels.map((ch) => {
    const ec = byId.get(ch.id);
    return ec ? { ...ch, ...ec.channel } : ch;
  });

  const metricsMap = new Map<number, ActivityMetrics>();
  for (const ec of enriched) metricsMap.set(ec.channel.id, ec.metrics);

  const attempted = channels.length;
  const succeeded = enriched.length;
  const failed = Math.max(0, attempted - succeeded);
  const status: EnrichmentStatus =
    succeeded === 0 ? 'unavailable' : failed === 0 ? 'complete' : 'partial';

  return { channels: merged, metricsMap, summary: { status, attempted, succeeded, failed } };
}
