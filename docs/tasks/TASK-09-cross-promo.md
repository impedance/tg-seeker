# TASK-09: Cross-Promotion & Graph (DEFERRED)

## Status: Deferred to Phase 2

This task is **not required for MVP**. Implement after TASK-01 through TASK-08 are stable.

## Goal

Discover channels through cross-promotion: extract @mentions from posts, detect forwarded sources, find similar channels via Telegram recommendations, build a directed graph, compute PageRank and authority scores.

## Prerequisites

- TASK-09 (MCP server working)

## Key Commands

```bash
tg-discover cross-promo discover-from @channel --limit 100
tg-discover cross-promo graph --seeds @a,@b --depth 2 --output graph.json
```

## Architecture sketch

```
src/cross-promo/
├── extract.ts     # extractMentions, extractForwards, extractSuggested
├── graph.ts       # buildGraph, pageRank, clusterDetection
├── spam.ts        # spam cluster heuristics
└── index.ts
```

### Three extraction strategies:

1. **@mentions in post text** — parse `messageEntityMention` entities
2. **Forwarded message sources** — `message.fwd_from.from_id`
3. **Similar channels** — `channels.getChannelRecommendations` (TDLib)

### Graph metrics:

| Metric | Meaning |
|--------|---------|
| In-degree | How many channels link TO this one |
| Out-degree | How actively this channel promotes others |
| PageRank | Overall influence in cross-promo graph |
| Spam score | High cross-link density × low subscriber count = spam cluster |

### Spam detection:

If a subgraph has >10 nodes where each links to every other AND avg subscribers < 1000 → mark entire cluster as spam.

## Acceptance Criteria (for Phase 2)

- [ ] `discover-from @channel` returns list of discovered channels with source (mention/forward/similar)
- [ ] `graph --seeds @a,@b --depth 2` produces JSON with nodes and edges
- [ ] PageRank computed correctly on known test graph
- [ ] Spam clusters detected and filtered
- [ ] Graph depth limited (max 2 by default, configurable to 3)

## Estimated Time

60 minutes (future).
