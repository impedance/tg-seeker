export type Tier = 'A' | 'B' | 'C' | 'D';

export interface ScoreBreakdown {
  readonly keywordScore: number;
  readonly subscriberScore: number;
  readonly activityScore: number;
  readonly engagementScore: number;
  readonly verificationScore: number;
  readonly penaltyScore: number;
}

export interface ScoreResult {
  readonly total: number;
  readonly breakdown: ScoreBreakdown;
  readonly explanation: readonly string[];
}

export function tierFromScore(total: number): Tier {
  if (total >= 80) return 'A';
  if (total >= 60) return 'B';
  if (total >= 40) return 'C';
  return 'D';
}

export const TIER_THRESHOLDS: Readonly<Record<Tier, number>> = {
  A: 80,
  B: 60,
  C: 40,
  D: 0,
};
