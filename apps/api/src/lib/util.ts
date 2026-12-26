/** Shared helpers: slugs, duration parsing, JSON columns, normalisation. */

export const jsonParse = <T>(raw: unknown, fallback: T): T => {
  if (raw == null) return fallback;
  if (typeof raw !== 'string') return raw as T;
  try {
    const v = JSON.parse(raw);
    return v == null ? fallback : (v as T);
  } catch {
    return fallback;
  }
};

export const json = (v: unknown): string => JSON.stringify(v ?? null);

export const slugify = (s: string): string =>
  s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 90);

/** "2:44" / "1:02:03" / "164" -> seconds */
export function parseDuration(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const s = String(raw).trim();
  if (!s || /^(n\/a|n\/a\.|unknown|-|\?+)$/i.test(s)) return null;
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return n > 0 && n < 36000 ? n : null;
  }
  const parts = s.split(':').map((p) => Number.parseInt(p, 10));
  if (parts.some((p) => !Number.isFinite(p))) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

export const secondsToClock = (s: number | null | undefined): string => {
  if (!s || s <= 0) return '--:--';
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${String(sec).padStart(2, '0')}`;
};

/** Very small deterministic "stable hash" used for cache keys / sort jitter. */
export function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function shuffle<T>(arr: T[], seed = Date.now()): T[] {
  const out = [...arr];
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function paginate<T>(rows: T[], page: number, perPage: number) {
  const p = Math.max(1, page);
  const per = Math.min(200, Math.max(1, perPage));
  const total = rows.length;
  const start = (p - 1) * per;
  return {
    items: rows.slice(start, start + per),
    page: p,
    perPage: per,
    total,
    totalPages: Math.max(1, Math.ceil(total / per)),
  };
}
