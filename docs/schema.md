# DB schema (SQLite `telegram_data.db`)

Primary storage for Telegram messages. Managed by `tg_storage.py`
(`python3 tg_storage.py init` creates tables and indexes). Archive identity is
the composite `(chat_id, id)`; Telegram message IDs are not globally unique.

## Local facade paths

Phase 01 reads the archive from `TG_DB_PATH`, discovery from
`TG_DISCOVER_DB_PATH` and cache evidence from `TG_CACHE_PATH`. When unset,
these resolve relative to the repository, never the process CWD. Both SQLite
stores remain separate; cache JSONL is evidence only and is never promoted to
canonical data by a read.

## `messages`

```sql
CREATE TABLE messages (
    id INTEGER,              -- Message ID from Telegram
    chat_id INTEGER,         -- Chat ID (e.g. -1001816391704)
    chat_title TEXT,         -- Chat name for reference
    text TEXT,               -- Message content
    date TEXT,               -- ISO 8601 timestamp
    sender_id INTEGER,       -- User ID
    sender_name TEXT,        -- Display name
    reply_to_msg_id INTEGER, -- Reply to a message (thread)
    forward_from TEXT,       -- JSON of forward info
    media_type TEXT,         -- photo, video, document, ...
    message_type TEXT,       -- message, service, ...
    views INTEGER,           -- For channels
    forwards INTEGER,        -- Forward count
    edit_date TEXT,          -- When edited
    created_at TEXT          -- When imported to DB
);
```

Primary key is `(chat_id, id)` (protects against duplicates during incremental sync).
Older databases with a global `id` primary key are repaired only by the explicit
`migrate-identity` command. It creates a SQLite backup and JSON manifest before
the transaction; same-chat duplicates are classified and retained in the
backup, while the first row for each identity is retained in the rebuilt table.

**Indexes:**
- `idx_messages_date` — time-based queries
- `idx_messages_chat` — filter by chat
- `idx_messages_sender` — filter by user
- `idx_messages_text` — compatibility lookup index
- `messages_fts` — external-content FTS5 index, maintained by insert/update/delete
  triggers; use migration/rebuild evidence and `integrity_check` before claims
  about indexed search. `LIKE` is the compatibility fallback when FTS5 is absent.

## Identity and FTS migration

Use explicit paths in a fixture or stopped operational copy:

```bash
python3 tg_storage.py migrate-identity \
  --db /tmp/archive.db --backup /tmp/archive-before.db \
  --manifest /tmp/archive-migration.json --dry-run
python3 tg_storage.py migrate-identity \
  --db /tmp/archive.db --backup /tmp/archive-before.db \
  --manifest /tmp/archive-migration.json
```

The manifest records the pre-migration schema, row/identity counts, cross-chat
collision count, same-chat duplicate count, backup SHA-256, final counts and
SQLite/FTS integrity status. A failed transaction writes a typed `failed`
report and leaves the source recoverable; restore the explicit backup to roll
back. `discover.db` has its own `(chat_id, message_id)` identity and is never
part of this migration.

## `users`

```sql
CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    username TEXT,
    first_name TEXT,
    last_name TEXT,
    phone TEXT,
    bio TEXT,
    updated_at TEXT
);
```

Cache of user metadata.

## `chats`

```sql
CREATE TABLE chats (
    id INTEGER PRIMARY KEY,
    title TEXT,
    type TEXT,               -- channel, group, supergroup
    username TEXT,
    last_synced_msg_id INTEGER, -- For incremental sync
    last_synced_at TEXT,
    updated_at TEXT
);
```

Chat metadata and sync tracking.
