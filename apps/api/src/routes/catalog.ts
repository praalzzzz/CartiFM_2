import express from 'express';
import { all, get, run } from '../db.ts';
import { catalogStats, eraDetail, eraStats, getSongById, querySongs, toSongDTO } from '../music/catalog.ts';
import { getSetting } from '../settings.ts';
import { requireAuth } from '../auth.ts';
import { recommend } from '../services/recommend.ts';

const router = express.Router();

const num = (v: unknown, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

router.get('/stats', (_req, res) => {
  res.json({ ...catalogStats(), lastSync: get('SELECT * FROM sync_runs ORDER BY id DESC LIMIT 1') ?? null });
});

router.get('/eras', (_req, res) => {
  const eras = eraStats();
  res.json({ eras });
});

router.get('/eras/:slug', (req, res) => {
  const data = eraDetail(String(req.params.slug), req.user?.id);
  if (!data) return res.status(404).json({ error: 'Era not found' });
  res.json(data);
});

router.get('/albums', (_req, res) => {
  const albums = all(
    `SELECT a.*, e.slug AS era_slug, e.name AS era_name, e.accent AS era_accent,
       (SELECT COUNT(*) FROM songs s WHERE s.album_id = a.id AND s.is_primary = 1 AND s.status = 'active') AS track_count,
       (SELECT COALESCE(SUM(s.length_seconds),0) FROM songs s WHERE s.album_id = a.id AND s.is_primary = 1 AND s.status='active') AS total_seconds
     FROM albums a LEFT JOIN eras e ON e.id = a.era_id ORDER BY a.sort_order ASC, a.title ASC`,
  );
  res.json({
    albums: albums.map((a) => ({
      id: a.id,
      slug: a.slug,
      title: a.title,
      year: a.year,
      kind: a.kind,
      coverUrl: a.cover_url,
      coverSource: a.cover_source,
      description: a.description,
      era: a.era_slug ? { slug: a.era_slug, name: a.era_name, accent: a.era_accent } : null,
      trackCount: a.track_count,
      totalSeconds: a.total_seconds,
    })),
  });
});

router.get('/albums/:slug', (req, res) => {
  const album = get(
    'SELECT a.*, e.slug AS era_slug, e.name AS era_name, e.accent AS era_accent FROM albums a LEFT JOIN eras e ON e.id = a.era_id WHERE a.slug = ?',
    String(req.params.slug),
  );
  if (!album) return res.status(404).json({ error: 'Album not found' });
  const songs = all(
    `SELECT s.*, e.slug AS era_slug, e.name AS era_name, e.accent AS era_accent, e.cover_url AS era_cover,
            al.slug AS album_slug, al.title AS album_title,
            (SELECT COUNT(*) FROM song_sources ss WHERE ss.song_id = s.id) AS source_count,
            (SELECT COUNT(*) FROM songs v WHERE v.group_key = s.group_key AND v.status != 'removed') AS version_count,
            (SELECT url FROM song_sources ss WHERE ss.song_id = s.id AND ss.is_selected = 1 LIMIT 1) AS audio_url,
            (SELECT status FROM song_sources ss WHERE ss.song_id = s.id AND ss.is_selected = 1 LIMIT 1) AS audio_status,
            (SELECT host FROM song_sources ss WHERE ss.song_id = s.id AND ss.is_selected = 1 LIMIT 1) AS audio_host
     FROM songs s LEFT JOIN eras e ON e.id = s.era_id LEFT JOIN albums al ON al.id = s.album_id
     WHERE s.album_id = ? AND s.status = 'active' AND s.is_primary = 1
     ORDER BY COALESCE(s.track_number, 999) ASC, s.id ASC`,
    album.id,
  ).map(toSongDTO);
  res.json({
    album: {
      id: album.id,
      slug: album.slug,
      title: album.title,
      year: album.year,
      kind: album.kind,
      description: album.description,
      coverUrl: album.cover_url,
      coverSource: album.cover_source,
      era: album.era_slug ? { slug: album.era_slug, name: album.era_name, accent: album.era_accent } : null,
      trackCount: songs.length,
      totalSeconds: songs.reduce((a, s) => a + (s.lengthSeconds ?? 0), 0),
    },
    songs,
  });
});

router.get('/songs', (req, res) => {
  const q = req.query;
  const result = querySongs({
    q: q.q ? String(q.q) : undefined,
    era: q.era ? String(q.era) : undefined,
    album: q.album ? String(q.album) : undefined,
    quality: q.quality ? String(q.quality) : undefined,
    type: q.type ? String(q.type) : undefined,
    availability: q.availability ? String(q.availability) : undefined,
    sort: (q.sort as any) || 'era',
    page: num(q.page, 1),
    perPage: num(q.perPage, 60),
    includeVersions: q.versions === '1' || q.versions === 'true',
    includeUnavailable: q.includeUnavailable === '1',
  });
  res.json(result);
});

router.get('/songs/:id', (req, res) => {
  const data = getSongById(num(req.params.id, 0));
  if (!data) return res.status(404).json({ error: 'Song not found' });
  res.json(data);
});

router.get('/search', (req, res) => {
  const q = String(req.query.q ?? '').trim();
  if (q.length < 2) return res.json({ songs: [], eras: [], albums: [] });
  const like = `%${q}%`;
  const songs = querySongs({ q, perPage: 12, sort: 'plays', includeUnavailable: true }).items;
  const eras = all(
    `SELECT slug, name, year, accent, cover_url FROM eras WHERE name LIKE ? OR description LIKE ? LIMIT 5`,
    like,
    like,
  ).map((e) => ({ slug: e.slug, name: e.name, year: e.year, accent: e.accent, coverUrl: e.cover_url }));
  const albums = all(
    `SELECT a.slug, a.title, a.year, a.cover_url, e.slug AS era_slug FROM albums a LEFT JOIN eras e ON e.id = a.era_id
     WHERE a.title LIKE ? LIMIT 5`,
    like,
  ).map((a) => ({ slug: a.slug, title: a.title, year: a.year, coverUrl: a.cover_url, eraSlug: a.era_slug }));
  res.json({ songs, eras, albums });
});

/** Public announcements feed (the newsroom page and the home rail share this shape). */
router.get('/announcements', (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 30, 100);
  const announcements = all(
    `SELECT a.*, u.username FROM announcements a LEFT JOIN users u ON u.id = a.author_id
     WHERE a.status = 'published' AND a.publish_at <= datetime('now')
     ORDER BY a.pinned DESC, a.priority DESC, a.publish_at DESC LIMIT ?`,
    limit,
  ).map((a) => ({
    id: a.id,
    title: a.title,
    body: a.body,
    imageUrl: a.image_url,
    category: a.category,
    priority: a.priority,
    pinned: !!a.pinned,
    publishedAt: a.publish_at,
    author: a.username,
  }));
  res.json({ announcements });
});

/** Home payload: hero, announcements, recently added, era rails, picks. */
router.get('/home', (req, res) => {
  const userId = req.user?.id ?? null;
  const heroSlug = String(getSetting('heroEraSlug', 'music-v3'));
  const hero = eraDetail(heroSlug, userId ?? undefined);
  const announcements = all(
    `SELECT a.*, u.username FROM announcements a LEFT JOIN users u ON u.id = a.author_id
     WHERE a.status = 'published' AND a.publish_at <= datetime('now')
     ORDER BY a.pinned DESC, a.priority DESC, a.publish_at DESC LIMIT 6`,
  ).map((a) => ({
    id: a.id,
    title: a.title,
    body: a.body,
    imageUrl: a.image_url,
    category: a.category,
    priority: a.priority,
    pinned: !!a.pinned,
    publishedAt: a.publish_at,
    author: a.username,
  }));
  const recent = querySongs({ sort: 'recent', perPage: 18 }).items;
  const eras = eraStats().filter((e) => e.trackCount > 0);
  const forYou = recommend(userId, { context: 'mix', limit: 12 });
  const picks = recommend(userId, { context: 'hidden-gems', limit: 10 });
  const spotlightAlbum = get(
    `SELECT a.slug, a.title, a.cover_url, e.name AS era_name FROM albums a LEFT JOIN eras e ON e.id = a.era_id
     WHERE a.slug = ?`,
    `${heroSlug}-sessions`,
  );
  res.json({
    hero: hero
      ? {
          era: hero.era,
          songs: hero.songs.filter((s) => s.isPrimary).slice(0, 10),
          spotlight: spotlightAlbum
            ? { slug: spotlightAlbum.slug, title: spotlightAlbum.title, coverUrl: spotlightAlbum.cover_url, eraName: spotlightAlbum.era_name }
            : null,
        }
      : null,
    announcements,
    recent,
    eras,
    forYou,
    picks,
    settings: { siteTitle: getSetting('siteTitle', 'CartiFM'), tagline: getSetting('tagline', ''), accentColor: getSetting('accentColor', '#ff2d2d') },
    stats: catalogStats(),
  });
});

/** Availability surfaces for the UI (which songs cannot be played, and why). */
router.get('/availability', (_req, res) => {
  const rows = all(
    `SELECT s.id, s.title, s.availability, s.status, e.slug AS era_slug,
       (SELECT COUNT(*) FROM song_sources ss WHERE ss.song_id = s.id AND ss.status != 'broken') AS playable_sources
     FROM songs s LEFT JOIN eras e ON e.id = s.era_id
     WHERE s.is_primary = 1 AND (s.status != 'active' OR s.availability IN ('Not Available','Confirmed','Questionable'))`,
  );
  res.json({ unavailable: rows, counts: { total: rows.length } });
});

router.post('/eras/:slug/follow', requireAuth, (req, res) => {
  const era = get('SELECT id FROM eras WHERE slug = ?', String(req.params.slug));
  if (!era) return res.status(404).json({ error: 'Era not found' });
  const existing = get('SELECT 1 AS x FROM era_follows WHERE user_id = ? AND era_id = ?', req.user!.id, era.id);
  if (existing) {
    run('DELETE FROM era_follows WHERE user_id = ? AND era_id = ?', req.user!.id, era.id);
    return res.json({ followed: false });
  }
  run('INSERT INTO era_follows (user_id, era_id) VALUES (?, ?)', req.user!.id, era.id);
  res.json({ followed: true });
});

export default router;
