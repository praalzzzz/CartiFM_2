/**
 * Catalog engine: import, de-duplication, version selection and read models.
 * Every write goes through here so the tracker sync + admin editor + seed
 * importer all behave identically.
 */
import fs from 'node:fs';
import path from 'node:path';
import { all, get, run, tx } from '../db.ts';
import { env } from '../env.ts';
import { jsonParse, json, slugify, parseDuration } from '../lib/util.ts';
import { ERA_SEEDS, resolveEraSlug } from './eras.ts';
import {
  groupKeyFor,
  isUnavailable,
  normalizeTitleBase,
  parseTitle,
  sourceScore,
  titlesMatch,
} from './dedupe.ts';

export type RawRecord = {
  era: string;
  title: string;
  alts?: string;
  producers?: string;
  features?: string;
  length?: string;
  type?: string;
  availability?: string;
  quality?: string;
  url?: string;
  source: string;
  notes?: string;
};

const splitList = (raw: string | undefined): string[] =>
  (raw ?? '')
    .split(/[;,]/)
    .map((s) => s.trim())
    .filter((s) => s && !/^\?+$/.test(s) && s.toLowerCase() !== 'n/a');

const cleanTitleText = (raw: string | undefined): string =>
  (raw ?? '')
    .split(/\n|<br\s*\/?>/i)[0]
    .replace(/\s+/g, ' ')
    .trim();

export function ensureEras() {
  for (const era of ERA_SEEDS) {
    const existing = get('SELECT id FROM eras WHERE slug = ?', era.slug);
    if (!existing) {
      run(
        `INSERT INTO eras (slug, name, year, description, accent, sort_order, hide_when_empty, cover_url, cover_source, cover_attribution)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        era.slug,
        era.name,
        era.year,
        era.description,
        era.accent,
        era.sortOrder,
        era.hideWhenEmpty === false ? 0 : 1,
        `/art/eras/${era.slug}.svg`,
        'generated',
        'CartiFM generated artwork — replaceable by the Owner',
      );
    }
  }
}

export function ensureEraAlbums() {
  for (const era of ERA_SEEDS) {
    const eraRow = get('SELECT id FROM eras WHERE slug = ?', era.slug);
    if (!eraRow) continue;
    const slug = `${era.slug}-sessions`;
    const existing = get('SELECT id FROM albums WHERE slug = ?', slug);
    if (!existing) {
      run(
        `INSERT INTO albums (slug, title, era_id, year, kind, description, cover_url, cover_source, sort_order)
         VALUES (?, ?, ?, ?, 'sessions', ?, ?, 'generated', ?)`,
        slug,
        era.name,
        eraRow.id,
        era.year,
        era.description,
        `/art/eras/${era.slug}.svg`,
        era.sortOrder,
      );
    }
  }
}

function eraIdFor(slug: string): number | null {
  const row = get('SELECT id FROM eras WHERE slug = ?', slug);
  return row ? row.id : null;
}

function albumIdFor(eraSlug: string): number | null {
  const row = get('SELECT id FROM albums WHERE slug = ?', `${eraSlug}-sessions`);
  return row ? row.id : null;
}

/** Find an existing group key in the same era that describes the same recording. */
function resolveGroupKey(eraId: number, eraSlug: string, title: string, disambiguators: string[]): string {
  const exact = groupKeyFor(eraSlug, title, disambiguators);
  const base = normalizeTitleBase(title);
  const disSuffix = disambiguators.map((d) => normalizeTitleBase(d)).sort().join('-');
  const groups = all(
    `SELECT group_key, title FROM songs WHERE era_id = ? AND status != 'removed' GROUP BY group_key`,
    eraId,
  );
  for (const g of groups) {
    if (g.group_key === exact) return exact;
  }
  for (const g of groups) {
    const hasDis = disSuffix ? String(g.group_key).endsWith(`-${disSuffix}`) : !/-[a-z0-9]+$/.test(String(g.group_key).split(':')[1] ?? '');
    if (disSuffix && !String(g.group_key).endsWith(`-${disSuffix}`)) continue;
    if (!disSuffix && /-(song\d+|clean|masterfile|ogmonobounce|remix|freestyle|tourintro|extended|alternatemix)$/.test(String(g.group_key).split(':')[1] ?? '')) continue;
    if (hasDis && titlesMatch(base, normalizeTitleBase(g.title))) return g.group_key;
  }
  return exact;
}

function uniqueSlug(base: string): string {
  let slug = slugify(base) || 'track';
  let i = 2;
  while (get('SELECT id FROM songs WHERE slug = ?', slug)) {
    slug = `${slugify(base)}-${i++}`;
  }
  return slug;
}

/** Recompute which version of a group is the default and which source plays. */
export function refreshGroup(groupKey: string) {
  const rows = all(`SELECT * FROM songs WHERE group_key = ? AND status != 'removed'`, groupKey);
  if (!rows.length) return;
  let best: { id: number; score: number } | null = null;
  for (const row of rows) {
    const source = get(
      'SELECT * FROM song_sources WHERE song_id = ? ORDER BY is_selected DESC, score DESC LIMIT 1',
      row.id,
    );
    const score = source ? Number(source.score) : 0;
    if (!best || score > best.score) best = { id: row.id, score };
  }
  run('UPDATE songs SET is_primary = 0 WHERE group_key = ?', groupKey);
  if (best) run('UPDATE songs SET is_primary = 1 WHERE id = ?', best.id);
}

function addSource(songId: number, rec: RawRecord, score: number): number | null {
  if (!rec.url || /^link needed$/i.test(rec.url)) return null;
  const urls = rec.url
    .split(/\s+/)
    .map((u) => u.trim())
    .filter((u) => /^https?:\/\//i.test(u));
  let selectedId: number | null = null;
  for (const url of urls) {
    const existing = get('SELECT * FROM song_sources WHERE song_id = ? AND url = ?', songId, url);
    if (existing) {
      run(
        `UPDATE song_sources SET quality = COALESCE(?, quality), availability = COALESCE(?, availability),
           song_type = COALESCE(?, song_type), length_seconds = COALESCE(?, length_seconds), score = ?
         WHERE id = ?`,
        rec.quality ?? null,
        rec.availability ?? null,
        rec.type ?? null,
        parseDuration(rec.length),
        score,
        existing.id,
      );
    } else {
      run(
        `INSERT INTO song_sources (song_id, url, host, source_tracker, quality, availability, song_type, length_seconds, score, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'unknown')`,
        songId,
        url,
        (() => {
          try {
            return new URL(url).hostname;
          } catch {
            return null;
          }
        })(),
        rec.source,
        rec.quality ?? null,
        rec.availability ?? null,
        rec.type ?? null,
        parseDuration(rec.length),
        score,
      );
    }
    if (!selectedId) selectedId = get('SELECT id FROM song_sources WHERE song_id = ? AND url = ?', songId, url).id;
  }
  // Selected source = highest scoring available source (broken sources are demoted by checkers)
  const best = get(
    `SELECT * FROM song_sources WHERE song_id = ? AND status != 'broken' ORDER BY score DESC, id ASC LIMIT 1`,
    songId,
  );
  run('UPDATE song_sources SET is_selected = 0 WHERE song_id = ?', songId);
  if (best) {
    run('UPDATE song_sources SET is_selected = 1 WHERE id = ?', best.id);
    run('UPDATE songs SET selected_source_id = ? WHERE id = ?', best.id, songId);
  } else if (selectedId) {
    run('UPDATE song_sources SET is_selected = 1 WHERE id = ?', selectedId);
    run('UPDATE songs SET selected_source_id = ? WHERE id = ?', selectedId, songId);
  }
}

export type ImportResult = {
  imported: number;
  updated: number;
  skipped: number;
  groups: Set<string>;
};

/**
 * Upsert one tracker record. Never overwrites fields listed in `manual_fields`.
 */
export function upsertRecord(rec: RawRecord, opts: { trusted?: boolean } = {}): 'inserted' | 'updated' | 'skipped' {
  const eraSlug = resolveEraSlug(rec.era);
  if (!eraSlug) return 'skipped';
  const eraId = eraIdFor(eraSlug);
  if (!eraId) return 'skipped';

  const parsed = parseTitle(cleanTitleText(rec.title));
  if (!parsed.title || /^\[?unknown/i.test(parsed.title)) return 'skipped';
  if (/^⭐$/.test(parsed.title)) return 'skipped';

  const groupKey = resolveGroupKey(eraId, eraSlug, parsed.title, parsed.disambiguators);
  const versionLabel = parsed.versionLabel;
  const existingRows = all('SELECT * FROM songs WHERE group_key = ? AND status != \'removed\'', groupKey);
  let song = existingRows.find((r) => (r.version_label ?? null) === versionLabel) ?? null;

  const lengthSeconds = parseDuration(rec.length);
  const score = sourceScore({
    quality: rec.quality,
    availability: rec.availability,
    songType: rec.type,
    lengthSeconds,
  });

  if (!song) {
    const slug = uniqueSlug(`${parsed.title}${versionLabel ? ` ${versionLabel}` : ''}`);
    run(
      `INSERT INTO songs (slug, title, alt_titles, group_key, version_label, era_id, album_id, producers, features,
        length_seconds, song_type, availability, quality, tags, notes, origin, import_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'tracker', datetime('now'))`,
      slug,
      parsed.title,
      json(splitList(rec.alts)),
      groupKey,
      versionLabel,
      eraId,
      albumIdFor(eraSlug),
      json(splitList(rec.producers)),
      json(splitList(rec.features)),
      lengthSeconds,
      rec.type ?? null,
      rec.availability ?? null,
      rec.quality ?? null,
      json([]),
      rec.notes ?? null,
    );
    song = get('SELECT * FROM songs WHERE slug = ?', slug);
  } else {
    const manual: string[] = jsonParse(song.manual_fields, []);
    const updates: string[] = [];
    const values: any[] = [];
    const maybe = (field: string, column: string, value: any) => {
      if (manual.includes(field) || value == null) return;
      updates.push(`${column} = ?`);
      values.push(value);
    };
    maybe('title', 'title', parsed.title);
    maybe('producers', 'producers', json(splitList(rec.producers)).length > 4 ? json(splitList(rec.producers)) : null);
    maybe('features', 'features', json(splitList(rec.features)).length > 4 ? json(splitList(rec.features)) : null);
    maybe('length', 'length_seconds', lengthSeconds);
    maybe('type', 'song_type', rec.type ?? null);
    maybe('availability', 'availability', rec.availability ?? null);
    maybe('quality', 'quality', rec.quality ?? null);
    if (updates.length) {
      updates.push("updated_at = datetime('now')");
      run(`UPDATE songs SET ${updates.join(', ')} WHERE id = ?`, ...values, song.id);
    }
  }

  addSource(song.id, rec, score);
  refreshGroup(groupKey);

  // Keep songs without a playable source out of "available" listings but visible with a status
  const availability = song.availability ?? rec.availability ?? null;
  if (isUnavailable(availability)) {
    run("UPDATE songs SET status = CASE WHEN status = 'removed' THEN status ELSE 'unavailable' END WHERE id = ?", song.id);
  } else {
    run("UPDATE songs SET status = CASE WHEN status IN ('removed','unavailable') THEN 'active' ELSE status END WHERE id = ?", song.id);
  }
  return existingRows.some((r) => r.id === song!.id) ? 'updated' : 'inserted';
}

/**
 * The seed snapshot, embedded by scripts/build-serverless.mjs for deployments where the
 * `data/` directory is not part of the function bundle (Vercel only allows one includeFiles
 * glob, and the catalog must not depend on it).
 */
declare global {
  // eslint-disable-next-line no-var
  var __CARTIFM_SEED_TSV__: string | undefined;
}

/** Import the checked-in seed snapshot (real rows captured from the trackers). */
export function importSeed(file = path.join(env.DATA_DIR, 'seed/tracker-rows.tsv')): ImportResult {
  ensureEras();
  ensureEraAlbums();
  const result: ImportResult = { imported: 0, updated: 0, skipped: 0, groups: new Set() };
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : (globalThis.__CARTIFM_SEED_TSV__ ?? '');
  if (!text.trim()) return result;
  const [headerLine, ...lines] = text.split(/\r?\n/).filter((l) => l.trim());
  const headers = headerLine.split('\t');
  tx(() => {
    for (const line of lines) {
      const cols = line.split('\t');
      const rec: any = { source: 'seed' };
      headers.forEach((h, i) => (rec[h] = cols[i] ?? ''));
      if (!rec.source || rec.source === 'seed') rec.source = rec.source?.trim() || 'seed';
      // keep original tracker identity when present
      const tracker = (cols[headers.indexOf('source')] || '').trim();
      if (tracker) rec.source = tracker;
      const outcome = upsertRecord(rec);
      if (outcome === 'inserted') result.imported++;
      else if (outcome === 'updated') result.updated++;
      else result.skipped++;
      const slug = resolveEraSlug(rec.era);
      if (slug) result.groups.add(slug);
    }
  });
  for (const era of ERA_SEEDS) assignTrackNumbers(era.slug);
  return result;
}

/** Give every era album a deterministic tracklist order. */
export function assignTrackNumbers(eraSlug: string) {
  const rows = all(
    `SELECT s.id FROM songs s JOIN eras e ON e.id = s.era_id
     WHERE e.slug = ? AND s.status != 'removed'
     ORDER BY s.is_primary DESC, COALESCE(s.length_seconds, 0) DESC, s.id ASC`,
    eraSlug,
  );
  rows.forEach((row, index) => run('UPDATE songs SET track_number = ? WHERE id = ?', index + 1, row.id));
}

// ---------------------------------------------------------------------------
// Read models
// ---------------------------------------------------------------------------

const SONG_SELECT = `
  SELECT s.*, e.slug AS era_slug, e.name AS era_name, e.accent AS era_accent, e.cover_url AS era_cover,
         al.slug AS album_slug, al.title AS album_title,
         (SELECT COUNT(*) FROM song_sources ss WHERE ss.song_id = s.id) AS source_count,
         (SELECT COUNT(*) FROM songs v WHERE v.group_key = s.group_key AND v.status != 'removed') AS version_count,
         (SELECT url FROM song_sources ss WHERE ss.song_id = s.id AND ss.is_selected = 1 LIMIT 1) AS audio_url,
         (SELECT status FROM song_sources ss WHERE ss.song_id = s.id AND ss.is_selected = 1 LIMIT 1) AS audio_status,
         (SELECT host FROM song_sources ss WHERE ss.song_id = s.id AND ss.is_selected = 1 LIMIT 1) AS audio_host
  FROM songs s
  LEFT JOIN eras e ON e.id = s.era_id
  LEFT JOIN albums al ON al.id = s.album_id
`;

export type SongDTO = ReturnType<typeof toSongDTO>;

export function toSongDTO(row: any) {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    altTitles: jsonParse<string[]>(row.alt_titles, []),
    versionLabel: row.version_label,
    isPrimary: !!row.is_primary,
    era: row.era_slug
      ? { slug: row.era_slug, name: row.era_name, accent: row.era_accent, coverUrl: row.era_cover }
      : null,
    album: row.album_slug ? { slug: row.album_slug, title: row.album_title } : null,
    producers: jsonParse<string[]>(row.producers, []),
    features: jsonParse<string[]>(row.features, []),
    lengthSeconds: row.length_seconds,
    type: row.song_type,
    availability: row.availability,
    quality: row.quality,
    tags: jsonParse<string[]>(row.tags, []),
    lyrics: row.lyrics ?? null,
    syncedLyrics: jsonParse<any[]>(row.synced_lyrics, []),
    notes: row.notes ?? null,
    trackNumber: row.track_number,
    status: row.status,
    origin: row.origin,
    manualFields: jsonParse<string[]>(row.manual_fields, []),
    playCount: row.play_count,
    likeCount: row.like_count,
    bpm: row.bpm,
    recordingDate: row.recording_date,
    importDate: row.import_date,
    sourceCount: row.source_count ?? 0,
    versionCount: row.version_count ?? 1,
    audio: row.audio_url
      ? { url: row.audio_url, status: row.audio_status ?? 'unknown', host: row.audio_host }
      : null,
    groupKey: row.group_key,
  };
}

export type SongQuery = {
  q?: string;
  era?: string;
  album?: string;
  quality?: string;
  type?: string;
  availability?: string;
  status?: string;
  sort?: 'recent' | 'title' | 'length' | 'plays' | 'era' | 'quality';
  page?: number;
  perPage?: number;
  includeVersions?: boolean;
  includeUnavailable?: boolean;
  ids?: number[];
};

export function querySongs(params: SongQuery) {
  const where: string[] = [];
  const args: any[] = [];
  const includeVersions = params.includeVersions ?? false;
  if (!includeVersions) where.push('s.is_primary = 1');
  // status: 'removed' shows only tombstones, 'all' shows everything, default active-only
  if (params.status === 'all') {
    // no status filter
  } else if (params.status === 'removed') {
    where.push("s.status = 'removed'");
  } else if (params.includeUnavailable) {
    where.push("s.status != 'removed'");
  } else {
    where.push("s.status = 'active'");
  }
  if (params.q) {
    where.push('(s.title LIKE ? OR s.alt_titles LIKE ? OR s.producers LIKE ? OR s.features LIKE ? OR e.name LIKE ?)');
    const like = `%${params.q}%`;
    args.push(like, like, like, like, like);
  }
  if (params.era) {
    where.push('e.slug = ?');
    args.push(params.era);
  }
  if (params.album) {
    where.push('al.slug = ?');
    args.push(params.album);
  }
  if (params.quality) {
    where.push('s.quality = ?');
    args.push(params.quality);
  }
  if (params.type) {
    where.push('s.song_type = ?');
    args.push(params.type);
  }
  if (params.availability) {
    where.push('s.availability = ?');
    args.push(params.availability);
  }
  if (params.ids?.length) {
    where.push(`s.id IN (${params.ids.map(() => '?').join(',')})`);
    args.push(...params.ids);
  }
  const orderBy =
    params.sort === 'title'
      ? 's.title COLLATE NOCASE ASC'
      : params.sort === 'length'
        ? 's.length_seconds DESC'
        : params.sort === 'plays'
          ? 's.play_count DESC'
          : params.sort === 'era'
            ? 'e.sort_order ASC, s.track_number ASC'
            : params.sort === 'quality'
              ? "CASE s.quality WHEN 'Lossless' THEN 1 WHEN 'CD Quality' THEN 2 WHEN 'High Quality' THEN 3 ELSE 4 END ASC"
              : 's.id DESC';
  const rows = all(`${SONG_SELECT} WHERE ${where.join(' AND ')} ORDER BY ${orderBy}`, ...args);
  const page = Math.max(1, params.page ?? 1);
  const perPage = Math.min(200, Math.max(1, params.perPage ?? 60));
  const start = (page - 1) * perPage;
  return {
    items: rows.slice(start, start + perPage).map(toSongDTO),
    total: rows.length,
    page,
    perPage,
    totalPages: Math.max(1, Math.ceil(rows.length / perPage)),
  };
}

export function getSongById(id: number) {
  const row = get(`${SONG_SELECT} WHERE s.id = ?`, id);
  if (!row) return null;
  const versions = all(
    `${SONG_SELECT} WHERE s.group_key = ? AND s.status != 'removed' ORDER BY s.is_primary DESC, s.id ASC`,
    row.group_key,
  ).map(toSongDTO);
  const sources = all('SELECT * FROM song_sources WHERE song_id = ? ORDER BY is_selected DESC, score DESC', id).map(
    (s) => ({
      id: s.id,
      url: s.url,
      host: s.host,
      tracker: s.source_tracker,
      quality: s.quality,
      availability: s.availability,
      score: s.score,
      isSelected: !!s.is_selected,
      status: s.status,
      statusDetail: s.status_detail,
      lastCheckedAt: s.last_checked_at,
    }),
  );
  const related = all(
    `${SONG_SELECT} WHERE s.is_primary = 1 AND s.id != ? AND (s.era_id = ? OR s.group_key = ?) ORDER BY RANDOM() LIMIT 8`,
    id,
    row.era_id,
    row.group_key,
  ).map(toSongDTO);
  return { song: toSongDTO(row), versions, sources, related };
}

export function eraStats() {
  const rows = all(
    `SELECT e.*,
      (SELECT COUNT(*) FROM songs s WHERE s.era_id = e.id AND s.status = 'active' AND s.is_primary = 1) AS track_count,
      (SELECT COUNT(*) FROM songs s WHERE s.era_id = e.id AND s.status != 'removed') AS version_count,
      (SELECT COALESCE(SUM(s.length_seconds), 0) FROM songs s WHERE s.era_id = e.id AND s.status = 'active' AND s.is_primary = 1) AS total_seconds
     FROM eras e ORDER BY e.sort_order ASC`,
  );
  return rows.map((r) => ({
    id: r.id,
    slug: r.slug,
    name: r.name,
    year: r.year,
    description: r.description,
    accent: r.accent,
    coverUrl: r.cover_url,
    coverSource: r.cover_source,
    coverAttribution: r.cover_attribution,
    sortOrder: r.sort_order,
    trackCount: r.track_count,
    versionCount: r.version_count,
    totalSeconds: r.total_seconds,
    hideWhenEmpty: !!r.hide_when_empty,
  }));
}

export function eraDetail(slug: string, userId?: number) {
  const row = get('SELECT * FROM eras WHERE slug = ?', slug);
  if (!row) return null;
  const songs = all(
    `${SONG_SELECT} WHERE s.era_id = ? AND s.status = 'active' ORDER BY s.is_primary DESC, COALESCE(s.track_number, 999) ASC, s.id ASC`,
    row.id,
  ).map(toSongDTO);
  const albumRows = all('SELECT * FROM albums WHERE era_id = ? ORDER BY sort_order ASC', row.id).map((a) => ({
    id: a.id,
    slug: a.slug,
    title: a.title,
    year: a.year,
    kind: a.kind,
    coverUrl: a.cover_url,
    description: a.description,
  }));
  const related = all(
    `SELECT slug, name, year, accent, cover_url,
      (SELECT COUNT(*) FROM songs s WHERE s.era_id = eras.id AND s.is_primary = 1 AND s.status='active') AS track_count
     FROM eras WHERE id != ? ORDER BY ABS(sort_order - ?) ASC LIMIT 4`,
    row.id,
    row.sort_order,
  ).map((r) => ({
    slug: r.slug,
    name: r.name,
    year: r.year,
    accent: r.accent,
    coverUrl: r.cover_url,
    trackCount: r.track_count,
  }));
  const followed = userId
    ? !!get('SELECT 1 FROM era_follows WHERE user_id = ? AND era_id = ?', userId, row.id)
    : false;
  return {
    era: {
      id: row.id,
      slug: row.slug,
      name: row.name,
      year: row.year,
      description: row.description,
      accent: row.accent,
      coverUrl: row.cover_url,
      coverSource: row.cover_source,
      coverAttribution: row.cover_attribution,
      followed,
      trackCount: songs.filter((s) => s.isPrimary).length,
      totalSeconds: songs.filter((s) => s.isPrimary).reduce((acc, s) => acc + (s.lengthSeconds ?? 0), 0),
    },
    songs,
    albums: albumRows,
    related,
  };
}

export function catalogStats() {
  const songs = get("SELECT COUNT(*) AS c FROM songs WHERE status = 'active' AND is_primary = 1").c;
  const versions = get('SELECT COUNT(*) AS c FROM songs').c;
  const eras = get(
    `SELECT COUNT(*) AS c FROM eras e WHERE EXISTS (SELECT 1 FROM songs s WHERE s.era_id = e.id AND s.status='active')`,
  ).c;
  const duration = get(
    "SELECT COALESCE(SUM(length_seconds),0) AS c FROM songs WHERE status = 'active' AND is_primary = 1",
  ).c;
  const sources = get('SELECT COUNT(*) AS c FROM song_sources').c;
  return { songs, versions, eras, durationSeconds: duration, sources };
}
