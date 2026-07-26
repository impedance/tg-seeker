# tg-discover: Implementation Plans

## Stack Decision

| Layer | Technology | Rationale |
|-------|-----------|-----------|
| **Backend (Telegram API)** | `telegram-rest-api` (TDLib via Docker) | Free `searchPublicPosts`, no Premium. Runs as local daemon on port 8081 |
| **CLI + Agent layer** | TypeScript 5.x, Node.js 22+ | Strict typing, compile-time safety for junior agents |
| **HTTP client** | `undici` (Node built-in fetch) | Zero dependencies, spec-compliant |
| **CLI framework** | `clipanion` | Typed CLI with built-in help, used by Yarn 4 |
| **Linting** | ESLint 9 flat config + `typescript-eslint` strict | Max strictness: no `any`, no implicit returns, exhaustive switch |
| **Testing** | `vitest` + Cucumber/Gherkin | BDD scenarios, fast runner |
| **Formatting** | Prettier + `organize-imports` | Consistent style |

## Why NOT Python

Architecture recommends Python+Telethon. But for implementation:

| Concern | Python+Telethon | TS+telegram-rest-api |
|---------|----------------|---------------------|
| `searchPublicPosts` (free) | Not available (MTProto requires Premium) | Available via TDLib REST |
| Type safety for juniors | `mypy` is optional, most Python libs untyped | Compiler-enforced, no escape hatches |
| Contract enforcement | Docstrings only | Interfaces compile-time verified |
| GramJS deprecation | N/A | Not affected — we use TDLib |
| Agent integration (MCP servers) | Mostly Python MCP SDK | TypeScript MCP SDK — same ecosystem as skill |

**Decision:** TypeScript for the application layer, TDLib Docker as the Telegram engine. This gives us the free `searchPublicPosts` method that Telethon can't access without Premium.

## Task Dependency Graph

```
TASK-01 (scaffold)
  └─► TASK-02 (models/interfaces)
       ├─► TASK-03 (REST client)
       │    ├─► TASK-04 (search commands)
       │    └─► TASK-05 (enrichment + scoring)
       ├─► TASK-06 (cross-promotion)
       └─► TASK-07 (CLI)
            └─► TASK-08 (skill integration)
```

## Conventions for These Plans

Each task file is a **complete, standalone specification**. A junior agent should be able to:
1. Read the Gherkin scenarios to understand expected behavior
2. Copy the TypeScript interfaces verbatim into code
3. Follow numbered implementation steps in order
4. Run the listed test commands to verify

**Every function signature is provided. Every error type is enumerated. Every CLI output format is specified.**

## File Index

| Task | File | Scope |
|------|------|-------|
| TASK-01 | `TASK-01-scaffold.md` | Project init, tsconfig, ESLint, dirs, gitignore |
| TASK-02 | `TASK-02-models.md` | All TypeScript interfaces, enums, type guards |
| TASK-03 | `TASK-03-tdlib-client.md` | Typed HTTP client for telegram-rest-api |
| TASK-04 | `TASK-04-search.md` | Search commands: searchPublicChats, searchPublicPosts, searchGlobal |
| TASK-05 | `TASK-05-enrichment.md` | getFullChannel, getHistory, scoring pipeline |
| TASK-06 | `TASK-06-cross-promotion.md` | discover-from, graph builder, spam detection |
| TASK-07 | `TASK-07-cli.md` | CLI commands, output formatters, error rendering |
| TASK-08 | `TASK-08-integration.md` | Skill integration, agent workflow, MCP server stub |
