import type { ChannelFull } from '../models/index.js';
import { getChannel, getSimilarChannels } from '../client/index.js';

export async function resolveChannel(channelId: number): Promise<ChannelFull | null> {
  try {
    return await getChannel(channelId);
  } catch {
    return null;
  }
}

export async function getFullChannel(channelId: number): Promise<ChannelFull | null> {
  return resolveChannel(channelId);
}

export async function getSimilarChannelsBatch(
  channelId: number,
  limit = 20,
): Promise<ChannelFull[]> {
  return getSimilarChannels(channelId, limit);
}
