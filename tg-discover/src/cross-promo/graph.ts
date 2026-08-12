import type { CrossPromoNode, CrossPromoEdge, CrossPromoGraph, GraphMetrics } from './types.js';

const DAMPING = 0.85;
const EPSILON = 1e-6;
const MAX_ITERATIONS = 100;

export function buildGraph(
  discoveries: ReadonlyMap<string, readonly CrossPromoNode[]>,
): CrossPromoGraph {
  const nodeMap = new Map<string, CrossPromoNode>();
  const edgeList: CrossPromoEdge[] = [];
  const edgeKeySet = new Set<string>();

  for (const [sourceUsername, targets] of discoveries) {
    for (const target of targets) {
      const key = `${sourceUsername}||${target.username}`;
      const edgeKey = key;

      const existing = edgeList.find((e) => e.from === sourceUsername && e.to === target.username);
      if (existing) {
        (existing as { weight: number }).weight += 1;
      } else if (!edgeKeySet.has(edgeKey)) {
        edgeKeySet.add(edgeKey);
        edgeList.push({
          from: sourceUsername,
          to: target.username,
          weight: 1,
          source: target.source,
        });
      }

      if (!nodeMap.has(target.username)) {
        nodeMap.set(target.username, target);
      }
    }

    if (!nodeMap.has(sourceUsername)) {
      nodeMap.set(sourceUsername, {
        username: sourceUsername,
        channelId: null,
        title: sourceUsername,
        subscriberCount: null,
        source: 'mention',
        sourceChannel: '',
      });
    }
  }

  return {
    nodes: [...nodeMap.values()],
    edges: edgeList,
  };
}

export function pageRank(graph: CrossPromoGraph): Readonly<Record<string, number>> {
  const nodes = graph.nodes.map((n) => n.username);
  const n = nodes.length;

  if (n === 0) return {};

  const ranks = new Map<string, number>();
  for (const node of nodes) {
    ranks.set(node, 1.0 / n);
  }

  const outDegree = new Map<string, number>();
  for (const edge of graph.edges) {
    outDegree.set(edge.from, (outDegree.get(edge.from) ?? 0) + edge.weight);
  }

  const inLinks = new Map<string, readonly string[]>();
  for (const node of nodes) {
    const ins = graph.edges.filter((e) => e.to === node).map((e) => e.from);
    inLinks.set(node, ins);
  }

  for (let iter = 0; iter < MAX_ITERATIONS; iter++) {
    const newRanks = new Map<string, number>();
    let maxDiff = 0;

    const sinkSum = [...nodes]
      .filter((node) => (outDegree.get(node) ?? 0) === 0)
      .reduce((sum, node) => sum + (ranks.get(node) ?? 0), 0);

    for (const node of nodes) {
      const ins = inLinks.get(node) ?? [];
      let rankSum = 0;
      for (const inNode of ins) {
        const pr = ranks.get(inNode) ?? 0;
        const out = outDegree.get(inNode) ?? 1;
        const edge = graph.edges.find((e) => e.from === inNode && e.to === node);
        const weight = edge?.weight ?? 1;
        rankSum += (pr * weight) / out;
      }

      const newRank = (1 - DAMPING) / n + DAMPING * (rankSum + sinkSum / n);
      newRanks.set(node, newRank);

      const diff = Math.abs(newRank - (ranks.get(node) ?? 0));
      if (diff > maxDiff) maxDiff = diff;
    }

    for (const [node, newRank] of newRanks) {
      ranks.set(node, newRank);
    }

    if (maxDiff < EPSILON) break;
  }

  const total = [...ranks.values()].reduce((a, b) => a + b, 0);
  const normalized: Record<string, number> = {};
  for (const [node, rank] of ranks) {
    normalized[node] = rank / total;
  }

  return normalized;
}

export function computeMetrics(
  graph: CrossPromoGraph,
  pageRanks: Readonly<Record<string, number>>,
): Readonly<Record<string, GraphMetrics>> {
  const metrics: Record<string, GraphMetrics> = {};

  const inDegree = new Map<string, number>();
  const outDegree = new Map<string, number>();

  for (const edge of graph.edges) {
    inDegree.set(edge.to, (inDegree.get(edge.to) ?? 0) + edge.weight);
    outDegree.set(edge.from, (outDegree.get(edge.from) ?? 0) + edge.weight);
  }

  const nodeSet = new Set<string>();
  for (const node of graph.nodes) {
    nodeSet.add(node.username);
    metrics[node.username] = {
      inDegree: inDegree.get(node.username) ?? 0,
      outDegree: outDegree.get(node.username) ?? 0,
      pageRank: pageRanks[node.username] ?? 0,
      spamScore: 0,
    };
  }

  return metrics;
}
