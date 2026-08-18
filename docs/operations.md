# Operational tasks

## Adding a new chat

1. **Find the Chat ID** — `make tg-chats` (format: `-1001234567890` for channels/groups).
2. **Create a sync script** `tg-sync-<chat_name>.sh`:

   ```bash
   #!/bin/bash
   CHAT_ID="-1001234567890"
   CHAT_TITLE="Your Chat Name"
   ./tg-sync-chat.sh "$CHAT_ID" "$CHAT_TITLE"
   ```

3. **Add a Makefile target**:

   ```makefile
   tg-sync-<chat_name>:
   	@./tg-sync-<chat_name>.sh
   ```

4. **Initial import**:

   ```bash
   python3 tg_storage.py import <exported_file.jsonl> -1001234567890 "Your Chat Name"
   # or
   ./tg-sync-chat.sh -1001234567890 "Your Chat Name"
   ```

5. Document key topics in `docs/chats.md`.

## Working with multiple chats

```bash
# List chats in the DB
sqlite3 telegram_data.db "SELECT DISTINCT chat_id, chat_title FROM messages ORDER BY chat_title"

# Search in a specific chat
python3 tg_storage.py search "keyword" -1001234567890 50

# Stats for a specific chat
python3 tg_storage.py stats -1001234567890
```

`make db-search`/`make db-stats` default to Ozernaya (`-1001816391704`).

## Incremental sync and backup

- `last_synced_msg_id` in the `chats` table — fetch only newer messages.
- Duplicates are excluded by the composite primary key on `(chat_id, id)`.
- Backup: `python3 tg_storage.py export [chat_id] [output.jsonl]`.

### Archive identity/FTS migration

Run against a stopped copy or an explicit fixture, never an implicit database:

```bash
python3 tg_storage.py migrate-identity --db /tmp/archive.db \
  --backup /tmp/archive-before.db --manifest /tmp/archive-migration.json --dry-run
python3 tg_storage.py migrate-identity --db /tmp/archive.db \
  --backup /tmp/archive-before.db --manifest /tmp/archive-migration.json
```

The command backs up before opening a write transaction, records SHA-256 and
collision evidence, rebuilds `messages` with `(chat_id,id)` identity, installs
the external-content `messages_fts` index and checks SQLite/FTS integrity.
`--fail-after N` is a test-only transaction-failure injection. On failure the
manifest is typed and the source remains unchanged; rollback is file restore
from the manifest's backup path followed by integrity/count checks.

## Useful SQL queries

Ready-made queries — in `queries.sql`. Core ones:

```sql
-- By date range
SELECT * FROM messages WHERE chat_id = -1001816391704
  AND date BETWEEN '2026-05-01' AND '2026-05-15' ORDER BY date;

-- Replies to a specific message
SELECT * FROM messages WHERE reply_to_msg_id = 12345
  AND chat_id = -1001816391704 ORDER BY date;

-- Most active users
SELECT sender_name, COUNT(*) AS count FROM messages
  WHERE chat_id = -1001816391704 GROUP BY sender_id ORDER BY count DESC LIMIT 10;

-- Multiple terms
SELECT * FROM messages WHERE chat_id = -1001816391704
  AND (text LIKE '%ЗОС%' OR text LIKE '%РНВЭ%') ORDER BY date DESC;
```

## Troubleshooting

### Explicit live discovery

Live discovery is opt-in and bounded. Exact-chat search uses TDLib's
chat-scoped method. Global no-Premium search is a limited wrapper fallback
through `tools/tg.sh`; it never buys Stars. Premium/quota responses are
reported as `PREMIUM_REQUIRED` with `costStars=0`.

Hermetic validation (without credentials or network):

```bash
bash tests/blackbox/tg-discover-live-policy.sh
```

### Agent search transport

Use the stable launcher from any current working directory:

```bash
tools/tg-agent.sh "query" --format json
tools/tg-agent.sh "query" --scope archive --chat-id -100123 --format json
tools/tg-agent.sh "query" --mode live --allow-live --refresh --budget 1 --format json
```

The first two commands are local-only and report `liveCalls: 0`. Live work
requires all three explicit flags and never attempts Premium payment. Keep
the JSON envelope as the agent boundary; human diagnostics are on stderr.
Run `bash tests/blackbox/tg-agent-acceptance.sh` for the hermetic gate and
`bash tests/blackbox/tg-agent-benchmark.sh` for the fixture-relative baseline.
The benchmark records its temporary dataset size, wall-clock latency, result
count and live-call count; it is not a production SLO.

Rollback is file-level: revert the launcher/CLI/docs/evaluator changes, then
rerun the acceptance gate. The evaluator uses temporary databases and removes
them on exit; it does not modify operational databases, cache, media or
sessions.

### Cache/planner metadata

Cache manifests are secondary evidence, not proof of exhaustive Telegram
coverage. A negative entry means only “no local/upstream matches observed for
this request key” and has the configured short TTL. Stale entries may be shown
in local mode with `refreshSuggested=true`; local mode never refreshes them.
Use an explicit refresh with a bounded budget when live evidence is needed.

Planner quota metadata can use a separate temporary/configured SQLite path via
`SqlitePlannerLedger`; it contains no credentials or message content. Restore
is safe because JSONL is atomically replaced first and the manifest second.

**Database locked** — kill hanging processes (`lsof telegram_data.db`), wait, retry.

**Sync failed** — check auth (`make tg-status`), re-authenticate if needed (`make tg-login`).

**Missing messages** — check the latest ID (`python3 tg_storage.py latest -1001816391704`), then:

```bash
./tools/tg.sh message history -1001816391704 --limit 100 --toon > temp.jsonl
python3 tg_storage.py import temp.jsonl -1001816391704 "Chat"
```

## Extending the system

New tables — in `tg_storage.py::init_database()`. Custom scripts use
`sqlite3.connect('telegram_data.db')` directly (see `tg_legal.py` as a template).
