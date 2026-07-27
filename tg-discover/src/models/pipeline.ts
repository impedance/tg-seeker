import type { Channel } from './channel.js';
import type { ScoreResult } from './score.js';

export type PipelinePhase = 'idle' | 'searching' | 'enriching' | 'scoring' | 'saving' | 'done';

export interface DiscoveryRun {
  readonly id: number;
  readonly startedAt: string;
  readonly finishedAt: string | null;
  readonly queriesCount: number;
  readonly channelsFound: number;
  readonly channelsNew: number;
  readonly status: 'running' | 'done' | 'failed';
  readonly error: string | null;
}

export interface DiscoveryResult {
  readonly runId: number;
  readonly query: string;
  readonly channelsScored: readonly {
    readonly channel: Channel;
    readonly score: ScoreResult;
  }[];
  readonly totalFound: number;
  readonly newChannels: number;
}
