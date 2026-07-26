# TASK-06: Cross-Promotion Graph

## Goal

Build the cross-promotion graph: extract `@mentions`, forwards, and suggested posts from seed channels; recursively discover linked channels; detect spam clusters; compute authority/pageRank metrics.

## Prerequisites

- TASK-03 (`TdlibClient.getHistory`, `getSuggestedPosts`, `resolveChannel`)
- TASK-04 (`extractMentions` from messages)
- TASK-05 (enrichment pipeline for candidate processing)

## Gherkin Scenarios

```gherkin
Feature: Cross-Promotion Graph
  As a user who found seed channels
  I want to discover what other channels they promote
  So that I can find the entire job-search ecosystem

  Scenario: Extract mentions from channel history
    Given a channel @careerspace with 100 scanned posts
    When I call discoverFrom(client, "@careerspace", 100)
    Then the result contains:
      - sourceChannel with title and memberCount
      - mentionsFound array with username, count, and contexts
      - forwardsFound array with fromChannelId, fromChannelTitle, count
      - suggestedFound from paid suggested posts

  Scenario: One @mention counted multiple times aggregates
    Given a channel that mentioned @target 5 times in 100 posts
    When discoverFrom scans those posts
    Then the MentionResult for @target has count=5
    And contexts contains the 5 message snippets

  Scenario: Build graph from seeds with depth=1
    Given seed channels @careerspace and @myresume_ru
    When I call buildGraph(client, {seeds: ["@careerspace", "@myresume_ru"], maxDepth: 1})
    Then the graph contains:
      - Nodes for both seeds and their direct outbound mentions
      - Edges from seeds to discovered channels
      - Computed inDegree and outDegree for every node

  Scenario: Graph respects maxNodes limit
    Given a seed channel that links to 500 other channels
    And maxNodes is set to 50
    When the graph is built
    Then only 50 nodes are included
    And expansion stops once the limit is reached

  Scenario: Spam cluster detection
    Given a cluster of 11 channels that all cross-link each other
    And the average member count is 500 (below threshold of 1000)
    And the cluster density is 0.95 (above threshold of 0.8)
    When spam detection runs
    Then all 11 channels are marked as spam
    And the SpamCluster has isSpam=true with a reason

  Scenario: Authority score for a heavily-referenced channel
    Given a channel @popular_jobs that is mentioned by 10 other channels
    And each mention has weight >= 2
    When authority is computed
    Then @popular_jobs has the highest authority score in the graph

  Scenario: PageRank distributes evenly for symmetric graph
    Given three channels A, B, C that all link to each other equally
    When PageRank converges
    Then all three have approximately equal pageRank (1/3 each)

  Scenario: Empty seed list produces empty graph
    Given an empty seeds array
    When buildGraph is called
    Then the graph has 0 nodes and 0 edges
    And stats are all zeros

  Scenario: discoverFrom skips unresolvable mentions
    Given a message containing "@nonexistent_user_12345_xyz"
    When resolveChannel is called
    Then the mention is logged as a warning but does not crash the scan
    And other mentions are still processed
```

## Contracts: File `src/commands/cross-promo.ts`

```typescript
import type { TdlibClient } from '../client/index.js';
import type {
  Channel,
  Message,
  ForwardResult,
  MentionResult,
  SuggestedResult,
  DiscoverFromResult,
  GraphEdge,
  GraphNode,
  CrossPromoGraph,
  GraphStats,
  GraphConfig,
  EdgeType,
} from '../models/index.js';
import { extractMentions } from '../models/message.js';
import { EDGE_TYPE } from '../models/graph.js';

// ─── Discover From ─────────────────────────────────────────

/**
 * Scan a channel's recent posts and extract all outbound channel links.
 *
 * Three strategies:
 *  1. @-mentions in message text (via message entities)
 *  2. Forwarded message sources (fwd_from.from_id)
 *  3. Paid suggested posts (channels.getSuggestedPosts)
 */
export async function discoverFrom(
  client: TdlibClient,
  channel: Channel,
  postsToScan: number = 100,
): Promise<DiscoverFromResult> {
  // Strategy 1 & 2: scan message history
  const history = await client.getHistory(channel.id, postsToScan);
  const messages = history.messages;

  // Collect @mentions
  const mentionCounts = new Map<string, { count: number; contexts: string[] }>();
  for (const message of messages) {
    const mentions = extractMentions(message);
    for (const mention of mentions) {
      const existing = mentionCounts.get(mention);
      if (existing) {
        existing.count++;
        if (existing.contexts.length < 3) {
          existing.contexts.push(message.text.slice(0, 200));
        }
      } else {
        mentionCounts.set(mention, {
          count: 1,
          contexts: [message.text.slice(0, 200)],
        });
      }
    }
  }

  const mentionsFound: MentionResult[] = [...mentionCounts.entries()]
    .map(([username, data]) => ({
      username,
      count: data.count,
      contexts: data.contexts,
    }))
    .sort((a, b) => b.count - a.count);

  // Collect forwards
  const forwardCounts = new Map<number, { title: string | null; count: number }>();
  for (const message of messages) {
    if (message.forwardInfo?.fromChatId !== null && message.forwardInfo?.fromChatId !== undefined) {
      const fid = message.forwardInfo.fromChatId;
      const existing = forwardCounts.get(fid);
      if (existing) {
        existing.count++;
      } else {
        forwardCounts.set(fid, {
          title: message.forwardInfo.fromChatTitle,
          count: 1,
        });
      }
    }
  }

  const forwardsFound: ForwardResult[] = [...forwardCounts.entries()]
    .map(([fromChannelId, data]) => ({
      fromChannelId,
      fromChannelTitle: data.title,
      count: data.count,
    }))
    .sort((a, b) => b.count - a.count);

  // Strategy 3: suggested posts
  const suggestedPosts = await client.getSuggestedPosts(channel.id, 50);
  const suggestedFound: SuggestedResult[] = suggestedPosts
    .filter((m) => m.suggestedPost !== null)
    .map((m) => ({
      peerId: m.suggestedPost!.peerId,
      message: m.suggestedPost!.message,
      mediaType: m.suggestedPost!.mediaType,
    }));

  return {
    sourceChannel: channel,
    postsScanned: messages.length,
    mentionsFound,
    forwardsFound,
    suggestedFound,
  };
}

// ─── Graph Builder ──────────────────────────────────────────

/**
 * Build a cross-promotion graph starting from seed channels.
 * BFS-based recursive discovery limited by maxDepth and maxNodes.
 */
export async function buildGraph(
  client: TdlibClient,
  config: GraphConfig,
  signal?: AbortSignal,
): Promise<CrossPromoGraph> {
  const nodes = new Map<number, GraphNode>();
  const edges: GraphEdge[] = [];
  const seen = new Set<number>();
  const edgeCounts = new Map<string, { type: EdgeType; weight: number }>();

  // Resolve seeds to Channel objects
  const seedChannels: Channel[] = [];
  for (const seed of config.seeds) {
    if (signal?.aborted) break;
    const channel = await client.resolveChannel(seed);
    if (channel) seedChannels.push(channel);
  }

  // BFS queue: [channel, depth]
  type QueueItem = [Channel, number];
  const queue: QueueItem[] = seedChannels.map((ch): QueueItem => [ch, 0]);

  while (queue.length > 0 && nodes.size < config.maxNodes) {
    if (signal?.aborted) break;

    const [channel, depth] = queue.shift()!;
    if (seen.has(channel.id)) continue;
    seen.add(channel.id);

    // Initialize node
    nodes.set(channel.id, {
      channel,
      inDegree: 0,
      outDegree: 0,
      authorityScore: 0,
      hubScore: 0,
      pageRank: 0,
      clusterId: null,
    });

    if (depth >= config.maxDepth) continue;

    // Discover outbound links
    try {
      const result = await discoverFrom(client, channel, config.maxDiscoveredPerChannel);

      // Process mentions
      for (const mention of result.mentionsFound) {
        const target = await client.resolveChannel(mention.username);
        if (!target) continue;

        const edgeKey = `${channel.id}->${target.id}:mention`;
        const existing = edgeCounts.get(edgeKey);
        if (existing) {
          existing.weight += mention.count;
        } else {
          edgeCounts.set(edgeKey, { type: 'mention', weight: mention.count });
        }

        // Enqueue for further discovery
        if (depth + 1 <= config.maxDepth) {
          queue.push([target, depth + 1]);
        }
      }

      // Process forwards
      for (const fwd of result.forwardsFound) {
        const edgeKey = `${channel.id}->${fwd.fromChannelId}:forward`;
        const existing = edgeCounts.get(edgeKey);
        if (existing) {
          existing.weight += fwd.count;
        } else {
          edgeCounts.set(edgeKey, { type: 'forward', weight: fwd.count });
        }

        try {
          const target = await client.getChannelInfo(fwd.fromChannelId);
          if (depth + 1 <= config.maxDepth) {
            queue.push([target, depth + 1]);
          }
        } catch {
          // Channel may be private/inaccessible
        }
      }

      // Process suggested posts
      for (const sug of result.suggestedFound) {
        const edgeKey = `${channel.id}->${sug.peerId}:suggested_post`;
        const existing = edgeCounts.get(edgeKey);
        if (existing) {
          existing.weight++;
        } else {
          edgeCounts.set(edgeKey, { type: 'suggested_post', weight: 1 });
        }

        try {
          const target = await client.getChannelInfo(sug.peerId);
          if (depth + 1 <= config.maxDepth) {
            queue.push([target, depth + 1]);
          }
        } catch {
          // Channel may be private/inaccessible
        }
      }
    } catch (error) {
      // Skip failed discoverFrom calls
      console.warn(
        `Failed to discover from ${channel.id}:`,
        error instanceof Error ? error.message : error,
      );
    }
  }

  // Build final edge list and update node degrees
  for (const [key, data] of edgeCounts) {
    const [fromStr, rest] = key.split('->') as [string, string];
    const [toStr] = rest.split(':') as [string];
    const from = Number(fromStr);
    const to = Number(toStr);

    if (!nodes.has(from) || !nodes.has(to)) continue;

    edges.push({
      from,
      to,
      type: data.type,
      weight: data.weight,
      contexts: [],
    });

    // Update degrees
    const fromNode = nodes.get(from)!;
    const toNode = nodes.get(to)!;
    nodes.set(from, { ...fromNode, outDegree: fromNode.outDegree + data.weight });
    nodes.set(to, { ...toNode, inDegree: toNode.inDegree + data.weight });
  }

  // Compute authority, hub, and pageRank
  computeGraphMetrics(nodes, edges);

  // Detect spam clusters
  const clusters = detectSpamClusters(nodes, edges, config);

  // Mark spam cluster membership on nodes
  for (const cluster of clusters) {
    if (cluster.isSpam) {
      for (const channelId of cluster.channelIds) {
        const node = nodes.get(channelId);
        if (node) {
          nodes.set(channelId, { ...node, clusterId: cluster.clusterId });
        }
      }
    }
  }

  const stats: GraphStats = {
    nodeCount: nodes.size,
    edgeCount: edges.length,
    clusterCount: clusters.length,
    spamClusters: clusters.filter((c) => c.isSpam).map((c) => c.clusterId),
  };

  return { nodes, edges, stats };
}

// ─── Graph Metrics ──────────────────────────────────────────

/**
 * Compute authority (weighted inbound), hub (weighted outbound),
 * and PageRank (eigenvector centrality) for all nodes.
 */
function computeGraphMetrics(
  nodes: Map<number, GraphNode>,
  edges: readonly GraphEdge[],
): void {
  // Authority = sum of incoming edge weights
  // Hub = sum of outgoing edge weights
  // Both already computed during edge building — normalize here

  const maxIn = Math.max(1, ...[...nodes.values()].map((n) => n.inDegree));
  const maxOut = Math.max(1, ...[...nodes.values()].map((n) => n.outDegree));

  for (const [id, node] of nodes) {
    nodes.set(id, {
      ...node,
      authorityScore: node.inDegree / maxIn,
      hubScore: node.outDegree / maxOut,
    });
  }

  // Simple PageRank: one iteration of power method
  // pagerank[i] = (1 - d) / N + d * sum(pagerank[j] / outDegree[j]) for j->i
  const d = 0.85;
  const N = nodes.size;
  const nodeArray = [...nodes.keys()];
  const pageRank = new Map<number, number>();

  // Initialize uniform
  for (const id of nodeArray) {
    pageRank.set(id, 1 / N);
  }

  // One iteration
  const newPR = new Map<number, number>();
  for (const id of nodeArray) {
    let sum = 0;
    for (const edge of edges) {
      if (edge.to === id) {
        const fromOut = nodes.get(edge.from)?.outDegree ?? 1;
        sum += (pageRank.get(edge.from) ?? 0) / Math.max(fromOut, 1);
      }
    }
    newPR.set(id, (1 - d) / N + d * sum);
  }

  for (const [id, node] of nodes) {
    nodes.set(id, {
      ...node,
      pageRank: newPR.get(id) ?? 0,
    });
  }
}

// ─── Spam Detection ─────────────────────────────────────────

import type { SpamCluster } from '../models/graph.js';

/**
 * Detect spam clusters in the graph.
 *
 * A cluster is spam if:
 *  - density > spamDensityThreshold (default 0.8)
 *  - average member count < spamMemberThreshold (default 1000)
 *  - cluster size > 2
 */
function detectSpamClusters(
  nodes: Map<number, GraphNode>,
  edges: readonly GraphEdge[],
  config: GraphConfig,
): readonly SpamCluster[] {
  // Build adjacency for DFS clustering
  const adj = new Map<number, Set<number>>();
  for (const edge of edges) {
    if (!adj.has(edge.from)) adj.set(edge.from, new Set());
    if (!adj.has(edge.to)) adj.set(edge.to, new Set());
    adj.get(edge.from)!.add(edge.to);
    adj.get(edge.to)!.add(edge.from);
  }

  const visited = new Set<number>();
  const clusters: SpamCluster[] = [];
  let clusterId = 0;

  for (const nodeId of nodes.keys()) {
    if (visited.has(nodeId)) continue;

    // DFS to find connected component
    const component: number[] = [];
    const stack = [nodeId];
    while (stack.length > 0) {
      const current = stack.pop()!;
      if (visited.has(current)) continue;
      visited.add(current);
      component.push(current);
      for (const neighbor of adj.get(current) ?? []) {
        if (!visited.has(neighbor)) stack.push(neighbor);
      }
    }

    if (component.length < 3) continue; // Too small to be a cluster

    // Compute density
    const possibleEdges = (component.length * (component.length - 1)) / 2;
    const actualEdges = edges.filter(
      (e) => component.includes(e.from) && component.includes(e.to),
    ).length;
    const density = actualEdges / possibleEdges;

    // Compute average members
    const avgMembers =
      component.reduce((sum, id) => {
        const node = nodes.get(id);
        return sum + (node?.channel.memberCount ?? 0);
      }, 0) / component.length;

    const isSpam =
      density > config.spamDensityThreshold &&
      avgMembers < config.spamMemberThreshold;

    clusters.push({
      clusterId: clusterId++,
      channelIds: component,
      avgMembers,
      density,
      isSpam,
      reason: isSpam
        ? `High density (${density.toFixed(2)}) with low avg members (${avgMembers.toFixed(0)})`
        : null,
    });
  }

  return clusters;
}
```

## Contracts: File `src/commands/index.ts` (add to existing)

```typescript
export { discoverFrom, buildGraph } from './cross-promo.js';
```

## Implementation Steps

### Step 1: Create file

Create `src/commands/cross-promo.ts` from the Contracts above.

### Step 2: Update barrel export

Add exports to `src/commands/index.ts`.

### Step 3: Write tests

Create `tests/commands/cross-promo.test.ts`:

```typescript
import { describe, it, expect } from 'vitest';
import type { GraphConfig } from '../../src/models/graph.js';

const defaultConfig: GraphConfig = {
  seeds: [],
  maxDepth: 1,
  maxNodes: 100,
  maxDiscoveredPerChannel: 50,
  spamDensityThreshold: 0.8,
  spamMemberThreshold: 1000,
};

describe('GraphConfig', () => {
  it('has sensible defaults', () => {
    expect(defaultConfig.maxDepth).toBe(1);
    expect(defaultConfig.maxNodes).toBe(100);
    expect(defaultConfig.spamDensityThreshold).toBe(0.8);
  });
});
```

### Step 4: Verify

```bash
npm run typecheck
npm run lint
npm run test
```

## Acceptance Criteria

- [ ] `discoverFrom` returns all three types: mentions, forwards, suggested posts
- [ ] `discoverFrom` aggregates repeated mentions into a single MentionResult with count
- [ ] `discoverFrom` limits contexts to 3 per mention
- [ ] `discoverFrom` sorts mentions and forwards by count descending
- [ ] `buildGraph` respects `maxDepth` — doesn't expand beyond configured depth
- [ ] `buildGraph` respects `maxNodes` — stops once node count reaches the limit
- [ ] `buildGraph` respects `signal.aborted` — long operations can be cancelled
- [ ] `computeGraphMetrics` normalizes authority to 0..1 range
- [ ] `detectSpamClusters` marks clusters as spam when density > 0.8 AND avg members < 1000
- [ ] `detectSpamClusters` skips components smaller than 3 nodes
- [ ] PageRank values sum to approximately 1 across all nodes

## Common Mistakes

- ❌ Do NOT `await discoverFrom` for all seeds in a tight loop — rate limited by getHistory
- ❌ Do NOT recurse infinitely — `maxDepth` check before enqueuing
- ❌ Do NOT assume all forward targets are resolvable — wrap in try/catch
- ❌ Do NOT compute authority before all edges are built — do it in one pass after
- ❌ Do NOT use a single Set for edge dedup — use Map with composite key `"from->to:type"`

## Estimated Time

1 hour for a junior agent.
