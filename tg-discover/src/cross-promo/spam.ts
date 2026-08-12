import type { CrossPromoGraph } from './types.js';

const MIN_CLUSTER_SIZE = 10;
const MAX_SUBSCRIBER_THRESHOLD = 1000;

export function detectSpamClusters(graph: CrossPromoGraph): readonly (readonly string[])[] {
  const adj = new Map<string, Set<string>>();

  for (const edge of graph.edges) {
    if (!adj.has(edge.from)) adj.set(edge.from, new Set());
    if (!adj.has(edge.to)) adj.set(edge.to, new Set());
    const fromSet = adj.get(edge.from);
    const toSet = adj.get(edge.to);
    if (fromSet && toSet) {
      fromSet.add(edge.to);
      toSet.add(edge.from);
    }
  }

  const subscriberCount = new Map<string, number>();
  for (const node of graph.nodes) {
    subscriberCount.set(node.username, node.subscriberCount ?? 0);
  }

  const visited = new Set<string>();
  const clusters: (readonly string[])[] = [];

  for (const node of graph.nodes) {
    if (visited.has(node.username)) continue;

    const component: string[] = [];
    const queue = [node.username];

    while (queue.length > 0) {
      const current = queue.shift();
      if (current === undefined) break;
      if (visited.has(current)) continue;
      visited.add(current);
      component.push(current);

      const neighbors = adj.get(current);
      if (neighbors) {
        for (const neighbor of neighbors) {
          if (!visited.has(neighbor)) {
            queue.push(neighbor);
          }
        }
      }
    }

    if (component.length >= MIN_CLUSTER_SIZE) {
      const avgSubs =
        component.reduce((sum, u) => sum + (subscriberCount.get(u) ?? 0), 0) / component.length;

      const isFullyConnected = component.every((a) => {
        const neighbors = adj.get(a);
        if (!neighbors) return false;
        return component.filter((b) => b !== a).every((b) => neighbors.has(b));
      });

      if (isFullyConnected && avgSubs < MAX_SUBSCRIBER_THRESHOLD) {
        clusters.push(component);
      }
    }
  }

  return clusters;
}

export function markSpamScore(
  graph: CrossPromoGraph,
  clusters: readonly (readonly string[])[],
): Readonly<Record<string, number>> {
  const scores: Record<string, number> = {};

  for (const node of graph.nodes) {
    scores[node.username] = 0;
  }

  for (const cluster of clusters) {
    for (const username of cluster) {
      scores[username] = 1;
    }
  }

  return scores;
}
