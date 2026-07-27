export interface Message {
  readonly chatId: number;
  readonly messageId: number;
  readonly text: string | null;
  readonly publishedAt: string | null;
  readonly views: number;
  readonly forwards: number;
  readonly repliesCount: number;
  readonly reactions: ReactionCount[];
  readonly postUrl: string | null;
}

export interface ReactionCount {
  readonly emoji: string;
  readonly count: number;
}

export function buildPostUrl(username: string | null, messageId: number): string | null {
  if (!username) return null;
  return `https://t.me/${username}/${String(messageId)}`;
}

export function extractMentions(text: string): readonly string[] {
  const re = /@([a-zA-Z0-9_]{5,})/g;
  const mentions: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const mention = m[1];
    if (mention) mentions.push(mention);
  }
  return [...new Set(mentions)];
}
