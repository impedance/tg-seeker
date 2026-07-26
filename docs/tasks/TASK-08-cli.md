# TASK-08: CLI, Export & TOON Format

## Goal

Build the full CLI with all subcommands, 5 output formats (JSON, JSONL, CSV, Markdown, TOON). TOON = Token-Optimized Object Notation: ~55% fewer tokens than JSON.

## Prerequisites

- TASK-01 through TASK-07 completed

## Module Boundary

```
src/
├── cli.ts              # CLI entry — argparse-style, all subcommands
├── export/
│   ├── json.ts         # JSON, JSONL
│   ├── csv.ts          # CSV with headers
│   ├── markdown.ts     # Markdown table
│   ├── toon.ts         # TOON format (key value-add)
│   └── index.ts        # formatChannels(..., fmt, output?)
└── index.ts            # Public API re-exports
```

## CLI Subcommands

```
tg-discover search  <query> [--limit N] [--scope channels|posts]
tg-discover discover <query> [--limit N] [--score] [--save] [--format toon] [--output FILE]
tg-discover channel <id|@username>
tg-discover db init
tg-discover db search <query> [--limit N]
tg-discover db stats
tg-discover db list [--status candidate|selected|ignored] [--limit N]
tg-discover db sync [--selected]
tg-discover export <file> [--format json|jsonl|csv|md|toon] [--output FILE]
tg-discover quota
```

**Output envelope**: always `{ok: boolean, data?: T, error?: string}` on stdout.

## TOON Format Spec

```
--- search: "Python вакансии" | found: 42 | method: searchAll ---

CHANNEL | @python_jobs | Python Jobs | subs: 25.0K ✓ | score: 87 | tier: A
  desc: Лучшие вакансии для Python-разработчиков. Удалёнка, офис.
  match: exact title match ✓ | description partial match ✓
  score: kw=25.0 sub=18.3 act=20.0 eng=12.1 ver=5.0 pen=0.0 → total=87.4
  why: exact title match | subs: 50,000 | last post: 1d ago | ERR: 30.0%
  link: https://t.me/python_jobs
```

## Gherkin Scenarios (Pareto)

```gherkin
Feature: CLI
  Scenario: discover runs full pipeline
    Given discover.db initialized
    When tg-discover discover "тест" --limit 5 --format toon
    Then exit code 0
    And stdout contains "search:" header

  Scenario: quota shows free slots
    When tg-discover quota
    Then stdout is valid JSON with {ok, data, ...}

  Scenario: db init is idempotent
    When tg-discover db init
    And  tg-discover db init
    Then second call does not error

  Scenario: TOON is shorter than JSON
    Given 5 scored channels
    When formatted as TOON and JSON
    Then TOON.length < JSON.length

  Scenario: CSV has header row
    Given 3 channels
    When exported as CSV
    Then line 1 is: id,username,title,subscribers,score,tier
```

## Contracts

### `src/export/toon.ts`

```typescript
import type { Channel, ScoreResult } from '../models/index.js';

export function fmtSubs(n: number | null): string {
  if (n === null) return '?';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export function toonChannel(ch: Channel, sc: ScoreResult | null): string {
  const l: string[] = [];
  const subs = fmtSubs(ch.subscriberCount);
  const verified = ch.isVerified ? ' ✓' : '';
  const last = ch.lastSeenAt ? ch.lastSeenAt.slice(0, 10) : '?';
  const scoreStr = sc ? ` | score: ${sc.total} | tier: ${getTierStr(sc.total)}` : '';

  l.push(`CHANNEL | @${ch.username ?? '—'} | ${ch.title} | subs: ${subs}${verified}${scoreStr}`);
  if (ch.description) l.push(`  desc: ${ch.description.slice(0, 120).replace(/\n/g, ' ')}`);
  if (sc) {
    l.push(`  score: kw=${sc.breakdown.keywordScore} sub=${sc.breakdown.subscriberScore} act=${sc.breakdown.activityScore} eng=${sc.breakdown.engagementScore} ver=${sc.breakdown.verificationScore} pen=${sc.breakdown.penaltyScore} → total=${sc.total}`);
    if (sc.explanation.length > 0) l.push(`  why: ${sc.explanation.slice(0, 5).join(' | ')}`);
  }
  if (ch.username) l.push(`  link: https://t.me/${ch.username}`);
  l.push('');
  return l.join('\n');
}

function getTierStr(total: number): string {
  if (total >= 80) return 'A';
  if (total >= 60) return 'B';
  if (total >= 40) return 'C';
  return 'D';
}

export function toonFormat(
  scored: ReadonlyArray<{ channel: Channel; score: ScoreResult }>,
  query: string, method: string,
): string {
  return [
    `--- search: "${query}" | found: ${scored.length} | method: ${method} ---`,
    '',
    ...scored.map(({ channel, score }) => toonChannel(channel, score)),
  ].join('\n');
}
```

### `src/export/json.ts`

```typescript
import type { Channel, ScoreResult } from '../models/index.js';

export function jsonFormat(
  results: ReadonlyArray<{ channel: Channel; score: ScoreResult }>,
): string {
  return JSON.stringify(results.map(({ channel, score }) => ({
    id: channel.id, username: channel.username, title: channel.title,
    subscriberCount: channel.subscriberCount, isVerified: channel.isVerified,
    score: score.total, tier: score.total >= 80 ? 'A' : score.total >= 60 ? 'B' : score.total >= 40 ? 'C' : 'D',
    explanation: score.explanation,
  })), null, 2);
}

export function jsonlFormat(
  results: ReadonlyArray<{ channel: Channel; score: ScoreResult }>,
): string {
  return results.map(({ channel, score }) => JSON.stringify({
    id: channel.id, username: channel.username, title: channel.title,
    subscriberCount: channel.subscriberCount, score: score.total,
    breakdown: score.breakdown,
  })).join('\n');
}
```

### `src/export/markdown.ts`

```typescript
import type { Channel, ScoreResult } from '../models/index.js';

export function mdFormat(
  results: ReadonlyArray<{ channel: Channel; score: ScoreResult }>, query: string,
): string {
  const rows = [
    `# tg-discover results: "${query}"`,
    '',
    '| # | Channel | Title | Subs | Score | Tier |',
    '|---|---------|-------|------|-------|------|',
  ];
  results.forEach(({ channel, score }, i) => {
    rows.push(`| ${i + 1} | @${channel.username ?? '—'} | ${channel.title.slice(0, 40)} | ${channel.subscriberCount?.toLocaleString() ?? '?'} | ${score.total} | ${getTier(score.total)} |`);
  });
  return rows.join('\n');
}

function getTier(t: number): string {
  return t >= 80 ? 'A' : t >= 60 ? 'B' : t >= 40 ? 'C' : 'D';
}
```

### `src/cli.ts` (структура)

```typescript
#!/usr/bin/env node
import { parseArgs } from 'node:util';
import type { Channel, ScoreResult } from './models/index.js';
// ... imports from all modules

type Output = { ok: true; data: unknown } | { ok: false; error: string };

function ok(data: unknown): Output { return { ok: true, data }; }
function err(msg: string): Output { return { ok: false, error: msg }; }

async function cmdDiscover(query: string, limit: number, fmt: string): Promise<Output> {
  // 1. searchAll → 2. enrichBatch → 3. scoreChannels → 4. save to DB → 5. format → 6. output
}

// ... other commands

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { command: { type: 'string' }, query: { type: 'string' }, limit: { type: 'string' }, format: { type: 'string', default: 'json' }, output: { type: 'string' }, toon: { type: 'boolean', default: false } }, allowPositionals: true });
  // route to command
  const result: Output = /* dispatch */;
  console.log(JSON.stringify(result));
}

main().catch(e => { console.error(JSON.stringify({ ok: false, error: String(e) })); process.exit(1); });
```

## Implementation Steps

### Step 1: Create `src/export/` with all formatters
### Step 2: Create `src/cli.ts` wiring all subcommands
### Step 3: Test

```bash
npm run build
node dist/cli.js discover "test" --limit 5 --format toon
node dist/cli.js quota
node dist/cli.js db init
```

### Step 4: Write TOON compactness test

```typescript
import { expect, it } from 'vitest';
import { toonFormat } from '../../src/export/toon.js';
import { jsonFormat } from '../../src/export/json.js';

it('TOON is more compact than JSON', () => {
  const channels = [/* 5 mock channels with scores */];
  const toon = toonFormat(channels, 'test', 'searchAll');
  const json = jsonFormat(channels);
  expect(toon.length).toBeLessThan(json.length);
});
```

## Acceptance Criteria

- [ ] `tg-discover discover "test" --toon` выводит TOON-формат на stdout
- [ ] `tg-discover quota` возвращает `{ok, data: {remains, ...}}`
- [ ] `tg-discover db init` идемпотентен
- [ ] TOON компактнее JSON для одинаковых данных (~55% токенов)
- [ ] CSV содержит заголовок с колонками
- [ ] Markdown таблица валидна (рендерится браузером)
- [ ] CLI всегда выводит `{ok, data}` или `{ok: false, error}` — никогда traceback
- [ ] `npm test` — export format tests pass

## Estimated Time

45 minutes.
