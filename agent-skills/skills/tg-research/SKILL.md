---
name: tg-research
description: Research Telegram communities, channels and ad-buying (закупка рекламы) markets. Use when the task is Telegram community research, channel discovery/enrichment, ad-buyer market research, closed-community outreach, or harvesting messages about media buying. Routes through the repo wrapper tools/tg.sh, is cache-first, and does not duplicate the generic telegram-cli reference.
---

# tg-research

Narrow repo-skill for Telegram research: community / ad-buying / channels.

For an ordinary agent-facing search, route first through the local-first facade
[tg-agent](../tg-agent/SKILL.md). This skill takes over when the task is domain
research, harvesting, enrichment or ad-buying analysis.

The `tg` CLI contract lives in the generic skill [telegram-cli](../telegram-cli/SKILL.md) and its
`references/` — do not duplicate it here. This skill only handles routing and domain-specific rules.

## When to use

- Community research: admin chats, buyer chats, closed communities.
- Channel search/enrichment for a niche, ad-buying, seeding.
- Harvesting messages by topic with cache-first and an output filter profile.

## Mandatory order (cache-first)

1. **Facade/local**: `tools/tg-agent.sh search "..." --format json` for the typed federated read and
   zero-live default; verify `data.liveCalls == 0`.
2. **Archive details**: `telegram_data.db` (`python3 tg_storage.py search ...`, `make db-search QUERY=...`).
3. **Cache**: `cache/` (sprint2, communities) — ready JSONL/outputs from previous harvests.
4. **Wrapper + harvest**: every `tg` call through `tools/tg.sh`; harvest/research — `tg-discover/dist/cli.js` with `--cache-ttl`.
5. **Live refresh only when necessary**: explicit facade consent flags or `--refresh`; output filter — `--profile`.
6. **Web as a source of public invite pages**, only if the task requires it.

Details in [references/workflow.md](references/workflow.md).

## Gotchas (see workflow)

- `message replies` to read replies/comments on channel posts.
- **Latest-post rule:** never use a single `history --limit 1` row as proof of
  recency. For “latest/today/newest”, fetch a JSON batch via `tools/tg.sh`,
  choose the maximum `(date, id)`, persist it with `tools/tg-save.sh`, and
  verify the same `(chat_id, id, date)` in `telegram_data.db` before reporting.
  If verification fails, explicitly report that recency is unverified.
- `chat invite-info` to check public invite links without joining.
- `--daemon` is added by `tools/tg.sh` for data commands; do not duplicate the flag manually.
- Conscious output: `--toon`/`--fields`, don't dump full JSON without need.
- `tg-discover` CLI (discover/research/harvest) defaults to `--format toon` — use `--format json`
  only when exact values (ids, counters) are required.
- Archive data lives in root `telegram_data.db`; discovery channels/messages and query index live
  in root `discover.db`. Do not create a nested discovery DB by starting from another CWD.

## Glossary

Domain terms of ad-buying (ЖЦА, пдп, СПМ, накрутка, перевёртыш, гарант, etc.) and example queries —
in [references/glossary.md](references/glossary.md). Terms are domain-specific and may become stale:
verify against current messages, don't treat the glossary as a constant.
