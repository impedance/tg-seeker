import { describe, it, expect } from 'vitest';
import { buildGraph } from '../../src/cross-promo/graph.js';
import { detectSpamClusters, markSpamScore } from '../../src/cross-promo/spam.js';
import type { CrossPromoNode } from '../../src/cross-promo/types.js';

function mkNode(
  username: string,
  subscriberCount: number,
): CrossPromoNode {
  return {
    username,
    channelId: null,
    title: username,
    subscriberCount,
    source: 'mention',
    sourceChannel: '',
  };
}

describe('detectSpamClusters', () => {
  it('detects fully connected cluster with low subscribers', () => {
    const nodes: CrossPromoNode[] = [];
    for (let i = 0; i < 10; i++) {
      nodes.push(mkNode(`spam_${i}`, 100));
    }

    const discoveries = new Map<string, readonly CrossPromoNode[]>();
    for (const a of nodes) {
      const targets = nodes.filter((b) => b.username !== a.username);
      discoveries.set(a.username, targets);
    }

    const graph = buildGraph(discoveries);
    const clusters = detectSpamClusters(graph);

    expect(clusters.length).toBe(1);
    expect(clusters[0]!.length).toBe(10);
  });

  it('ignores small subgraphs (< 10 nodes)', () => {
    const nodes: CrossPromoNode[] = [];
    for (let i = 0; i < 5; i++) {
      nodes.push(mkNode(`small_${i}`, 100));
    }

    const discoveries = new Map<string, readonly CrossPromoNode[]>();
    for (const a of nodes) {
      const targets = nodes.filter((b) => b.username !== a.username);
      discoveries.set(a.username, targets);
    }

    const graph = buildGraph(discoveries);
    const clusters = detectSpamClusters(graph);

    expect(clusters.length).toBe(0);
  });

  it('ignores clusters with high average subscribers', () => {
    const nodes: CrossPromoNode[] = [];
    for (let i = 0; i < 10; i++) {
      nodes.push(mkNode(`big_${i}`, 5000));
    }

    const discoveries = new Map<string, readonly CrossPromoNode[]>();
    for (const a of nodes) {
      const targets = nodes.filter((b) => b.username !== a.username);
      discoveries.set(a.username, targets);
    }

    const graph = buildGraph(discoveries);
    const clusters = detectSpamClusters(graph);

    expect(clusters.length).toBe(0);
  });

  it('ignores non-fully-connected subgraphs', () => {
    const discoveries = new Map<string, readonly CrossPromoNode[]>();
    for (let i = 0; i < 10; i++) {
      const node = mkNode(`chain_${i}`, 100);
      const next = i < 9 ? [mkNode(`chain_${i + 1}`, 100)] : [];
      discoveries.set(node.username, next);
    }

    const graph = buildGraph(discoveries);
    const clusters = detectSpamClusters(graph);

    expect(clusters.length).toBe(0);
  });

  it('handles empty graph', () => {
    const graph = buildGraph(new Map());
    expect(detectSpamClusters(graph)).toHaveLength(0);
  });
});

describe('markSpamScore', () => {
  it('marks spam nodes with score 1', () => {
    const nodes: CrossPromoNode[] = [];
    for (let i = 0; i < 10; i++) {
      nodes.push(mkNode(`bad_${i}`, 100));
    }

    const discoveries = new Map<string, readonly CrossPromoNode[]>();
    for (const a of nodes) {
      const targets = nodes.filter((b) => b.username !== a.username);
      discoveries.set(a.username, targets);
    }

    const graph = buildGraph(discoveries);
    const clusters = detectSpamClusters(graph);
    const scores = markSpamScore(graph, clusters);

    for (const node of nodes) {
      expect(scores[node.username]).toBe(1);
    }
  });

  it('returns 0 for non-spam nodes', () => {
    const discoveries = new Map([['a', [mkNode('b', 5000)]]]);
    const graph = buildGraph(discoveries);
    const scores = markSpamScore(graph, []);
    expect(scores['a']).toBe(0);
    expect(scores['b']).toBe(0);
  });
});
