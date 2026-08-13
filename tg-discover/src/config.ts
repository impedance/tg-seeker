import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface TgCredentials {
  readonly apiId: number;
  readonly apiHash: string;
  readonly phone: string;
}

/**
 * Load TG credentials: process env first, then ../.env (repo root).
 * Used by the server for TDLib and by the CLI fallback to `tg chat search`.
 */
export function loadTgEnv(): TgCredentials {
  let apiId = parseInt(process.env['TG_API_ID'] ?? '0', 10);
  let apiHash = process.env['TG_API_HASH'] ?? '';
  let phone = process.env['TG_PHONE'] ?? '';

  if (!apiId || !apiHash || !phone) {
    try {
      const raw = readFileSync(join(process.cwd(), '..', '.env'), 'utf-8');
      for (const line of raw.split('\n')) {
        const m = /^(\w+)=(.*)$/.exec(line);
        if (!m) continue;
        const k = m[1];
        const v = m[2] ?? '';
        if (k === 'TG_API_ID' && !apiId) apiId = parseInt(v, 10);
        if (k === 'TG_API_HASH' && !apiHash) apiHash = v;
        if (k === 'TG_PHONE' && !phone) phone = v;
      }
    } catch {
      /* no .env */
    }
  }

  return { apiId: apiId || 0, apiHash, phone };
}
