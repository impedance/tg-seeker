# TASK-P01: Spike — Telethon Client + 3 Search Methods

## Goal

Установить Telethon, создать сессию, реализовать три поисковых MTProto-метода и базовый CLI. Проверить качество выдачи на реальных запросах.

## Prerequisites

```bash
python3 --version          # must be >= 3.11
pip3 install telethon
# .env exists with TG_API_ID, TG_API_HASH, TG_PHONE
```

## Gherkin Scenarios

```gherkin
Feature: Search Spike
  As a user
  I want to search Telegram for public channels by keywords
  So that I can evaluate discovery quality before building the full pipeline

  Scenario: searchGlobal returns channels not users
    Given I run "tg-discover search-global 'вакансии IT' --limit 10"
    Then all result channels have broadcast=true
    And no user results appear

  Scenario: searchPosts checks flood before searching
    Given I run "tg-discover search-posts 'senior python' --free-only"
    When no free search slots remain
    Then the command returns {"ok": false, "error": "PAYMENT_REQUIRED"}
    And never pays Stars

  Scenario: quota shows remaining free slots
    Given I run "tg-discover quota"
    Then the response contains "remains", "total_daily", "stars_amount" fields
```

## Contracts: `discover/client.py`

```python
from telethon import TelegramClient
from dotenv import load_dotenv
import os

load_dotenv()

async def get_client(session_file: str = "discover.session") -> TelegramClient:
    client = TelegramClient(
        session_file,
        int(os.environ["TG_API_ID"]),
        os.environ["TG_API_HASH"]
    )
    await client.connect()
    if not await client.is_user_authorized():
        await client.start(phone=os.environ["TG_PHONE"])
    return client
```

## Contracts: `discover/search.py`

```python
from telethon import functions, types
from telethon.errors import FloodWaitError

async def search_global(client, query: str, limit: int = 50) -> dict:
    """messages.searchGlobal с broadcasts_only=true."""
    result = await client(functions.messages.SearchGlobalRequest(
        q=query,
        filter=types.InputMessagesFilterEmpty(),
        broadcasts_only=True,
        offset_rate=0,
        offset_peer=types.InputPeerEmpty(),
        offset_id=0,
        limit=limit
    ))
    return _normalize(result, "searchGlobal")

async def search_posts(client, query: str, limit: int = 100, star_count: int = 0) -> dict:
    """channels.searchPosts с предварительной проверкой flood."""
    flood = await client(functions.channels.CheckSearchPostsFloodRequest(query=query))
    if flood.remains == 0 and not flood.query_is_free:
        return {"ok": False, "error": "PAYMENT_REQUIRED", "stars": flood.stars_amount}
    result = await client(functions.channels.SearchPostsRequest(
        query=query, offset_rate=0, offset_peer=types.InputPeerEmpty(),
        offset_id=0, limit=limit, allow_paid_stars=star_count
    ))
    return _normalize(result, "searchPosts")

async def search_channels(client, query: str, limit: int = 50) -> dict:
    """contacts.search — поиск по названию/username."""
    result = await client(functions.contacts.SearchRequest(q=query, limit=limit))
    return _normalize_contacts(result)

async def check_quota(client, query: str = "") -> dict:
    """Проверка остатка бесплатных поисковых слотов."""
    flood = await client(functions.channels.CheckSearchPostsFloodRequest(query=query))
    return {
        "ok": True,
        "data": {
            "remains": flood.remains,
            "total_daily": getattr(flood, 'total_daily', None),
            "wait_till": getattr(flood, 'wait_till', None),
            "stars_amount": getattr(flood, 'stars_amount', 0),
            "query_is_free": getattr(flood, 'query_is_free', False)
        }
    }

def _normalize_chat(chat) -> dict:
    """Извлечение полей канала в dict."""
    return {
        "id": chat.id,
        "username": getattr(chat, 'username', None),
        "title": chat.title,
        "broadcast": getattr(chat, 'broadcast', False),
        "participants_count": getattr(chat, 'participants_count', None)
    }
```

## Contracts: `tg_discover.py` (Phase 0 — minimum)

```python
#!/usr/bin/env python3
import asyncio, argparse, sys, json
from discover.client import get_client
from discover.search import search_global, search_posts, search_channels, check_quota

async def main():
    parser = argparse.ArgumentParser("tg-discover")
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("search-global"); p.add_argument("query"); p.add_argument("--limit", type=int, default=50)
    p = sub.add_parser("search-posts"); p.add_argument("query"); p.add_argument("--limit", type=int, default=100); p.add_argument("--free-only", action="store_true")
    p = sub.add_parser("search-channels"); p.add_argument("query"); p.add_argument("--limit", type=int, default=50)
    sub.add_parser("quota")

    args = parser.parse_args()
    client = await get_client()
    try:
        if args.command == "search-global":
            result = await search_global(client, args.query, args.limit)
        elif args.command == "search-posts":
            result = await search_posts(client, args.query, args.limit, star_count=0)
        elif args.command == "search-channels":
            result = await search_channels(client, args.query, args.limit)
        elif args.command == "quota":
            result = await check_quota(client)
        print(json.dumps(result, ensure_ascii=False))
    finally:
        await client.disconnect()

if __name__ == "__main__":
    asyncio.run(main())
```

## Implementation Steps

### Step 1: Install and auth

```bash
pip3 install telethon
python3 -c "
import asyncio; from discover.client import get_client
asyncio.run(get_client())
"
# Follow phone+code prompt → creates discover.session
```

### Step 2: Create files

Create `discover/__init__.py`, `discover/client.py`, `discover/search.py` from Contracts above.

### Step 3: Create CLI

Create `tg_discover.py` from Contract above.

### Step 4: Test spike

```bash
python3 tg_discover.py search-global "вакансии IT" --limit 10
python3 tg_discover.py search-channels "разработка" --limit 10
python3 tg_discover.py quota
python3 tg_discover.py search-posts "senior python" --free-only
```

### Step 5: Run 10–20 реальных запросов

Темы: `вакансии IT`, `фриланс разработка`, `заказы Python`, `ищу разработчика`, `тендеры IT`, `удалённая работа`, `дизайн проекты` (на русском и английском).

### Step 6: Write Spike Report

Создать `SPIKE-REPORT.md` с таблицей:

| Запрос | searchGlobal (каналов) | searchPosts (каналов) | Пресечение | Качество top-10 |
|--------|----------------------|---------------------|------------|-----------------|
| ... | ... | ... | ... | ... |

### Step 7: Verify

```bash
python3 tg_discover.py search-global "вакансии" --limit 5 2>&1 | python3 -c "import sys,json; d=json.loads(sys.stdin.read()); assert 'ok' in d"
```

## Acceptance Criteria

- [ ] Telethon сессия создана, `tg_discover.py` не требует повторной авторизации
- [ ] `search-global` возвращает только каналы с `broadcast=true`
- [ ] `search-posts` проверяет flood перед запросом
- [ ] `quota` показывает корректные цифры
- [ ] Все команды возвращают `{ok, data}` или `{ok: false, error}`
- [ ] SPIKE-REPORT.md содержит сравнение методов по 10+ запросам
- [ ] Сборка `SPIKE-REPORT.md` не выявила категорической непригодности Telegram API

## Estimated Time

60 минут.
