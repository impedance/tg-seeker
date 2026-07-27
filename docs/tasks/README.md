# tg-discover: Implementation Plans

## Stack

| Layer | Technology | Why |
|-------|-----------|-----|
| **Telegram API** | TDLib via `telegram-rest-api` Docker | Free `searchPublicPosts`, no Premium. Port 8081 |
| **App layer** | TypeScript 5.8+, Node.js 22+ | Strict compiler. Zero `any`. Junior-proof |
| **HTTP client** | Node built-in `fetch` | Zero deps |
| **Database** | `better-sqlite3` + FTS5 | Synchronous, WAL, external-content FTS |
| **CLI** | `node:util parseArgs` | Built-in, typed. JSON envelope `{ok, data, error}` |
| **Lint** | ESLint 9 + typescript-eslint strict | `no-explicit-any`, exhaustive switch |
| **Test** | `vitest` | Fast, ESM-native |
| **Format** | Prettier | Single quotes, trailing commas |

## Why TypeScript

| Concern | Telethon (Python) | TDLib (TypeScript) |
|---------|-------------------|---------------------|
| `searchPublicPosts` (free) | Unavailable without Premium | Free via TDLib |
| Type safety | Optional, most libs untyped | Compiler-enforced |
| `any` prevention | mypy opt-in | Compiler blocks by default |

## Task Dependency Graph

```
TASK-01 (scaffold)
  └─► TASK-02 (models — all types)
       ├─► TASK-03 (client + rate limiter)
       │    ├─► TASK-04 (search commands)
       │    └─► TASK-06 (enrichment pipeline)
       ├─► TASK-05 (storage — SQLite + FTS5)
       └─► TASK-07 (scoring engine — 6 factors)
            └─► TASK-08 (CLI + 5 export formats + TOON + SKILL.md + Makefile)
                 └─► TASK-09 (cross-promo graph — deferred)
```

## File Index

| # | File | Scope | Lines |
|---|------|-------|-------|
| 01 | `TASK-01-scaffold.md` | TS project: strict tsconfig, eslint, dirs, gitignore | 247 |
| 02 | `TASK-02-models.md` | Channel, Message, Score, Search, Pipeline, Query types | 304 |
| 03 | `TASK-03-client.md` | TDLib HTTP client + token bucket rate limiter | 254 |
| 04 | `TASK-04-search.md` | searchAll: multi-query + dedup + sort | 226 |
| 05 | `TASK-05-storage.md` | SQLite: 7 tables + FTS5 external-content + triggers + CRUD | 371 |
| 06 | `TASK-06-enrichment.md` | resolveChannel, getHistory, batch enrich | 245 |
| 07 | `TASK-07-scoring.md` | 6-factor weighted scoring + explainable breakdown | 308 |
| 08 | `TASK-08-cli.md` | CLI, 5 export formats (JSON/JSONL/CSV/MD/TOON), SKILL.md, Makefile | 258 |
| 09 | `TASK-09-cross-promo.md` | @mention graph, PageRank, spam detection — **deferred** | 61 |

**Total: 9 tasks, 2 274 строк.**

## Conventions

Each task is a standalone contract:
1. **Goal** — one sentence, what you get
2. **Prerequisites** — what must be done first
3. **Gherkin scenarios** — Pareto (critical paths only, 4-6 per task)
4. **Contracts** — TypeScript interfaces with `readonly`, zero `any`, verbatim copy
5. **Implementation steps** — numbered, executable
6. **Acceptance criteria** — checkbox list
7. **Estimated time** — for junior agent

**Module rule**: no module imports from a higher-numbered task. `models/` is the leaf.

## Quick Start

```bash
cd tg-discover
npm ci && npm run build
node dist/cli.js discover "Python вакансии" --limit 20 --toon
```

From tg-seeker root via Makefile:
```bash
make tg-discover-setup
make tg-discover-discover QUERY="Python вакансии" LIMIT=20 ARGS="--toon"
```

## Reference

| Document | Contents |
|----------|----------|
| `docs/architecture.md` | MTProto methods, rate limits, session sharing (888 lines) |
| `docs/TELEGRAM-CHANNEL-SEARCH-HANDOFF.md` | Full design: requirements, API research, risks (875 lines) |
