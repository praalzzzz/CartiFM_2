/**
 * Owner / Admin management API.
 * Every mutation is written to the audit log with before/after snapshots so the
 * owner can review history and undo mistakes.
 */
import express from 'express';
import multer from 'multer';
import path from 'node:path';
import crypto from 'node:crypto';
import { z } from 'zod';
import { all, get, run, tx } from '../db.ts';
import { env } from '../env.ts';
import { json, jsonParse, slugify } from '../lib/util.ts';
import { audit, auditList, allSettings, setSetting } from '../settings.ts';
import {
  hasPermission,
  hashPassword,
  listRoles,
  publicUser,
  requireAuth,
  requireOwner,
  requirePermission,
  ROLES,
  validatePassword,
  validateUsername,
} from '../auth.ts';
import { assignTrackNumbers, importSeed, querySongs, refreshGroup, toSongDTO } from '../music/catalog.ts';
import { importRecords, lastSyncRuns, parseSheet, runSync, syncStatus } from '../services/tracker.ts';

const router = express.Router();

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, env.UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, '') || '.bin';
    cb(null, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`);
  },
});
const upload = multer({ storage, limits: { fileSize: env.MAX_UPLOAD_BYTES } });

router.use(requireAuth);

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------
router.get('/overview', requirePermission('catalog.manage'), (_req, res) => {
  const counts = {
    songs: get("SELECT COUNT(*) AS c FROM songs WHERE status = 'active'")?.c ?? 0,
    primaries: get('SELECT COUNT(*) AS c FROM songs WHERE is_primary = 1')?.c ?? 0,
    versions: get('SELECT COUNT(*) AS c FROM songs WHERE status != \'removed\'')?.c ?? 0,
    removed: get("SELECT COUNT(*) AS c FROM songs WHERE status = 'removed'")?.c ?? 0,
    unavailable: get("SELECT COUNT(*) AS c FROM songs WHERE status = 'unavailable'")?.c ?? 0,
    eras: get('SELECT COUNT(*) AS c FROM eras')?.c ?? 0,
    albums: get('SELECT COUNT(*) AS c FROM albums')?.c ?? 0,
    users: get('SELECT COUNT(*) AS c FROM users WHERE deleted_at IS NULL')?.c ?? 0,
    sources: get('SELECT COUNT(*) AS c FROM song_sources')?.c ?? 0,
    brokenSources: get("SELECT COUNT(*) AS c FROM song_sources WHERE status = 'broken'")?.c ?? 0,
    announcements: get('SELECT COUNT(*) AS c FROM announcements')?.c ?? 0,
    plays: get('SELECT COUNT(*) AS c FROM play_events')?.c ?? 0,
  };
  res.json({
    counts,
    sync: syncStatus(),
    recentSync: lastSyncRuns(5),
    recentActivity: auditList(25),
    roles: listRoles(),
    duplicateGroups: all(
      `SELECT group_key, COUNT(*) AS versions FROM songs WHERE status != 'removed' GROUP BY group_key HAVING versions > 1 ORDER BY versions DESC LIMIT 25`,
    ),
    eras: all(
      `SELECT e.slug, e.name, (SELECT COUNT(*) FROM songs s WHERE s.era_id = e.id AND s.is_primary = 1 AND s.status='active') AS tracks
       FROM eras e ORDER BY e.sort_order`,
    ),
  });
});

// ---------------------------------------------------------------------------
// Songs
// ---------------------------------------------------------------------------
router.get('/songs', requirePermission('catalog.manage'), (req, res) => {
  const q = req.query;
  const result = querySongs({
    q: q.q ? String(q.q) : undefined,
    era: q.era ? String(q.era) : undefined,
    quality: q.quality ? String(q.quality) : undefined,
    type: q.type ? String(q.type) : undefined,
    availability: q.availability ? String(q.availability) : undefined,
    sort: (q.sort as any) || 'recent',
    page: Number(q.page) || 1,
    perPage: Number(q.perPage) || 50,
    includeVersions: q.versions !== '0',
    includeUnavailable: q.availability === 'all' || q.includeUnavailable === '1' || q.status === 'removed' || q.status === 'all',
    status: q.status === 'removed' || q.status === 'all' ? String(q.status) : undefined,
  });
  res.json({ ...result, eras: all('SELECT slug, name FROM eras ORDER BY sort_order') });
});

const sourceSchema = z.object({
  url: z.string().url(),
  quality: z.string().max(40).optional(),
  availability: z.string().max(40).optional(),
  tracker: z.string().max(40).optional(),
});

const songCreateSchema = z.object({
  title: z.string().min(1).max(200),
  eraSlug: z.string().min(1),
  altTitles: z.array(z.string().max(120)).max(20).optional(),
  producers: z.array(z.string().max(80)).max(12).optional(),
  features: z.array(z.string().max(80)).max(12).optional(),
  lengthSeconds: z.number().int().min(0).max(7200).nullable().optional(),
  songType: z.string().max(40).optional(),
  availability: z.string().max(40).optional(),
  quality: z.string().max(40).optional(),
  versionLabel: z.string().max(20).optional(),
  tags: z.array(z.string().max(30)).max(20).optional(),
  notes: z.string().max(4000).optional(),
  recordingDate: z.string().max(40).optional(),
  sourceUrl: z.string().url().optional(),
});

router.post('/songs', requirePermission('catalog.manage'), (req, res) => {
  const parsed = songCreateSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
  const era = get('SELECT id FROM eras WHERE slug = ?', parsed.data.eraSlug);
  if (!era) return res.status(400).json({ error: 'Unknown era' });
  const album = get('SELECT id FROM albums WHERE slug = ?', `${parsed.data.eraSlug}-sessions`);
  const groupKey = `${parsed.data.eraSlug}:${slugify(parsed.data.title).replace(/-/g, '')}`;
  let slug = slugify(parsed.data.title) || 'track';
  let n = 2;
  while (get('SELECT id FROM songs WHERE slug = ?', slug)) slug = `${slugify(parsed.data.title)}-${n++}`;
  run(
    `INSERT INTO songs (slug, title, alt_titles, group_key, version_label, era_id, album_id, producers, features,
      length_seconds, song_type, availability, quality, tags, notes, recording_date, origin, manual_fields, import_date)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, datetime('now'))`,
    slug,
    parsed.data.title,
    json(parsed.data.altTitles ?? []),
    groupKey,
    parsed.data.versionLabel ?? null,
    era.id,
    album?.id ?? null,
    json(parsed.data.producers ?? []),
    json(parsed.data.features ?? []),
    parsed.data.lengthSeconds ?? null,
    parsed.data.songType ?? null,
    parsed.data.availability ?? 'Full',
    parsed.data.quality ?? 'Unknown',
    json(parsed.data.tags ?? []),
    parsed.data.notes ?? null,
    parsed.data.recordingDate ?? null,
    json(['title', 'producers', 'features', 'length', 'era', 'quality', 'availability']),
  );
  const song = get('SELECT * FROM songs WHERE slug = ?', slug);
  if (parsed.data.sourceUrl) {
    run(
      `INSERT INTO song_sources (song_id, url, host, source_tracker, quality, availability, score, is_selected, status)
       VALUES (?, ?, ?, 'manual', ?, ?, 80, 1, 'unknown')`,
      song.id,
      parsed.data.sourceUrl,
      (() => {
        try {
          return new URL(parsed.data.sourceUrl!).hostname;
        } catch {
          return null;
        }
      })(),
      parsed.data.quality ?? null,
      parsed.data.availability ?? null,
    );
    const src = get('SELECT id FROM song_sources WHERE song_id = ? ORDER BY id DESC LIMIT 1', song.id);
    run('UPDATE songs SET selected_source_id = ? WHERE id = ?', src.id, song.id);
  }
  refreshGroup(groupKey);
  audit({ actorId: req.user!.id, action: 'song.create', entity: 'song', entityId: song.id, after: parsed.data, ip: req.ip });
  res.status(201).json({ song: toSongDTO(get('SELECT * FROM songs WHERE id = ?', song.id)) });
});

const songUpdateSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  altTitles: z.array(z.string().max(120)).max(20).optional(),
  eraSlug: z.string().optional(),
  albumSlug: z.string().optional(),
  producers: z.array(z.string().max(80)).max(12).optional(),
  features: z.array(z.string().max(80)).max(12).optional(),
  lengthSeconds: z.number().int().min(0).max(7200).nullable().optional(),
  songType: z.string().max(40).optional(),
  availability: z.string().max(40).optional(),
  quality: z.string().max(40).optional(),
  versionLabel: z.string().max(20).nullable().optional(),
  tags: z.array(z.string().max(30)).max(30).optional(),
  notes: z.string().max(4000).optional(),
  lyrics: z.string().max(20000).nullable().optional(),
  syncedLyrics: z.array(z.object({ time: z.number(), text: z.string().max(500) })).max(500).optional(),
  recordingDate: z.string().max(40).optional(),
  trackNumber: z.number().int().min(0).max(500).optional(),
  isPrimary: z.boolean().optional(),
  bpm: z.number().min(0).max(400).nullable().optional(),
});

router.patch('/songs/:id', requirePermission('catalog.manage'), (req, res) => {
  const id = Number(req.params.id);
  const before = get('SELECT * FROM songs WHERE id = ?', id);
  if (!before) return res.status(404).json({ error: 'Song not found' });
  const parsed = songUpdateSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
  const data = parsed.data;
  const manual = new Set(jsonParse<string[]>(before.manual_fields, []));
  const sets: string[] = [];
  const values: any[] = [];
  const set = (column: string, value: any, manualField?: string) => {
    sets.push(`${column} = ?`);
    values.push(value);
    if (manualField) manual.add(manualField);
  };
  if (data.title !== undefined) set('title', data.title, 'title');
  if (data.altTitles !== undefined) set('alt_titles', json(data.altTitles), 'alt_titles');
  if (data.producers !== undefined) set('producers', json(data.producers), 'producers');
  if (data.features !== undefined) set('features', json(data.features), 'features');
  if (data.lengthSeconds !== undefined) set('length_seconds', data.lengthSeconds, 'length');
  if (data.songType !== undefined) set('song_type', data.songType, 'type');
  if (data.availability !== undefined) set('availability', data.availability, 'availability');
  if (data.quality !== undefined) set('quality', data.quality, 'quality');
  if (data.versionLabel !== undefined) set('version_label', data.versionLabel, 'version');
  if (data.tags !== undefined) set('tags', json(data.tags), 'tags');
  if (data.notes !== undefined) set('notes', data.notes, 'notes');
  if (data.lyrics !== undefined) set('lyrics', data.lyrics, 'lyrics');
  if (data.syncedLyrics !== undefined) set('synced_lyrics', json(data.syncedLyrics), 'lyrics');
  if (data.recordingDate !== undefined) set('recording_date', data.recordingDate, 'recording_date');
  if (data.bpm !== undefined) set('bpm', data.bpm, 'bpm');
  if (data.trackNumber !== undefined) set('track_number', data.trackNumber);
  if (data.isPrimary === true) {
    run('UPDATE songs SET is_primary = 0 WHERE group_key = ?', before.group_key);
    set('is_primary', 1);
  }
  if (data.eraSlug !== undefined) {
    const era = get('SELECT id FROM eras WHERE slug = ?', data.eraSlug);
    if (!era) return res.status(400).json({ error: 'Unknown era' });
    set('era_id', era.id, 'era');
    const album = get('SELECT id FROM albums WHERE slug = ?', `${data.eraSlug}-sessions`);
    set('album_id', album?.id ?? null, 'album');
  }
  if (data.albumSlug !== undefined) {
    const album = get('SELECT id FROM albums WHERE slug = ?', data.albumSlug);
    set('album_id', album?.id ?? null, 'album');
  }
  if (!sets.length) return res.json({ song: toSongDTO(before), unchanged: true });
  sets.push('manual_fields = ?');
  values.push(json([...manual]));
  sets.push("updated_at = datetime('now')");
  run(`UPDATE songs SET ${sets.join(', ')} WHERE id = ?`, ...values, id);
  refreshGroup(before.group_key);
  if (data.eraSlug && data.eraSlug !== get('SELECT slug FROM eras WHERE id = ?', before.era_id)?.slug) {
    assignTrackNumbers(data.eraSlug);
  }
  const after = get('SELECT * FROM songs WHERE id = ?', id);
  audit({ actorId: req.user!.id, action: 'song.update', entity: 'song', entityId: id, before: toSongDTO(before), after: toSongDTO(after), ip: req.ip });
  res.json({ song: toSongDTO(after) });
});

router.delete('/songs/:id', requirePermission('catalog.manage'), (req, res) => {
  const id = Number(req.params.id);
  const before = get('SELECT * FROM songs WHERE id = ?', id);
  if (!before) return res.status(404).json({ error: 'Song not found' });
  run("UPDATE songs SET status = 'removed', is_primary = 0, updated_at = datetime('now') WHERE id = ?", id);
  refreshGroup(before.group_key);
  audit({ actorId: req.user!.id, action: 'song.remove', entity: 'song', entityId: id, before: toSongDTO(before), ip: req.ip });
  res.json({ ok: true });
});

router.post('/songs/:id/restore', requirePermission('catalog.manage'), (req, res) => {
  const id = Number(req.params.id);
  const before = get('SELECT * FROM songs WHERE id = ?', id);
  if (!before) return res.status(404).json({ error: 'Song not found' });
  run("UPDATE songs SET status = 'active', updated_at = datetime('now') WHERE id = ?", id);
  refreshGroup(before.group_key);
  audit({ actorId: req.user!.id, action: 'song.restore', entity: 'song', entityId: id, ip: req.ip });
  res.json({ ok: true });
});

/** Bulk edit: era change, tag ops, quality, remove/restore. */
const bulkSchema = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(500),
  action: z.enum(['setEra', 'addTag', 'removeTag', 'setTags', 'setQuality', 'remove', 'restore', 'setAvailability']),
  value: z.string().max(80).optional(),
});

router.post('/songs/bulk', requirePermission('catalog.manage'), (req, res) => {
  const parsed = bulkSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid input' });
  const { ids, action, value } = parsed.data;
  const snapshots = all(`SELECT * FROM songs WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids);
  // Bulk edits are manual corrections: record the touched fields so the next
  // tracker sync never overwrites them.
  const markManual = (song: any, fields: string[]) => {
    const manual = new Set([...jsonParse<string[]>(song.manual_fields, []), ...fields]);
    run("UPDATE songs SET manual_fields = ?, updated_at = datetime('now') WHERE id = ?", json([...manual]), song.id);
  };
  tx(() => {
    for (const song of snapshots) {
      if (action === 'setEra' && value) {
        const era = get('SELECT id FROM eras WHERE slug = ?', value);
        if (era) {
          const album = get('SELECT id FROM albums WHERE slug = ?', `${value}-sessions`);
          run('UPDATE songs SET era_id = ?, album_id = ? WHERE id = ?', era.id, album?.id ?? null, song.id);
          markManual(song, ['era']);
        }
      }
      if (action === 'addTag' && value) {
        const tags = new Set(jsonParse<string[]>(song.tags, []));
        tags.add(value);
        run('UPDATE songs SET tags = ? WHERE id = ?', json([...tags]), song.id);
        markManual(song, ['tags']);
      }
      if (action === 'setTags' && value) {
        const tags = String(value).split(',').map((t) => t.trim()).filter(Boolean);
        run('UPDATE songs SET tags = ? WHERE id = ?', json(tags), song.id);
        markManual(song, ['tags']);
      }
      if (action === 'removeTag' && value) {
        const tags = jsonParse<string[]>(song.tags, []).filter((t) => t !== value);
        run('UPDATE songs SET tags = ? WHERE id = ?', json(tags), song.id);
        markManual(song, ['tags']);
      }
      if (action === 'setQuality' && value) {
        run('UPDATE songs SET quality = ? WHERE id = ?', value, song.id);
        markManual(song, ['quality']);
      }
      if (action === 'setAvailability' && value) {
        run('UPDATE songs SET availability = ? WHERE id = ?', value, song.id);
        markManual(song, ['availability']);
      }
      if (action === 'remove') run("UPDATE songs SET status = 'removed', is_primary = 0 WHERE id = ?", song.id);
      if (action === 'restore') run("UPDATE songs SET status = 'active' WHERE id = ?", song.id);
      refreshGroup(song.group_key);
    }
  });
  audit({ actorId: req.user!.id, action: `song.bulk.${action}`, entity: 'song', entityId: ids.join(','), before: snapshots.map(toSongDTO), after: { action, value }, ip: req.ip });
  res.json({ ok: true, affected: snapshots.length });
});

/** Merge duplicates: move every source into the target, keep the source rows as tombstones. */
router.post('/songs/merge', requirePermission('catalog.manage'), (req, res) => {
  const targetId = Number(req.body?.targetId);
  const sourceIds = Array.isArray(req.body?.sourceIds) ? req.body.sourceIds.map(Number).filter((n: number) => n !== targetId) : [];
  const target = get('SELECT * FROM songs WHERE id = ?', targetId);
  if (!target || !sourceIds.length) return res.status(400).json({ error: 'Invalid merge request' });
  const sources = all(`SELECT * FROM songs WHERE id IN (${sourceIds.map(() => '?').join(',')})`, ...sourceIds);
  tx(() => {
    for (const source of sources) {
      for (const src of all('SELECT * FROM song_sources WHERE song_id = ?', source.id)) {
        if (get('SELECT id FROM song_sources WHERE song_id = ? AND url = ?', targetId, src.url)) continue;
        run('UPDATE song_sources SET song_id = ? WHERE id = ?', targetId, src.id);
      }
      run("UPDATE songs SET status = 'removed', merged_into_id = ?, is_primary = 0 WHERE id = ?", targetId, source.id);
    }
  });
  refreshGroup(target.group_key);
  audit({ actorId: req.user!.id, action: 'song.merge', entity: 'song', entityId: targetId, before: sources.map(toSongDTO), after: { targetId }, ip: req.ip });
  res.json({ ok: true, merged: sources.length });
});

/** Split: pull one version out of a group (undo an incorrect merge/split). */
router.post('/songs/:id/split', requirePermission('catalog.manage'), (req, res) => {
  const id = Number(req.params.id);
  const song = get('SELECT * FROM songs WHERE id = ?', id);
  if (!song) return res.status(404).json({ error: 'Song not found' });
  const era = get('SELECT slug FROM eras WHERE id = ?', song.era_id);
  const newGroup = `${era?.slug ?? 'misc'}:${slugify(song.title).replace(/-/g, '')}-split${id}`;
  run('UPDATE songs SET group_key = ?, is_primary = 1, merged_into_id = NULL WHERE id = ?', newGroup, id);
  refreshGroup(song.group_key);
  audit({ actorId: req.user!.id, action: 'song.split', entity: 'song', entityId: id, before: song.group_key, after: newGroup, ip: req.ip });
  res.json({ ok: true, groupKey: newGroup });
});

// --- audio sources ----------------------------------------------------------
router.post('/songs/:id/sources', requirePermission('catalog.manage'), (req, res) => {
  const id = Number(req.params.id);
  const song = get('SELECT * FROM songs WHERE id = ?', id);
  if (!song) return res.status(404).json({ error: 'Song not found' });
  const parsed = sourceSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid source URL' });
  const host = new URL(parsed.data.url).hostname;
  const existing = get('SELECT * FROM song_sources WHERE song_id = ? AND url = ?', id, parsed.data.url);
  if (!existing) {
    run(
      `INSERT INTO song_sources (song_id, url, host, source_tracker, quality, availability, score, status)
       VALUES (?, ?, ?, ?, ?, ?, 70, 'unknown')`,
      id,
      parsed.data.url,
      host,
      parsed.data.tracker ?? 'manual',
      parsed.data.quality ?? song.quality,
      parsed.data.availability ?? song.availability,
    );
  } else if (parsed.data.quality) {
    run('UPDATE song_sources SET quality = ? WHERE id = ?', parsed.data.quality, existing.id);
  }
  run('UPDATE songs SET manual_fields = ? WHERE id = ?', json([...new Set([...jsonParse<string[]>(song.manual_fields, []), 'sources'])]), id);
  refreshGroup(song.group_key);
  audit({ actorId: req.user!.id, action: 'source.create', entity: 'song', entityId: id, after: parsed.data, ip: req.ip });
  const source = get('SELECT * FROM song_sources WHERE song_id = ? AND url = ?', id, parsed.data.url);
  res.status(existing ? 200 : 201).json({ source, sources: all('SELECT * FROM song_sources WHERE song_id = ?', id) });
});

router.patch('/sources/:sourceId', requirePermission('catalog.manage'), (req, res) => {
  const id = Number(req.params.sourceId);
  const source = get('SELECT * FROM song_sources WHERE id = ?', id);
  if (!source) return res.status(404).json({ error: 'Source not found' });
  if (req.body?.url) run('UPDATE song_sources SET url = ? WHERE id = ?', String(req.body.url), id);
  if (req.body?.quality) run('UPDATE song_sources SET quality = ? WHERE id = ?', String(req.body.quality), id);
  if (req.body?.selectNow) {
    run('UPDATE song_sources SET is_selected = 0 WHERE song_id = ?', source.song_id);
    run('UPDATE song_sources SET is_selected = 1, status = ? WHERE id = ?', 'unknown', id);
    run('UPDATE songs SET selected_source_id = ? WHERE id = ?', id, source.song_id);
  }
  audit({ actorId: req.user!.id, action: 'source.update', entity: 'song', entityId: source.song_id, after: req.body, ip: req.ip });
  res.json({ sources: all('SELECT * FROM song_sources WHERE song_id = ?', source.song_id) });
});

router.delete('/sources/:sourceId', requirePermission('catalog.manage'), (req, res) => {
  const source = get('SELECT * FROM song_sources WHERE id = ?', Number(req.params.sourceId));
  if (!source) return res.status(404).json({ error: 'Source not found' });
  run('DELETE FROM song_sources WHERE id = ?', source.id);
  const song = get('SELECT * FROM songs WHERE id = ?', source.song_id);
  if (song) refreshGroup(song.group_key);
  audit({ actorId: req.user!.id, action: 'source.delete', entity: 'song', entityId: source.song_id, before: source, ip: req.ip });
  res.json({ ok: true });
});

// --- uploads ----------------------------------------------------------------
router.post('/upload/audio', requirePermission('catalog.manage'), upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  const url = `/api/audio/local/${req.file.filename}`;
  const songId = Number(req.body?.songId);
  if (songId && get('SELECT id FROM songs WHERE id = ?', songId)) {
    run(
      `INSERT INTO song_sources (song_id, url, host, source_tracker, quality, availability, score, status, is_selected)
       VALUES (?, ?, 'cartifm-local', 'upload', ?, 'Full', 200, 'ok', 1)`,
      songId,
      url,
      req.body?.quality ?? 'Lossless',
    );
    run('UPDATE song_sources SET is_selected = 0 WHERE song_id = ? AND url != ?', songId, url);
    const src = get('SELECT id FROM song_sources WHERE song_id = ? AND url = ?', songId, url);
    run('UPDATE songs SET selected_source_id = ? WHERE id = ?', src.id, songId);
    const song = get('SELECT * FROM songs WHERE id = ?', songId);
    refreshGroup(song.group_key);
    audit({ actorId: req.user!.id, action: 'source.upload', entity: 'song', entityId: songId, after: { url }, ip: req.ip });
  }
  res.status(201).json({ url, size: req.file.size, originalName: req.file.originalname });
});

router.post('/upload/artwork', requirePermission('album.manage'), upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  const url = `/api/audio/local/${req.file.filename}`;
  const { eraSlug, albumSlug, attribution } = req.body ?? {};
  if (eraSlug) {
    run(
      'UPDATE eras SET cover_url = ?, cover_source = ?, cover_attribution = ?, updated_at = datetime(\'now\') WHERE slug = ?',
      url,
      'upload',
      attribution ?? null,
      String(eraSlug),
    );
  }
  if (albumSlug) {
    run("UPDATE albums SET cover_url = ?, cover_source = 'upload', updated_at = datetime('now') WHERE slug = ?", url, String(albumSlug));
  }
  audit({ actorId: req.user!.id, action: 'artwork.upload', entity: eraSlug ? 'era' : 'album', entityId: eraSlug ?? albumSlug, after: { url, attribution }, ip: req.ip });
  res.status(201).json({ url });
});

// ---------------------------------------------------------------------------
// Eras & albums
// ---------------------------------------------------------------------------
const eraSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  year: z.string().max(40).optional(),
  description: z.string().max(4000).optional(),
  coverUrl: z.string().max(500).optional(),
  coverAttribution: z.string().max(300).optional(),
  accent: z.string().max(20).optional(),
  sortOrder: z.number().int().optional(),
});

router.patch('/eras/:slug', requirePermission('album.manage'), (req, res) => {
  const era = get('SELECT * FROM eras WHERE slug = ?', String(req.params.slug));
  if (!era) return res.status(404).json({ error: 'Era not found' });
  const parsed = eraSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid input' });
  const d = parsed.data;
  if (d.name !== undefined) run('UPDATE eras SET name = ? WHERE id = ?', d.name, era.id);
  if (d.year !== undefined) run('UPDATE eras SET year = ? WHERE id = ?', d.year, era.id);
  if (d.description !== undefined) run('UPDATE eras SET description = ? WHERE id = ?', d.description, era.id);
  if (d.coverUrl !== undefined) run('UPDATE eras SET cover_url = ?, cover_source = ? WHERE id = ?', d.coverUrl, 'manual', era.id);
  if (d.coverAttribution !== undefined)
    run('UPDATE eras SET cover_attribution = ? WHERE id = ?', d.coverAttribution, era.id);
  if (d.accent !== undefined) run('UPDATE eras SET accent = ? WHERE id = ?', d.accent, era.id);
  if (d.sortOrder !== undefined) run('UPDATE eras SET sort_order = ? WHERE id = ?', d.sortOrder, era.id);
  run("UPDATE eras SET updated_at = datetime('now') WHERE id = ?", era.id);
  audit({ actorId: req.user!.id, action: 'era.update', entity: 'era', entityId: era.slug, before: era, after: d, ip: req.ip });
  res.json({ era: get('SELECT * FROM eras WHERE id = ?', era.id) });
});

const albumSchema = z.object({
  title: z.string().min(1).max(160),
  eraSlug: z.string().optional(),
  year: z.string().max(40).optional(),
  kind: z.enum(['sessions', 'official', 'compilation', 'mixtape']).optional(),
  description: z.string().max(4000).optional(),
  coverUrl: z.string().max(500).optional(),
});

router.post('/albums', requirePermission('album.manage'), (req, res) => {
  const parsed = albumSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid input' });
  const era = parsed.data.eraSlug ? get('SELECT id FROM eras WHERE slug = ?', parsed.data.eraSlug) : null;
  let slug = slugify(parsed.data.title) || 'album';
  let n = 2;
  while (get('SELECT id FROM albums WHERE slug = ?', slug)) slug = `${slugify(parsed.data.title)}-${n++}`;
  run(
    `INSERT INTO albums (slug, title, era_id, year, kind, description, cover_url, cover_source)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'manual')`,
    slug,
    parsed.data.title,
    era?.id ?? null,
    parsed.data.year ?? null,
    parsed.data.kind ?? 'sessions',
    parsed.data.description ?? null,
    parsed.data.coverUrl ?? null,
  );
  const album = get('SELECT * FROM albums WHERE slug = ?', slug);
  audit({ actorId: req.user!.id, action: 'album.create', entity: 'album', entityId: album.id, after: parsed.data, ip: req.ip });
  res.status(201).json({ album });
});

router.patch('/albums/:id', requirePermission('album.manage'), (req, res) => {
  const album = get('SELECT * FROM albums WHERE id = ?', Number(req.params.id));
  if (!album) return res.status(404).json({ error: 'Album not found' });
  const d = req.body ?? {};
  if (d.title) run('UPDATE albums SET title = ? WHERE id = ?', String(d.title), album.id);
  if (d.year !== undefined) run('UPDATE albums SET year = ? WHERE id = ?', String(d.year), album.id);
  if (d.description !== undefined) run('UPDATE albums SET description = ? WHERE id = ?', String(d.description), album.id);
  if (d.coverUrl !== undefined) run("UPDATE albums SET cover_url = ?, cover_source = 'manual' WHERE id = ?", String(d.coverUrl), album.id);
  if (d.eraSlug) {
    const era = get('SELECT id FROM eras WHERE slug = ?', String(d.eraSlug));
    if (era) run('UPDATE albums SET era_id = ? WHERE id = ?', era.id, album.id);
  }
  run("UPDATE albums SET updated_at = datetime('now') WHERE id = ?", album.id);
  audit({ actorId: req.user!.id, action: 'album.update', entity: 'album', entityId: album.id, before: album, after: d, ip: req.ip });
  res.json({ album: get('SELECT * FROM albums WHERE id = ?', album.id) });
});

router.delete('/albums/:id', requirePermission('album.manage'), (req, res) => {
  const album = get('SELECT * FROM albums WHERE id = ?', Number(req.params.id));
  if (!album) return res.status(404).json({ error: 'Album not found' });
  run('UPDATE songs SET album_id = NULL WHERE album_id = ?', album.id);
  run('DELETE FROM albums WHERE id = ?', album.id);
  audit({ actorId: req.user!.id, action: 'album.delete', entity: 'album', entityId: album.id, before: album, ip: req.ip });
  res.json({ ok: true });
});

/** Reorder a tracklist: body { songIds: [...] } */
router.put('/albums/:id/tracks', requirePermission('album.manage'), (req, res) => {
  const album = get('SELECT * FROM albums WHERE id = ?', Number(req.params.id));
  if (!album) return res.status(404).json({ error: 'Album not found' });
  const ids = Array.isArray(req.body?.songIds) ? req.body.songIds.map(Number) : [];
  ids.forEach((songId: number, index: number) => run('UPDATE songs SET track_number = ? WHERE id = ? AND album_id = ?', index + 1, songId, album.id));
  audit({ actorId: req.user!.id, action: 'album.reorder', entity: 'album', entityId: album.id, after: { ids }, ip: req.ip });
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Announcements
// ---------------------------------------------------------------------------
const announcementSchema = z.object({
  title: z.string().min(3).max(160),
  body: z.string().min(3).max(8000),
  imageUrl: z.string().max(600).optional(),
  category: z.string().max(40).optional(),
  priority: z.number().int().min(0).max(10).optional(),
  pinned: z.boolean().optional(),
  status: z.enum(['draft', 'published', 'archived']).optional(),
  publishAt: z.string().max(40).optional(),
});

router.get('/announcements', requirePermission('announcement.manage'), (_req, res) => {
  res.json({ announcements: all('SELECT * FROM announcements ORDER BY pinned DESC, priority DESC, publish_at DESC') });
});

router.post('/announcements', requirePermission('announcement.manage'), (req, res) => {
  const parsed = announcementSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
  const d = parsed.data;
  run(
    `INSERT INTO announcements (title, body, image_url, category, priority, pinned, status, publish_at, author_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')), ?)`,
    d.title,
    d.body,
    d.imageUrl ?? null,
    d.category ?? 'general',
    d.priority ?? 0,
    d.pinned ? 1 : 0,
    d.status ?? 'published',
    d.publishAt ?? null,
    req.user!.id,
  );
  const row = get('SELECT * FROM announcements ORDER BY id DESC LIMIT 1');
  audit({ actorId: req.user!.id, action: 'announcement.create', entity: 'announcement', entityId: row.id, after: d, ip: req.ip });
  res.status(201).json({ announcement: row });
});

router.patch('/announcements/:id', requirePermission('announcement.manage'), (req, res) => {
  const row = get('SELECT * FROM announcements WHERE id = ?', Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'Announcement not found' });
  const parsed = announcementSchema.partial().safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid input' });
  const d = parsed.data;
  if (d.title !== undefined) run('UPDATE announcements SET title = ? WHERE id = ?', d.title, row.id);
  if (d.body !== undefined) run('UPDATE announcements SET body = ? WHERE id = ?', d.body, row.id);
  if (d.imageUrl !== undefined) run('UPDATE announcements SET image_url = ? WHERE id = ?', d.imageUrl, row.id);
  if (d.category !== undefined) run('UPDATE announcements SET category = ? WHERE id = ?', d.category, row.id);
  if (d.priority !== undefined) run('UPDATE announcements SET priority = ? WHERE id = ?', d.priority, row.id);
  if (d.pinned !== undefined) run('UPDATE announcements SET pinned = ? WHERE id = ?', d.pinned ? 1 : 0, row.id);
  if (d.status !== undefined) run('UPDATE announcements SET status = ? WHERE id = ?', d.status, row.id);
  if (d.publishAt !== undefined) run('UPDATE announcements SET publish_at = ? WHERE id = ?', d.publishAt, row.id);
  run("UPDATE announcements SET updated_at = datetime('now') WHERE id = ?", row.id);
  audit({ actorId: req.user!.id, action: 'announcement.update', entity: 'announcement', entityId: row.id, before: row, after: d, ip: req.ip });
  res.json({ announcement: get('SELECT * FROM announcements WHERE id = ?', row.id) });
});

router.delete('/announcements/:id', requirePermission('announcement.manage'), (req, res) => {
  const row = get('SELECT * FROM announcements WHERE id = ?', Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'Announcement not found' });
  run('DELETE FROM announcements WHERE id = ?', row.id);
  audit({ actorId: req.user!.id, action: 'announcement.delete', entity: 'announcement', entityId: row.id, before: row, ip: req.ip });
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Users & roles
// ---------------------------------------------------------------------------
router.get('/users', requirePermission('user.manage'), (req, res) => {
  const q = String(req.query.q ?? '').trim();
  const like = `%${q}%`;
  const rows = all(
    `SELECT u.*, (SELECT COUNT(*) FROM play_events p WHERE p.user_id = u.id) AS plays
     FROM users u WHERE u.deleted_at IS NULL AND (u.username LIKE ? OR u.display_name LIKE ?)
     ORDER BY CASE u.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'announcer' THEN 2 WHEN 'moderator' THEN 3 ELSE 4 END, u.created_at DESC LIMIT 200`,
    like,
    like,
  );
  res.json({ users: rows.map((r) => ({ ...publicUser(r), plays: r.plays, lastSeenAt: r.last_seen_at })) });
});

router.patch('/users/:id/role', requirePermission('role.assign'), (req, res) => {
  const id = Number(req.params.id);
  const role = String(req.body?.role ?? '');
  if (!ROLES.includes(role as any)) return res.status(400).json({ error: 'Unknown role' });
  if (role === 'owner') return res.status(403).json({ error: 'Owner can only be claimed through the bootstrap flow' });
  const target = get('SELECT * FROM users WHERE id = ? AND deleted_at IS NULL', id);
  if (!target) return res.status(404).json({ error: 'User not found' });
  if (target.role === 'owner') return res.status(403).json({ error: 'The owner role cannot be changed' });
  if (req.user!.role !== 'owner' && !hasPermission(req.user!.role, 'role.assign')) {
    return res.status(403).json({ error: 'Missing permission: role.assign' });
  }
  run("UPDATE users SET role = ?, updated_at = datetime('now') WHERE id = ?", role, id);
  audit({ actorId: req.user!.id, action: 'user.role', entity: 'user', entityId: id, before: { role: target.role }, after: { role }, ip: req.ip });
  res.json({ user: publicUser(get('SELECT * FROM users WHERE id = ?', id)) });
});

router.post('/users/:id/reset-password', requireOwner, (req, res) => {
  const id = Number(req.params.id);
  const password = String(req.body?.password ?? '');
  const error = validatePassword(password);
  if (error) return res.status(400).json({ error });
  const target = get('SELECT * FROM users WHERE id = ? AND deleted_at IS NULL', id);
  if (!target) return res.status(404).json({ error: 'User not found' });
  run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(password), id);
  audit({ actorId: req.user!.id, action: 'user.password.reset', entity: 'user', entityId: id, ip: req.ip });
  res.json({ ok: true });
});

router.delete('/users/:id', requireOwner, (req, res) => {
  const id = Number(req.params.id);
  const target = get('SELECT * FROM users WHERE id = ?', id);
  if (!target) return res.status(404).json({ error: 'User not found' });
  if (target.role === 'owner') return res.status(400).json({ error: 'The owner account cannot be deleted' });
  run("UPDATE users SET deleted_at = datetime('now'), email = NULL WHERE id = ?", id);
  audit({ actorId: req.user!.id, action: 'user.delete', entity: 'user', entityId: id, before: publicUser(target), ip: req.ip });
  res.json({ ok: true });
});

router.post('/users', requirePermission('user.manage'), (req, res) => {
  const username = String(req.body?.username ?? '').toLowerCase().trim();
  const password = String(req.body?.password ?? '');
  const role = String(req.body?.role ?? 'member');
  const usernameError = validateUsername(username);
  if (usernameError) return res.status(400).json({ error: usernameError });
  const passwordError = validatePassword(password);
  if (passwordError) return res.status(400).json({ error: passwordError });
  if (!ROLES.includes(role as any) || role === 'owner') return res.status(400).json({ error: 'Invalid role' });
  if (get('SELECT id FROM users WHERE username = ?', username)) return res.status(409).json({ error: 'Username taken' });
  run(
    'INSERT INTO users (username, password_hash, display_name, role) VALUES (?, ?, ?, ?)',
    username,
    hashPassword(password),
    String(req.body?.displayName ?? username),
    role,
  );
  const row = get('SELECT * FROM users WHERE username = ?', username);
  audit({ actorId: req.user!.id, action: 'user.create', entity: 'user', entityId: row.id, after: { username, role }, ip: req.ip });
  res.status(201).json({ user: publicUser(row) });
});

// ---------------------------------------------------------------------------
// Settings, audit, sync, export, import
// ---------------------------------------------------------------------------
router.get('/settings', requirePermission('settings.manage'), (_req, res) => res.json({ settings: allSettings() }));

router.put('/settings', requirePermission('settings.manage'), (req, res) => {
  const entries = Object.entries(req.body ?? {});
  for (const [key, value] of entries) setSetting(key, value);
  audit({ actorId: req.user!.id, action: 'settings.update', entity: 'settings', after: Object.fromEntries(entries), ip: req.ip });
  res.json({ settings: allSettings() });
});

router.get('/audit', requirePermission('catalog.manage'), (req, res) => {
  res.json({ entries: auditList(Math.min(500, Number(req.query.limit) || 100), req.query.entity ? String(req.query.entity) : undefined) });
});

/** Undo a supported action from the audit log. */
router.post('/audit/:id/undo', requirePermission('catalog.manage'), (req, res) => {
  const entry = get('SELECT * FROM audit_log WHERE id = ?', Number(req.params.id));
  if (!entry) return res.status(404).json({ error: 'Audit entry not found' });
  // Raw row: the audit table stores snake_case columns.
  const entityId = entry.entity_id;
  const before = jsonParse<any>(entry.before, null);
  if (!before) return res.status(400).json({ error: 'This action has no restorable snapshot' });
  if (entry.entity === 'song') {
    const id = Number(entityId);
    const song = get('SELECT * FROM songs WHERE id = ?', id);
    if (!song) return res.status(404).json({ error: 'Song no longer exists' });
    if (entry.action === 'song.remove') {
      run("UPDATE songs SET status = 'active' WHERE id = ?", id);
    } else if (entry.action === 'song.update' || entry.action === 'song.create') {
      const title = before.title ?? song.title;
      run(
        `UPDATE songs SET title = ?, alt_titles = ?, length_seconds = ?, song_type = ?, availability = ?, quality = ?, notes = ?, tags = ? WHERE id = ?`,
        title,
        json(before.altTitles ?? []),
        before.lengthSeconds ?? null,
        before.type ?? null,
        before.availability ?? null,
        before.quality ?? null,
        before.notes ?? null,
        json(before.tags ?? []),
        id,
      );
    }
    refreshGroup(song.group_key);
    audit({ actorId: req.user!.id, action: 'audit.undo', entity: 'song', entityId: id, before: entry.action, ip: req.ip });
    return res.json({ ok: true });
  }
  // Restore an audio source row that was deleted from a song.
  if (entry.entity === 'song' && (entry.action === 'source.delete' || entry.action === 'source.update') && before?.url) {
    const songId = Number(entityId);
    if (!get('SELECT id FROM songs WHERE id = ?', songId)) return res.status(404).json({ error: 'Song no longer exists' });
    const existing = get('SELECT id FROM song_sources WHERE song_id = ? AND url = ?', songId, before.url);
    if (!existing) {
      run(
        'INSERT INTO song_sources (song_id, url, quality, availability, source_tracker, status, score, is_selected) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        songId,
        before.url,
        before.quality ?? null,
        before.availability ?? null,
        before.tracker ?? 'manual',
        'unknown',
        before.score ?? 50,
        before.is_selected ? 1 : 0,
      );
    }
    refreshGroup(get('SELECT group_key FROM songs WHERE id = ?', songId).group_key);
    audit({ actorId: req.user!.id, action: 'audit.undo', entity: 'song', entityId: songId, before: entry.action, ip: req.ip });
    return res.json({ ok: true, restoredSource: before.url });
  }

  // Bulk edits store the pre-edit DTO array in `before`.
  if (entry.entity === 'song' && entry.action.startsWith('song.bulk.') && Array.isArray(before)) {
    const action = entry.action.replace('song.bulk.', '');
    let restored = 0;
    tx(() => {
      for (const snapshot of before) {
        const song = get('SELECT * FROM songs WHERE id = ?', Number(snapshot.id));
        if (!song) continue;
        if (action === 'remove') {
          run("UPDATE songs SET status = 'active' WHERE id = ?", song.id);
        } else if (action === 'restore') {
          run("UPDATE songs SET status = 'removed', is_primary = 0 WHERE id = ?", song.id);
        } else if (action === 'setEra') {
          const era = get('SELECT id FROM eras WHERE slug = ?', snapshot.era?.slug ?? '');
          if (era) run('UPDATE songs SET era_id = ? WHERE id = ?', era.id, song.id);
        } else if (action === 'setQuality') {
          run('UPDATE songs SET quality = ? WHERE id = ?', snapshot.quality ?? null, song.id);
        } else if (action === 'setAvailability') {
          run('UPDATE songs SET availability = ? WHERE id = ?', snapshot.availability ?? null, song.id);
        } else if (['addTag', 'removeTag', 'setTags'].includes(action)) {
          run('UPDATE songs SET tags = ? WHERE id = ?', json(snapshot.tags ?? []), song.id);
        }
        refreshGroup(song.group_key);
        restored += 1;
      }
    });
    audit({ actorId: req.user!.id, action: 'audit.undo', entity: 'song', entityId: entityId, before: entry.action, ip: req.ip });
    return res.json({ ok: true, restored });
  }

  // Un-merge: bring the tombstoned source rows back into the catalog.
  if (entry.entity === 'song' && entry.action === 'song.merge' && Array.isArray(before)) {
    const groups = new Set<string>();
    tx(() => {
      for (const snapshot of before) {
        const song = get('SELECT * FROM songs WHERE id = ?', Number(snapshot.id));
        if (!song) continue;
        run("UPDATE songs SET status = 'active', merged_into_id = NULL WHERE id = ?", song.id);
        groups.add(song.group_key);
      }
      for (const groupKey of groups) refreshGroup(groupKey);
    });
    audit({ actorId: req.user!.id, action: 'audit.undo', entity: 'song', entityId: entityId, before: entry.action, ip: req.ip });
    return res.json({ ok: true, unmerged: before.length });
  }

  if (entry.entity === 'user' && entry.action === 'user.role' && before.role) {
    run("UPDATE users SET role = ? WHERE id = ?", before.role, Number(entityId));
    audit({ actorId: req.user!.id, action: 'audit.undo', entity: 'user', entityId: entityId, before: entry.action, ip: req.ip });
    return res.json({ ok: true });
  }
  if (entry.entity === 'announcement' && entry.action === 'announcement.update' && before?.title) {
    run(
      `UPDATE announcements SET title = ?, body = ?, image_url = ?, category = ?, priority = ?, pinned = ?, status = ?, publish_at = ? WHERE id = ?`,
      before.title,
      before.body ?? '',
      before.image_url ?? null,
      before.category ?? 'general',
      before.priority ?? 0,
      before.pinned ?? 0,
      before.status ?? 'published',
      before.publish_at ?? null,
      Number(entityId),
    );
    audit({ actorId: req.user!.id, action: 'audit.undo', entity: 'announcement', entityId: entityId, before: entry.action, ip: req.ip });
    return res.json({ ok: true });
  }

  if (entry.entity === 'announcement' && entry.action === 'announcement.delete') {
    run(
      `INSERT INTO announcements (title, body, image_url, category, priority, pinned, status, publish_at, author_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      before.title,
      before.body,
      before.image_url ?? null,
      before.category ?? 'general',
      before.priority ?? 0,
      before.pinned ?? 0,
      before.status ?? 'published',
      before.publish_at ?? null,
      before.author_id ?? null,
    );
    return res.json({ ok: true });
  }
  res.status(400).json({ error: `Undo is not supported for ${entry.entity}.${entry.action}` });
});

router.post('/sync', requirePermission('sync.run'), async (req, res) => {
  try {
    const result = await runSync();
    res.json(result);
  } catch (error: any) {
    res.status(502).json({ error: error?.message ?? 'Sync failed', hint: 'Google Sheets must be reachable from this server.' });
  }
});

router.post('/import/csv', requirePermission('sync.run'), (req, res) => {
  const csv = String(req.body?.csv ?? '');
  const sourceKey = String(req.body?.source ?? 'manual-csv');
  if (!csv.trim()) return res.status(400).json({ error: 'Empty CSV' });
  const parsed = parseSheet(csv, sourceKey);
  if (!parsed.records.length) return res.status(400).json({ error: 'No rows detected — expected tracker column layout' });
  const stats = importRecords(parsed.records, sourceKey);
  audit({ actorId: req.user!.id, action: 'catalog.import.csv', entity: 'catalog', after: stats, ip: req.ip });
  res.json({ ...stats, rows: parsed.rows });
});

router.post('/import/seed', requireOwner, (_req, res) => {
  const result = importSeed();
  audit({ actorId: _req.user!.id, action: 'catalog.import.seed', entity: 'catalog', after: { imported: result.imported }, ip: _req.ip });
  res.json({ imported: result.imported, updated: result.updated, skipped: result.skipped });
});

router.get('/export', requirePermission('catalog.manage'), (req, res) => {
  const format = String(req.query.format ?? 'json');
  const songs = querySongs({ perPage: 200, page: 1, includeVersions: true, includeUnavailable: true });
  const allSongs: any[] = [];
  for (let page = 1; page <= songs.totalPages; page++) {
    allSongs.push(...querySongs({ perPage: 200, page, includeVersions: true, includeUnavailable: true }).items);
  }
  const eras = all('SELECT * FROM eras ORDER BY sort_order');
  const albums = all('SELECT * FROM albums');
  const sources = all('SELECT * FROM song_sources');
  const exportedAt = new Date().toISOString();
  if (format === 'csv') {
    const header = ['id', 'title', 'era', 'version', 'quality', 'availability', 'type', 'length', 'producers', 'features', 'audioUrl', 'status'];
    const lines = allSongs.map((s) =>
      [
        s.id,
        s.title,
        s.era?.slug ?? '',
        s.versionLabel ?? '',
        s.quality ?? '',
        s.availability ?? '',
        s.type ?? '',
        s.lengthSeconds ?? '',
        s.producers.join('; '),
        s.features.join('; '),
        s.audio?.url ?? '',
        s.status,
      ]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(','),
    );
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename="cartifm-catalog-${Date.now()}.csv"`);
    return res.send([header.join(','), ...lines].join('\n'));
  }
  res.setHeader('content-type', 'application/json');
  res.setHeader('content-disposition', `attachment; filename="cartifm-catalog-${Date.now()}.json"`);
  res.send(JSON.stringify({ exportedAt, version: '0.5.0', eras, albums, songs: allSongs, sources }, null, 2));
});

export default router;
