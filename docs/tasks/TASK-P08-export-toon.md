# TASK-P08: Export & TOON Format

## Goal

Реализовать экспорт в 4 формата: JSON, JSONL, CSV, Markdown, TOON (Token-Optimized Object Notation для LLM-агентов).

## Prerequisites

- TASK-P02 (types) completed
- TASK-P05 (scoring) completed

## TOON Format Specification

TOON — компактный текстовый формат для передачи результатов агенту. Экономит токены по сравнению с JSON (на ~40%) за счёт удаления кавычек, скобок и избыточных ключей.

### Формат строки канала

```
CHANNEL | @username | Title | subs: 12.3K | score: 87/A | last: 2026-07-20
  desc: Текст описания канала...
  match: keyword ✓ in title | keyword ✓ in description
  score: kw=25 sub=18 act=20 eng=12 ver=5 pen=0 → total=87 A
  link: https://t.me/username
```

### Формат текстового результата

```
--- search: "Python вакансии" | found: 42 | shown: 10 | method: searchGlobal ---
CHANNEL | @python_jobs | Python Jobs | subs: 25.0K | score: 87/A
  ...
---
CHANNEL | @it_careers | IT & Careers | subs: 50.3K | score: 76/B
  ...
```

## Gherkin Scenarios

```gherkin
Feature: Export & TOON
  As an agent
  I want compact, readable channel results
  So that I don't waste tokens parsing JSON

  Scenario: TOON output is more compact than JSON
    Given 10 scored channels
    When exported in TOON and JSON
    Then TOON string length is less than JSON string length

  Scenario: TOON includes all essential fields
    Given a scored channel with all fields set
    When exported in TOON
    Then username, title, subscribers, score, tier appear

  Scenario: CSV has header row
    Given 5 channels
    When exported in CSV
    Then first line contains column names
```

## Contracts: `discover/export.py`

```python
import json, csv, io
from discover.types import ChannelRecord, ScoreResult


def _fmt_subs(n: int | None) -> str:
    if n is None: return "?"
    if n >= 1_000_000: return f"{n/1_000_000:.1f}M"
    if n >= 1_000: return f"{n/1_000:.1f}K"
    return str(n)


def _toon_channel(ch: ChannelRecord, sc: ScoreResult | None) -> str:
    """Форматировать один канал в TOON."""
    lines = []
    subs = _fmt_subs(ch.subscriber_count)
    last = ch.last_post_date[:10] if ch.last_post_date else "?"
    verified = "✓" if ch.is_verified else ""
    tier = sc.tier if sc else "?"

    header = f"CHANNEL | @{ch.username or '—'} | {ch.title} | subs: {subs} {verified} | score: {sc.total}/{tier}" if sc else f"CHANNEL | @{ch.username or '—'} | {ch.title} | subs: {subs}"
    header = header.replace("  ", " ").strip()
    lines.append(header)

    if ch.description:
        desc = ch.description[:120].replace('\n', ' ')
        lines.append(f"  desc: {desc}")

    if sc:
        bd = sc.breakdown
        lines.append(f"  score: kw={bd.keyword_score} sub={bd.subscriber_score} "
                     f"act={bd.activity_score} eng={bd.engagement_score} "
                     f"ver={bd.verification_score} pen={bd.penalty_score} "
                     f"→ total={sc.total} {sc.tier}")
        if sc.explanation:
            lines.append(f"  why: {' | '.join(sc.explanation[:5])}")

    if ch.username:
        lines.append(f"  link: https://t.me/{ch.username}")

    lines.append("")
    return "\n".join(lines)


def toon_format(scored: list[tuple[ChannelRecord, ScoreResult]],
                query: str = "", method: str = "") -> str:
    """TOON-формат для списка каналов."""
    parts = []
    header = f"--- search: \"{query}\" | found: {len(scored)} | method: {method} ---"
    parts.append(header)
    parts.append("")
    for ch, sc in scored:
        parts.append(_toon_channel(ch, sc))
    return "\n".join(parts)


def jsonl_format(scored: list[tuple[ChannelRecord, ScoreResult]]) -> str:
    """JSONL формат."""
    lines = []
    for ch, sc in scored:
        obj = {
            "id": ch.id, "username": ch.username, "title": ch.title,
            "subscriber_count": ch.subscriber_count, "is_verified": ch.is_verified,
            "description": ch.description, "last_post_date": ch.last_post_date,
            "score": {
                "total": sc.total, "tier": sc.tier,
                "keyword": sc.breakdown.keyword_score,
                "subscriber": sc.breakdown.subscriber_score,
                "activity": sc.breakdown.activity_score,
                "engagement": sc.breakdown.engagement_score,
                "verification": sc.breakdown.verification_score,
                "penalty": sc.breakdown.penalty_score,
            },
            "explanation": sc.explanation
        }
        lines.append(json.dumps(obj, ensure_ascii=False))
    return "\n".join(lines)


def csv_format(scored: list[tuple[ChannelRecord, ScoreResult]]) -> str:
    """CSV формат."""
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["id", "username", "title", "subscribers", "verified",
                "last_post", "total_score", "tier", "keyword", "subscriber",
                "activity", "engagement", "verification", "penalty"])
    for ch, sc in scored:
        w.writerow([
            ch.id, ch.username or "", ch.title,
            ch.subscriber_count or 0, int(ch.is_verified),
            ch.last_post_date or "", sc.total, sc.tier,
            sc.breakdown.keyword_score, sc.breakdown.subscriber_score,
            sc.breakdown.activity_score, sc.breakdown.engagement_score,
            sc.breakdown.verification_score, sc.breakdown.penalty_score,
        ])
    return buf.getvalue()


def md_format(scored: list[tuple[ChannelRecord, ScoreResult]],
              query: str = "") -> str:
    """Markdown таблица."""
    lines = [f"# Discovery results: \"{query}\"", ""]
    lines.append(f"| # | Username | Title | Subs | Score | Tier |")
    lines.append(f"|---|----------|-------|------|-------|------|")
    for i, (ch, sc) in enumerate(scored, 1):
        subs = _fmt_subs(ch.subscriber_count)
        uname = f"@{ch.username}" if ch.username else "—"
        lines.append(f"| {i} | {uname} | {ch.title[:50]} | {subs} | {sc.total} | {sc.tier} |")
    return "\n".join(lines)


EXPORTERS = {
    "json": lambda s: json.dumps(
        [{"username": ch.username, "title": ch.title,
          "subscriber_count": ch.subscriber_count, "score": sc.total,
          "tier": sc.tier, "explanation": sc.explanation}
         for ch, sc in s], ensure_ascii=False, indent=2
    ),
    "jsonl": jsonl_format,
    "csv": csv_format,
    "md": md_format,
    "toon": lambda s, q="", m="": toon_format(s, q, m),
}


def format_channels(scored, fmt: str = "json", output: str | None = None,
                    query: str = "", method: str = "") -> str:
    """Экспорт в выбранном формате. В файл или stdout."""
    formatter = EXPORTERS.get(fmt, EXPORTERS["json"])
    if fmt == "toon":
        result = formatter(scored, query, method)
    elif fmt == "md":
        result = formatter(scored, query)
    else:
        result = formatter(scored)

    if output:
        with open(output, "w", encoding="utf-8") as f:
            f.write(result + "\n")
    return result
```

## Implementation Steps

### Step 1: Create `discover/export.py`

### Step 2: Test TOON compactness

```bash
python3 -c "
import json
from discover.types import ChannelRecord, ScoreResult, ScoreBreakdown
from discover.export import toon_format, jsonl_format, format_channels

ch = ChannelRecord(id=-1001, username='test', title='Test Channel',
                   subscriber_count=15000, is_verified=True,
                   description='A test channel for developers',
                   last_post_date='2026-07-25')
bd = ScoreBreakdown(keyword_score=25, subscriber_score=18, activity_score=20,
                    engagement_score=12, verification_score=5, penalty_score=0)
sc = ScoreResult(total=80, breakdown=bd, explanation=['exact title match', 'subs: 15K', 'active'])

scored = [(ch, sc)]
toon = toon_format(scored, 'test query', 'searchGlobal')
jsonl = jsonl_format(scored)
json_full = json.dumps({'channels': [{'username': ch.username, 'title': ch.title, 'score': sc.total}]})

print(f'TOON:  {len(toon)} chars')
print(f'JSONL: {len(jsonl)} chars')
print(f'JSON:  {len(json_full)} chars')
print()
print('--- TOON ---')
print(toon)
print('---')
assert len(toon) < len(jsonl), 'TOON must be more compact than JSONL'
print('OK')
"
```

### Step 3: Verify all formats

```bash
for fmt in json jsonl csv md toon; do
    echo "=== $fmt ==="
    python3 tg_discover.py export test.jsonl --format $fmt | head -10
done
```

## Acceptance Criteria

- [ ] TOON короче JSONL для одинаковых данных (экономия токенов)
- [ ] CSV содержит заголовок со всеми колонками
- [ ] Markdown таблица корректна
- [ ] Все форматы валидны (JSON парсится, CSV читается pandas, MD рендерится)
- [ ] `format_channels` записывает в файл при указанном `output`
- [ ] TOON читается человеком без дополнительных инструментов

## Estimated Time

30 минут.
