# TASK-P06: Enrichment

## Goal

Реализовать обогащение каналов: `getFullChannel` (подписчики, описание), `getHistory` (последние посты для activity/engagement), `resolveUsername`. Пакетный режим с asyncio.gather.

## Prerequisites

- TASK-P01 (client + search) completed
- TASK-P02 (types) completed

## Gherkin Scenarios

```gherkin
Feature: Enrichment
  As a user
  I want to enrich channel candidates with metadata
  So that scoring has real data to work with

  Scenario: getFullChannel returns subscribers and description
    Given channel @known_channel exists
    When enrich_channel(client, "@known_channel")
    Then result contains subscriber_count > 0
    And description is not empty

  Scenario: Batch enrichment respects rate limits
    Given 10 channel usernames
    When enrich_batch(client, usernames, chunk_size=5, delay=1.0)
    Then all 10 channels are enriched
    And at least 1 second delay between chunks

  Scenario: Resolve unknown username returns None
    Given username "@definitely_not_exist_12345"
    When resolve_username(client, "@definitely_not_exist_12345")
    Then result is None (no exception thrown)
```

## Contracts: `discover/enrich.py`

```python
import asyncio
from telethon import functions, types
from telethon.errors import UsernameNotOccupiedError, ChannelPrivateError
from discover.types import ChannelRecord, MessageRecord
from discover.rate_limiter import RATE_LIMITS

async def resolve_username(client, username: str) -> types.Channel | None:
    """Разрезолвить @username в peer. None если не найден."""
    try:
        entity = await client.get_entity(username)
        if isinstance(entity, types.Channel):
            return entity
    except (UsernameNotOccupiedError, ValueError, ChannelPrivateError):
        pass
    return None

async def get_full_channel(client, entity) -> dict | None:
    """GetFullChannel — подписчики, описание, linked_chat, verified."""
    await RATE_LIMITS["channels.getFullChannel"].acquire()
    try:
        full = await client(functions.channels.GetFullChannelRequest(
            channel=entity
        ))
        fc = full.full_chat
        return {
            "subscriber_count": getattr(fc, 'participants_count', None),
            "description": getattr(fc, 'about', '') or '',
            "linked_chat_id": getattr(fc, 'linked_chat_id', None),
            "creation_date": getattr(entity, 'date', None),
            "is_verified": getattr(entity, 'verified', False),
        }
    except Exception:
        return None

async def get_recent_posts(client, entity, limit: int = 10) -> list[MessageRecord]:
    """Последние N постов канала для подсчёта метрик."""
    await RATE_LIMITS["messages.getHistory"].acquire()
    messages = []
    try:
        async for msg in client.iter_messages(entity, limit=limit):
            messages.append(MessageRecord(
                chat_id=entity.id,
                message_id=msg.id,
                text=getattr(msg, 'text', None) or getattr(msg, 'message', ''),
                published_at=str(msg.date) if msg.date else None,
                views=getattr(msg, 'views', 0) or 0,
                forwards=getattr(msg, 'forwards', 0) or 0,
                replies_count=getattr(getattr(msg, 'replies', None), 'replies', 0) or 0,
                post_url=f"https://t.me/{entity.username}/{msg.id}" if entity.username else None
            ))
    except Exception:
        pass
    return messages

def compute_activity_metrics(posts: list[MessageRecord]) -> dict:
    """Вычислить метрики активности по списку постов."""
    if not posts:
        return {"avg_views": 0, "posts_last_7d": 0, "last_post_date": None}
    views = [p.views for p in posts if p.views > 0]
    now = __import__('datetime').datetime.now(__import__('datetime').timezone.utc)
    avg_views = sum(views) / len(views) if views else 0
    last_7d = 0
    latest_date = None
    for p in posts:
        if p.published_at:
            try:
                dt = __import__('datetime').datetime.fromisoformat(
                    p.published_at.replace('Z', '+00:00')
                )
                if latest_date is None or dt > latest_date:
                    latest_date = dt
                if (now - dt).days <= 7:
                    last_7d += 1
            except (ValueError, TypeError):
                pass
    return {
        "avg_views": round(avg_views, 1),
        "posts_last_7d": last_7d,
        "last_post_date": latest_date.isoformat() if latest_date else None
    }

async def enrich_channel(client, username: str) -> ChannelRecord | None:
    """
    Полный enrichment одного канала:
    resolve → getFullChannel → getRecentPosts → build ChannelRecord.
    """
    entity = await resolve_username(client, username)
    if not entity:
        return None
    full = await get_full_channel(client, entity)
    posts = await get_recent_posts(client, entity, limit=10)
    metrics = compute_activity_metrics(posts)
    return ChannelRecord(
        id=entity.id,
        username=getattr(entity, 'username', None),
        title=entity.title,
        description=full.get("description") if full else None,
        subscriber_count=full.get("subscriber_count") if full else None,
        is_verified=full.get("is_verified", False) if full else False,
        linked_chat_id=full.get("linked_chat_id") if full else None,
        creation_date=str(full.get("creation_date")) if full and full.get("creation_date") else None,
        last_post_date=metrics.get("last_post_date"),
    )

async def enrich_batch(client, usernames: list[str],
                       chunk_size: int = 5, delay: float = 2.0) -> list[ChannelRecord]:
    """
    Пакетный enrichment с промежуточными задержками.
    Обрабатывает каналы чанками по chunk_size, с паузой delay между чанками.
    """
    results: list[ChannelRecord] = []
    for i in range(0, len(usernames), chunk_size):
        chunk = usernames[i:i + chunk_size]
        tasks = [enrich_channel(client, u) for u in chunk]
        chunk_results = await asyncio.gather(*tasks, return_exceptions=True)
        for r in chunk_results:
            if isinstance(r, ChannelRecord):
                results.append(r)
        if i + chunk_size < len(usernames):
            await asyncio.sleep(delay)
    return results
```

## Implementation Steps

### Step 1: Create `discover/enrich.py`

### Step 2: Test manually

```bash
python3 -c "
import asyncio
from discover.client import get_client
from discover.enrich import enrich_channel, enrich_batch

async def test():
    client = await get_client()
    ch = await enrich_channel(client, '@durov')
    print(f'@durov: {ch.title}, subs={ch.subscriber_count}, verified={ch.is_verified}')
    batch = await enrich_batch(client, ['@durov', '@telegram'])
    print(f'Batch: {len(batch)} channels enriched')
    await client.disconnect()

asyncio.run(test())
"
```

## Acceptance Criteria

- [ ] `resolve_username` не падает на несуществующих username
- [ ] `get_full_channel` возвращает subscriber_count и description
- [ ] `compute_activity_metrics` считает avg_views и posts_last_7d
- [ ] `enrich_batch` обрабатывает чанками с задержками
- [ ] Все функции корректно обрабатывают ошибки (ChannelPrivate, flood-wait)

## Estimated Time

40 минут.
