import type { SearchEnvelope } from '../contracts/search.js';

export function formatSearchEnvelope(envelope: SearchEnvelope, format: 'json' | 'toon'): string {
  if (format === 'json') return JSON.stringify(envelope, null, 2);
  const lines = [
    `schemaVersion=${envelope.schemaVersion} requestId=${envelope.requestId}`,
    `query=${JSON.stringify(envelope.query)} scope=${envelope.scope} mode=${envelope.mode}`,
    `source=${envelope.source} coverage=${envelope.coverage} liveCalls=${String(envelope.liveCalls)}`,
    `results=${String(envelope.results.length)} stale=${String(envelope.freshness.stale)} refreshSuggested=${String(envelope.freshness.refreshSuggested)}`,
    `freshness observedAt=${envelope.freshness.observedAt} newestAt=${envelope.freshness.newestAt ?? ''} oldestAt=${envelope.freshness.oldestAt ?? ''}`,
    `budget requested=${String(envelope.budget.requested)} used=${String(envelope.budget.used)} remaining=${String(envelope.budget.remaining)} nextCursor=${String(envelope.next.cursor)} hasMore=${String(envelope.next.hasMore)}`,
    `paths archive=${JSON.stringify(envelope.paths.archive)} discovery=${JSON.stringify(envelope.paths.discovery)} cache=${JSON.stringify(envelope.paths.cache)}`,
  ];
  for (const result of envelope.results)
    lines.push(
      `result kind=${result.kind} chatId=${String(result.chatId)} messageId=${String(result.messageId ?? '')} text=${JSON.stringify(result.text)}`,
    );
  if (envelope.errors.length > 0)
    for (const error of envelope.errors)
      lines.push(`error code=${error.code} message=${JSON.stringify(error.message)}`);
  return lines.join('\n');
}
