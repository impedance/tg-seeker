/**
 * Named research/harvest profiles. A profile is an optional per-invocation
 * config (selected with `--profile NAME`), not a global wrapper filter: the
 * raw harvest cache is always preserved, and the profile only filters what is
 * reported/output. Matching a channel against the denylist is a substring
 * check over the chat title (case-insensitive).
 */
export interface ResearchProfile {
  readonly name: string;
  readonly description: string;
  readonly denylist: {
    readonly channels: readonly string[];
  };
}

const PROFILES: Record<string, ResearchProfile> = {
  'vacancies-noise': {
    name: 'vacancies-noise',
    description:
      'Отфильтровывает каналы-агрегаторы вакансий, бирж труда и рекрутинговые каналы — шум для research по закупке рекламы.',
    denylist: {
      channels: [
        'вакансии',
        'работа',
        'фриланс',
        'вакансия',
        'hh.ru',
        'рекрут',
        'нанимаем',
        'собесед',
        'jobs',
      ],
    },
  },
};

export function loadProfile(name: string | undefined): ResearchProfile | null {
  if (!name || name.trim().length === 0) return null;
  const trimmed = name.trim();
  const profile = PROFILES[trimmed];
  if (!profile) {
    const available = Object.keys(PROFILES).join(', ') || 'none';
    throw new Error(`unknown research profile "${trimmed}" (available: ${available})`);
  }
  return profile;
}

export function isDenylistedChannel(
  profile: ResearchProfile,
  title: string,
  chat: string,
): boolean {
  const haystack = `${title} ${chat}`.toLowerCase();
  return profile.denylist.channels.some((term) => haystack.includes(term.toLowerCase()));
}
