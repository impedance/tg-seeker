import { describe, it, expect } from 'vitest';
import {
  buildGraph,
  pageRank,
  computeMetrics,
} from '../../src/cross-promo/graph.js';
import type { CrossPromoNode } from '../../src/cross-promo/types.js';

function mkNode(
  username: string,
  overrides: Partial<CrossPromoNode> = {},
): CrossPromoNode {
  return {
    username,
    channelId: null,
    title: username,
    subscriberCount: null,
    source: 'mention',
    sourceChannel: '',
    ...overrides,
  };
}

describe('buildGraph', () => {
  it('creates nodes and edges from discoveries', () => {
    const discoveries = new Map([
      ['a', [mkNode('b'), mkNode('c')]],
      ['b', [mkNode('c'), mkNode('d')]],
    ]);

    const graph = buildGraph(discoveries);
    expect(graph.nodes.length).toBeGreaterThanOrEqual(3);
    expect(graph.edges.length).toBe(4);
  });

  it('includes source nodes in graph', () => {
    const discoveries = new Map([['source', [mkNode('target')]]]);

    const graph = buildGraph(discoveries);
    const usernames = graph.nodes.map((n) => n.username);
    expect(usernames).toContain('source');
    expect(usernames).toContain('target');
  });

  it('handles empty discoveries', () => {
    const graph = buildGraph(new Map());
    expect(graph.nodes).toHaveLength(0);
    expect(graph.edges).toHaveLength(0);
  });

  it('increments weight for duplicate edges', () => {
    const discoveries = new Map([
      ['a', [mkNode('b'), mkNode('b')]],
    ]);

    const graph = buildGraph(discoveries);
    expect(graph.edges).toHaveLength(1);
    expect(graph.edges[0]!.weight).toBe(2);
  });
});

describe('pageRank', () => {
  it('returns empty for empty graph', () => {
    const graph = buildGraph(new Map());
    expect(pageRank(graph)).toEqual({});
  });

  it('known test graph produces correct PageRank ordering', () => {
    const discoveries = new Map([
      ['A', [mkNode('B'), mkNode('C')]],
      ['B', [mkNode('C')]],
      ['C', [mkNode('A')]],
    ]);

    const graph = buildGraph(discoveries);
    const ranks = pageRank(graph);

    const entries = Object.entries(ranks);
    expect(entries).toHaveLength(3);

    const sorted = entries.sort((a, b) => b[1] - a[1]).map(([name]) => name);
    expect(sorted[0]).toBe('C');
  });

  it('all PageRank values are positive', () => {
    const discoveries = new Map([
      ['x', [mkNode('y')]],
      ['y', [mkNode('z')]],
      ['z', [mkNode('x')]],
    ]);

    const graph = buildGraph(discoveries);
    const ranks = pageRank(graph);

    for (const r of Object.values(ranks)) {
      expect(r).toBeGreaterThan(0);
    }
  });

  it('PageRank values sum to approximately 1', () => {
    const discoveries = new Map([
      ['a', [mkNode('b'), mkNode('c')]],
      ['b', [mkNode('c')]],
    ]);

    const graph = buildGraph(discoveries);
    const ranks = pageRank(graph);

    const sum = Object.values(ranks).reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(1, 5);
  });
});

describe('computeMetrics', () => {
  it('computes in-degree and out-degree', () => {
    const discoveries = new Map([
      ['a', [mkNode('b'), mkNode('c')]],
      ['b', [mkNode('c')]],
    ]);

    const graph = buildGraph(discoveries);
    const ranks = pageRank(graph);
    const metrics = computeMetrics(graph, ranks);

    expect(metrics['a']!.outDegree).toBe(2);
    expect(metrics['a']!.inDegree).toBe(0);
    expect(metrics['c']!.inDegree).toBe(2);
    expect(metrics['c']!.outDegree).toBe(0);
  });

  it('returns zero metrics for isolated nodes', () => {
    const discoveries = new Map([['alone', []]]);

    const graph = buildGraph(discoveries);
    const ranks = pageRank(graph);
    const metrics = computeMetrics(graph, ranks);

    expect(metrics['alone']!.inDegree).toBe(0);
    expect(metrics['alone']!.outDegree).toBe(0);
  });
});
