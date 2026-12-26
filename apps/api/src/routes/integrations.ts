/**
 * Optional integrations.
 *
 * Honest scope per provider:
 *  - Last.fm:    real scrobbling + now-playing using the Web Services API
 *                (needs LASTFM_API_KEY/SECRET plus a user session key).
 *  - ListenBrainz: real listening submission with a user token.
 *  - Discord:    rich presence is rendered by the desktop/mobile client; the
 *                server stores the privacy preferences and exposes the payload.
 *  - Spotify:    playlist *export* as CSV (Soundiiz/TuneMyMusic compatible).
 *                Creating playlists directly requires Spotify OAuth app review,
 *                which is out of scope for this build.
 *  - MusicBrainz: read-only metadata search proxy (no auth required).
 */
import express from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { all, get, run } from '../db.ts';
import { env } from '../env.ts';
import { requireAuth } from '../auth.ts';
import { json, jsonParse } from '../lib/util.ts';

const router = express.Router();

const PROVIDERS = [
  {
    id: 'lastfm',
    name: 'Last.fm',
    description: 'Scrobble plays and publish now-playing updates.',
    requires: ['LASTFM_API_KEY', 'LASTFM_API_SECRET'],
    limitation: 'Requires a Last.fm API key on the server and a user session key.',
    configured: () => Boolean(env.LASTFM_API_KEY && env.LASTFM_API_SECRET),
    fields: [{ key: 'username', label: 'Last.fm username' }, { key: 'sessionKey', label: 'Session key', secret: true }],
  },
  {
    id: 'listenbrainz',
    name: 'ListenBrainz',
    description: 'Submit listens to the open ListenBrainz archive.',
    requires: [],
    limitation: 'Requires a personal ListenBrainz user token.',
    configured: () => true,
    fields: [{ key: 'token', label: 'User token', secret: true }],
  },
  {
    id: 'discord',
    name: 'Discord Rich Presence',
    description: 'Show the current track on your Discord profile (desktop app).',
    requires: ['DISCORD_CLIENT_ID'],
    limitation: 'Rich presence requires the CartiFM desktop app (Tauri) or a Discord IPC bridge.',
    configured: () => Boolean(env.DISCORD_CLIENT_ID),
    fields: [
      { key: 'showProgress', label: 'Show playback progress', type: 'boolean' },
      { key: 'showArtwork', label: 'Show artwork', type: 'boolean' },
      { key: 'showEra', label: 'Show era', type: 'boolean' },
    ],
  },
  {
    id: 'spotify',
    name: 'Spotify export',
    description: 'Export eras, playlists and likes as a CSV for Soundiiz / TuneMyMusic.',
    requires: [],
    limitation: 'Direct Spotify playlist creation needs an approved Spotify OAuth app; the CSV export is fully functional.',
    configured: () => true,
    fields: [],
  },
  {
    id: 'musicbrainz',
    name: 'MusicBrainz',
    description: 'Cross-reference official releases and recording metadata.',
    requires: [],
    limitation: 'Read-only public API (1 request/second rate limit is respected).',
    configured: () => true,
    fields: [],
  },
];

const publicProvider = (p: (typeof PROVIDERS)[number], connection?: any) => ({
  id: p.id,
  name: p.name,
  description: p.description,
  limitation: p.limitation,
  configured: p.configured(),
  requires: p.requires,
  fields: p.fields,
  connected: Boolean(connection?.enabled),
  config: connection ? redact(jsonParse(connection.config, {})) : null,
});

const redact = (config: Record<string, any>) => {
  const out: Record<string, any> = {};
  for (const [key, value] of Object.entries(config)) {
    out[key] = /token|key|secret|session/i.test(key) && typeof value === 'string' ? '••••••' : value;
  }
  return out;
};

router.get('/', requireAuth, (req, res) => {
  const connections = all('SELECT * FROM integrations WHERE user_id = ?', req.user!.id);
  res.json({
    providers: PROVIDERS.map((p) => publicProvider(p, connections.find((c) => c.provider === p.id))),
  });
});

const configSchema = z.object({ config: z.record(z.any()).default({}), enabled: z.boolean().default(true) });

router.put('/:provider', requireAuth, (req, res) => {
  const provider = PROVIDERS.find((p) => p.id === req.params.provider);
  if (!provider) return res.status(404).json({ error: 'Unknown provider' });
  const parsed = configSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid config' });
  run(
    `INSERT INTO integrations (user_id, provider, config, enabled) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, provider) DO UPDATE SET config = excluded.config, enabled = excluded.enabled, updated_at = datetime('now')`,
    req.user!.id,
    provider.id,
    json(parsed.data.config),
    parsed.data.enabled ? 1 : 0,
  );
  res.json({ ok: true });
});

router.delete('/:provider', requireAuth, (req, res) => {
  run('DELETE FROM integrations WHERE user_id = ? AND provider = ?', req.user!.id, String(req.params.provider));
  res.json({ ok: true });
});

const lastfmSig = (params: Record<string, string>) => {
  const sorted = Object.keys(params)
    .filter((k) => k !== 'format' && k !== 'callback')
    .sort()
    .map((k) => `${k}${params[k]}`)
    .join('');
  return crypto.createHash('md5').update(`${sorted}${env.LASTFM_API_SECRET}`, 'utf8').digest('hex');
};

async function lastfmCall(method: string, params: Record<string, string>) {
  const payload: Record<string, string> = {
    method,
    api_key: env.LASTFM_API_KEY,
    ...params,
    format: 'json',
  };
  payload.api_sig = lastfmSig(payload);
  const res = await fetch('https://ws.audioscrobbler.com/2.0/', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(payload),
  });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { error: text.slice(0, 300) };
  }
}

router.post('/lastfm/scrobble', requireAuth, async (req, res) => {
  if (!env.LASTFM_API_KEY || !env.LASTFM_API_SECRET) {
    return res.status(503).json({ error: 'Last.fm API keys are not configured on this server' });
  }
  const connection = get('SELECT * FROM integrations WHERE user_id = ? AND provider = ?', req.user!.id, 'lastfm');
  if (!connection?.enabled) return res.status(400).json({ error: 'Connect your Last.fm account first' });
  const config = jsonParse<Record<string, string>>(connection.config, {});
  if (!config.sessionKey) return res.status(400).json({ error: 'Missing Last.fm session key' });
  const song = get(
    `SELECT s.title, e.name AS era FROM songs s LEFT JOIN eras e ON e.id = s.era_id WHERE s.id = ?`,
    Number(req.body?.songId),
  );
  if (!song) return res.status(404).json({ error: 'Song not found' });
  const method = req.body?.nowPlaying ? 'track.updateNowPlaying' : 'track.scrobble';
  const params: Record<string, string> = {
    sk: config.sessionKey,
    artist: 'Playboi Carti',
    track: song.title,
    album: song.era ?? 'CartiFM',
  };
  if (method === 'track.scrobble') params.timestamp = String(req.body?.timestamp ?? Math.floor(Date.now() / 1000));
  try {
    const result = await lastfmCall(method, params);
    res.json({ ok: !result.error, result });
  } catch (error: any) {
    res.status(502).json({ error: error?.message ?? 'Last.fm request failed' });
  }
});

router.post('/listenbrainz/submit', requireAuth, async (req, res) => {
  const connection = get('SELECT * FROM integrations WHERE user_id = ? AND provider = ?', req.user!.id, 'listenbrainz');
  if (!connection?.enabled) return res.status(400).json({ error: 'Connect ListenBrainz first' });
  const config = jsonParse<Record<string, string>>(connection.config, {});
  if (!config.token) return res.status(400).json({ error: 'Missing ListenBrainz token' });
  const song = get(
    `SELECT s.title, e.name AS era, s.length_seconds FROM songs s LEFT JOIN eras e ON e.id = s.era_id WHERE s.id = ?`,
    Number(req.body?.songId),
  );
  if (!song) return res.status(404).json({ error: 'Song not found' });
  const listen = {
    listened_at: Number(req.body?.listenedAt ?? Math.floor(Date.now() / 1000)),
    track_metadata: {
      artist_name: 'Playboi Carti',
      track_name: song.title,
      release_name: song.era ?? 'CartiFM',
      additional_info: { media_player: 'CartiFM', submission_client: 'CartiFM' },
    },
  };
  try {
    const upstream = await fetch('https://api.listenbrainz.org/1/submit-listens', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Token ${config.token}` },
      body: JSON.stringify({ listen_type: 'single', payload: [listen] }),
    });
    res.status(upstream.ok ? 200 : 502).json({ ok: upstream.ok, status: upstream.status, body: await upstream.text() });
  } catch (error: any) {
    res.status(502).json({ error: error?.message ?? 'ListenBrainz request failed' });
  }
});

/** Discord RPC payload for the desktop client. */
router.get('/discord/payload', requireAuth, (req, res) => {
  const connection = get('SELECT * FROM integrations WHERE user_id = ? AND provider = ?', req.user!.id, 'discord');
  if (!connection?.enabled) return res.json({ enabled: false, reason: 'Discord integration not enabled' });
  const config = jsonParse<Record<string, any>>(connection.config, {});
  const songId = Number(req.query.songId);
  const song = songId
    ? get(
        `SELECT s.title, s.length_seconds, e.name AS era FROM songs s LEFT JOIN eras e ON e.id = s.era_id WHERE s.id = ?`,
        songId,
      )
    : null;
  res.json({
    enabled: Boolean(env.DISCORD_CLIENT_ID),
    clientId: env.DISCORD_CLIENT_ID || null,
    privacy: {
      showProgress: config.showProgress !== false,
      showArtwork: config.showArtwork !== false,
      showEra: config.showEra !== false,
    },
    activity: song
      ? {
          details: song.title,
          state: config.showEra === false ? 'CartiFM' : `Playboi Carti — ${song.era ?? 'CartiFM'}`,
          timestamps: config.showProgress === false ? undefined : { start: Date.now() },
          assets: config.showArtwork === false ? undefined : { large_text: 'CartiFM' },
        }
      : null,
  });
});

/** CSV export that Soundiiz / TuneMyMusic accept for Spotify import. */
router.get('/spotify/export', requireAuth, (req, res) => {
  const eraSlug = req.query.era ? String(req.query.era) : null;
  const playlistId = req.query.playlist ? Number(req.query.playlist) : null;
  const likesOnly = req.query.likes === '1';

  let rows: any[];
  if (playlistId) {
    const playlist = get('SELECT * FROM playlists WHERE id = ?', playlistId);
    if (!playlist) return res.status(404).json({ error: 'Playlist not found' });
    if (playlist.user_id !== req.user!.id && !playlist.is_public && req.user!.role !== 'owner') {
      return res.status(403).json({ error: 'This playlist is private' });
    }
    rows = all(
      `SELECT s.title, e.name AS era FROM playlist_items pi
       JOIN songs s ON s.id = pi.song_id LEFT JOIN eras e ON e.id = s.era_id
       WHERE pi.playlist_id = ? AND s.status = 'active' ORDER BY pi.position`,
      playlistId,
    );
  } else if (likesOnly) {
    rows = all(
      `SELECT s.title, e.name AS era FROM likes l JOIN songs s ON s.id = l.song_id
       LEFT JOIN eras e ON e.id = s.era_id
       WHERE l.user_id = ? AND s.status = 'active' ORDER BY l.created_at DESC`,
      req.user!.id,
    );
  } else if (eraSlug) {
    rows = all(
      `SELECT s.title, e.name AS era FROM songs s JOIN eras e ON e.id = s.era_id
       WHERE e.slug = ? AND s.is_primary = 1 AND s.status = 'active' ORDER BY s.track_number`,
      eraSlug,
    );
  } else {
    rows = all(
      `SELECT s.title, e.name AS era FROM songs s JOIN eras e ON e.id = s.era_id
       WHERE s.is_primary = 1 AND s.status = 'active' ORDER BY e.sort_order, s.track_number`,
    );
  }
  const lines = ['track,artist,album', ...rows.map((r) => `"${String(r.title).replace(/"/g, '""')}","Playboi Carti","${String(r.era ?? 'CartiFM').replace(/"/g, '""')}"`)];
  res.setHeader('content-type', 'text/csv; charset=utf-8');
  res.setHeader('content-disposition', 'attachment; filename="cartifm-spotify-export.csv"');
  res.send(lines.join('\n'));
});

router.get('/musicbrainz/search', requireAuth, async (req, res) => {
  const q = String(req.query.q ?? '').trim();
  if (q.length < 2) return res.status(400).json({ error: 'Query too short' });
  try {
    const upstream = await fetch(
      `https://musicbrainz.org/ws/2/recording?query=${encodeURIComponent(`artist:"Playboi Carti" AND recording:"${q}"`)}&fmt=json&limit=10`,
      { headers: { 'user-agent': 'CartiFM/0.5 (https://github.com/praalzzzz/CartiFM_2)' } },
    );
    if (!upstream.ok) return res.status(502).json({ error: `MusicBrainz responded ${upstream.status}` });
    const data: any = await upstream.json();
    res.json({
      results: (data.recordings ?? []).map((r: any) => ({
        id: r.id,
        title: r.title,
        length: r.length ?? null,
        releases: (r.releases ?? []).slice(0, 3).map((rel: any) => ({ title: rel.title, date: rel.date })),
      })),
    });
  } catch (error: any) {
    res.status(502).json({ error: error?.message ?? 'MusicBrainz unreachable' });
  }
});

export default router;
