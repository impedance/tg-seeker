# TASK-P02: Types & Utilities

## Goal

Создать dataclasses для всех сущностей и три утилитных модуля: dedup, filters, rate-limiter. Всё — чистые функции, без side effects и внешних зависимостей.

## Prerequisites

- TASK-P01 completed (spike подтвердил жизнеспособность)

## Gherkin Scenarios

```gherkin
Feature: Types & Utilities
  As a developer
  I want typed data structures and utility functions
  So that downstream modules don't pass raw dicts

  Scenario: Dedup removes duplicate channels by ID
    Given channels [{id: -1001, title: "A"}, {id: -1002, title: "B"}, {id: -1001, title: "A dup"}]
    When I call dedup_channels(channels)
    Then result has exactly 2 channels
    And both IDs are unique

  Scenario: Filters reject excluded pattern
    Given includes=[".*вакансии.*"], excludes=[".*спам.*"]
    When text is "спам вакансии для вас"
    Then match_filters returns false (exclude fires first)

  Scenario: Rate limiter enforces rate
    Given a rate limiter at 0.5 req/sec with burst of 1
    When I call acquire() twice within 1 second
    Then the second call waits at least 2 seconds

  Scenario: Rate limiter allows bursts within limit
    Given a rate limiter at 1.0 req/sec with burst of 5
    When I call acquire() 5 times in a row
    Then all calls complete without delay
```

## Contracts: `discover/types.py`

```python
from dataclasses import dataclass, field
from typing import Optional

@dataclass
class ChannelRecord:
    id: int
    title: str
    username: Optional[str] = None
    description: Optional[str] = None
    subscriber_count: Optional[int] = None
    is_verified: bool = False
    linked_chat_id: Optional[int] = None
    creation_date: Optional[str] = None
    last_post_date: Optional[str] = None
    status: str = "candidate"
    source_method: str = ""

@dataclass
class MessageRecord:
    chat_id: int
    message_id: int
    text: Optional[str] = None
    published_at: Optional[str] = None
    views: int = 0
    forwards: int = 0
    replies_count: int = 0
    reactions_json: Optional[str] = None
    post_url: Optional[str] = None

@dataclass
class ScoreBreakdown:
    keyword_score: float = 0.0
    subscriber_score: float = 0.0
    activity_score: float = 0.0
    engagement_score: float = 0.0
    verification_score: float = 0.0
    penalty_score: float = 0.0

@dataclass
class ScoreResult:
    total: float
    breakdown: ScoreBreakdown
    explanation: list[str] = field(default_factory=list)
    tier: str = "C"

    @property
    def tier(self) -> str:
        if self.total >= 80: return "A"
        if self.total >= 60: return "B"
        if self.total >= 40: return "C"
        return "D"

@dataclass
class DiscoveryResult:
    ok: bool = True
    data: Optional[dict] = None
    error: Optional[str] = None

    def to_dict(self) -> dict:
        if self.ok:
            return {"ok": True, "data": self.data}
        return {"ok": False, "error": self.error}
```

## Contracts: `discover/dedup.py`

```python
from discover.types import ChannelRecord

def dedup_channels(channels: list[ChannelRecord]) -> list[ChannelRecord]:
    """Дедупликация по Telegram numeric ID.
    Сохраняет первый встреченный экземпляр каждого канала."""
    seen: dict[int, ChannelRecord] = {}
    for ch in channels:
        if ch.id not in seen:
            seen[ch.id] = ch
    return list(seen.values())

def merge_channel(existing: ChannelRecord, new: ChannelRecord) -> ChannelRecord:
    """Обновить существующий канал новыми данными, сохраняя first_seen."""
    existing.title = new.title or existing.title
    existing.username = new.username or existing.username
    existing.description = new.description or existing.description
    if new.subscriber_count is not None:
        existing.subscriber_count = new.subscriber_count
    if new.is_verified:
        existing.is_verified = True
    return existing
```

## Contracts: `discover/filters.py`

```python
import re

def compile_patterns(includes: list[str] | None, excludes: list[str] | None) -> tuple[list[re.Pattern], list[re.Pattern]]:
    """Скомпилировать include/exclude regex patterns."""
    inc = [re.compile(p, re.IGNORECASE) for p in includes] if includes else []
    exc = [re.compile(p, re.IGNORECASE) for p in excludes] if excludes else []
    return inc, exc

def match_filters(text: str, inc: list[re.Pattern] | None = None,
                  exc: list[re.Pattern] | None = None) -> bool:
    """
    Проверить текст по фильтрам.
    Исключения проверяются первыми. Если exclude сработал → False.
    Если include не пуст и ни один не сработал → False.
    Иначе → True.
    """
    if exc and any(p.search(text) for p in exc):
        return False
    if inc and not any(p.search(text) for p in inc):
        return False
    return True

def clean_text(text: str) -> str:
    """Удаление URL, лишних пробелов и переводов строк."""
    text = re.sub(r'https?://\S+', '', text)
    text = re.sub(r'\s+', ' ', text)
    return text.strip()

def make_snippet(text: str, max_len: int = 300) -> str:
    """Обрезка текста с многоточием."""
    t = clean_text(text)
    return t if len(t) <= max_len else t[:max_len - 3] + "..."
```

## Contracts: `discover/rate_limiter.py`

```python
import asyncio, time

class RateLimiter:
    """Token bucket rate limiter."""
    def __init__(self, rate_per_second: float, max_burst: int):
        self._rate = rate_per_second
        self._burst = max_burst
        self._tokens = float(max_burst)
        self._last_refill = time.monotonic()

    async def acquire(self):
        """Ждать, пока не появится токен."""
        while True:
            now = time.monotonic()
            elapsed = now - self._last_refill
            self._tokens = min(self._burst, self._tokens + elapsed * self._rate)
            self._last_refill = now
            if self._tokens >= 1.0:
                self._tokens -= 1.0
                return
            await asyncio.sleep(0.1)

# Per-MTProto-method limits (conservative)
RATE_LIMITS = {
    "contacts.search":              RateLimiter(0.5, 3),
    "messages.searchGlobal":         RateLimiter(0.1, 1),
    "channels.getFullChannel":       RateLimiter(1.0, 5),
    "messages.getHistory":           RateLimiter(1.0, 5),
    "channels.getChannelRecommendations": RateLimiter(0.2, 1),
    "channels.searchPosts":          RateLimiter(0.03, 1),
}
```

## Implementation Steps

### Step 1: Create `discover/types.py`
### Step 2: Create `discover/dedup.py` and test manually
### Step 3: Create `discover/filters.py` and test with sample texts
### Step 4: Create `discover/rate_limiter.py` and verify `acquire()` blocks correctly
### Step 5: Update `discover/__init__.py` with re-exports

```python
from discover.types import ChannelRecord, MessageRecord, ScoreResult, DiscoveryResult
from discover.dedup import dedup_channels, merge_channel
from discover.filters import compile_patterns, match_filters, clean_text, make_snippet
from discover.rate_limiter import RateLimiter, RATE_LIMITS
```

## Acceptance Criteria

- [ ] `dedup_channels` удаляет дубли по ID
- [ ] `match_filters` правильно обрабатывает include/exclude логику
- [ ] `RateLimiter.acquire()` блокирует при превышении rate
- [ ] Все функции не имеют внешних зависимостей (чистые или asyncio-only)
- [ ] `from discover import ChannelRecord, dedup_channels, ...` работает

## Estimated Time

30 минут.
