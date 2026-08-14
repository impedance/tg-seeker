/**
 * Raw TDLib wire shapes shared by the server (src/server.ts) and the HTTP
 * client (src/client/tdlib-client.ts). One source of truth for the API
 * boundary so the two sides can't drift.
 *
 * Identity rules:
 *  - `channel.id` === Telegram `chat_id` (both are the TDLib chat id).
 *  - A message is uniquely identified by `(chat_id, message_id)`.
 *  - `discover.db.channels.id` maps 1:1 to `telegram_data.db.messages.chat_id`.
 */

export interface RawChat {
  id: number;
  username?: string;
  title: string;
  description?: string;
  member_count?: number;
  linked_chat_id?: number;
  is_verified?: boolean;
  creation_date?: number;
  photo?: { small?: { remote?: { id: string } } };
}

export interface RawMessageContent {
  text?: { text: string };
  caption?: { text: string };
}

export interface RawMessage {
  id: number;
  chat_id: number;
  date: number;
  content?: RawMessageContent;
  views?: number;
  forwards?: number;
  reply_count?: number;
}

export interface RawMessages {
  messages?: RawMessage[];
}

export interface RawSearchChats {
  chat_ids?: number[];
  total_count?: number;
}

export interface RawSearchPosts {
  messages?: RawMessage[];
  total_count?: number;
  next_offset?: string;
  remains?: number;
  total_daily?: number;
  wait_till?: number;
  stars_amount?: number;
  query_is_free?: boolean;
}

export interface RawSearchChatMessages extends RawSearchPosts {
  chat_id?: number;
}

export interface RawSimilarChats {
  chat_ids: number[];
}

export function isRawMessage(value: unknown): value is RawMessage {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  return (
    Number.isInteger(row['id']) && Number.isInteger(row['chat_id']) && Number.isFinite(row['date'])
  );
}

export function isRawSearchPosts(value: unknown): value is RawSearchPosts {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  return (
    (row['messages'] === undefined ||
      (Array.isArray(row['messages']) && row['messages'].every(isRawMessage))) &&
    (row['total_count'] === undefined || Number.isInteger(row['total_count'])) &&
    (row['query_is_free'] === undefined || typeof row['query_is_free'] === 'boolean') &&
    (row['stars_amount'] === undefined || Number.isFinite(row['stars_amount']))
  );
}

export function isRawSearchChats(value: unknown): value is RawSearchChats {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  return (
    (row['chat_ids'] === undefined ||
      (Array.isArray(row['chat_ids']) && row['chat_ids'].every((id) => Number.isInteger(id)))) &&
    (row['total_count'] === undefined || Number.isInteger(row['total_count']))
  );
}
