# TASK-P04: Storage Layer

## Goal

Реализовать CRUD-операции для `discover.db`. Все функции принимают `sqlite3.Connection`, никакого глобального состояния.

## Prerequisites

- TASK-P02 (types) completed
- TASK-P03 (schema) completed

## Gherkin Scenarios

```gherkin
Feature: Storage
  As a developer
  I want to store and retrieve channels, messages, scores
  So that discovery results persist between runs

  Scenario: Upsert channel inserts new
    Given channels table is empty
    When upsert_channel(conn, ChannelRecord(id=-1001, title="Test"))
    Then the channel is inserted

  Scenario: Upsert channel updates existing
    Given channel id=-1001 exists with title="Old"
    When upsert_channel(conn, ChannelRecord(id=-1001, title="New", subscriber_count=500))
    Then title is "New" and subscriber_count is 500
    And first_seen_at is preserved

  Scenario: Save score with breakdown
    Given channel id=-1001 exists
    When save_score(conn, -1001, 1, ScoreResult(total=87, ...))
    Then channel_scores table has one row with total_score=87
    And all sub-scores are stored

  Scenario: FTS5 search finds text
    Given messages contain "Python разработчик"
    When search_fts5(conn, "Python", limit=10)
    Then result includes that message
```

## Contracts: `discover/storage.py`

```python
import sqlite3, json
from datetime import datetime, timezone
from discover.types import ChannelRecord, MessageRecord, ScoreResult

# ─── Channels ─────────────────────────────────────────────

def upsert_channel(conn: sqlite3.Connection, ch: ChannelRecord) -> bool:
    """INSERT OR UPDATE канал. Возвращает True если новая запись."""
    now = datetime.now(timezone.utc).isoformat()
    cur = conn.execute(
        "SELECT id, first_seen_at FROM channels WHERE id = ?", (ch.id,)
    )
    existing = cur.fetchone()
    if existing:
        conn.execute("""
            UPDATE channels SET username=?, title=?, description=?,
                subscriber_count=?, is_verified=?, linked_chat_id=?,
                last_seen_at=?, source_method=?
            WHERE id=?
        """, (ch.username, ch.title, ch.description,
              ch.subscriber_count, int(ch.is_verified), ch.linked_chat_id,
              now, ch.source_method, ch.id))
        return False
    else:
        conn.execute("""
            INSERT INTO channels (id, username, title, description,
                subscriber_count, is_verified, linked_chat_id, first_seen_at,
                last_seen_at, source_method, status)
            VALUES (?,?,?,?,?,?,?,?,?,?,?)
        """, (ch.id, ch.username, ch.title, ch.description,
              ch.subscriber_count, int(ch.is_verified), ch.linked_chat_id,
              now, now, ch.source_method, ch.status))
        return True

def get_channel(conn: sqlite3.Connection, identifier: int | str) -> dict | None:
    """Получить канал по ID или username."""
    if isinstance(identifier, int):
        row = conn.execute("SELECT * FROM channels WHERE id=?", (identifier,)).fetchone()
    else:
        row = conn.execute("SELECT * FROM channels WHERE username=?",
                          (identifier.lstrip('@'),)).fetchone()
    return dict(row) if row else None

def get_channels(conn: sqlite3.Connection, status: str | None = None,
                 limit: int = 100) -> list[dict]:
    """Список каналов, опционально фильтр по статусу."""
    if status:
        rows = conn.execute(
            "SELECT * FROM channels WHERE status=? ORDER BY subscriber_count DESC LIMIT ?",
            (status, limit)
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT * FROM channels ORDER BY subscriber_count DESC LIMIT ?",
            (limit,)
        ).fetchall()
    return [dict(r) for r in rows]

def update_channel_status(conn: sqlite3.Connection, chat_id: int, status: str) -> None:
    conn.execute("UPDATE channels SET status=? WHERE id=?", (status, chat_id))

def update_sync_cursor(conn: sqlite3.Connection, chat_id: int, msg_id: int) -> None:
    conn.execute(
        "UPDATE channels SET last_synced_msg_id=?, last_seen_at=datetime('now') WHERE id=?",
        (msg_id, chat_id)
    )

# ─── Messages ──────────────────────────────────────────────

def upsert_message(conn: sqlite3.Connection, msg: MessageRecord) -> bool:
    """INSERT OR IGNORE сообщение. Возвращает True если новое."""
    cur = conn.execute("""
        INSERT OR IGNORE INTO messages
            (chat_id, message_id, published_at, text, views, forwards,
             replies_count, reactions_json, post_url, discovered_by_query_id)
        VALUES (?,?,?,?,?,?,?,?,?,?)
    """, (msg.chat_id, msg.message_id, msg.published_at, msg.text,
          msg.views, msg.forwards, msg.replies_count, msg.reactions_json,
          msg.post_url, None))
    return cur.rowcount > 0

def get_messages(conn: sqlite3.Connection, chat_id: int,
                 limit: int = 50) -> list[dict]:
    rows = conn.execute("""
        SELECT * FROM messages WHERE chat_id=? ORDER BY published_at DESC LIMIT ?
    """, (chat_id, limit)).fetchall()
    return [dict(r) for r in rows]

# ─── FTS5 Search ───────────────────────────────────────────

def _sanitize_fts(query: str) -> str:
    """Экранировать спецсимволы FTS5."""
    return query.replace('"', '""')

def search_fts5(conn: sqlite3.Connection, query: str, limit: int = 50) -> list[dict]:
    """Полнотекстовый поиск по messages_fts."""
    safe = _sanitize_fts(query)
    rows = conn.execute("""
        SELECT m.*, rank FROM messages_fts f
        JOIN messages m ON m.rowid = f.rowid
        WHERE messages_fts MATCH ?
        ORDER BY rank LIMIT ?
    """, (f'"{safe}"', limit)).fetchall()
    return [dict(r) for r in rows]

# ─── Scores ─────────────────────────────────────────────────

def save_score(conn: sqlite3.Connection, chat_id: int, query_id: int | None,
               score: ScoreResult) -> None:
    conn.execute("""
        INSERT INTO channel_scores
            (chat_id, query_id, total_score, keyword_score, subscriber_score,
             activity_score, engagement_score, verification_score, penalty_score,
             explanation_json)
        VALUES (?,?,?,?,?,?,?,?,?,?)
    """, (chat_id, query_id, score.total,
          score.breakdown.keyword_score, score.breakdown.subscriber_score,
          score.breakdown.activity_score, score.breakdown.engagement_score,
          score.breakdown.verification_score, score.breakdown.penalty_score,
          json.dumps(score.explanation, ensure_ascii=False)))

# ─── Query Hits ─────────────────────────────────────────────

def save_query_hit(conn: sqlite3.Connection, query_id: int, chat_id: int,
                   source_method: str, rank: int | None = None,
                   matched_msg_id: int | None = None) -> None:
    conn.execute("""
        INSERT INTO channel_query_hits
            (query_id, chat_id, matched_message_id, source_method, telegram_rank)
        VALUES (?,?,?,?,?)
    """, (query_id, chat_id, matched_msg_id, source_method, rank))

# ─── Search Queries ─────────────────────────────────────────

def save_search_query(conn: sqlite3.Connection, query_text: str,
                      source_method: str, total_results: int = 0) -> int:
    cur = conn.execute("""
        INSERT INTO search_queries (query_text, source_method, total_results)
        VALUES (?,?,?)
    """, (query_text, source_method, total_results))
    return cur.lastrowid

# ─── Discovery Runs ─────────────────────────────────────────

def start_discovery_run(conn: sqlite3.Connection, queries_count: int = 0) -> int:
    cur = conn.execute("""
        INSERT INTO discovery_runs (queries_count) VALUES (?)
    """, (queries_count,))
    return cur.lastrowid

def finish_discovery_run(conn: sqlite3.Connection, run_id: int,
                         channels_found: int, channels_new: int) -> None:
    conn.execute("""
        UPDATE discovery_runs
        SET finished_at=datetime('now'), channels_found=?, channels_new=?, status='done'
        WHERE id=?
    """, (channels_found, channels_new, run_id))
```

## Implementation Steps

### Step 1: Create `discover/storage.py`
### Step 2: Test each function

```bash
python3 -c "
from discover.schema import init_db
from discover.storage import *
from discover.types import ChannelRecord, MessageRecord, ScoreResult, ScoreBreakdown
conn = init_db('/tmp/test_storage.db')
# Test channel upsert
ch = ChannelRecord(id=-1001, title='Test', username='testchan', subscriber_count=100)
is_new = upsert_channel(conn, ch)
assert is_new is True
ch2 = ChannelRecord(id=-1001, title='Updated', subscriber_count=200)
is_new2 = upsert_channel(conn, ch2)
assert is_new2 is False
r = get_channel(conn, -1001)
assert r['title'] == 'Updated'
assert r['subscriber_count'] == 200
# Test message upsert
msg = MessageRecord(chat_id=-1001, message_id=1, text='Python вакансии', views=50)
upsert_message(conn, msg)
conn.commit()
# Test FTS5
results = search_fts5(conn, 'Python', 5)
assert len(results) > 0
# Test score
s = ScoreResult(total=87, breakdown=ScoreBreakdown(keyword_score=25), explanation=['test'])
save_score(conn, -1001, None, s)
conn.commit()
print('All storage tests passed')
"
```

## Acceptance Criteria

- [ ] `upsert_channel` идемпотентен: INSERT при первом, UPDATE при повторном
- [ ] `search_fts5` возвращает релевантные результаты
- [ ] `save_score` сохраняет все sub-scores
- [ ] Все функции не имеют побочных эффектов за пределами БД
- [ ] `_sanitize_fts` экранирует спецсимволы

## Estimated Time

40 минут.
