# tg-discover: Implementation Plans

## Stack Decision

| Layer | Technology | Rationale |
|-------|-----------|-----------|
| **Telegram API** | TDLib via `telegram-rest-api` Docker | Free `searchPublicPosts`, no Premium. Port 8081 |
| **App layer** | TypeScript 5.8+, Node.js 22+ | Strict compiler. Zero `any`. Junior-proof |
| **HTTP client** | Node built-in `fetch` | Zero deps, spec-compliant |
| **Database** | `better-sqlite3` + FTS5 | Synchronous, WAL mode, external-content FTS |
| **CLI** | `node:util parseArgs` | Built-in, typed |
| **Lint** | ESLint 9 flat config + typescript-eslint strict | `no-explicit-any`, exhaustive switch |
| **Test** | `vitest` | Fast, ESM-native |
| **MCP** | `@modelcontextprotocol/sdk` | Stdio transport, read-only tools |
| **Format** | Prettier | Single quotes, trailing commas |

## Why TypeScript (not Python)

| Concern | Telethon (Python) | TDLib (TypeScript) |
|---------|-------------------|---------------------|
| `searchPublicPosts` (free) | Unavailable without Premium | Free via TDLib |
| Type safety | Optional, most libs untyped | Compiler-enforced, no escape |
| Agent integration (MCP) | Python SDK | TypeScript SDK — same as skill ecosystem |
| `any` prevention | mypy opt-in | Compiler blocks by default |

## Task Dependency Graph

```
TASK-01 (scaffold)
  └─► TASK-02 (models)
       ├─► TASK-03 (client + rate limiter)
       │    ├─► TASK-04 (search commands)
       │    └─► TASK-06 (enrichment)
       ├─► TASK-05 (storage — SQLite + FTS5)
       └─► TASK-07 (scoring engine)
            └─► TASK-08 (CLI + export + TOON)
                 └─► TASK-09 (MCP + SKILL.md + Makefile)
                      └─► TASK-10 (cross-promo — deferred)
```

## File Index

| Task | File | Scope | Lines |
|------|------|-------|-------|
| TASK-01 | `TASK-01-scaffold.md` | TS project, strict config, dirs | ~160 |
| TASK-02 | `TASK-02-models.md` | Channel, Message, Score, Pipeline types | ~220 |
| TASK-03 | `TASK-03-client.md` | TDLib HTTP client + token bucket rate limiter | ~220 |
| TASK-04 | `TASK-04-search.md` | searchAll, dedup, buildSearchQuery | ~180 |
| TASK-05 | `TASK-05-storage.md` | SQLite schema, FTS5 triggers, CRUD | ~240 |
| TASK-06 | `TASK-06-enrichment.md` | resolveChannel, getHistory, batch enrich | ~200 |
| TASK-07 | `TASK-07-scoring.md` | 6-factor weighted scoring + explain | ~220 |
| TASK-08 | `TASK-08-cli.md` | CLI, 5 export formats incl. TOON | ~200 |
| TASK-09 | `TASK-09-mcp.md` | MCP server (read-only) + SKILL.md + Makefile | ~200 |
| TASK-10 | `TASK-10-cross-promo.md` | @mention graph, PageRank, spam detection (deferred) | ~60 |

## Conventions

Each task is a **complete, standalone contract**:
1. **Gherkin scenarios** — expected behavior (Pareto: critical paths only)
2. **TypeScript interfaces** — Copy verbatim. No `any`. All fields `readonly`
3. **Numbered steps** — Execute in order
4. **Test commands** — Verify at checkpoints
5. **Module boundary** — What this module imports and exports

**Rule**: no module imports from a higher-numbered task. `models/` is the leaf.

## Quick Start

```bash
# After all tasks complete:
cd tg-discover
npm ci && npm run build

# Discovery:
node dist/cli.js discover "Python вакансии" --limit 20 --toon

# Via Makefile (from tg-seeker root):
make tg-discover-discover QUERY="Python вакансии" LIMIT=20 ARGS="--toon"
```

## Reference Docs

| Document | Contents |
|----------|----------|
| `docs/architecture.md` | MTProto methods, rate limits, session sharing, cross-promo specs |
| `docs/TELEGRAM-CHANNEL-SEARCH-HANDOFF.md` | Full design: requirements, API research, risks, decisions |
