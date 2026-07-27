import type Database from 'better-sqlite3';
import type { ScoreResult } from '../models/index.js';

export function saveScore(
  db: Database.Database,
  chatId: number,
  queryId: number | null,
  score: ScoreResult,
): void {
  db.prepare(
    `INSERT INTO channel_scores
    (chat_id, query_id, total_score, keyword_score, subscriber_score,
     activity_score, engagement_score, verification_score, penalty_score, explanation_json)
    VALUES (?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    chatId,
    queryId,
    score.total,
    score.breakdown.keywordScore,
    score.breakdown.subscriberScore,
    score.breakdown.activityScore,
    score.breakdown.engagementScore,
    score.breakdown.verificationScore,
    score.breakdown.penaltyScore,
    JSON.stringify(score.explanation),
  );
}
