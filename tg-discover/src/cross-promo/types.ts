export type CrossPromoSource = 'mention' | 'forward' | 'similar';

export interface CrossPromoNode {
  readonly username: string;
  readonly channelId: number | null;
  readonly title: string;
  readonly subscriberCount: number | null;
  readonly source: CrossPromoSource;
  readonly sourceChannel: string;
}

export interface CrossPromoEdge {
  readonly from: string;
  readonly to: string;
  readonly weight: number;
  readonly source: CrossPromoSource;
}

export interface CrossPromoGraph {
  readonly nodes: readonly CrossPromoNode[];
  readonly edges: readonly CrossPromoEdge[];
}

export interface GraphMetrics {
  readonly inDegree: number;
  readonly outDegree: number;
  readonly pageRank: number;
  readonly spamScore: number;
}

export interface CrossPromoGraphResult {
  readonly graph: CrossPromoGraph;
  readonly metrics: Readonly<Record<string, GraphMetrics>>;
  readonly spamClusters: readonly (readonly string[])[];
}
