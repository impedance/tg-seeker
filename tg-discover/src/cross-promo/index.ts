export type {
  CrossPromoNode,
  CrossPromoEdge,
  CrossPromoGraph,
  GraphMetrics,
  CrossPromoGraphResult,
  CrossPromoSource,
} from './types.js';

export { discoverFromChannel, extractMentionsFromMessages, extractSuggested } from './extract.js';
export type { ForwardInfo } from './extract.js';

export { buildGraph, pageRank, computeMetrics } from './graph.js';

export { detectSpamClusters, markSpamScore } from './spam.js';

export async function discoverFrom(
  channelId: number,
  username: string,
  limit = 100,
): Promise<readonly import('./types.js').CrossPromoNode[]> {
  const { discoverFromChannel } = await import('./extract.js');
  return discoverFromChannel(channelId, username, limit);
}

export async function buildCrossPromoGraph(
  seeds: ReadonlyMap<string, number>,
  depth: number,
  limit = 100,
): Promise<import('./types.js').CrossPromoGraphResult> {
  const { discoverFromChannel } = await import('./extract.js');
  const { buildGraph, pageRank, computeMetrics } = await import('./graph.js');
  const { detectSpamClusters, markSpamScore } = await import('./spam.js');

  const discoveries = new Map<string, readonly import('./types.js').CrossPromoNode[]>();
  const visited = new Set<string>();

  let currentSeeds = new Map(seeds);

  for (let d = 0; d < depth; d++) {
    const nextSeeds = new Map<string, number>();

    for (const [seedName, seedId] of currentSeeds) {
      if (visited.has(seedName)) continue;
      visited.add(seedName);

      try {
        const nodes = await discoverFromChannel(seedId, seedName, limit);
        discoveries.set(seedName, nodes);

        for (const node of nodes) {
          if (!visited.has(node.username) && node.channelId !== null) {
            nextSeeds.set(node.username, node.channelId);
          }
        }
      } catch {
        discoveries.set(seedName, []);
      }
    }

    currentSeeds = nextSeeds;
  }

  const graph = buildGraph(discoveries);
  const pageRanks = pageRank(graph);
  const metrics = computeMetrics(graph, pageRanks);
  const spamClusters = detectSpamClusters(graph);
  const spamScores = markSpamScore(graph, spamClusters);

  for (const username of Object.keys(metrics)) {
    (metrics[username] as { spamScore: number }).spamScore = spamScores[username] ?? 0;
  }

  return { graph, metrics, spamClusters };
}
