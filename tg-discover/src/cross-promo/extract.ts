import type { Message } from '../models/index.js';
import type { ChannelFull } from '../models/index.js';
import type { CrossPromoNode } from './types.js';
import { extractMentions as parseMentions } from '../models/message.js';
import { getSimilarChannels, getChatHistory, getChannel } from '../client/index.js';

export function extractMentionsFromMessages(
  messages: readonly Message[],
): readonly CrossPromoNode[] {
  const seen = new Set<string>();
  const nodes: CrossPromoNode[] = [];

  for (const msg of messages) {
    if (!msg.text) continue;
    const mentions = parseMentions(msg.text);
    for (const username of mentions) {
      if (!seen.has(username)) {
        seen.add(username);
        nodes.push({
          username,
          channelId: null,
          title: username,
          subscriberCount: null,
          source: 'mention',
          sourceChannel: '',
        });
      }
    }
  }

  return nodes;
}

export interface ForwardInfo {
  readonly fromChatId: number | null;
  readonly fromUsername: string | null;
  readonly fromTitle: string | null;
}

export function extractForwards(
  messages: readonly (Message & { readonly forwardInfo?: ForwardInfo })[],
): readonly CrossPromoNode[] {
  const seen = new Set<number | string>();
  const nodes: CrossPromoNode[] = [];

  for (const msg of messages) {
    const fwd = msg.forwardInfo;
    if (!fwd) continue;

    const key = fwd.fromChatId ?? fwd.fromUsername;
    if (!key) continue;

    if (seen.has(key)) continue;
    seen.add(key);

    nodes.push({
      username: fwd.fromUsername ?? String(fwd.fromChatId ?? ''),
      channelId: fwd.fromChatId,
      title: fwd.fromTitle ?? fwd.fromUsername ?? String(fwd.fromChatId ?? ''),
      subscriberCount: null,
      source: 'forward',
      sourceChannel: '',
    });
  }

  return nodes;
}

export async function extractSuggested(
  channelId: number,
  limit = 20,
): Promise<readonly ChannelFull[]> {
  return getSimilarChannels(channelId, limit);
}

export async function discoverFromChannel(
  channelId: number,
  sourceUsername: string,
  limit = 100,
): Promise<readonly CrossPromoNode[]> {
  const messages = await getChatHistory(channelId, 0, limit);

  const mentionNodes = extractMentionsFromMessages(messages);
  for (const node of mentionNodes) {
    (node as { sourceChannel: string }).sourceChannel = sourceUsername;
  }

  const similarChannels = await extractSuggested(channelId);

  const seen = new Set(mentionNodes.map((n) => n.username.toLowerCase()));
  const similarNodes: CrossPromoNode[] = [];

  for (const ch of similarChannels) {
    if (!ch.username) continue;
    if (seen.has(ch.username.toLowerCase())) continue;
    seen.add(ch.username.toLowerCase());

    similarNodes.push({
      username: ch.username,
      channelId: ch.id,
      title: ch.title,
      subscriberCount: ch.subscriberCount,
      source: 'similar',
      sourceChannel: sourceUsername,
    });
  }

  return [...mentionNodes, ...similarNodes];
}

export async function resolveChannelMention(
  username: string,
): Promise<readonly [channelId: number, info: ChannelFull] | null> {
  try {
    const { discoverChannels } = await import('../commands/search.js');
    const result = await discoverChannels(username, 5);
    const found = result.channels.find(
      (ch) => ch.username?.toLowerCase() === username.toLowerCase(),
    );
    if (!found) return null;
    const full = await getChannel(found.id);
    return [found.id, full] as const;
  } catch {
    return null;
  }
}
