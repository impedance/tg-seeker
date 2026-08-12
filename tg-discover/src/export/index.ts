import type { Channel, ScoreResult } from '../models/index.js';
import { jsonFormat, jsonlFormat } from './json.js';
import { csvFormat } from './csv.js';
import { mdFormat } from './markdown.js';
import { toonFormat } from './toon.js';

export { fmtSubs, toonChannel, toonFormat } from './toon.js';
export { jsonFormat, jsonlFormat } from './json.js';
export { csvFormat } from './csv.js';
export { mdFormat } from './markdown.js';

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
