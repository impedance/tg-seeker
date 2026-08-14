import type { Channel, Message, ScoreResult } from '../models/index.js';
import type { ToonMessage } from '../models/export.js';
import { jsonFormat, jsonlFormat } from './json.js';
import { csvFormat } from './csv.js';
import { mdFormat } from './markdown.js';
import { toonFormat, toonMessages, toToonChannel, toToonMessage } from './toon.js';

export {
  fmtSubs,
  toonChannel,
  toonFormat,
  toonMessage,
  toonMessages,
  toToonChannel,
  toToonMessage,
} from './toon.js';
export { jsonFormat, jsonlFormat } from './json.js';
export { csvFormat } from './csv.js';
export { mdFormat } from './markdown.js';
export { formatSearchEnvelope } from './facade.js';

export type FormatName = 'json' | 'jsonl' | 'csv' | 'md' | 'toon';

export function formatChannels(
  scored: readonly { channel: Channel; score: ScoreResult }[],
  fmt: FormatName,
  query: string,
  method: string,
): string {
  switch (fmt) {
    case 'json':
      return jsonFormat(scored);
    case 'jsonl':
      return jsonlFormat(scored);
    case 'csv':
      return csvFormat(scored);
    case 'md':
      return mdFormat(scored, query);
    case 'toon':
      return toonFormat(scored, query, method);
  }
}

/**
 * Render a plain channel list (no score) — e.g. `search`, `research`.
 * JSON/JSONL use the agent contract `ToonChannel`.
 */
export function formatChannelsUnscored(
  channels: readonly Channel[],
  fmt: FormatName,
  query: string,
  method: string,
): string {
  const plain = channels.map((channel) => ({ channel, score: null as ScoreResult | null }));
  switch (fmt) {
    case 'toon':
    case 'csv':
    case 'md':
      return toonFormat(plain, query, method);
    case 'json':
      return JSON.stringify(
        channels.map((c) => toToonChannel(c, null)),
        null,
        2,
      );
    case 'jsonl':
      return channels.map((c) => JSON.stringify(toToonChannel(c, null))).join('\n');
  }
}

/**
 * Render messages in any format. JSON/JSONL use the agent contract
 * `ToonMessage`; TOON is one compact line per message.
 */
export function formatMessages(
  messages: readonly Message[],
  fmt: FormatName,
  query: string,
  method: string,
): string {
  const toToon = (m: Message): ToonMessage => toToonMessage(m);
  switch (fmt) {
    case 'toon':
    case 'csv':
    case 'md':
      return toonMessages(messages, query, method);
    case 'json':
      return JSON.stringify(messages.map(toToon), null, 2);
    case 'jsonl':
      return messages.map((m) => JSON.stringify(toToon(m))).join('\n');
  }
}
