/**
 * Duplicate detection & version resolution.
 *
 * Rules implemented here (see README §Duplicate handling):
 *  - Title variants of the same recording ("Living Reckless" / "Living Reckle$$",
 *    "High School" / "Highschool") collapse into one *group*.
 *  - Version markers ([V1], [V2] …) live on the individual row and never merge.
 *  - Disambiguators are preserved: [Song 1] vs [Song 2], [Clean], [MASTER FILE]
 *    are genuinely different files and keep separate groups.
 *  - Complete / high-quality sources outrank snippets, demos and beat-only files.
 *  - Nothing is deleted; alternate sources and versions stay queryable.
 */

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2190}-\u{21FF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{1F004}]/gu;

const QUALITY_SCORE: Record<string, number> = {
  lossless: 100,
  'cd quality': 88,
  'high quality': 76,
  recording: 60,
  inaudible: 12,
};

const COMPLETENESS_SCORE: Record<string, number> = {
  'og file': 66,
  full: 60,
  mastered: 60,
  partial: 26,
  cut: 20,
  snippet: 6,
  'beat only': -12,
  'not available': -140,
  confirmed: -140,
  questionable: -140,
  'link needed': -60,
};

const TYPE_SCORE: Record<string, number> = {
  'scrapped release': 30,
  'album track': 29,
  og: 26,
  'og file': 27,
  'alt mix': 22,
  throwaway: 20,
  feature: 19,
  'tour intro': 18,
  remix: 15,
  freestyle: 14,
  demo: 13,
  'ref track': 8,
  performance: 4,
  unknown: 10,
};

const scoreOf = (map: Record<string, number>, raw: string | null | undefined, fallback: number) => {
  const key = (raw ?? '').toLowerCase().trim();
  return map[key] ?? fallback;
};

export function sourceScore(input: {
  quality?: string | null;
  availability?: string | null;
  songType?: string | null;
  lengthSeconds?: number | null;
}): number {
  let score = 0;
  score += scoreOf(QUALITY_SCORE, input.quality, 50);
  score += scoreOf(COMPLETENESS_SCORE, input.availability, 30);
  score += scoreOf(TYPE_SCORE, input.songType, 10);
  if (input.lengthSeconds && input.lengthSeconds > 30) {
    score += Math.min(12, input.lengthSeconds / 30);
  }
  return Math.round(score * 100) / 100;
}

export const isUnavailable = (availability: string | null | undefined): boolean => {
  const a = (availability ?? '').toLowerCase();
  return a === 'not available' || a === 'confirmed' || a === 'questionable';
};

export type ParsedName = {
  title: string;
  versionLabel: string | null;
  disambiguators: string[];
  altHints: string[];
};

/**
 * Parse a tracker "Name" cell-ish title such as:
 *   "⭐ At The Gate [V4]"  -> title "At The Gate", version "V4"
 *   "Cake [Song 1]"        -> title "Cake", disambiguator "Song 1"
 *   "Flex Up [OG Mono Bounce]" -> disambiguator kept
 */
export function parseTitle(raw: string): ParsedName {
  let title = (raw ?? '').replace(EMOJI_RE, ' ').replace(/\s+/g, ' ').trim();
  title = title.replace(/^[\s\-–—:|]+|[\s\-–—:|]+$/g, '');
  const disambiguators: string[] = [];
  let versionLabel: string | null = null;

  title = title.replace(/\[([^\]]+)\]/g, (_m, inner: string) => {
    const token = inner.trim();
    const versionMatch = token.match(/^v\.?\s*(\d+)(?:\.(\d+))?$/i);
    if (versionMatch) {
      const label = `V${versionMatch[1]}${versionMatch[2] ? `.${versionMatch[2]}` : ''}`;
      versionLabel = versionLabel ? `${versionLabel}/${label}` : label;
      return ' ';
    }
    if (/^(clean|explicit|master file|og mono bounce|remix|freestyle|tour intro|extended|alternate mix)$/i.test(token)) {
      disambiguators.push(token);
      return ' ';
    }
    if (/^(song\s*\d+)$/i.test(token)) {
      disambiguators.push(token.replace(/\s+/g, ' '));
      return ' ';
    }
    if (/^[?!.]+$/.test(token)) return ' ';
    disambiguators.push(token);
    return ' ';
  });

  // Trailing asterisk is a tracker convention for "title unconfirmed"
  title = title.replace(/\*+$/g, '').trim();
  title = title.replace(/\s{2,}/g, ' ');
  return { title, versionLabel, disambiguators, altHints: [] };
}

/** Aggressively normalized form used to compare *different* titles. */
export function normalizeTitleBase(title: string): string {
  return title
    .toLowerCase()
    .replace(EMOJI_RE, ' ')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9 ]+/g, '')
    .replace(/\s+/g, '');
}

/**
 * Two normalized titles describe the same recording when they are equal, or when
 * one is a short suffix/leet variant of the other ("reckle" vs "reckless").
 */
export function titlesMatch(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length >= 5 && long.startsWith(short) && long.length - short.length <= 3) return true;
  // tolerate one doubled letter ("dogg" vs "dog")
  const collapse = (s: string) => s.replace(/(.)\1+/g, '$1');
  if (collapse(a) === collapse(b)) return true;
  return false;
}

export const versionOrder = (label: string | null | undefined): number => {
  if (!label) return 0;
  const m = label.match(/V(\d+)/i);
  return m ? Number(m[1]) : 0;
};

export function groupKeyFor(eraSlug: string, title: string, disambiguators: string[]): string {
  const base = normalizeTitleBase(title);
  const dis = disambiguators
    .map((d) => normalizeTitleBase(d))
    .filter(Boolean)
    .sort()
    .join('-');
  return `${eraSlug}:${base}${dis ? `-${dis}` : ''}`;
}
