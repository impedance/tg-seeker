# TASK-07: CLI Interface

## Goal

Build a typed CLI using `clipanion` that exposes all discovery commands with consistent flags, help text, error messages, and output formats.

## Prerequisites

- TASK-03 (TdlibClient)
- TASK-04 (search commands)
- TASK-05 (enrichment)
- TASK-06 (cross-promotion)

## Gherkin Scenarios

```gherkin
Feature: CLI Interface
  As a user or agent
  I want to run discovery commands from the terminal
  So that I can search Telegram without writing code

  Scenario: Help text for every command
    When I run "tg-discover --help"
    Then it prints usage information with all subcommands listed
    And each subcommand description is non-empty

  Scenario: search-public-chats with required query
    When I run "tg-discover search-public-chats --query 'IT вакансии'"
    Then the command executes successfully
    And outputs results in JSON format by default

  Scenario: search-public-chats without query shows error
    When I run "tg-discover search-public-chats"
    Then the CLI exits with code 1
    And stderr contains "Missing required option --query"

  Scenario: Output in TOON format
    When I run "tg-discover search-public-chats --query 'test' --toon"
    Then the output is in TOON format (LLM-optimized)
    And the envelope has {ok: true, data: ...}

  Scenario: Output in table format for humans
    When I run "tg-discover search-public-chats --query 'test' --human"
    Then the output is an ASCII table with columns: rank, title, members, username

  Scenario: Output in JSONL format
    When I run "tg-discover search-public-chats --query 'test' --jsonl"
    Then each result is on its own line
    And each line is a valid JSON object

  Scenario: --fields flag filters output
    When I run "tg-discover search-public-chats --query 'test' --fields 'id,title,memberCount'"
    Then only the specified fields appear in the output
    And no other fields are present

  Scenario: --limit flag respected
    When I run "tg-discover search-public-chats --query 'test' --limit 10"
    Then the result contains at most 10 channels

  Scenario: discover-from command
    When I run "tg-discover discover-from @careerspace --limit 50"
    Then the output contains mentionsFound, forwardsFound, and suggestedFound arrays
    And sourceChannel info is present

  Scenario: graph command
    When I run "tg-discover graph --seeds @careerspace,@myresume_ru --depth 2"
    Then the output contains nodes, edges, and stats
    And stats includes nodeCount, edgeCount, clusterCount, spamClusters

  Scenario: enrich command
    When I run "tg-discover enrich --input results.json"
    Then the input file is read (JSON array of channels)
    And enriched channels are output with scores and ranks
    And output includes scoreBreakdown for each channel

  Scenario: pipeline command (full 5-phase)
    When I run "tg-discover pipeline --queries 'IT вакансии,работа разработчик' --keywords 'вакансии,IT,разработчик'"
    Then all five phases execute in order
    And intermediate results are saved to checkpoints
    And final output is ranked_channels.jsonl

  Scenario: --aggressive flag switches to aggressive config
    When I run "tg-discover pipeline --queries 'test' --aggressive"
    Then the pipeline uses AGGRESSIVE_CONFIG (maxChannelsPerQuery=200, graphDepth=2)

  Scenario: --api-url flag sets TDLib server
    When I run "tg-discover --api-url http://localhost:9999 search-public-chats --query 'test'"
    Then the client connects to localhost:9999 instead of default 8081

  Scenario: Connection error shows friendly message
    When the TDLib server is unreachable
    Then the CLI prints: "Error: Cannot connect to telegram-rest-api at http://localhost:8081"
    And exits with code 2
```

## Contracts: Output Format Types

### File: `src/output/formats.ts`

```typescript
/**
 * Output format for CLI results.
 */
export type OutputFormat = 'json' | 'toon' | 'human' | 'jsonl' | 'table';

export const OUTPUT_FORMAT = {
  JSON: 'json',
  TOON: 'toon',
  HUMAN: 'human',
  JSONL: 'jsonl',
  TABLE: 'table',
} as const satisfies Record<string, OutputFormat>;

export function isOutputFormat(value: string): value is OutputFormat {
  return Object.values(OUTPUT_FORMAT).includes(value as OutputFormat);
}

/**
 * Standard CLI response envelope.
 * Matches the `tg` CLI convention for agent compatibility.
 */
export interface CliEnvelope<T> {
  ok: true;
  data: T;
}

export interface CliErrorEnvelope {
  ok: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export type CliResponse<T> = CliEnvelope<T> | CliErrorEnvelope;

/**
 * Build a success response.
 */
export function ok<T>(data: T): CliEnvelope<T> {
  return { ok: true, data };
}

/**
 * Build an error response.
 */
export function err(code: string, message: string, details?: unknown): CliErrorEnvelope {
  return {
    ok: false,
    error: { code, message, ...(details !== undefined ? { details } : {}) },
  };
}

/**
 * Field selector: picks given fields from an object.
 * Used by --fields flag.
 */
export function pickFields<T extends Record<string, unknown>>(
  obj: T,
  fields: readonly string[],
): Partial<T> {
  const result: Record<string, unknown> = {};
  for (const field of fields) {
    if (field in obj) {
      result[field] = (obj as Record<string, unknown>)[field];
    }
  }
  return result as Partial<T>;
}
```

## Contracts: Output Formatters

### File: `src/output/json.ts`

```typescript
import type { CliResponse } from './formats.js';

/**
 * Format response as pretty-printed JSON.
 */
export function formatJson<T>(response: CliResponse<T>): string {
  return JSON.stringify(response, null, 2);
}
```

### File: `src/output/toon.ts`

```typescript
import type { CliResponse } from './formats.js';

/**
 * Format response as TOON (Token-Efficient Object Notation).
 * LLM-optimized: no JSON quotes on keys, compact arrays, truncated long strings.
 */
export function formatToon<T>(response: CliResponse<T>): string {
  // Simplified TOON: YAML-like key:value with minimal syntax
  if (!response.ok) {
    return `ok: false\nerror: ${response.error.code} "${response.error.message}"`;
  }
  return formatToonValue('data', response.data, 0);
}

function formatToonValue(key: string, value: unknown, depth: number): string {
  const indent = '  '.repeat(depth);

  if (value === null || value === undefined) {
    return `${indent}${key}: null`;
  }

  if (typeof value === 'string') {
    const truncated = value.length > 200 ? value.slice(0, 200) + '...' : value;
    return `${indent}${key}: "${truncated}"`;
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return `${indent}${key}: ${String(value)}`;
  }

  if (Array.isArray(value)) {
    const items = value as unknown[];
    const count = items.length;
    // Show first 3 items, show count
    const preview = items
      .slice(0, 3)
      .map((item) => {
        if (typeof item === 'object' && item !== null) {
          const flat = Object.entries(item as Record<string, unknown>)
            .slice(0, 3)
            .map(([k, v]) => `${k}:${JSON.stringify(v)}`)
            .join(' ');
          return `{${flat}}`;
        }
        return JSON.stringify(item);
      })
      .join(', ');
    return `${indent}${key}[${count}]${preview ? ` {${preview}${count > 3 ? '...' : ''}}` : ''}`;
  }

  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).slice(0, 10);
    const lines = entries.map(([k, v]) => {
      if (typeof v === 'object') {
        return `${indent}  ${key}.${k}: ${JSON.stringify(v).slice(0, 100)}`;
      }
      return `${indent}  ${key}.${k}: ${JSON.stringify(v)}`;
    });
    return `${indent}${key}:\n${lines.join('\n')}`;
  }

  return `${indent}${key}: ${String(value)}`;
}
```

### File: `src/output/table.ts`

```typescript
import type { RankedChannel } from '../models/pipeline.js';

/**
 * Format ranked channels as an ASCII table for human readability.
 */
export function formatChannelTable(channels: readonly RankedChannel[]): string {
  if (channels.length === 0) return 'No channels found.';

  const headers = ['Rank', 'Title', 'Members', 'Score', 'Username'];
  const rows = channels.map((rc) => [
    String(rc.rank),
    rc.channel.title.slice(0, 40),
    formatNumber(rc.channel.memberCount ?? 0),
    rc.score.toFixed(1),
    rc.channel.username ?? '-',
  ]);

  return drawTable(headers, rows);
}

function formatNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function drawTable(headers: string[], rows: string[][]): string {
  const colWidths = headers.map((h, i) =>
    Math.max(h.length, ...rows.map((r) => (r[i] ?? '').length)),
  );

  const separator = colWidths.map((w) => '-'.repeat(w)).join('-+-');
  const padRow = (row: string[]) =>
    row.map((cell, i) => cell.padEnd(colWidths[i]!)).join(' | ');

  return [padRow(headers), separator, ...rows.map(padRow)].join('\n');
}
```

## Contracts: CLI Entry Point

### File: `src/cli.ts`

```typescript
#!/usr/bin/env node
import { Cli, Command, Option } from 'clipanion';
import type { OutputFormat } from './output/formats.js';
import { formatJson } from './output/json.js';
import { formatToon } from './output/toon.js';
import { formatChannelTable } from './output/table.js';
import { ok, err, pickFields } from './output/formats.js';
import type { CliResponse } from './output/formats.js';
import { TdlibClient } from './client/index.js';
import { searchPublicChats, searchPublicPosts } from './commands/search.js';
import { enrichBatch } from './commands/enrich.js';
import { discoverFrom, buildGraph } from './commands/cross-promo.js';
import { CONSERVATIVE_CONFIG, AGGRESSIVE_CONFIG } from './models/pipeline.js';
import { isSearchFilter } from './models/search.js';
import type { PipelineConfig } from './models/pipeline.js';
import type { GraphConfig } from './models/graph.js';

// ─── Base Command ───────────────────────────────────────────

abstract class BaseCommand extends Command {
  apiUrl = Option.String('--api-url', 'http://localhost:8081', {
    description: 'telegram-rest-api base URL',
  });

  format = Option.String('--format', 'json', {
    description: 'Output format: json, toon, human, jsonl, table',
  });

  fields = Option.String('--fields', {
    description: 'Comma-separated field names to include in output',
    required: false,
  });

  protected getOutputFormat(): OutputFormat {
    if (this.format === 'human' || this.format === 'table') return 'table';
    if (this.format === 'toon') return 'toon';
    if (this.format === 'jsonl') return 'jsonl';
    return 'json';
  }

  protected print<T>(response: CliResponse<T>): void {
    const fmt = this.getOutputFormat();
    const selectedFields = this.fields?.split(',').map((s) => s.trim()).filter(Boolean);

    let output: string;

    if (fmt === 'json') {
      output = formatJson(response);
    } else if (fmt === 'toon') {
      output = formatToon(response);
    } else if (fmt === 'table' && response.ok && Array.isArray(response.data)) {
      // Table only works for arrays
      output = formatChannelTable(response.data as never);
    } else {
      output = formatJson(response); // fallback
    }

    // Apply field selection if requested
    if (selectedFields && selectedFields.length > 0 && response.ok) {
      const filtered = pickFields(response.data as Record<string, unknown>, selectedFields);
      output = formatJson(ok(filtered));
    }

    console.log(output);
  }

  protected createClient(): TdlibClient {
    return new TdlibClient({ baseUrl: this.apiUrl });
  }
}

// ─── Search Public Chats ────────────────────────────────────

class SearchPublicChatsCommand extends BaseCommand {
  static override paths = [['search-public-chats']];
  static override usage = 'Search for public Telegram channels by name';

  query = Option.String('--query', { required: true, description: 'Search query' });
  limit = Option.String('--limit', '50', { description: 'Max results' });

  async execute(): Promise<number> {
    try {
      const client = this.createClient();
      const result = await searchPublicChats(client, this.query, Number(this.limit));
      this.print(ok(result));
      return 0;
    } catch (error) {
      this.print(err('SEARCH_FAILED', error instanceof Error ? error.message : String(error)));
      return 1;
    }
  }
}

// ─── Search Public Posts ────────────────────────────────────

class SearchPublicPostsCommand extends BaseCommand {
  static override paths = [['search-public-posts']];
  static override usage = 'Search public channel posts (free)';

  query = Option.String('--query', { required: true, description: 'Search query' });
  limit = Option.String('--limit', '50', { description: 'Max results (max 100)' });
  offset = Option.String('--offset', '', { description: 'Pagination offset' });

  async execute(): Promise<number> {
    try {
      const client = this.createClient();
      const result = await searchPublicPosts(client, this.query, Number(this.limit), this.offset);
      this.print(ok(result));
      return 0;
    } catch (error) {
      this.print(err('SEARCH_FAILED', error instanceof Error ? error.message : String(error)));
      return 1;
    }
  }
}

// ─── Discover From ──────────────────────────────────────────

class DiscoverFromCommand extends BaseCommand {
  static override paths = [['discover-from']];
  static override usage = 'Extract cross-promoted channels from a seed channel';

  channel = Option.String('--channel', { required: true, description: '@username or channel ID' });
  limit = Option.String('--limit', '100', { description: 'Posts to scan' });

  async execute(): Promise<number> {
    try {
      const client = this.createClient();
      const channel = await client.resolveChannel(this.channel);
      if (!channel) {
        this.print(err('CHANNEL_NOT_FOUND', `Channel not found: ${this.channel}`));
        return 1;
      }
      const result = await discoverFrom(client, channel, Number(this.limit));
      this.print(ok(result));
      return 0;
    } catch (error) {
      this.print(err('DISCOVER_FAILED', error instanceof Error ? error.message : String(error)));
      return 1;
    }
  }
}

// ─── Graph ──────────────────────────────────────────────────

class GraphCommand extends BaseCommand {
  static override paths = [['graph']];
  static override usage = 'Build cross-promotion graph from seed channels';

  seeds = Option.String('--seeds', { required: true, description: 'Comma-separated @usernames or IDs' });
  depth = Option.String('--depth', '2', { description: 'Max graph depth' });
  maxNodes = Option.String('--max-nodes', '500', { description: 'Max graph nodes' });

  async execute(): Promise<number> {
    try {
      const client = this.createClient();
      const config: GraphConfig = {
        seeds: this.seeds.split(',').map((s) => s.trim()),
        maxDepth: Number(this.depth),
        maxNodes: Number(this.maxNodes),
        maxDiscoveredPerChannel: 50,
        spamDensityThreshold: 0.8,
        spamMemberThreshold: 1000,
      };
      const graph = await buildGraph(client, config);
      this.print(ok(graph));
      return 0;
    } catch (error) {
      this.print(err('GRAPH_FAILED', error instanceof Error ? error.message : String(error)));
      return 1;
    }
  }
}

// ─── Enrich ─────────────────────────────────────────────────

class EnrichCommand extends BaseCommand {
  static override paths = [['enrich']];
  static override usage = 'Enrich channels with full info and scores';

  input = Option.String('--input', { required: true, description: 'Path to JSON file with channels array' });
  keywords = Option.String('--keywords', '', { description: 'Comma-separated target keywords' });
  aggressive = Option.Boolean('--aggressive', false, { description: 'Use aggressive rate limits' });

  async execute(): Promise<number> {
    try {
      const client = this.createClient();
      const config: PipelineConfig = this.aggressive ? AGGRESSIVE_CONFIG : CONSERVATIVE_CONFIG;

      // Read input file
      const { readFileSync } = await import('node:fs');
      const raw = readFileSync(this.input, 'utf-8');
      const channels = JSON.parse(raw) as Channel[]; // Channel from models
      const keywords = this.keywords
        ? this.keywords.split(',').map((k) => k.trim())
        : ['вакансии', 'IT', 'работа', 'разработчик', 'удаленно'];

      const ranked = await enrichBatch(client, channels, config, keywords, 'manual');
      this.print(ok(ranked));
      return 0;
    } catch (error) {
      this.print(err('ENRICH_FAILED', error instanceof Error ? error.message : String(error)));
      return 1;
    }
  }
}

// ─── Main CLI ───────────────────────────────────────────────

const cli = new Cli({
  binaryLabel: 'tg-discover',
  binaryName: 'tg-discover',
  binaryVersion: '0.1.0',
});

cli.register(SearchPublicChatsCommand);
cli.register(SearchPublicPostsCommand);
cli.register(DiscoverFromCommand);
cli.register(GraphCommand);
cli.register(EnrichCommand);

cli.runExit(process.argv.slice(2));
```

## Implementation Steps

### Step 1: Install clipanion

```bash
npm install clipanion
```

### Step 2: Create output formatters

- `src/output/formats.ts`
- `src/output/json.ts`
- `src/output/toon.ts`
- `src/output/table.ts`

### Step 3: Create CLI entry point

Create `src/cli.ts` from the Contracts above.

### Step 4: Update package.json bin

```jsonc
{
  "bin": {
    "tg-discover": "dist/cli.js"
  }
}
```

### Step 5: Build and test

```bash
npm run build
node dist/cli.js --help
```

### Step 6: Verify output formats

```bash
# JSON (default)
node dist/cli.js search-public-chats --query "IT вакансии" --api-url http://localhost:8081

# TOON
node dist/cli.js search-public-chats --query "IT вакансии" --format toon

# Table (human)
node dist/cli.js search-public-chats --query "IT вакансии" --format human
```

## Acceptance Criteria

- [ ] `tg-discover --help` prints usage with all 5 subcommands
- [ ] Every subcommand has `--help` with parameter descriptions
- [ ] Missing required options exit with code 1 and an error message
- [ ] `--format toon` produces TOON output matching the `tg` CLI convention
- [ ] `--format table` produces a readable ASCII table for channel lists
- [ ] `--fields id,title` correctly filters output fields
- [ ] `--api-url` flag correctly changes the TDLib server address
- [ ] Connection errors exit with code 2 and a readable message
- [ ] `npm run build` produces executable `dist/cli.js`
- [ ] CLI does not crash on SIGINT (Ctrl+C)

## Common Mistakes

- ❌ Do NOT use `console.error` for error output — use `this.print(err(...))`
- ❌ Do NOT hardcode `localhost:8081` — respect `--api-url`
- ❌ Do NOT forget the `#!/usr/bin/env node` shebang in cli.ts
- ❌ Do NOT use dynamic `import()` for models — they're always needed
- ❌ Do NOT swallow errors silently — always print an error envelope

## Estimated Time

1 hour for a junior agent.
