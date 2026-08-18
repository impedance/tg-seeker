# PHASE-02 — Archive identity repair and lexical index migration

## Outcome

Make local lexical search reliable at archive scale. Repair the archive's
chat-scoped message identity without losing rows, add a measured FTS5 path for
archive search, and verify the existing discovery FTS/index. This phase is a
reversible data migration with backups and collision evidence; it does not
merge the archive and discovery schemas.

This phase starts only after Phase 00 and Phase 01 handoffs are accepted. All
work uses explicit fixture/backup paths in the development worktree.

## Anchor Context

```bash
sqlite3 telegram_data.db '.schema messages'
sqlite3 telegram_data.db 'SELECT id,chat_id,COUNT(*) FROM messages GROUP BY id,chat_id LIMIT 20;'
rg -n "CREATE TABLE.*messages|PRIMARY KEY|UNIQUE|LIKE.*%|idx_messages_text|messages_fts|channels_fts" \
  tg_storage.py docs/schema.md tg-discover/src Makefile
```

Review `CONTRACTS.md` sections `C-IDENTITY`, `C-DB-ARCHIVE`, `C-DB-DISCOVERY`,
`C-SEARCH`, `C-PROVENANCE`, `C-TEST-ISOLATION` and fitness functions
`FF-DB-IDENTITY-01`, `FF-FTS-01`. Inspect the actual
archive schema, Python import/export code, TypeScript storage migrations and
the local facade from Phase 01.

## Anchor Edits

- Add a versioned, explicit archive migration command or adapter near
  `tg_storage.py` with `--db`, `--backup`, `--manifest` and dry-run support.
- Update archive row mapping/import/search paths to use chat-scoped identity;
  retain compatibility fields needed by existing scripts.
- Add/update the archive FTS5 table, external-content/triggers or a documented
  rebuild strategy, plus integrity checks in the owning storage adapter.
- Update `tg-discover/src/storage/migrate.ts`, `messages.ts`, channel FTS and
  the local facade only where discovery index/search consistency requires it.
- Add `tests/blackbox/tg-archive-identity-fts.sh` and schema/model assertions.
- Update `docs/schema.md`, `docs/operations.md`, `docs/architecture.md` and
  `HANDOFF.md` with backup, collision and rebuild evidence.

## Change surface and invariants

The archive message identity is `(chat_id, message_id)`; a Telegram message ID
must never be treated as globally unique. The migration first records counts,
collisions, schema/hash and backup location, then writes a rebuilt table or
compatible index in a transaction. Existing rows are preserved unless the
manifest explicitly classifies an invalid row; invalid rows remain recoverable
in the backup/export.

FTS behavior is deterministic: normalized text is indexed once, updates and
deletes cannot leave orphaned FTS rows, and a rebuild/integrity command can
repair the index. `LIKE` remains a compatibility fallback only when FTS is
unavailable and the response says so. Discovery FTS keeps its own composite
identity and does not acquire a foreign key into archive tables.

## Assumptions / open questions

- The exact archive columns and historical collision count are discovered from
  the fixture and recorded in the manifest; no fixed production count is used.
- SQLite FTS5 availability is verified before migration. If unavailable, the
  phase is blocked rather than silently claiming indexed search.
- Backup/restore is file-level unless SQLite Online Backup is needed to obtain
  a consistent snapshot; the chosen method and hash are recorded.

## In scope

- collision report and chat-scoped identity migration;
- backup, dry-run, manifest, idempotency and rollback procedure;
- archive FTS5 build/rebuild/integrity and local search integration;
- discovery FTS schema/model drift checks;
- latency and result-count baseline on a sanitized fixture.

## Out of scope

- live Telegram sync or reconciliation;
- merging archive/discovery tables or importing cache/JSONL wholesale;
- vector search, ranking redesign or query expansion;
- changing Telegram message semantics or deleting legacy sources;
- worktree creation and operational DB migration during this planning pass.

## Implementation steps

1. Capture a read-only schema/count/hash baseline and classify every identity
   anomaly before opening a writer.
2. Add dry-run migration and backup manifest; red-first tests cover duplicate
   IDs across chats, duplicate rows within a chat and injected write failure.
3. Rebuild identity/storage and FTS in a transaction, run FTS rebuild and
   `integrity_check`/foreign-key checks, then reopen through the facade.
4. Run twice against fixtures and verify no extra rows or FTS documents; record
   before/after latency and recall for representative lexical queries.
5. Update schema/runbook evidence and write the phase handoff. Stop if a count
   mismatch, orphaned FTS row or non-reversible write appears.

## DOD

- The archive accepts and returns messages using `(chat_id, message_id)` with
  zero unexplained duplicate identities.
- A backup/hash/manifest exists before every write and restore returns the
  pre-migration schema and counts.
- Archive FTS5 search is materially faster than the documented LIKE baseline
  on the fixture and returns the same expected lexical matches.
- FTS updates/rebuilds are idempotent; no orphaned or duplicate FTS documents
  remain after a second migration.
- Discovery FTS/index contracts remain separate, internally consistent and
  searchable; archive row counts are not imported into discovery tables.
- Migration failures leave the source/cursor/index recoverable and produce a
  typed report rather than partial success without evidence.

## DOD Traceability

| DOD item | Evaluator | Expected observable result |
|---|---|---|
| chat-scoped identity | `bash tests/blackbox/tg-archive-identity-fts.sh` | same message ID in two chats survives as two rows; intra-chat duplicate is classified |
| backup/rollback | same evaluator | backup hash precedes write; restore reproduces baseline schema/counts |
| FTS correctness | same evaluator | expected lexical hits match baseline and FTS integrity is clean |
| idempotency | evaluator migration twice | second run inserts/rebuilds zero unexpected rows |
| discovery separation | `FF-DB-IDENTITY-01` fixture check | no archive rows/FKs appear in discovery schema |
| migration failure | injected transaction failure | source and indexes remain recoverable; report has typed error |

## Validation

```bash
bash tests/blackbox/tg-archive-identity-fts.sh
bash tests/fitness/tg-architecture.sh --db
TG_DB_PATH=/tmp/tg-seeker-fixture.db python3 tg_storage.py search "fixture" 100 50
(cd tg-discover && npm run check)
```

Implementation evidence: the archive blackbox passes identity collision,
backup/hash, FTS integrity, idempotency and injected-transaction-failure
checks. The TypeScript check currently passes (`npm run check`; 12 test files /
72 tests in the recorded run). No production FTS speedup is claimed because
the deterministic fixture records correctness and integrity, not a stable
cross-machine latency comparison.

The real operational DB is inspected read-only for baseline only; migration
acceptance uses a backup or temporary fixture and never live Telegram calls.

## Rollback

Stop writers, verify the manifest, restore the explicit pre-migration backup,
reopen SQLite and rerun integrity/count checks. Keep the manifest, collision
report, backup and any raw exports. Never delete the legacy database to hide a
mismatch.

## Execution Contract

Implementation may edit only archive/discovery storage, migration, facade
integration, evaluator fixtures and named documentation in the accepted
development worktree. Acceptance independently reviews identity counts,
backup ordering, FTS integrity and rollback evidence. Any unclassified row,
missing backup or protected operational DB write blocks the phase.

## Final verdict

Ready for implementation: no

Implementation exists on isolated fixtures; independent phase acceptance and
the Phase 00 prerequisite evidence are still pending.

Phase 00 and Phase 01 accepted handoffs are prerequisites.
