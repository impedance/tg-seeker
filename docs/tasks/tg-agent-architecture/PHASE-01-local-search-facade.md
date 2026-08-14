# PHASE-01 — Local-first search facade and stable result envelope

## Outcome

Deliver the first product milestone: one read-only application search facade
that searches the local archive/discovery indexes and cache without making a
Telegram call. CLI and tests use the same facade. The facade returns a stable
machine envelope that makes source, freshness, coverage and call count
explicit, including an empty or stale result.

This phase starts only after Phase 00 has an accepted isolation handoff. It
does not add live fallback, migrations, cache refresh or MCP.

## Anchor Context

```bash
rg -n "searchFts5|searchChannelsFts|cmdSearch|search-in-chat|discover\.db|telegram_data\.db|format.*json|format.*toon" \
  tg-discover/src tg_storage.py tools Makefile
```

Review `CONTRACTS.md` sections `C-CONTEXT`, `C-ARCH-LAYER`, `C-PORTS`,
`C-SEARCH`, `C-OUTPUT`, `C-PROVENANCE`, `C-PATH`, `C-TEST-ISOLATION` and
fitness functions `FF-SEARCH-LOCAL-01`, `FF-OUTPUT-01`, `FF-ARCH-01` and
`FF-TEST-ISOLATION-01`. Inspect `src/cli.ts`, `src/storage/`, `src/cache/`,
`src/models/search.ts`, `src/export/`, `tg_storage.py`, `tools/tg.sh` and the
existing blackbox cache evaluator.

## Anchor Edits

- Add or update `tg-discover/src/application/ports.ts` and a local search use
  case under `tg-discover/src/application/`.
- Add immutable request/result/error DTOs and guards under
  `tg-discover/src/contracts/` or the repository's accepted equivalent.
- Add archive and discovery read adapters under `tg-discover/src/storage/`;
  SQL stays there and both DB paths are explicit.
- Update `tg-discover/src/cli.ts`, `src/export/` and `tools/tg-agent.sh` to
  compose/format the facade; no business rules or SQL in the launcher.
- Add `tests/blackbox/tg-agent-search-local.sh` and extend the architecture
  fitness runner for local-mode and envelope invariants.
- Update `docs/architecture.md`, `docs/schema.md` and `HANDOFF.md` only for
  the accepted local-search contract and current limitations.

## Change surface and invariants

The request has an explicit mode: `local` is the default; `live` is not a
default and is rejected in this phase. A local run must report
`liveCalls=0`, even when both DBs miss. Cache data may be read only through the
cache port and is labeled as cache evidence, not canonical DB truth.

The envelope contains at least:

```text
schemaVersion, requestId, query, scope, mode,
results[], source, coverage, freshness,
liveCalls, budget, next, errors[]
```

`freshness` includes `observedAt`, the newest/oldest result age where known,
and `refreshSuggested`; `coverage` distinguishes local completeness from
unknown/limited upstream coverage. Results are ordered deterministically by
source priority, relevance/date and stable identity. Archive and discovery
messages remain different bounded-context DTOs and deduplicate only inside the
federated response using a context-qualified identity.

## Assumptions / open questions

- The first facade can expose `search`, `search-in-chat` and a narrow channel
  search vocabulary; existing specialized commands remain compatibility paths.
- Local completeness means “complete for the selected local index”, never
  “complete Telegram coverage”.
- If an existing formatter cannot carry the envelope without breaking a legacy
  command, preserve legacy output behind that command and make the new facade
  contract explicit for agent search.

## In scope

- local archive message search, discovery message/channel search and cache
  reads through typed ports;
- query normalization, bounded limits, deterministic ordering and deduplication;
- JSON and TOON envelope with stable field names;
- zero-live-call guard, safe error codes and CWD-independent DB resolution;
- hermetic blackbox coverage from multiple CWDs and with missing credentials.

## Out of scope

- Telegram/TDLib/wrapper calls or refresh;
- archive schema migration and FTS construction;
- cache TTL policy, negative cache and quota ledger;
- ranking redesign, vectors, MCP and remote transport;
- changing the operational databases or importing live data.

## Implementation steps

1. Verify the accepted Phase 00 evidence, then define request, envelope,
   source/coverage/freshness and error unions with runtime guards.
2. Implement read-only archive/discovery repository ports with explicit paths
   and bounded result ordering; add a cache-read port without refresh logic.
3. Compose the facade in the CLI and thin launcher; reject implicit live mode
   and unknown arguments with a typed `INVALID_ARGUMENT` result.
4. Add JSON/TOON serialization tests for success, empty, stale and partial
   local results; keep diagnostics on stderr.
5. Run the local blackbox and architecture fitness checks, inspect the diff,
   and write an evidence handoff. Do not proceed to Phase 02 without it.

## DOD

- A default facade search performs zero live Telegram/process calls.
- Archive and discovery local results are available through one typed facade
  while their stores and ownership remain separate.
- Every response contains stable schema/request/source/coverage/freshness and
  `liveCalls` fields; an empty response is still machine-readable.
- Repeated local requests from repo root, `tg-discover/` and a temp CWD resolve
  the same explicit DB paths.
- Results are bounded, deterministically ordered and deduplicated by stable
  context-qualified identity.
- Invalid input and unavailable local stores produce typed safe errors without
  secrets, raw SQL or raw TDLib data in the envelope.

## DOD Traceability

| DOD item | Evaluator | Expected observable result |
|---|---|---|
| zero-live local mode | `bash tests/blackbox/tg-agent-search-local.sh` | fake upstream call count is `0` on hit, miss and empty result |
| federated local search | same evaluator | archive/discovery fixture rows appear with distinct source/provenance |
| stable envelope | same evaluator with JSON and TOON | required fields and typed errors parse; `liveCalls=0` |
| CWD/path behavior | same evaluator | three CWDs report identical resolved DB paths |
| ordering/deduplication | fixture assertions | same identity appears once in deterministic order |
| layer/type isolation | `bash tests/fitness/tg-architecture.sh --local-search` | no forbidden SQL/process/wire imports in application/domain |

## Validation

```bash
bash tests/blackbox/tg-agent-search-local.sh
bash tests/fitness/tg-architecture.sh --local-search
(cd tg-discover && npm run check)
```

All fixtures use temporary DB/cache/output paths and unset Telegram credentials.

## Rollback

Revert only the facade, DTO, adapter, launcher and evaluator changes in the
development worktree. Preserve all operational DBs, cache, sessions and raw
exports. No data rollback is needed because this phase is read-only.

## Execution Contract

Implementation may edit only the listed application, contract, read-adapter,
CLI/launcher, documentation and fixture paths in the accepted development
worktree. The implementer owns code and fixture changes; acceptance owns the
blackbox trace, fitness integrity and phase transition. Any nonzero live-call
count, implicit path, envelope drift or protected-artifact access blocks the
phase.

## Final verdict

Ready for implementation: no

Phase 00 isolation evidence is a prerequisite.
