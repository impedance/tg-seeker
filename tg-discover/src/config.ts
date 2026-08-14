import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface TgCredentials {
  readonly apiId: number;
  readonly apiHash: string;
  readonly phone: string;
}

/**
 * Candidate locations for the repo `.env`, independent of the process CWD so
 * the CLI works whether invoked from `tg-discover/` (Makefile) or from the repo
 * root (skill/workflow examples run `node tg-discover/dist/cli.js ...`).
 */
function envCandidates(): string[] {
  const here = dirname(fileURLToPath(import.meta.url));
  return [
    join(here, '..', '..', '.env'), // dist/ or src/ → repo root
    join(process.cwd(), '..', '.env'), // legacy: run from tg-discover/
    join(process.cwd(), '.env'), // run from repo root directly
  ];
}

function parseEnvFile(file: string): { apiId: number; apiHash: string; phone: string } {
  let apiId = 0;
  let apiHash = '';
  let phone = '';
  const raw = readFileSync(file, 'utf-8');
  for (const line of raw.split('\n')) {
    const m = /^(\w+)=(.*)$/.exec(line.trim());
    if (!m) continue;
    const k = m[1];
    const v = m[2] ?? '';
    if (k === 'TG_API_ID' && !apiId) apiId = parseInt(v, 10);
    else if (k === 'TG_API_HASH' && !apiHash) apiHash = v;
    else if (k === 'TG_PHONE' && !phone) phone = v;
  }
  return { apiId, apiHash, phone };
}

/**
 * Load TG credentials: process env first, then the repo `.env` (looked up by
 * file location and common CWDs). Used by the server for TDLib and by the CLI
 * fallback to `tg chat search`.
 */
export function loadTgEnv(): TgCredentials {
  let apiId = parseInt(process.env['TG_API_ID'] ?? '0', 10);
  let apiHash = process.env['TG_API_HASH'] ?? '';
  let phone = process.env['TG_PHONE'] ?? '';

  if (!apiId || !apiHash || !phone) {
    for (const file of envCandidates()) {
      if (!existsSync(file)) continue;
      try {
        const parsed = parseEnvFile(file);
        if (!apiId) apiId = parsed.apiId;
        if (!apiHash) apiHash = parsed.apiHash;
        if (!phone) phone = parsed.phone;
      } catch {
        /* unreadable .env — try next candidate */
      }
      if (apiId && apiHash && phone) break;
    }
  }

  return { apiId: apiId || 0, apiHash, phone };
}
