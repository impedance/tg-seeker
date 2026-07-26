# TASK-02: Data Models & Type Contracts

## Goal

Define every TypeScript interface, enum, and type guard used across the entire project. Zero `any`, every field documented. These are the **source of truth** — all other tasks import from here.

## Prerequisites

- TASK-01 completed (project builds, strict mode enabled)

## Gherkin Scenarios

```gherkin
Feature: Data Models
  As a developer consuming the models
  I want strict TypeScript interfaces for all domain objects
  So that the compiler prevents me from passing invalid data

  Scenario: Creating a Channel without required fields fails
    When I try to construct:
      """typescript
      import { Channel } from '../models/channel.js';
      const c: Channel = { id: "123" };  // missing title, type
      """
    Then TypeScript reports a compilation error

  Scenario: ChannelType only accepts 'channel' | 'supergroup' | 'group'
    When I try to write:
      """typescript
      const t: ChannelType = 'user';
      """
    Then TypeScript reports a compilation error

  Scenario: SearchFilter enum is exhaustive in switch
    Given a function that switches on SearchFilter
    When a new filter variant is added to the enum
    Then TypeScript reports that the switch is not exhaustive

  Scenario: PipelineState transitions are invalid when out of sequence
    When I try to transition from IDLE to ENRICHMENT without SEARCH phase
    Then the orchestrator throws PipelineStateError
```

## Contracts: File `src/models/channel.ts`

```typescript
/**
 * Telegram channel type.
 * - 'channel': broadcast channel (one-way)
 * - 'supergroup': megagroup with admin features
 * - 'group': basic group (legacy, rare)
 */
export type ChannelType = 'channel' | 'supergroup' | 'group';

export const CHANNEL_TYPE = {
  CHANNEL: 'channel',
  SUPERGROUP: 'supergroup',
  GROUP: 'group',
} as const satisfies Record<string, ChannelType>;

/**
 * Minimal channel info returned from search/discovery.
 * Use `getFullChannel()` to get the full ChannelFull info.
 */
export interface Channel {
  readonly id: number;
  readonly username: string | null;
  readonly title: string;
  readonly type: ChannelType;
  readonly memberCount: number | null;
  readonly description: string | null;
  readonly creationDate: Date | null;
}

/**
 * Full channel details from channels.getFullChannel.
 */
export interface ChannelFull extends Channel {
  readonly about: string;
  readonly participantCount: number | null;
  readonly adminCount: number | null;
  readonly onlineCount: number | null;
  readonly linkedChatId: number | null;
  readonly inviteLink: string | null;
  readonly hasScheduled: boolean;
  readonly canViewStats: boolean;
  readonly photoId: number | null;
}

/**
 * Summary statistics computed from recent messages.
 * Populated during enrichment phase.
 */
export interface ChannelStats {
  readonly channelId: number;
  readonly totalMessages: number;
  readonly lastPostDate: Date | null;
  readonly avgViews: number;
  readonly avgForwards: number;
  readonly avgReactions: number;
  readonly postsPerDay: number;
  readonly sampleSize: number; // how many messages were analyzed
}

/**
 * Participant info from channel members list.
 */
export interface ParticipantInfo {
  readonly userId: number;
  readonly username: string | null;
  readonly firstName: string | null;
  readonly lastName: string | null;
  readonly role: 'admin' | 'member' | 'banned' | 'restricted';
}

/**
 * Type guard: is this peer a channel type?
 */
export function isChannelType(value: string): value is ChannelType {
  return value === 'channel' || value === 'supergroup' || value === 'group';
}

/**
 * Type guard: does Channel have enough info for enrichment?
 */
export function isEnrichableChannel(channel: Channel): boolean {
  return channel.id !== undefined && channel.type === 'channel';
}
```

## Contracts: File `src/models/message.ts`

```typescript
import type { Channel } from './channel.js';

export type MediaType =
  | 'photo'
  | 'video'
  | 'document'
  | 'audio'
  | 'voice'
  | 'sticker'
  | 'animation'
  | 'video_note'
  | 'contact'
  | 'location'
  | 'venue'
  | 'poll'
  | 'web_page'
  | 'unsupported';

export const MEDIA_TYPE = {
  PHOTO: 'photo',
  VIDEO: 'video',
  DOCUMENT: 'document',
  AUDIO: 'audio',
  VOICE: 'voice',
  STICKER: 'sticker',
  ANIMATION: 'animation',
  VIDEO_NOTE: 'video_note',
  CONTACT: 'contact',
  LOCATION: 'location',
  VENUE: 'venue',
  POLL: 'poll',
  WEB_PAGE: 'web_page',
  UNSUPPORTED: 'unsupported',
} as const satisfies Record<string, MediaType>;

export type MessageEntityType =
  | 'mention'
  | 'hashtag'
  | 'cashtag'
  | 'bot_command'
  | 'url'
  | 'email'
  | 'phone'
  | 'bold'
  | 'italic'
  | 'underline'
  | 'strikethrough'
  | 'spoiler'
  | 'code'
  | 'pre'
  | 'text_link'
  | 'text_mention'
  | 'custom_emoji';

export interface MessageEntity {
  readonly type: MessageEntityType;
  readonly offset: number;
  readonly length: number;
  readonly url?: string | undefined;
  readonly userId?: number | undefined;
}

export interface ReactionCount {
  readonly emoji: string;
  readonly count: number;
}

export interface MessageReactions {
  readonly canReact: boolean;
  readonly total: number;
  readonly items: readonly ReactionCount[];
}

export interface ForwardInfo {
  readonly fromChatId: number | null;
  readonly fromChatTitle: string | null;
  readonly fromMessageId: number | null;
  readonly date: Date;
}

export interface SuggestedPostInfo {
  readonly peerId: number;
  readonly message: string;
  readonly mediaType: MediaType | null;
}

export interface Message {
  readonly id: number;
  readonly chatId: number;
  readonly chatTitle: string | null;
  readonly text: string;
  readonly date: Date;
  readonly editDate: Date | null;
  readonly senderId: number | null;
  readonly senderName: string | null;
  readonly replyToMessageId: number | null;
  readonly views: number;
  readonly forwards: number;
  readonly mediaType: MediaType | null;
  readonly entities: readonly MessageEntity[];
  readonly reactions: MessageReactions | null;
  readonly forwardInfo: ForwardInfo | null;
  readonly suggestedPost: SuggestedPostInfo | null;
  readonly isChannelPost: boolean;
}

/**
 * Extract all @mentions from message text via entities.
 * Falls back to regex for plain-text mentions not encoded as entities.
 */
export function extractMentions(message: Message): readonly string[] {
  const fromEntities = message.entities
    .filter((e): e is MessageEntity & { type: 'mention' } => e.type === 'mention')
    .map((e) => message.text.slice(e.offset, e.offset + e.length));

  const fromRegex = [...message.text.matchAll(/@([a-zA-Z0-9_]{5,})/g)]
    .map((m) => m[1]!)
    .filter((u) => !fromEntities.includes(u));

  return [...new Set([...fromEntities, ...fromRegex])];
}
```

## Contracts: File `src/models/search.ts`

```typescript
import type { Channel } from './channel.js';
import type { Message } from './message.js';

/**
 * Search filters for global search.
 * Mirrors Telegram's MessagesFilter enum.
 */
export type SearchFilter =
  | 'empty'
  | 'photo'
  | 'video'
  | 'photo_video'
  | 'document'
  | 'url'
  | 'gif'
  | 'voice'
  | 'music'
  | 'chat_photos'
  | 'phone_calls'
  | 'round_voice'
  | 'round_video'
  | 'mentions'
  | 'geo'
  | 'contacts'
  | 'pinned';

export const SEARCH_FILTER = {
  EMPTY: 'empty',
  PHOTO: 'photo',
  VIDEO: 'video',
  PHOTO_VIDEO: 'photo_video',
  DOCUMENT: 'document',
  URL: 'url',
  GIF: 'gif',
  VOICE: 'voice',
  MUSIC: 'music',
  CHAT_PHOTOS: 'chat_photos',
  PHONE_CALLS: 'phone_calls',
  ROUND_VOICE: 'round_voice',
  ROUND_VIDEO: 'round_video',
  MENTIONS: 'mentions',
  GEO: 'geo',
  CONTACTS: 'contacts',
  PINNED: 'pinned',
} as const satisfies Record<string, SearchFilter>;

export function isSearchFilter(value: string): value is SearchFilter {
  return Object.values(SEARCH_FILTER).includes(value as SearchFilter);
}

export type SearchScope = 'channels' | 'groups' | 'users';

export const SEARCH_SCOPE = {
  CHANNELS: 'channels',
  GROUPS: 'groups',
  USERS: 'users',
} as const satisfies Record<string, SearchScope>;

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
  readonly channels: readonly Channel[];
  readonly messages: readonly Message[];
  readonly totalCount: number;
  readonly hasMore: boolean;
  readonly nextOffset: string | null;
}

export interface SearchQuota {
  readonly totalDaily: number;
  readonly remaining: number;
  readonly waitUntil: Date | null;
  readonly starsCost: number;
  readonly isFree: boolean;
}
```

## Contracts: File `src/models/graph.ts`

```typescript
import type { Channel } from './channel.js';

export type EdgeType = 'mention' | 'forward' | 'suggested_post';

export const EDGE_TYPE = {
  MENTION: 'mention',
  FORWARD: 'forward',
  SUGGESTED_POST: 'suggested_post',
} as const satisfies Record<string, EdgeType>;

export interface GraphEdge {
  readonly from: number;   // channelId of promoter
  readonly to: number;      // channelId of promoted
  readonly type: EdgeType;
  readonly weight: number;  // count of occurrences
  readonly contexts: readonly string[];  // sample message texts
}

export interface GraphNode {
  readonly channel: Channel;
  readonly inDegree: number;
  readonly outDegree: number;
  readonly authorityScore: number;  // weighted inbound
  readonly hubScore: number;        // weighted outbound
  readonly pageRank: number;        // eigenvector centrality
  readonly clusterId: number | null;
}

export interface CrossPromoGraph {
  readonly nodes: ReadonlyMap<number, GraphNode>;
  readonly edges: readonly GraphEdge[];
  readonly stats: GraphStats;
}

export interface GraphStats {
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly clusterCount: number;
  readonly spamClusters: readonly number[];  // clusterIds marked as spam
}

/**
 * Result of discover-from command for a single seed channel.
 */
export interface DiscoverFromResult {
  readonly sourceChannel: Channel;
  readonly postsScanned: number;
  readonly mentionsFound: readonly MentionResult[];
  readonly forwardsFound: readonly ForwardResult[];
  readonly suggestedFound: readonly SuggestedResult[];
}

export interface MentionResult {
  readonly username: string;
  readonly count: number;
  readonly contexts: readonly string[];
}

export interface ForwardResult {
  readonly fromChannelId: number;
  readonly fromChannelTitle: string | null;
  readonly count: number;
}

export interface SuggestedResult {
  readonly peerId: number;
  readonly message: string;
  readonly mediaType: string | null;
}

/**
 * Spam cluster detection result.
 */
export interface SpamCluster {
  readonly clusterId: number;
  readonly channelIds: readonly number[];
  readonly avgMembers: number;
  readonly density: number;  // 0..1, how interconnected the cluster is
  readonly isSpam: boolean;
  readonly reason: string | null;
}

/**
 * Graph build configuration.
 */
export interface GraphConfig {
  readonly seeds: readonly string[];       // channel usernames or IDs
  readonly maxDepth: number;
  readonly maxNodes: number;
  readonly maxDiscoveredPerChannel: number;
  readonly spamDensityThreshold: number;   // default 0.8
  readonly spamMemberThreshold: number;    // default 1000
}
```

## Contracts: File `src/models/pipeline.ts`

```typescript
import type { Channel, ChannelFull, ChannelStats } from './channel.js';
import type { CrossPromoGraph } from './graph.js';
import type { SearchResult } from './search.js';

/**
 * Pipeline phase enum.
 * Phases execute in strict order: SEARCH → ENRICH → CROSS_PROMO → SIMILAR → DEEP_SEARCH
 */
export type PipelinePhase =
  | 'idle'
  | 'search'
  | 'enrich'
  | 'cross_promo'
  | 'similar'
  | 'deep_search'
  | 'complete'
  | 'error';

export const PIPELINE_PHASE = {
  IDLE: 'idle',
  SEARCH: 'search',
  ENRICH: 'enrich',
  CROSS_PROMO: 'cross_promo',
  SIMILAR: 'similar',
  DEEP_SEARCH: 'deep_search',
  COMPLETE: 'complete',
  ERROR: 'error',
} as const satisfies Record<string, PipelinePhase>;

/**
 * Phase transition map.
 * Each key can only transition to the listed phases.
 */
export const VALID_TRANSITIONS: Readonly<Record<PipelinePhase, readonly PipelinePhase[]>> = {
  idle: ['search'],
  search: ['enrich', 'error'],
  enrich: ['cross_promo', 'similar', 'error'],
  cross_promo: ['similar', 'error'],
  similar: ['deep_search', 'complete', 'error'],
  deep_search: ['complete', 'error'],
  complete: [],
  error: [],
} as const;

/**
 * Ranked channel with composite score.
 */
export interface RankedChannel {
  readonly channel: Channel;
  readonly full: ChannelFull | null;
  readonly stats: ChannelStats | null;
  readonly score: number;
  readonly scoreBreakdown: ScoreBreakdown;
  readonly rank: number;
  readonly source: DiscoverySource;
}

export interface ScoreBreakdown {
  readonly memberScore: number;      // log(members) * avgViews * 0.5
  readonly keywordScore: number;     // keywordRelevance * 100
  readonly authorityScore: number;   // authorityScore * 10
  readonly pageRankScore: number;    // pageRank * 50
  readonly spamPenalty: number;      // negative, 0 if not spam
}

export type DiscoverySource =
  | 'search'
  | 'recommend'
  | 'cross_promo'
  | 'manual';

export interface PipelineConfig {
  readonly maxChannelsPerQuery: number;
  readonly maxTotalChannels: number;
  readonly graphDepth: number;
  readonly graphMaxNodes: number;
  readonly historySampleSize: number;  // messages to analyze per channel
  readonly minMemberThreshold: number;
  readonly minDaysSinceLastPost: number;
}

export const CONSERVATIVE_CONFIG: PipelineConfig = {
  maxChannelsPerQuery: 50,
  maxTotalChannels: 200,
  graphDepth: 1,
  graphMaxNodes: 100,
  historySampleSize: 10,
  minMemberThreshold: 100,
  minDaysSinceLastPost: 30,
} as const;

export const AGGRESSIVE_CONFIG: PipelineConfig = {
  maxChannelsPerQuery: 200,
  maxTotalChannels: 1000,
  graphDepth: 2,
  graphMaxNodes: 500,
  historySampleSize: 50,
  minMemberThreshold: 10,
  minDaysSinceLastPost: 90,
} as const;

export interface PipelineState {
  readonly phase: PipelinePhase;
  readonly startedAt: Date;
  readonly channels: ReadonlyMap<number, Channel>;
  readonly enriched: ReadonlyMap<number, ChannelFull>;
  readonly stats: ReadonlyMap<number, ChannelStats>;
  readonly graph: CrossPromoGraph | null;
  readonly searchResults: readonly SearchResult[];
  readonly errors: readonly PipelineError[];
}

export interface PipelineError {
  readonly phase: PipelinePhase;
  readonly channelId: number | null;
  readonly code: string;
  readonly message: string;
  readonly timestamp: Date;
  readonly retryable: boolean;
}

export interface Checkpoint {
  readonly phase: PipelinePhase;
  readonly channelCount: number;
  readonly processedIds: readonly number[];
  readonly floodUntil: Date | null;
  readonly savedAt: Date;
}
```

## Contracts: File `src/models/index.ts` (barrel export)

```typescript
export type {
  Channel,
  ChannelFull,
  ChannelStats,
  ChannelType,
  ParticipantInfo,
} from './channel.js';
export { CHANNEL_TYPE, isChannelType, isEnrichableChannel } from './channel.js';

export type {
  MediaType,
  MessageEntityType,
  MessageEntity,
  ReactionCount,
  MessageReactions,
  ForwardInfo,
  SuggestedPostInfo,
  Message,
} from './message.js';
export { MEDIA_TYPE, extractMentions } from './message.js';

export type {
  SearchFilter,
  SearchScope,
  SearchQuery,
  SearchResult,
  SearchQuota,
} from './search.js';
export { SEARCH_FILTER, SEARCH_SCOPE, isSearchFilter } from './search.js';

export type {
  EdgeType,
  GraphEdge,
  GraphNode,
  CrossPromoGraph,
  GraphStats,
  DiscoverFromResult,
  MentionResult,
  ForwardResult,
  SuggestedResult,
  SpamCluster,
  GraphConfig,
} from './graph.js';
export { EDGE_TYPE } from './graph.js';

export type {
  PipelinePhase,
  RankedChannel,
  ScoreBreakdown,
  DiscoverySource,
  PipelineConfig,
  PipelineState,
  PipelineError,
  Checkpoint,
} from './pipeline.js';
export {
  PIPELINE_PHASE,
  VALID_TRANSITIONS,
  CONSERVATIVE_CONFIG,
  AGGRESSIVE_CONFIG,
} from './pipeline.js';
```

## Implementation Steps

### Step 1: Create model files

Create each file from the Contracts section above in `src/models/`:
- `channel.ts`
- `message.ts`
- `search.ts`
- `graph.ts`
- `pipeline.ts`
- `index.ts`

### Step 2: Verify compilation

```bash
npm run typecheck
```

Must pass with zero errors.

### Step 3: Verify barrel exports

```bash
# All exports from index.ts must resolve
node -e "import('./dist/models/index.js').then(m => console.log(Object.keys(m)))" 2>&1
```

### Step 4: Verify type guards

Create a temporary test file and verify it fails:

```typescript
// This should FAIL to compile if Channel is strict enough
import * as assert from 'node:assert';
import { isChannelType } from '../models/channel.js';
assert.strictEqual(isChannelType('invalid'), false);
```

## Acceptance Criteria

- [ ] All model files compile with zero errors
- [ ] Every exported type has a corresponding type guard or exhaustive enum
- [ ] No `any` appears in any model file
- [ ] No `unknown` appears without a type guard narrowing
- [ ] `VALID_TRANSITIONS` is used by the orchestrator to validate phase transitions
- [ ] `CONSERVATIVE_CONFIG` and `AGGRESSIVE_CONFIG` are deeply readonly

## Common Mistakes (DO NOT DO)

- ❌ Do NOT use `Record<string, any>` — use `Record<string, unknown>` and narrow
- ❌ Do NOT export interfaces without `readonly` on array/object fields
- ❌ Do NOT use `enum` — use `as const` objects with extracted types instead
- ❌ Do NOT use `export default` — always use named exports
- ❌ Do NOT add runtime code not described in the contracts

## Estimated Time

45 minutes for a junior agent.
