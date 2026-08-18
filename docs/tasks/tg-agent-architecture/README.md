# TG Seeker / TG Discover — local-first agent search roadmap

## Outcome

Make the existing Telegram tools a predictable search layer for an agent:

```text
tools/tg-agent.sh
  └─ search facade
       ├─ telegram_data.db  (known chats/archive)
       ├─ discover.db       (public channels/messages/index)
       ├─ cache/            (fresh or stale secondary evidence)
       └─ explicit live adapters (TDLib / tools/tg.sh)
```

The first useful product milestone is a fast local read that performs zero live
Telegram calls. A live call is a separate, explicit and budgeted decision. The
facade must tell an agent what it searched, how fresh the data is, how complete
the coverage is and how many upstream calls were made.

Success is not an exhaustive Telegram index. Success is a safe answer that is
fast when local data is enough, honest when it is incomplete, and reproducible
when live refresh is requested.

## Active phase order

0. [PHASE-00-worktree-isolation.md](PHASE-00-worktree-isolation.md) — safety gate
1. [PHASE-01-local-search-facade.md](PHASE-01-local-search-facade.md) — local-first facade and envelope
2. [PHASE-02-archive-identity-and-fts.md](PHASE-02-archive-identity-and-fts.md) — archive identity and lexical indexes
3. [PHASE-03-cache-planner-and-budgets.md](PHASE-03-cache-planner-and-budgets.md) — cache/query planner and upstream safety
4. [PHASE-04-live-adapters-and-coverage.md](PHASE-04-live-adapters-and-coverage.md) — explicit live Telegram capabilities
5. [PHASE-05-agent-transport-and-acceptance.md](PHASE-05-agent-transport-and-acceptance.md) — thin transport and final gate

The old phase files are retained only as history in Git; the six files above
are the active implementation contract. Start with [HANDOFF.md](HANDOFF.md),
then [CONTRACTS.md](CONTRACTS.md). Phase 00 must be independently accepted
before any product implementation starts.

## Product contract in one screen

| Request property | Required behavior |
|---|---|
| default `search` | local DB/index/cache only; `liveCalls=0` |
| `--allow-live` | live is permitted but still bounded by request and daily budgets |
| `--refresh` | bypass valid cache only when live is allowed; never implies payment |
| stale local/cache data | may be returned with age, stale reason and `refreshSuggested=true` |
| empty result | can be negative-cached with a short, visible TTL; not proof of global absence |
| duplicate live requests | share one in-flight operation per canonical key |
| upstream failures | typed error, retryability and circuit state; no hidden retry storm |
| global Telegram search | `coverage=limited` unless a measured local index makes a narrower claim |
| exact-chat search | chat-scoped operation; never filter a global top-N response |
| output | stable JSON/TOON envelope with schema version and provenance |

## Architecture decisions

- Keep `telegram_data.db` and `discover.db` as separate canonical stores. A
  federated read facade may query both, but no archive/discovery table merge is
  introduced.
- Local search is the default and has a hard zero-live-call invariant.
- Freshness is part of the result, not an implicit reason to call Telegram.
  Refresh is opt-in and has a request ID, budget, deadline and call ledger.
- Cache keys include schema version, operation, normalized query, scope/chat,
  limit, profile and relevant source parameters. Keys are deterministic and
  human-auditable; manifests record `createdAt`, `expiresAt`, source and count.
- SQLite FTS5 and the existing TypeScript/TDLib/wrapper stack remain the first
  implementation. New infrastructure is justified only by measured evidence.
- `tools/tg.sh` is the only repository wrapper around `tg`; credentials remain
  in `.env` or the existing global session/config.
- MCP/stdio is optional final transport over the same application port. It is
  never a second search implementation.

## In scope

- one read-only search facade over archive, discovery and cache;
- local-first mode, explicit live consent, stable result/provenance envelope;
- archive `(chat_id, message_id)` identity repair and FTS5 migration;
- discovery FTS/index integrity and federated deduplication;
- deterministic cache keys, stale/negative entries and atomic writes;
- in-flight deduplication, per-request budgets, persistent quota ledger and
  circuit breaker;
- exact-chat TDLib search, public discovery and bounded wrapper fallback;
- optional thin agent transport, acceptance, benchmark and runbook.

## Out of scope

- Premium automation, Stars, auto-joining, sending or deletion;
- exhaustive Telegram indexing or unlimited pagination;
- vector/semantic search before lexical latency and recall are measured;
- PostgreSQL, Redis, a new language/runtime or a full Python rewrite;
- merging archive and discovery schemas;
- remote Streamable HTTP transport before a real multi-process use case;
- broad scoring redesign, query expansion and mass enrichment.

## Readiness

The implementation for the phases exists in this checkout, but the roadmap
does not claim acceptance: Phase 00 isolation evidence and independent review
of the later phase evaluators are still pending. The required transport is the
CLI; no MCP/stdio adapter was added. The final gate is
`tests/blackbox/tg-agent-acceptance.sh`, with the reproducible baseline in
`tests/blackbox/tg-agent-benchmark.sh`.

The phase remains deliberately limited: local completeness means only the
selected local indexes, while global live search remains `limited`; no
exhaustive Telegram coverage or Premium capability is claimed.
