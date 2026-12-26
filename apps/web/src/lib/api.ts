/**
 * Thin typed API client.
 *
 * Same-origin in dev (vite proxy), in the hosted build (single Node process) and in
 * the PWA. The Windows/iOS builds load the app from a custom scheme, so they point at
 * an absolute API origin via `VITE_API_BASE` and authenticate with a bearer token
 * instead of a cross-site cookie.
 */

/** Absolute API origin baked at build time; empty string means same-origin. */
export const BAKED_API_BASE = String((import.meta as any).env?.VITE_API_BASE ?? '').replace(/\/$/, '');

/**
 * Runtime override, editable in Account → Server. Native shells ship with a baked
 * origin, but a self-hosted API, a different deployment or a local server can be
 * pointed at without rebuilding the installer. Storage failures are ignored so
 * private-mode browsers keep the baked value.
 */
const RUNTIME_BASE_KEY = 'cartifm.apiOrigin';

export const readRuntimeApiBase = (): string => {
  try {
    return String(localStorage.getItem(RUNTIME_BASE_KEY) ?? '').trim().replace(/\/+$/, '');
  } catch {
    return '';
  }
};

/** Effective API origin: runtime override, else the baked value, else same-origin. */
export const API_BASE = readRuntimeApiBase() || BAKED_API_BASE;

export const setRuntimeApiBase = (value: string): string => {
  const clean = String(value ?? '').trim().replace(/\/+$/, '');
  try {
    if (clean) localStorage.setItem(RUNTIME_BASE_KEY, clean);
    else localStorage.removeItem(RUNTIME_BASE_KEY);
  } catch {
    /* ignored — the caller reports the failure */
  }
  return clean;
};

export const effectiveApiOrigin = (): string =>
  API_BASE || (typeof window !== 'undefined' ? window.location.origin : '');

const TOKEN_KEY = 'cartifm.token';

export const getToken = (): string | null => {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
};

export const setToken = (token: string | null) => {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* storage blocked (private mode) — cookie auth still works */
  }
};

/** True when the client is a native shell that has no same-origin backend. */
export const IS_NATIVE_SHELL = Boolean((globalThis as any).__TAURI__) || Boolean((globalThis as any).Capacitor?.isNative);

export type Song = {
  id: number;
  slug: string;
  title: string;
  altTitles: string[];
  versionLabel: string | null;
  isPrimary: boolean;
  era: { slug: string; name: string; accent: string; coverUrl: string } | null;
  album: { slug: string; title: string } | null;
  producers: string[];
  features: string[];
  lengthSeconds: number | null;
  type: string | null;
  availability: string | null;
  quality: string | null;
  tags: string[];
  lyrics: string | null;
  syncedLyrics: { time: number; text: string }[];
  notes: string | null;
  trackNumber: number | null;
  status: string;
  origin: string;
  manualFields: string[];
  playCount: number;
  likeCount: number;
  bpm: number | null;
  recordingDate: string | null;
  importDate: string;
  sourceCount: number;
  versionCount: number;
  audio: { url: string; status: string; host: string } | null;
  groupKey: string;
};

export type Era = {
  id: number;
  slug: string;
  name: string;
  year: string;
  description: string;
  accent: string;
  coverUrl: string;
  coverSource: string;
  coverAttribution: string | null;
  trackCount: number;
  versionCount: number;
  totalSeconds: number;
};

export type User = {
  id: number;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  bio: string | null;
  role: 'owner' | 'admin' | 'announcer' | 'moderator' | 'supporter' | 'veteran' | 'member';
  isOwner: boolean;
  badges: string[];
  permissions: string[];
  createdAt?: string;
};

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const request = async <T>(path: string, options: RequestInit = {}): Promise<T> => {
  const token = getToken();
  const res = await fetch(`${API_BASE}${path}`, {
    credentials: 'include',
    headers: {
      ...(options.body && !(options.body instanceof FormData) ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(options.headers ?? {}),
    },
    ...options,
  });
  const text = await res.text();
  let data: any = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!res.ok) throw new ApiError(data?.error ?? `Request failed (${res.status})`, res.status);
  return data as T;
};

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) => request<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) }),
  patch: <T>(path: string, body?: unknown) => request<T>(path, { method: 'PATCH', body: JSON.stringify(body ?? {}) }),
  put: <T>(path: string, body?: unknown) => request<T>(path, { method: 'PUT', body: JSON.stringify(body ?? {}) }),
  del: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
  upload: <T>(path: string, form: FormData) => request<T>(path, { method: 'POST', body: form }),
};

/** Route external audio through the server proxy so WebAudio stays untainted. */
export function streamUrl(song: Pick<Song, 'audio'> | null | undefined, mode: 'proxy' | 'direct' = 'proxy'): string | null {
  const url = song?.audio?.url;
  if (!url) return null;
  if (url.startsWith('/api/audio/local/') || url.startsWith('/media/')) return `${API_BASE}${url}`;
  if (mode === 'direct') return url;
  return `${API_BASE}/api/audio/proxy?url=${encodeURIComponent(url)}`;
}

export const fmtTime = (seconds: number | null | undefined): string => {
  if (!seconds || seconds <= 0 || !Number.isFinite(seconds)) return '--:--';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
};

export const fmtDuration = (seconds: number | null | undefined): string => {
  if (!seconds || seconds <= 0) return '0 min';
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  return h > 0 ? `${h} hr ${m} min` : `${m} min`;
};

export const qualityRank: Record<string, number> = {
  Lossless: 4,
  'CD Quality': 3,
  'High Quality': 2,
  Recording: 1,
};
