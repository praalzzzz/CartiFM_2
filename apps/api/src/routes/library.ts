import express from 'express';
import { z } from 'zod';
import { all, get, run } from '../db.ts';
import { requireAuth } from '../auth.ts';
import { toSongDTO } from '../music/catalog.ts';
import { radio, recommend } from '../services/recommend.ts';
import { wrapped } from '../services/wrapped.ts';

const router = express.Router();

const SONG_FIELDS = `
  s.*, e.slug AS era_slug, e.name AS era_name, e.accent AS era_accent, e.cover_url AS era_cover,
  al.slug AS album_slug, al.title AS album_title,
  (SELECT COUNT(*) FROM song_sources ss WHERE ss.song_id = s.id) AS source_count,
  (SELECT COUNT(*) FROM songs v WHERE v.group_key = s.group_key AND v.status != 'removed') AS version_count,
  (SELECT url FROM song_sources ss WHERE ss.song_id = s.id AND ss.is_selected = 1 LIMIT 1) AS audio_url,
  (SELECT status FROM song_sources ss WHERE ss.song_id = s.id AND ss.is_selected = 1 LIMIT 1) AS audio_status,
  (SELECT host FROM song_sources ss WHERE ss.song_id = s.id AND ss.is_selected = 1 LIMIT 1) AS audio_host
`;
const FROM = `FROM songs s LEFT JOIN eras e ON e.id = s.era_id LEFT JOIN albums al ON al.id = s.album_id`;

// --- likes ------------------------------------------------------------------
router.get('/likes', requireAuth, (req, res) => {
  const rows = all(
    `SELECT ${SONG_FIELDS} ${FROM} JOIN likes l ON l.song_id = s.id WHERE l.user_id = ? ORDER BY l.created_at DESC`,
    req.user!.id,
  );
  res.json({ songs: rows.map(toSongDTO) });
});

router.post('/likes/:songId', requireAuth, (req, res) => {
  const songId = Number(req.params.songId);
  if (!get('SELECT id FROM songs WHERE id = ?', songId)) return res.status(404).json({ error: 'Song not found' });
  const existing = get('SELECT 1 AS x FROM likes WHERE user_id = ? AND song_id = ?', req.user!.id, songId);
  if (!existing) {
    run('INSERT INTO likes (user_id, song_id) VALUES (?, ?)', req.user!.id, songId);
    run('UPDATE songs SET like_count = like_count + 1 WHERE id = ?', songId);
  }
  res.json({ liked: true, likeCount: get('SELECT like_count FROM songs WHERE id = ?', songId)?.like_count ?? 0 });
});

router.delete('/likes/:songId', requireAuth, (req, res) => {
  const songId = Number(req.params.songId);
  const existing = get('SELECT 1 AS x FROM likes WHERE user_id = ? AND song_id = ?', req.user!.id, songId);
  if (existing) {
    run('DELETE FROM likes WHERE user_id = ? AND song_id = ?', req.user!.id, songId);
    run('UPDATE songs SET like_count = MAX(0, like_count - 1) WHERE id = ?', songId);
  }
  res.json({ liked: false, likeCount: get('SELECT like_count FROM songs WHERE id = ?', songId)?.like_count ?? 0 });
});

// --- playlists --------------------------------------------------------------
const playlistSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(1000).optional(),
  isPublic: z.boolean().optional(),
  coverUrl: z.string().max(500).optional(),
});

router.get('/playlists', requireAuth, (req, res) => {
  const rows = all(
    `SELECT p.*, (SELECT COUNT(*) FROM playlist_items i WHERE i.playlist_id = p.id) AS track_count
     FROM playlists p WHERE p.user_id = ? ORDER BY p.updated_at DESC`,
    req.user!.id,
  );
  res.json({
    playlists: rows.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      coverUrl: p.cover_url,
      isPublic: !!p.is_public,
      trackCount: p.track_count,
      updatedAt: p.updated_at,
    })),
  });
});

router.post('/playlists', requireAuth, (req, res) => {
  const parsed = playlistSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid input' });
  run(
    'INSERT INTO playlists (user_id, name, description, is_public, cover_url) VALUES (?, ?, ?, ?, ?)',
    req.user!.id,
    parsed.data.name,
    parsed.data.description ?? null,
    parsed.data.isPublic === false ? 0 : 1,
    parsed.data.coverUrl ?? null,
  );
  const row = get('SELECT * FROM playlists WHERE user_id = ? ORDER BY id DESC LIMIT 1', req.user!.id);
  res.status(201).json({ playlist: { id: row.id, name: row.name, isPublic: !!row.is_public, trackCount: 0 } });
});

router.get('/playlists/:id', (req, res) => {
  const row = get('SELECT * FROM playlists WHERE id = ?', Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'Playlist not found' });
  if (!row.is_public && req.user?.id !== row.user_id) return res.status(403).json({ error: 'Private playlist' });
  const songs = all(
    `SELECT ${SONG_FIELDS}, i.position ${FROM} JOIN playlist_items i ON i.song_id = s.id
     WHERE i.playlist_id = ? ORDER BY i.position ASC, i.id ASC`,
    row.id,
  ).map(toSongDTO);
  res.json({
    playlist: {
      id: row.id,
      name: row.name,
      description: row.description,
      coverUrl: row.cover_url,
      isPublic: !!row.is_public,
      userId: row.user_id,
    },
    songs,
  });
});

router.patch('/playlists/:id', requireAuth, (req, res) => {
  const row = get('SELECT * FROM playlists WHERE id = ?', Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'Playlist not found' });
  if (row.user_id !== req.user!.id && req.user!.role !== 'owner') return res.status(403).json({ error: 'Not your playlist' });
  const parsed = playlistSchema.partial().safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid input' });
  if (parsed.data.name !== undefined) run('UPDATE playlists SET name = ? WHERE id = ?', parsed.data.name, row.id);
  if (parsed.data.description !== undefined)
    run('UPDATE playlists SET description = ? WHERE id = ?', parsed.data.description, row.id);
  if (parsed.data.isPublic !== undefined) run('UPDATE playlists SET is_public = ? WHERE id = ?', parsed.data.isPublic ? 1 : 0, row.id);
  if (parsed.data.coverUrl !== undefined) run('UPDATE playlists SET cover_url = ? WHERE id = ?', parsed.data.coverUrl, row.id);
  run("UPDATE playlists SET updated_at = datetime('now') WHERE id = ?", row.id);
  res.json({ ok: true });
});

router.delete('/playlists/:id', requireAuth, (req, res) => {
  const row = get('SELECT * FROM playlists WHERE id = ?', Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'Playlist not found' });
  if (row.user_id !== req.user!.id && req.user!.role !== 'owner') return res.status(403).json({ error: 'Not your playlist' });
  run('DELETE FROM playlist_items WHERE playlist_id = ?', row.id);
  run('DELETE FROM playlists WHERE id = ?', row.id);
  res.json({ ok: true });
});

router.post('/playlists/:id/items', requireAuth, (req, res) => {
  const row = get('SELECT * FROM playlists WHERE id = ?', Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'Playlist not found' });
  if (row.user_id !== req.user!.id && req.user!.role !== 'owner') return res.status(403).json({ error: 'Not your playlist' });
  const requested = Array.isArray(req.body?.songIds)
    ? req.body.songIds.map(Number).filter((n: number) => Number.isFinite(n) && n > 0)
    : [Number(req.body?.songId)].filter((n: number) => Number.isFinite(n) && n > 0);
  if (!requested.length) return res.status(400).json({ error: 'songId or songIds is required' });
  let position = get('SELECT COALESCE(MAX(position), 0) AS p FROM playlist_items WHERE playlist_id = ?', row.id).p;
  let added = 0;
  for (const songId of requested) {
    if (!get('SELECT id FROM songs WHERE id = ?', songId)) continue;
    if (get('SELECT id FROM playlist_items WHERE playlist_id = ? AND song_id = ?', row.id, songId)) continue;
    position += 1;
    run('INSERT INTO playlist_items (playlist_id, song_id, position) VALUES (?, ?, ?)', row.id, songId, position);
    added += 1;
  }
  if (!added) return res.status(400).json({ error: 'No valid songs to add' });
  run("UPDATE playlists SET updated_at = datetime('now') WHERE id = ?", row.id);
  res.status(201).json({ ok: true, added });
});

router.delete('/playlists/:id/items/:songId', requireAuth, (req, res) => {
  const row = get('SELECT * FROM playlists WHERE id = ?', Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'Playlist not found' });
  if (row.user_id !== req.user!.id && req.user!.role !== 'owner') return res.status(403).json({ error: 'Not your playlist' });
  run('DELETE FROM playlist_items WHERE playlist_id = ? AND song_id = ?', row.id, Number(req.params.songId));
  res.json({ ok: true });
});

router.put('/playlists/:id/reorder', requireAuth, (req, res) => {
  const row = get('SELECT * FROM playlists WHERE id = ?', Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'Playlist not found' });
  if (row.user_id !== req.user!.id && req.user!.role !== 'owner') return res.status(403).json({ error: 'Not your playlist' });
  const order = Array.isArray(req.body?.songIds) ? req.body.songIds.map(Number) : [];
  order.forEach((songId: number, index: number) =>
    run('UPDATE playlist_items SET position = ? WHERE playlist_id = ? AND song_id = ?', index, row.id, songId),
  );
  res.json({ ok: true });
});

// --- listening history ------------------------------------------------------
const playSchema = z.object({
  songId: z.number().int().positive(),
  msPlayed: z.number().int().min(0).max(6 * 60 * 60 * 1000).default(0),
  completed: z.boolean().optional(),
  skipped: z.boolean().optional(),
  source: z.string().max(20).optional(),
});

router.post('/history', requireAuth, (req, res) => {
  const parsed = playSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid input' });
  const song = get('SELECT id FROM songs WHERE id = ?', parsed.data.songId);
  if (!song) return res.status(404).json({ error: 'Song not found' });
  run(
    'INSERT INTO play_events (user_id, song_id, ms_played, completed, skipped, source) VALUES (?, ?, ?, ?, ?, ?)',
    req.user!.id,
    parsed.data.songId,
    parsed.data.msPlayed,
    parsed.data.completed ? 1 : 0,
    parsed.data.skipped ? 1 : 0,
    parsed.data.source ?? 'web',
  );
  if (!parsed.data.skipped) run('UPDATE songs SET play_count = play_count + 1 WHERE id = ?', parsed.data.songId);
  res.status(201).json({ ok: true });
});

router.get('/history', requireAuth, (req, res) => {
  const limit = Math.min(200, Number(req.query.limit) || 60);
  const rows = all(
    `SELECT ${SONG_FIELDS}, p.played_at, p.ms_played ${FROM} JOIN play_events p ON p.song_id = s.id
     WHERE p.user_id = ? ORDER BY p.id DESC LIMIT ?`,
    req.user!.id,
    limit,
  );
  const seen = new Set<number>();
  const songs = [] as any[];
  for (const row of rows) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    songs.push({ ...toSongDTO(row), playedAt: row.played_at });
  }
  res.json({ songs });
});

router.get('/history/stats', requireAuth, (req, res) => {
  const totals = get(
    'SELECT COUNT(*) AS plays, COALESCE(SUM(ms_played),0) AS ms FROM play_events WHERE user_id = ?',
    req.user!.id,
  );
  const topSongs = all(
    `SELECT s.title, s.id, COUNT(*) AS plays FROM play_events p JOIN songs s ON s.id = p.song_id
     WHERE p.user_id = ? GROUP BY s.id ORDER BY plays DESC LIMIT 5`,
    req.user!.id,
  );
  const topEras = all(
    `SELECT e.slug, e.name, COUNT(*) AS plays FROM play_events p JOIN songs s ON s.id = p.song_id
     JOIN eras e ON e.id = s.era_id WHERE p.user_id = ? GROUP BY e.id ORDER BY plays DESC LIMIT 5`,
    req.user!.id,
  );
  res.json({
    totals: { plays: totals.plays, minutes: Math.round(totals.ms / 60000) },
    topSongs,
    topEras,
    streak: { current: 0, longest: 0 },
  });
});

// --- wrapped ----------------------------------------------------------------
router.get('/wrapped', requireAuth, (req, res) => {
  const kind = req.query.period === 'year' ? 'year' : 'month';
  const year = Number(req.query.year) || new Date().getUTCFullYear();
  const month = req.query.month ? Number(req.query.month) : undefined;
  res.json(wrapped(req.user!.id, { kind, year, month } as any));
});

// --- recommendations --------------------------------------------------------
router.get('/recommendations', (req, res) => {
  const context = (req.query.context as any) || 'mix';
  const eraSlug = req.query.era ? String(req.query.era) : null;
  const limit = Math.min(50, Number(req.query.limit) || 20);
  const seedSongId = req.query.seed ? Number(req.query.seed) : null;
  const exclude = req.query.exclude ? String(req.query.exclude).split(',').map(Number).filter(Boolean) : [];
  res.json({
    context,
    recommendations: recommend(req.user?.id ?? null, { context, eraSlug, limit, seedSongId, excludeIds: exclude }),
  });
});

router.get('/radio/:songId', (req, res) => {
  res.json({ queue: radio(req.user?.id ?? null, Number(req.params.songId), 40) });
});

export default router;
