/**
 * Agent-facing output contract. An agent reads only `CliResult` plus the
 * `Toon*` shapes below — never free-form text. JSON/JSONL/TOON renderers
 * in `src/export/` produce exactly these shapes.
 */

export interface ToonChannel {
  readonly username: string | null;
  readonly title: string;
  readonly subscribers: number | null;
  readonly verified: boolean;
  readonly score: number | null;
  readonly tier: string | null;
  readonly description: string | null;
}

export interface ToonMessage {
  readonly messageId: number;
  readonly chatId: number;
  readonly date: string;
  readonly text: string;
  readonly views: number;
}

export interface CliResult {
  readonly ok: boolean;
  readonly command?: string;
  readonly error?: string;
  readonly data?: unknown;
}
