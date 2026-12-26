/**
 * Offline storage.
 *
 * Three deliberately separate concepts — the UI must never blur them:
 *
 *  1. `stream`  — audio played from the original host through the proxy. Nothing is kept.
 *  2. `cached`  — the user explicitly asked to keep a copy for offline playback. It is
 *                 stored in the browser Cache API (`cartifm-offline-audio`) and is listed
 *                 and removable. This *does* use device storage.
 *  3. `local`   — files the user imported from their own device. Stored as Blobs in
 *                 IndexedDB, never uploaded anywhere.
 *
 * Authorised downloads (Owner-uploaded files served from /api/audio/local/) are cached
 * the same way, but the UI tags them as "authorised" because CartiFM holds the file.
 */
import type { Song } from './api';

const CACHE_NAME = 'cartifm-offline-audio';
const META_KEY = 'cartifm.offline.meta';
const DB_NAME = 'cartifm-local-files';
const DB_VERSION = 1;
const STORE = 'files';

export type CachedTrack = {
  songId: number;
  slug: string;
  title: string;
  era: string | null;
  eraSlug: string | null;
  coverUrl: string | null;
  duration: number;
  bytes: number;
  cachedAt: string;
  authorised: boolean;
};

export type LocalTrack = {
  id: string;
  name: string;
  title: string;
  size: number;
  type: string;
  addedAt: string;
};

const keyFor = (songId: number) => `/__cartifm_offline__/song-${songId}`;

const readMeta = (): CachedTrack[] => {
  try {
    return JSON.parse(localStorage.getItem(META_KEY) ?? '[]');
  } catch {
    return [];
  }
};

const writeMeta = (tracks: CachedTrack[]) => {
  try {
    localStorage.setItem(META_KEY, JSON.stringify(tracks));
  } catch {
    /* storage full or blocked */
  }
};

export const offlineSupported = (): boolean =>
  typeof caches !== 'undefined' && typeof indexedDB !== 'undefined' && typeof window !== 'undefined';

export async function requestPersistence(): Promise<boolean> {
  try {
    if (navigator.storage?.persist) return await navigator.storage.persist();
  } catch {
    /* ignore */
  }
  return false;
}

export async function usageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try {
    const estimate = await navigator.storage?.estimate?.();
    if (!estimate) return null;
    return { usage: estimate.usage ?? 0, quota: estimate.quota ?? 0 };
  } catch {
    return null;
  }
}

/** Download one track for offline playback. Returns the metadata that was stored. */
export async function cacheTrack(song: Song, url: string): Promise<CachedTrack> {
  if (!offlineSupported()) throw new Error('This browser does not support offline storage');
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Download failed (${response.status})`);
  const blob = await response.blob();
  if (blob.size < 1024) throw new Error('Downloaded file is empty');
  const cache = await caches.open(CACHE_NAME);
  await cache.put(keyFor(song.id), new Response(blob, { headers: { 'content-type': blob.type || 'audio/mpeg' } }));

  const authorised = Boolean(song.audio?.url?.startsWith('/api/audio/local/') || song.audio?.url?.startsWith('/media/'));
  const entry: CachedTrack = {
    songId: song.id,
    slug: song.slug,
    title: song.title,
    era: song.era?.name ?? null,
    eraSlug: song.era?.slug ?? null,
    coverUrl: song.era?.coverUrl ?? null,
    duration: song.lengthSeconds ?? 0,
    bytes: blob.size,
    cachedAt: new Date().toISOString(),
    authorised,
  };
  const others = readMeta().filter((track) => track.songId !== song.id);
  writeMeta([entry, ...others]);
  return entry;
}

export function listCached(): CachedTrack[] {
  return readMeta().sort((a, b) => b.cachedAt.localeCompare(a.cachedAt));
}

export async function removeCached(songId: number): Promise<void> {
  if (offlineSupported()) {
    const cache = await caches.open(CACHE_NAME);
    await cache.delete(keyFor(songId));
  }
  writeMeta(readMeta().filter((track) => track.songId !== songId));
}

export async function clearAllCached(): Promise<void> {
  if (offlineSupported()) await caches.delete(CACHE_NAME);
  writeMeta([]);
}

const objectUrls = new Map<number, string>();

/** Object URL for a cached track, or null when it is not stored on this device. */
export async function cachedObjectUrl(songId: number): Promise<string | null> {
  if (!offlineSupported()) return null;
  const existing = objectUrls.get(songId);
  if (existing) return existing;
  const cache = await caches.open(CACHE_NAME);
  const hit = await cache.match(keyFor(songId));
  if (!hit) return null;
  const url = URL.createObjectURL(await hit.blob());
  objectUrls.set(songId, url);
  return url;
}

export async function isCached(songId: number): Promise<boolean> {
  if (!offlineSupported()) return false;
  const cache = await caches.open(CACHE_NAME);
  return Boolean(await cache.match(keyFor(songId)));
}

// ------------------------------------------------------------ local files
function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

type LocalRecord = LocalTrack & { blob: Blob };

export async function importLocalFile(file: File): Promise<LocalTrack> {
  const db = await openDb();
  const record: LocalRecord = {
    id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: file.name,
    title: file.name.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ').trim(),
    size: file.size,
    type: file.type || 'audio/mpeg',
    addedAt: new Date().toISOString(),
    blob: file,
  };
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  return { id: record.id, name: record.name, title: record.title, size: record.size, type: record.type, addedAt: record.addedAt };
}

export async function listLocalFiles(): Promise<LocalTrack[]> {
  if (typeof indexedDB === 'undefined') return [];
  const db = await openDb();
  const records = await new Promise<LocalRecord[]>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const request = tx.objectStore(STORE).getAll();
    request.onsuccess = () => resolve(request.result as LocalRecord[]);
    request.onerror = () => reject(request.error);
  });
  db.close();
  return records
    .map(({ blob: _blob, ...rest }) => rest)
    .sort((a, b) => b.addedAt.localeCompare(a.addedAt));
}

export async function removeLocalFile(id: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

/** Turn an imported file into a playable pseudo-song for the existing player. */
export async function localAsSong(track: LocalTrack): Promise<Song | null> {
  const db = await openDb();
  const record = await new Promise<LocalRecord | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const request = tx.objectStore(STORE).get(track.id);
    request.onsuccess = () => resolve(request.result as LocalRecord | undefined);
    request.onerror = () => reject(request.error);
  });
  db.close();
  if (!record) return null;
  // Keep a single object URL per file so repeated plays do not leak memory.
  const cached = objectUrls.get(-hashId(track.id));
  const url = cached ?? URL.createObjectURL(record.blob);
  objectUrls.set(-hashId(track.id), url);
  return {
    id: -hashId(track.id),
    slug: track.id,
    title: track.title,
    altTitles: [],
    versionLabel: 'Local file',
    isPrimary: true,
    era: null,
    album: null,
    producers: [],
    features: [],
    lengthSeconds: null,
    type: 'Local file',
    availability: 'Full',
    quality: 'Local',
    tags: ['local'],
    lyrics: null,
    syncedLyrics: [],
    notes: `Imported from this device: ${track.name}`,
    trackNumber: null,
    status: 'active',
    origin: 'local',
    manualFields: [],
    playCount: 0,
    likeCount: 0,
    bpm: null,
    recordingDate: null,
    importDate: track.addedAt,
    sourceCount: 0,
    versionCount: 1,
    audio: { url, status: 'local', host: 'this device' },
    groupKey: `local:${track.id}`,
  };
}

export function hashId(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i++) hash = (Math.imul(31, hash) + value.charCodeAt(i)) | 0;
  return Math.abs(hash) || 1;
}

export const fmtBytes = (bytes: number): string => {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
};

/** Spotify "Local Files" compatible list — paths the desktop Spotify app can scan. */
export function spotifyLocalFilesCsv(tracks: LocalTrack[]): string {
  const header = 'title,artist,album,filename,added_at';
  const rows = tracks.map((track) =>
    [track.title, 'Playboi Carti', 'CartiFM Local', track.name, track.addedAt]
      .map((value) => `"${String(value).replace(/"/g, '""')}"`)
      .join(','),
  );
  return [header, ...rows].join('\n');
}
