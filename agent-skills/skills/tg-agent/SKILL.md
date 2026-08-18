---
name: tg-agent
description: Use the tg-seeker local-first Telegram search facade for safe agent queries, with explicit bounded live escalation and routing to tg-research or telegram-cli when the task requires domain research or raw Telegram operations.
license: MIT
allowed-tools: Bash(tools/tg-agent.sh:*)
metadata:
  category: telegram
  version: 1.0.0
---

# tg-agent

This is the primary route for Telegram search in this repository. It presents a
typed, local-first facade over the archive database, discovery database and
harvest cache.

## Default route

Use the launcher from any working directory:

```bash
tools/tg-agent.sh search "query" --format json
tools/tg-agent.sh search "query" --scope archive --chat-id 123 --format json
```

Local mode is the default. Inspect the response and require `data.liveCalls ==
0`; a local query must not need `.env`, network access or a Telegram session.
The response also reports its source, coverage, paths and typed errors. Prefer
`--format toon` for conversational inspection and `--format json` when exact
fields are needed.

## Live escalation

Live access is opt-in and bounded. Use all of these flags together only when a
local result cannot answer the request and the user has authorized a refresh:

```bash
tools/tg-agent.sh search "query" --mode live --allow-live --refresh --budget 1 --format json
```

Never infer consent from a missing local result. Without the explicit flags,
the facade returns a permission error and makes zero live calls. Keep the
budget finite and verify `data.liveCalls` and `data.budget` in the result.
For an exact chat, always use `--chat-id`; do not emulate exact scope by doing
a global post search and filtering the results afterward.

For “latest”, “today” or “newest” requests, local results are only candidates,
not proof of recency. Fetch a live JSON batch, select the maximum `(date, id)`
independently of CLI row order, persist it with `tools/tg-save.sh`, and verify
the same `(chat_id, id, date)` in `telegram_data.db` before reporting it as
latest. If either live fetch or DB verification fails, say that recency is
unverified.

## Routing

- Use this skill first for local search, archive/discovery lookup and bounded
  agent-facing reads.
- Use [tg-research](../tg-research/SKILL.md) for harvesting, ad-buying,
  channel/community research and enrichment. It remains cache-first and must
  persist harvests into the database.
- Use [telegram-cli](../telegram-cli/SKILL.md) for raw Telegram operations.
  Every raw `tg` command in this repository goes through `tools/tg.sh`.

## Safety boundaries

Do not use this workflow for Telegram Premium or Stars purchases, automatic
joining/inviting, sending messages, or other mutations. Do not run an
unbounded global live search. Keep credentials in `.env`; never place keys or
sessions in code, prompts, logs, fixtures or documentation.
