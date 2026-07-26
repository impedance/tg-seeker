# TASK-P05: Scoring Engine

## Goal

Реализовать 6-factor scoring engine для каналов. Каждый фактор — чистая функция. Результат — `ScoreResult` с total, breakdown и explainable explanation.

## Prerequisites

- TASK-P02 (types) completed
- TASK-P04 (storage) completed

## Gherkin Scenarios

```gherkin
Feature: Channel Scoring
  As a user
  I want channels ranked by quality based on public signals
  So that the best channels are at the top

  Scenario: Exact keyword match in title scores maximum
    Given query="вакансии IT"
    And channel title="Вакансии IT Москва"
    When score_channel(channel, query)
    Then keyword_score is in high range (>20 of 25)

  Scenario: Dead channel is heavily penalized
    Given last_post_date is 120 days ago
    When score_channel(channel, query)
    Then penalty_score is strongly negative
    And total_score is below 50

  Scenario: Score result includes explanation
    Given any channel and query
    When score_channel(channel, query)
    Then explanation list has at least 3 entries
    And tier is A/B/C/D based on total

  Scenario: Verified channel gets bonus
    Given channel.is_verified is True
    And channel.description length > 100
    When score_channel(channel, query)
    Then verification_score is >= 10
```

## Contracts: `discover/score.py`

```python
from math import log2
from datetime import datetime, timezone, timedelta
from discover.types import ChannelRecord, ScoreResult, ScoreBreakdown

# ─── Weights (must sum to 1.0) ──────────────────────────────

WEIGHTS = {
    "keyword":      0.30,
    "subscriber":   0.25,
    "activity":     0.20,
    "engagement":   0.15,
    "verification": 0.10,
    "penalty":     -0.10,   # negative weight
}

# ─── Keyword Relevance (0.30 weight) ────────────────────────

def _keyword_score(channel: ChannelRecord, query: str) -> tuple[float, list[str]]:
    """Score based on keyword match in title and description. Max ~25."""
    score = 0.0
    reasons = []
    q = query.lower()
    title = (channel.title or "").lower()
    desc = (channel.description or "").lower()

    if q == title:
        score += 25.0
        reasons.append("exact title match")
    elif q in title:
        score += 20.0
        reasons.append("title contains query")
    elif any(word in title for word in q.split()):
        score += 12.0
        reasons.append("partial title match")

    if q in desc:
        score += 5.0
        reasons.append("description match")
    elif any(word in desc for word in q.split()):
        score += 3.0
        reasons.append("partial description match")

    return score, reasons

# ─── Subscriber Score (0.25 weight) ─────────────────────────

def _subscriber_score(channel: ChannelRecord) -> tuple[float, list[str]]:
    """Log-scale scoring. 1K→25, 10K→50, 100K→75, 1M→100."""
    subs = channel.subscriber_count or 0
    if subs <= 0:
        return 0.0, ["no subscriber data"]
    # log2(1)=0 → 0, log2(1M)≈20 → 100
    raw = min(100.0, (log2(max(subs, 1)) / log2(1_000_000)) * 100)
    score = round(raw, 1)
    return score, [f"subscribers: {subs:,}"]

# ─── Activity Score (0.20 weight) ───────────────────────────

def _activity_score(channel: ChannelRecord) -> tuple[float, list[str]]:
    """
    Optimal: 3-21 posts/week. <1 post → 0. >50 → spam penalty.
    Parameters for channel are extracted from posts_last_7d if available.
    """
    # This is a stub — real implementation needs posts_last_7d from history
    last = channel.last_post_date
    days = None
    if last:
        try:
            dt = datetime.fromisoformat(last.replace('Z', '+00:00'))
            days = (datetime.now(timezone.utc) - dt).days
        except (ValueError, TypeError):
            pass

    if days is None:
        return 50.0, ["no activity data, assuming moderate"]

    if days <= 2:
        return 100.0, [f"last post: {days}d ago — very active"]
    elif days <= 7:
        return 80.0, [f"last post: {days}d ago — active"]
    elif days <= 30:
        return 50.0, [f"last post: {days}d ago — moderate"]
    elif days <= 90:
        return 20.0, [f"last post: {days}d ago — slow"]
    else:
        return 0.0, [f"last post: {days}d ago — idle"]

# ─── Engagement Score (0.15 weight) ─────────────────────────

def _engagement_score(subs: int | None, avg_views: float | None) -> tuple[float, list[str]]:
    """ERR = avg_views / subscribers. Linear 0→100 до 30% ERR."""
    if not subs or not avg_views or subs <= 0:
        return 30.0, ["no engagement data"]
    err = (avg_views / subs) * 100  # percentage
    score = min(100.0, (err / 30.0) * 100)
    return round(score, 1), [f"engagement: {err:.1f}% ERR"]

# ─── Verification Score (0.10 weight) ───────────────────────

def _verification_score(channel: ChannelRecord) -> tuple[float, list[str]]:
    reasons = []
    score = 0.0
    if channel.is_verified:
        score += 40
        reasons.append("verified")
    desc = channel.description or ""
    if len(desc) > 200:
        score += 40
    elif len(desc) > 100:
        score += 25
    elif len(desc) > 20:
        score += 10
    if channel.username:
        score += 20
    else:
        score -= 10
        reasons.append("no username")
    reasons.append(f"description: {len(desc)} chars")
    return min(100.0, score), reasons

# ─── Penalty Score (-0.10 weight) ───────────────────────────

AD_KEYWORDS = [
    "реклама", "размещение", "прайс", "расценки",
    "купить рекламу", "заказать рекламу", "посевы",
]

def _penalty_score(channel: ChannelRecord, posts_text: str = "") -> tuple[float, list[str]]:
    """Penalize ad-heavy and dead channels."""
    score = 0.0
    reasons = []

    text = f"{channel.title or ''} {channel.description or ''} {posts_text}".lower()
    ad_hits = [kw for kw in AD_KEYWORDS if kw in text]
    if ad_hits:
        score -= min(30, len(ad_hits) * 10)
        reasons.append(f"ad words: {', '.join(ad_hits)}")

    last = channel.last_post_date
    if last:
        try:
            dt = datetime.fromisoformat(last.replace('Z', '+00:00'))
            days = (datetime.now(timezone.utc) - dt).days
            if days > 90:
                score -= 80
                reasons.append(f"dead: {days}d since last post")
        except (ValueError, TypeError):
            pass

    subs = channel.subscriber_count or 0
    if 0 < subs < 100:
        score -= 15
        reasons.append("tiny channel (<100 subs)")

    return max(-100, score), reasons

# ─── Main Scoring Function ──────────────────────────────────

def score_channel(channel: ChannelRecord, query: str,
                  avg_views: float | None = None) -> ScoreResult:
    """Multi-factor channel scoring. Returns ScoreResult with total, breakdown, tier."""

    kw, kw_r = _keyword_score(channel, query)
    sub, sub_r = _subscriber_score(channel)
    act, act_r = _activity_score(channel)
    eng, eng_r = _engagement_score(channel.subscriber_count, avg_views)
    ver, ver_r = _verification_score(channel)
    pen, pen_r = _penalty_score(channel)

    breakdown = ScoreBreakdown(
        keyword_score=round(kw, 1),
        subscriber_score=round(sub, 1),
        activity_score=round(act, 1),
        engagement_score=round(eng, 1),
        verification_score=round(ver, 1),
        penalty_score=round(pen, 1),
    )

    total = 50.0  # neutral start
    total += kw * WEIGHTS["keyword"]
    total += sub * WEIGHTS["subscriber"]
    total += act * WEIGHTS["activity"]
    total += eng * WEIGHTS["engagement"]
    total += ver * WEIGHTS["verification"]
    total += pen * WEIGHTS["penalty"]  # note: pen is negative
    total = max(0.0, min(100.0, total))

    explanation = kw_r + sub_r + act_r + eng_r + ver_r + pen_r

    result = ScoreResult(total=round(total, 1), breakdown=breakdown, explanation=explanation)
    return result


def score_channels(channels: list[ChannelRecord], query: str) -> list[tuple[ChannelRecord, ScoreResult]]:
    """Пакетный scoring, сортировка по убыванию score."""
    scored = [(ch, score_channel(ch, query)) for ch in channels]
    scored.sort(key=lambda x: x[1].total, reverse=True)
    return scored
```

## Implementation Steps

### Step 1: Create `discover/score.py`
### Step 2: Test with sample data

```bash
python3 -c "
from discover.types import ChannelRecord
from discover.score import score_channel, score_channels

ch1 = ChannelRecord(id=-1001, title='Вакансии Python', username='python_jobs',
                     subscriber_count=15000, is_verified=True,
                     description='Лучшие вакансии для Python-разработчиков. '
                                  'Удалённая работа, офис, проекты.',
                     last_post_date='2026-07-25T10:00:00+00:00')

ch2 = ChannelRecord(id=-1002, title='Разное', username='misc',
                     subscriber_count=50, description='',
                     last_post_date='2026-04-01T10:00:00+00:00')

s1 = score_channel(ch1, 'Python вакансии')
s2 = score_channel(ch2, 'Python вакансии')
print(f'ch1: {s1.total}/{s1.tier} — {s1.explanation}')
print(f'ch2: {s2.total}/{s2.tier} — {s2.explanation}')
assert s1.total > s2.total, 'Good channel should outrank bad one'
assert s1.tier in ('A', 'B')
print('OK')
"
```

### Step 3: Verify edge cases

- Нет subscriber_count
- Нет description
- Нет username
- Пустой query

## Acceptance Criteria

- [ ] `score_channel` возвращает total в диапазоне [0..100]
- [ ] Хороший канал (верифицирован, большие subs, свежие посты) получает A/B
- [ ] Мёртвый канал (>90 days) получает C/D
- [ ] `explanation` не пуст (минимум 3 строки)
- [ ] `tier` property корректный: >=80 A, >=60 B, >=40 C, <40 D
- [ ] `score_channels` сортирует по убыванию
- [ ] Все функции чистые (не трогают БД, не делают сетевых запросов)

## Estimated Time

45 минут.
