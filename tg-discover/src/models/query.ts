export interface SavedQuery {
  readonly id: number;
  readonly queryText: string;
  readonly sourceMethod: string;
  readonly createdAt: string;
  readonly status: 'done' | 'failed' | 'rate_limited' | 'payment_required';
  readonly totalResults: number;
}

export interface QueryHit {
  readonly queryId: number;
  readonly chatId: number;
  readonly matchedMessageId: number | null;
  readonly sourceMethod: string;
  readonly telegramRank: number | null;
  readonly localScore: number | null;
}
