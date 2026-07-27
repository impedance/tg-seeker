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
    subscriberCount: full.subscriberCount || null,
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
