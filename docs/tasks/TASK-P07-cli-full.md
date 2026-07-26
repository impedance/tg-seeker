# TASK-P07: Full CLI

## Goal

Собрать `tg_discover.py` со всеми subcommands: `discover`, `channel-info`, `db`, `export`, `quota`. JSON envelope `{ok, data, error}` на каждом ответе.

## Prerequisites

- TASK-P01 through TASK-P06 completed

## Subcommands

| Команда | Модуль | Что делает |
|---------|--------|-----------|
| `discover` | search + enrich + dedup + score + storage | Полный pipeline |
| `channel-info` | enrich | Информация о конкретном канале |
| `db init` | schema | Инициализация БД |
| `db search` | storage | FTS5 поиск по сохранённым |
| `db stats` | storage | Статистика БД |
| `db list` | storage | Список каналов с фильтром |
| `db sync` | search + storage | Инкрементальный sync выбранных |
| `export` | export | Конвертация форматов |
| `quota` | search | Остаток поисковых слотов |

## Contracts: `tg_discover.py`

```python
#!/usr/bin/env python3
"""tg-discover — Telegram channel discovery tool."""
import asyncio, argparse, json, sys, os
from datetime import datetime, timezone

from discover.client import get_client
from discover.search import search_global, search_posts, search_channels, check_quota
from discover.enrich import enrich_channel, enrich_batch
from discover.dedup import dedup_channels
from discover.score import score_channels
from discover.schema import init_db
from discover.storage import (
    upsert_channel, upsert_message, save_score, save_query_hit,
    save_search_query, start_discovery_run, finish_discovery_run,
    get_channels, get_channel, search_fts5, update_sync_cursor
)
from discover.export import format_channels
from discover.types import DiscoveryResult


def ok(data): return DiscoveryResult(ok=True, data=data).to_dict()
def err(msg): return DiscoveryResult(ok=False, error=msg).to_dict()


async def cmd_discover(client, args):
    """Поиск → enrich → dedup → score → save → export."""
    conn = init_db(args.db)
    run_id = start_discovery_run(conn)

    # 1. Search
    result = await search_global(client, args.query, args.limit)
    if not result.get("ok"):
        return result
    candidates = result["data"]["channels"]

    # 2. Dedup
    channels = dedup_channels(candidates)
    query_id = save_search_query(conn, args.query, "searchGlobal", len(channels))

    # 3. Enrich (batch with rate limits)
    usernames = [ch.username for ch in channels if ch.username]
    enriched = []
    for ch in channels:
        enriched.append(await enrich_channel(client, ch.username) if ch.username else ch)
    channels = enriched

    # 4. Score
    scored = score_channels(channels, args.query)

    # 5. Save
    new_count = 0
    for ch, score in scored:
        is_new = upsert_channel(conn, ch)
        if is_new:
            new_count += 1
        save_score(conn, ch.id, query_id, score)
        save_query_hit(conn, query_id, ch.id, "searchGlobal")
    conn.commit()

    # 6. Finish
    finish_discovery_run(conn, run_id, len(scored), new_count)

    # 7. Output
    data = {
        "query": args.query,
        "total": len(scored),
        "new": new_count,
        "channels": [
            {
                "username": ch.username,
                "title": ch.title,
                "subscriber_count": ch.subscriber_count,
                "score": sc.total,
                "tier": sc.tier,
                "explanation": sc.explanation,
                "is_verified": ch.is_verified,
            }
            for ch, sc in scored[:args.output_limit]
        ]
    }
    if args.save_file:
        format_channels(scored, fmt=args.format, output=args.save_file)
    conn.close()
    return ok(data)


async def cmd_channel_info(client, args):
    """Информация о канале."""
    ch = await enrich_channel(client, args.identifier)
    if not ch:
        return err(f"Channel not found: {args.identifier}")
    return ok({
        "id": ch.id, "username": ch.username, "title": ch.title,
        "subscriber_count": ch.subscriber_count, "is_verified": ch.is_verified,
        "description": ch.description, "last_post_date": ch.last_post_date
    })


async def cmd_db_search(args):
    """FTS5 поиск по локальной БД."""
    conn = init_db(args.db)
    results = search_fts5(conn, args.query, args.limit)
    conn.close()
    return ok({"results": results, "count": len(results)})


async def cmd_db_stats(args):
    """Статистика БД."""
    conn = init_db(args.db)
    total_ch = conn.execute("SELECT COUNT(*) FROM channels").fetchone()[0]
    total_msgs = conn.execute("SELECT COUNT(*) FROM messages").fetchone()[0]
    tier_counts = dict(conn.execute(
        "SELECT s.tier, COUNT(*) FROM (SELECT chat_id, MAX(total_score) as max_s, "
        "CASE WHEN MAX(total_score)>=80 THEN 'A' WHEN MAX(total_score)>=60 THEN 'B' "
        "WHEN MAX(total_score)>=40 THEN 'C' ELSE 'D' END as tier "
        "FROM channel_scores GROUP BY chat_id) s GROUP BY s.tier"
    ).fetchall())
    conn.close()
    return ok({
        "channels_total": total_ch,
        "messages_total": total_msgs,
        "tiers": tier_counts
    })


async def cmd_db_list(args):
    """Список каналов."""
    conn = init_db(args.db)
    rows = get_channels(conn, status=args.status, limit=args.limit)
    conn.close()
    return ok({"channels": rows, "count": len(rows)})


async def cmd_db_sync(args):
    """Инкрементальная синхронизация выбранных каналов."""
    conn = init_db(args.db)
    channels = get_channels(conn, status="selected" if not args.all else None, limit=200)
    client = await get_client()
    synced = 0
    for ch in channels:
        entity = await client.get_entity(ch["id"])
        msgs = await client.iter_messages(entity, min_id=ch.get("last_synced_msg_id", 0), limit=50)
        async for msg in msgs:
            from discover.types import MessageRecord
            m = MessageRecord(chat_id=ch["id"], message_id=msg.id,
                             text=getattr(msg, "text", ""),
                             published_at=str(msg.date) if msg.date else None,
                             views=getattr(msg, "views", 0) or 0)
            upsert_message(conn, m)
            if msg.id > (ch.get("last_synced_msg_id") or 0):
                update_sync_cursor(conn, ch["id"], msg.id)
            synced += 1
        await asyncio.sleep(0.3)
    conn.commit()
    conn.close()
    await client.disconnect()
    return ok({"synced_messages": synced, "channels_processed": len(channels)})


async def main():
    parser = argparse.ArgumentParser("tg-discover")
    parser.add_argument("--db", default="discover.db")
    parser.add_argument("--format", choices=["json", "jsonl", "csv", "md", "toon"],
                       default="json")
    parser.add_argument("--toon", action="store_true")

    sub = parser.add_subparsers(dest="command", required=True)

    # discover
    p = sub.add_parser("discover")
    p.add_argument("query")
    p.add_argument("--limit", type=int, default=50)
    p.add_argument("--output-limit", type=int, default=20)
    p.add_argument("--score", action="store_true", default=True)
    p.add_argument("--save", action="store_true", default=True)
    p.add_argument("--save-file")
    p.add_argument("--free-only", action="store_true", default=True)

    # channel-info
    p = sub.add_parser("channel-info")
    p.add_argument("identifier")

    # db subcommands
    dbp = sub.add_parser("db")
    dbs = dbp.add_subparsers(dest="db_command", required=True)
    dbs.add_parser("init")
    p = dbs.add_parser("search")
    p.add_argument("query")
    p.add_argument("--limit", type=int, default=50)
    dbs.add_parser("stats")
    p = dbs.add_parser("list")
    p.add_argument("--status")
    p.add_argument("--limit", type=int, default=100)
    p = dbs.add_parser("sync")
    p.add_argument("--selected", action="store_true")
    p.add_argument("--all", action="store_true")

    # export
    p = sub.add_parser("export")
    p.add_argument("input_file")
    p.add_argument("--format", choices=["json", "jsonl", "csv", "md", "toon"], default="jsonl")
    p.add_argument("--output")

    # quota
    sub.add_parser("quota")

    args = parser.parse_args()

    if args.toon:
        args.format = "toon"

    # Commands that need client
    if args.command in ("discover", "channel-info", "quota", "db"):
        client = await get_client()
        try:
            if args.command == "discover":
                result = await cmd_discover(client, args)
            elif args.command == "channel-info":
                result = await cmd_channel_info(client, args)
            elif args.command == "quota":
                result = check_quota(client)
        finally:
            await client.disconnect()
    elif args.command == "db":
        if args.db_command == "init":
            conn = init_db(args.db)
            conn.close()
            result = ok({"message": "Database initialized"})
        elif args.db_command == "search":
            result = await cmd_db_search(args)
        elif args.db_command == "stats":
            result = await cmd_db_stats(args)
        elif args.db_command == "list":
            result = await cmd_db_list(args)
        elif args.db_command == "sync":
            result = await cmd_db_sync(args)
    elif args.command == "export":
        result = ok({"message": "See TASK-P08 for export implementation"})

    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    asyncio.run(main())
```

## Implementation Steps

### Step 1: Собрать CLI с командами `discover`, `channel-info`, `quota`
### Step 2: Добавить `db` subcommands
### Step 3: Интегрировать export (TASK-P08)
### Step 4: Тест end-to-end

```bash
python3 tg_discover.py db init
python3 tg_discover.py discover "Python разработчик" --limit 10 --toon
python3 tg_discover.py channel-info @durov
python3 tg_discover.py db stats
python3 tg_discover.py db list --status candidate --limit 5
python3 tg_discover.py quota
```

## Acceptance Criteria

- [ ] Все команды возвращают `{ok, data}` или `{ok: false, error}` (никогда traceback)
- [ ] `discover` выполняет полный pipeline без ручного вмешательства
- [ ] `--toon` флаг применяется ко всем командам вывода
- [ ] `db init` идемпотентен
- [ ] `channel-info` работает с `@username` и numeric ID
- [ ] Ошибки авторизации/сети возвращают `{ok: false, error: "..."}`

## Estimated Time

50 минут.
