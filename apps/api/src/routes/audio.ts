/**
 * Audio streaming.
 *
 * External tracker links are streamed through this proxy so that:
 *  - the Web Audio graph (EQ, analyser, crossfade) is not tainted by CORS,
 *  - Range requests / seeking work consistently,
 *  - broken sources can be detected and demoted server-side.
 *
 * Only an explicit host allowlist is proxied (SSRF protection), and the proxy
 * refuses anything that is not http(s).
 */
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { all, get, run } from '../db.ts';
import { env } from '../env.ts';
import { hostOf } from '../lib/util.ts';
import { requireAuth, requirePermission } from '../auth.ts';

const router = express.Router();

const DEFAULT_ALLOWLIST = [
  'pillows.su',
  'imgur.gg',
  'i.imgur.com',
  'files.catbox.moe',
  'catbox.moe',
  'pomf2.lain.la',
  'krakenfiles.com',
  'gofile.io',
];

const allowlist = () => (env.AUDIO_PROXY_ALLOWLIST.length ? env.AUDIO_PROXY_ALLOWLIST : DEFAULT_ALLOWLIST);

const isAllowed = (url: URL) => {
  if (!/^https?:$/.test(url.protocol)) return false;
  const host = url.hostname.toLowerCase();
  return allowlist().some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
};

router.get('/proxy', async (req, res) => {
  const raw = String(req.query.url ?? '');
  if (!raw) return res.status(400).json({ error: 'Missing url' });
  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    return res.status(400).json({ error: 'Invalid url' });
  }
  if (!isAllowed(target)) {
    return res.status(403).json({ error: `Host not allowed by the audio proxy: ${target.hostname}` });
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.OUTBOUND_TIMEOUT);
  try {
    const headers: Record<string, string> = { 'user-agent': 'CartiFM/0.5', accept: 'audio/*,video/*,*/*' };
    if (req.headers.range) headers.range = String(req.headers.range);
    const upstream = await fetch(target, { headers, signal: controller.signal, redirect: 'follow' });
    if (!upstream.ok && upstream.status !== 206) {
      markSourceStatus(raw, 'broken', `upstream ${upstream.status}`);
      return res.status(502).json({ error: `Source responded ${upstream.status}`, url: raw });
    }
    const contentType = upstream.headers.get('content-type') ?? 'audio/mpeg';
    if (/text\/html/i.test(contentType)) {
      markSourceStatus(raw, 'broken', 'source returned HTML (expired/challenge page)');
      return res.status(502).json({ error: 'Source returned HTML instead of audio', url: raw });
    }
    res.status(upstream.status === 206 ? 206 : 200);
    res.setHeader('content-type', contentType);
    res.setHeader('accept-ranges', 'bytes');
    res.setHeader('cache-control', 'public, max-age=3600');
    res.setHeader('access-control-allow-origin', '*');
    const length = upstream.headers.get('content-length');
    if (length) res.setHeader('content-length', length);
    const range = upstream.headers.get('content-range');
    if (range) res.setHeader('content-range', range);
    markSourceStatus(raw, 'ok');
    const buffer = Buffer.from(await upstream.arrayBuffer());
    res.end(buffer);
  } catch (error: any) {
    markSourceStatus(raw, 'broken', error?.message ?? 'fetch failed');
    if (!res.headersSent) res.status(504).json({ error: 'Source unreachable', detail: error?.message ?? String(error) });
  } finally {
    clearTimeout(timer);
  }
});

function markSourceStatus(url: string, status: 'ok' | 'broken', detail?: string) {
  const row = get('SELECT id FROM song_sources WHERE url = ?', url);
  if (!row) return;
  run(
    "UPDATE song_sources SET status = ?, status_detail = ?, last_checked_at = datetime('now') WHERE id = ?",
    status,
    detail ?? null,
    row.id,
  );
  if (status === 'broken') {
    // Prefer a working source for the same song if one exists.
    const song = get('SELECT song_id FROM song_sources WHERE id = ?', row.id);
    const fallback = get(
      `SELECT id FROM song_sources WHERE song_id = ? AND status != 'broken' ORDER BY score DESC LIMIT 1`,
      song.song_id,
    );
    if (fallback) {
      run('UPDATE song_sources SET is_selected = 0 WHERE song_id = ?', song.song_id);
      run('UPDATE song_sources SET is_selected = 1 WHERE id = ?', fallback.id);
      run('UPDATE songs SET selected_source_id = ? WHERE id = ?', fallback.id, song.song_id);
    }
  }
}

/** HEAD/GET check every source of a song (admin tool, also used by the UI). */
router.post('/check/:songId', requireAuth, requirePermission('catalog.manage'), async (req, res) => {
  const songId = Number(req.params.songId);
  if (!get('SELECT id FROM songs WHERE id = ?', songId)) return res.status(404).json({ error: 'Song not found' });
  const sources = all('SELECT id, url FROM song_sources WHERE song_id = ?', songId);
  const results: any[] = [];
  for (const source of sources) {
    results.push({ id: source.id, url: source.url, ...(await probe(source.url)) });
  }
  res.json({ results });
});

async function probe(url: string) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.OUTBOUND_TIMEOUT);
  try {
    const res = await fetch(url, { method: 'GET', headers: { range: 'bytes=0-2047', 'user-agent': 'CartiFM/0.5' }, signal: controller.signal });
    const type = res.headers.get('content-type') ?? '';
    const ok = res.ok && !/text\/html/i.test(type);
    const row = get('SELECT id FROM song_sources WHERE url = ?', url);
    if (row) {
      run(
        "UPDATE song_sources SET status = ?, status_detail = ?, last_checked_at = datetime('now') WHERE id = ?",
        ok ? 'ok' : 'broken',
        ok ? type : `HTTP ${res.status} ${type}`,
        row.id,
      );
    }
    return { status: ok ? 'ok' : 'broken', contentType: type, httpStatus: res.status };
  } catch (error: any) {
    const row = get('SELECT id FROM song_sources WHERE url = ?', url);
    if (row) {
      run(
        "UPDATE song_sources SET status = 'broken', status_detail = ?, last_checked_at = datetime('now') WHERE id = ?",
        error?.message ?? 'unreachable',
        row.id,
      );
    }
    return { status: 'broken', error: error?.message ?? 'unreachable' };
  } finally {
    clearTimeout(timer);
  }
}

/** Locally stored audio (owner uploads + user imports). */
router.get('/local/:file', (req, res) => {
  const file = path.basename(String(req.params.file));
  const full = path.join(env.UPLOAD_DIR, file);
  if (!fs.existsSync(full)) return res.status(404).json({ error: 'File not found' });
  res.setHeader('cache-control', 'public, max-age=86400');
  res.setHeader('accept-ranges', 'bytes');
  fs.createReadStream(full).pipe(res);
});

export default router;
