import type { Channel } from './channel.js';
import type { Message } from './message.js';

export type SearchScope = 'channels' | 'posts' | 'global';
export type SearchFilter = 'empty' | 'photo' | 'video' | 'document' | 'url';

export interface SearchQuery {
  readonly query: string;
  readonly limit: number;
  readonly filter: SearchFilter;
  readonly scope: SearchScope;
  readonly minDate: Date | null;
  readonly maxDate: Date | null;
}

export interface SearchResult {
  readonly query: SearchQuery;
  readonly channels: Channel[];
  readonly messages: Message[];
  readonly totalCount: number;
  readonly hasMore: boolean;
  readonly nextOffset: string | null;
  readonly sourceMethod: string;
  readonly costStars: number;
}

export interface SearchQuota {
  readonly remains: number;
  readonly totalDaily: number;
  readonly waitTill: number | null;
  readonly starsAmount: number;
  readonly queryIsFree: boolean;
}
