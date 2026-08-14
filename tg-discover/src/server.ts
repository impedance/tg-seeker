#!/usr/bin/env node
import http from 'node:http';
import { writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { configure, createClient } from 'tdl';
import { getTdjson } from 'prebuilt-tdlib';
import type {
  RawChat,
  RawMessages,
  RawSearchChats,
  RawSearchPosts,
  RawSearchChatMessages,
  RawSimilarChats,
} from './models/tdlib.js';
import { isRawSearchPosts } from './models/tdlib.js';
import { loadTgEnv } from './config.js';

configure({ tdjson: getTdjson() });

const PORT_FILE = '/tmp/tg-discover.port';
const DEFAULT_PORT = 8081;
const MAX_BIND_ATTEMPTS = 5;

const { apiId: API_ID, apiHash: API_HASH, phone: PHONE } = loadTgEnv();

if (!API_ID || !API_HASH) {
  console.error('[server] FATAL: TG_API_ID and TG_API_HASH required.');
  process.exit(1);
}

const SESSION_DIR = join(homedir(), '.tdlib-session');

const tdlibClient = createClient({
  apiId: API_ID,
  apiHash: API_HASH,
  databaseDirectory: SESSION_DIR,
  filesDirectory: join(SESSION_DIR, 'files'),
  useTestDc: false,
});

let ready = false;
const pending: (() => void)[] = [];

function onReady(fn: () => void): void {
  if (ready) {
    fn();
  } else {
    pending.push(fn);
  }
}

function fireReady(): void {
  ready = true;
  console.error('[tdlib] ready');
  for (const fn of pending) fn();
  pending.length = 0;
}

tdlibClient.on('error', (err: unknown) => {
  console.error('[tdlib] error:', err);
});

tdlibClient.on('update', (update: Record<string, unknown>) => {
  if (update['_'] === 'updateAuthorizationState') {
    const state = update['authorization_state'] as Record<string, string> | undefined;
    if (state?.['_'] === 'authorizationStateReady') {
      fireReady();
    }
  }
});

function invoke<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    onReady(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (tdlibClient.invoke as (req: any) => Promise<any>)({ _: method, ...params }).then((r) => {
        resolve(r as T);
      }, reject);
    });
  });
}

function jsonResp(res: http.ServerResponse, code: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.writeHead(code, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk: Buffer) => {
      raw += chunk.toString();
    });
    req.on('end', () => {
      try {
        resolve(raw ? (JSON.parse(raw) as Record<string, unknown>) : {});
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
  });
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function createAppServer(): http.Server {
  return http.createServer((req, res) => {
    void handleRequest(req, res);
  });
}

async function handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const url = req.url ?? '/';
  const method = url.replace('/api/', '');

  try {
    const body = await readBody(req);

    switch (method) {
      case 'searchPublicChats': {
        const query = str(body['query']);
        const limit = Math.min(Number(body['limit'] ?? 50), 200);
        const result = await invoke<RawSearchChats>('searchPublicChats', { query, limit });
        jsonResp(res, 200, {
          chat_ids: result.chat_ids ?? [],
          total_count: result.total_count ?? result.chat_ids?.length ?? 0,
        });
        break;
      }

      case 'searchPublicPosts': {
        const query = str(body['query']);
        const limit = Math.min(Number(body['limit'] ?? 100), 200);
        const offset = str(body['offset']);
        const result = await invoke<RawSearchPosts>('searchPublicPosts', {
          query,
          limit,
          offset,
        });
        if (!isRawSearchPosts(result)) {
          jsonResp(res, 502, { error: 'INVALID_WIRE_RESPONSE', method });
          break;
        }
        const all = result.messages ?? [];
        jsonResp(res, 200, {
          messages: all.map((m) => ({
            id: m.id,
            chat_id: m.chat_id,
            date: m.date,
            content: m.content ?? null,
            views: m.views ?? 0,
            forwards: m.forwards ?? 0,
            reply_count: m.reply_count ?? 0,
          })),
          total_count: result.total_count ?? 0,
          next_offset: result.next_offset ?? null,
          remains: result.remains ?? 0,
          total_daily: result.total_daily ?? 0,
          wait_till: result.wait_till ?? null,
          stars_amount: result.stars_amount ?? 0,
          query_is_free: result.query_is_free ?? false,
        });
        break;
      }

      case 'searchChatMessages': {
        const query = str(body['query']);
        const chatId = Number(body['chat_id'] ?? 0);
        const limit = Math.min(Number(body['limit'] ?? 20), 200);
        if (!Number.isInteger(chatId) || chatId === 0) {
          jsonResp(res, 400, { error: 'missing chat_id' });
          return;
        }
        const result = await invoke<RawSearchChatMessages>('searchChatMessages', {
          chat_id: chatId,
          query,
          limit,
          from_message_id: Number(body['from_message_id'] ?? 0),
          offset: Number(body['offset'] ?? 0),
          filter: body['filter'] ?? null,
        });
        if (
          !isRawSearchPosts(result) ||
          (result.messages ?? []).some((m) => m.chat_id !== chatId)
        ) {
          jsonResp(res, 502, { error: 'INVALID_WIRE_RESPONSE', method });
          break;
        }
        jsonResp(res, 200, {
          messages: result.messages ?? [],
          total_count: result.total_count ?? result.messages?.length ?? 0,
          next_offset: result.next_offset ?? null,
          remains: result.remains ?? 0,
          total_daily: result.total_daily ?? 0,
          wait_till: result.wait_till ?? null,
          stars_amount: result.stars_amount ?? 0,
          query_is_free: result.query_is_free ?? true,
        });
        break;
      }

      case 'getChat': {
        const chatId = Number(body['chat_id'] ?? 0);
        if (!chatId) {
          jsonResp(res, 400, { error: 'missing chat_id' });
          return;
        }
        const result = await invoke<RawChat>('getChat', { chat_id: chatId });
        jsonResp(res, 200, {
          id: result.id,
          username: result.username ?? null,
          title: result.title,
          description: result.description ?? '',
          member_count: result.member_count ?? 0,
          linked_chat_id: result.linked_chat_id ?? null,
          is_verified: result.is_verified ?? false,
          creation_date: result.creation_date ?? null,
          photo: result.photo ?? null,
        });
        break;
      }

      case 'getChatHistory': {
        const chatId = Number(body['chat_id'] ?? 0);
        const fromMsgId = Number(body['from_message_id'] ?? 0);
        const limit = Math.min(Number(body['limit'] ?? 10), 100);
        if (!chatId) {
          jsonResp(res, 400, { error: 'missing chat_id' });
          return;
        }
        const result = await invoke<RawMessages>('getChatHistory', {
          chat_id: chatId,
          from_message_id: fromMsgId,
          limit,
          offset: 0,
        });
        jsonResp(res, 200, {
          messages: (result.messages ?? []).map((m) => ({
            id: m.id,
            chat_id: m.chat_id,
            date: m.date,
            content: m.content ?? null,
            views: m.views ?? 0,
            forwards: m.forwards ?? 0,
            reply_count: m.reply_count ?? 0,
          })),
        });
        break;
      }

      case 'getChatSimilarChats': {
        const chatId = Number(body['chat_id'] ?? 0);
        if (!chatId) {
          jsonResp(res, 400, { error: 'missing chat_id' });
          return;
        }
        const result = await invoke<RawSimilarChats>('getChatSimilarChats', {
          chat_id: chatId,
        });
        jsonResp(res, 200, { chat_ids: result.chat_ids });
        break;
      }

      case 'health':
        jsonResp(res, 200, {
          status: ready ? 'ready' : 'initializing',
          uptime: process.uptime(),
        });
        break;

      default:
        jsonResp(res, 404, { error: `unknown method: ${method}` });
    }
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`[server] ${method} error:`, msg);
    jsonResp(res, 500, { error: msg });
  }
}

function attemptListen(port: number, attempt: number): void {
  const srv = createAppServer();
  srv.once('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE' && attempt < MAX_BIND_ATTEMPTS - 1) {
      console.error(`[server] port ${String(port)} busy, trying ${String(port + 1)}`);
      attemptListen(port + 1, attempt + 1);
      return;
    }
    console.error(`[server] FATAL: cannot bind port: ${err.message}`);
    process.exit(1);
  });
  srv.listen(port, () => {
    const bound = port;
    try {
      writeFileSync(PORT_FILE, String(bound), 'utf-8');
    } catch {
      /* /tmp unwritable — CLI will fall back to candidate bases */
    }
    console.error(`[server] tg-discover TDLib REST API on http://localhost:${String(bound)}`);
    console.error(
      `[server] Methods: searchPublicChats, searchPublicPosts, getChat, getChatHistory, getChatSimilarChats, health`,
    );
    console.error(
      `[server] Auth: session=${SESSION_DIR}${process.env['TG_AUTH_CODE'] ? ' | code from TG_AUTH_CODE' : ''}${process.env['TG_INTERACTIVE'] === '1' ? ' | interactive stdin' : ''}`,
    );
  });
}

const startPort =
  parseInt(process.env['TELEGRAM_API_PORT'] ?? String(DEFAULT_PORT), 10) || DEFAULT_PORT;
attemptListen(startPort, 0);

// Non-interactive by default: use an existing session, else TG_AUTH_CODE.
// Only with TG_INTERACTIVE=1 (make tg-discover-login) read the code from stdin.
const interactive = process.env['TG_INTERACTIVE'] === '1';
const envCode = process.env['TG_AUTH_CODE'] ?? '';

tdlibClient
  .login(() => ({
    type: 'user' as const,
    getPhoneNumber: (): Promise<string> => Promise.resolve(PHONE),
    getAuthCode: (retry?: boolean): Promise<string> =>
      new Promise((resolve, reject) => {
        if (envCode) {
          resolve(envCode);
          return;
        }
        if (interactive) {
          process.stdout.write(
            retry ? '\nWrong code. Enter code: ' : '\nEnter Telegram auth code: ',
          );
          process.stdin.once('data', (d) => {
            resolve(d.toString().trim());
          });
          return;
        }
        reject(
          new Error(
            'No session and no TG_AUTH_CODE. Run `make tg-discover-login` once, or pass the code via TG_AUTH_CODE.',
          ),
        );
      }),
  }))
  .catch((err: unknown) => {
    console.error('[tdlib] login failed:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
