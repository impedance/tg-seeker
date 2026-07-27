export type ChannelStatus = 'candidate' | 'selected' | 'ignored' | 'unavailable';

export interface Channel {
  readonly id: number;
  readonly username: string | null;
  readonly title: string;
  readonly description: string | null;
  readonly subscriberCount: number | null;
  readonly linkedChatId: number | null;
  readonly isVerified: boolean;
  readonly creationDate: string | null;
  readonly firstSeenAt: string;
  readonly lastSeenAt: string;
  readonly lastSyncedMsgId: number;
  readonly status: ChannelStatus;
  readonly sourceMethod: string;
}

export interface ChannelFull {
  readonly id: number;
  readonly username: string | null;
  readonly title: string;
  readonly description: string;
  readonly subscriberCount: number;
  readonly linkedChatId: number | null;
  readonly isVerified: boolean;
  readonly creationDate: string | null;
  readonly photoUrl: string | null;
}

export const CHANNEL_STATUS = {
  CANDIDATE: 'candidate',
  SELECTED: 'selected',
  IGNORED: 'ignored',
  UNAVAILABLE: 'unavailable',
} as const satisfies Record<string, ChannelStatus>;
