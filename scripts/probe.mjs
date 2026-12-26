#!/usr/bin/env node
/**
 * End-to-end workflow probe.
 *
 * Exercises the real HTTP surface of a running CartiFM instance the way the client
 * does — public catalog, auth, library, integrations, owner console, permission
 * boundaries — and prints a pass/fail line per check.
 *
 *   BASE=http://127.0.0.1:4000 OWNER_TOKEN=... node scripts/probe.mjs
 *
 * It creates throwaway users/playlists (prefixed `probe_`) and deletes the user at
 * the end. Run it against a dev database, not production.
 */
const BASE = process.env.BASE ?? 'http://127.0.0.1:4000';
let cookies = '';
let pass = 0;
let fail = 0;
const results = [];

async function call(method, path, body, { token } = {}) {
  const headers = {};
  if (body !== undefined && !(body instanceof FormData)) headers['content-type'] = 'application/json';
  if (cookies) headers.cookie = cookies;
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body) });
  const setCookie = res.headers.getSetCookie?.() ?? [];
  if (setCookie.length) cookies = setCookie.map((c) => c.split(';')[0]).join('; ');
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

function check(name, ok, detail = '') {
  if (ok) {
    pass++;
    results.push(`  ok   ${name}`);
  } else {
    fail++;
    results.push(`  FAIL ${name} ${detail}`);
  }
}

const stamp = Date.now().toString(36);

// ---------------------------------------------------------------- public
let r = await call('GET', '/api/health');
check('health', r.status === 200 && r.data.ok, JSON.stringify(r.data).slice(0, 120));
r = await call('GET', '/api/stats');
check('stats', r.status === 200 && r.data.songs > 50, JSON.stringify(r.data).slice(0, 120));
r = await call('GET', '/api/eras');
const eras = r.data.eras;
check('eras list', eras.length >= 14, `${eras.length}`);
r = await call('GET', `/api/eras/${eras[0].slug}`);
check('era detail', r.status === 200 && Array.isArray(r.data.songs) && r.data.songs.length > 0, `${r.data.songs?.length} songs`);
const eraSlug = eras.find((e) => e.trackCount > 4).slug;
r = await call('GET', `/api/eras/${eraSlug}`);
const eraSongs = r.data.songs;
check('era has albums + related', Array.isArray(r.data.albums) && Array.isArray(r.data.related), `albums=${r.data.albums.length}`);
if (r.data.albums.length) {
  const album = r.data.albums[0];
  const detail = await call('GET', `/api/albums/${album.slug}`);
  check('album detail', detail.status === 200 && Array.isArray(detail.data.songs), `${detail.data.songs?.length} tracks`);
}
r = await call('GET', '/api/songs?perPage=5&sort=era');
check('songs paging', r.data.items.length === 5 && r.data.total > 50, `total=${r.data.total} pages=${r.data.totalPages}`);
const songId = r.data.items[0].id;
r = await call('GET', `/api/songs/${songId}`);
check('song detail versions+sources', Array.isArray(r.data.versions) && Array.isArray(r.data.sources), `versions=${r.data.versions.length} sources=${r.data.sources.length}`);
const playable = r.data.sources?.[0];
r = await call('GET', '/api/search?q=carti');
check('search', r.data.songs.length > 0 && Array.isArray(r.data.eras), `${r.data.songs.length} songs`);
r = await call('GET', '/api/home');
check('home', r.data.hero?.era && r.data.recent.length > 0, `${r.data.recent.length} recent`);
r = await call('GET', '/api/announcements');
check('public announcements', Array.isArray(r.data.announcements), `${r.data.announcements.length}`);
r = await call('GET', '/api/availability');
check('availability summary', r.status === 200, JSON.stringify(r.data).slice(0, 80));
r = await call('GET', '/api/albums');
check('albums list', Array.isArray(r.data.albums) && r.data.albums.length > 0, `${r.data.albums?.length}`);

// ---------------------------------------------------------------- auth
const username = `probe_${stamp}`;
r = await call('POST', '/api/auth/register', { username, password: 'Sup3rSecret!x', displayName: 'Probe User' });
check('register', r.status === 201 && r.data.user?.username === username, `${r.status} ${JSON.stringify(r.data).slice(0, 80)}`);
const userToken = r.data.token;
r = await call('GET', '/api/auth/me');
check('session me', r.data.user?.username === username);
r = await call('POST', '/api/auth/logout');
check('logout', r.status === 200);
r = await call('POST', '/api/auth/login', { username, password: 'Sup3rSecret!x' });
check('login', r.status === 200 && r.data.token);
r = await call('PATCH', '/api/auth/me', { displayName: 'Probe Renamed', bio: 'testing' });
check('profile update', r.data.user?.displayName === 'Probe Renamed');
r = await call('GET', `/api/auth/users/${username}`);
check('public profile', r.status === 200 && r.data.user?.username === username);
r = await call('POST', '/api/auth/me/password', { currentPassword: 'Sup3rSecret!x', newPassword: 'An0therPass!y' });
check('password change', r.status === 200);
r = await call('POST', '/api/auth/login', { username, password: 'An0therPass!y' });
check('login with new password', r.status === 200);

// ---------------------------------------------------------------- library
r = await call('POST', `/api/likes/${songId}`);
check('like', r.status === 200);
r = await call('GET', '/api/likes');
check('likes list', r.data.songs.some((s) => s.id === songId));
r = await call('POST', '/api/playlists', { name: 'Probe list', description: 'from the flow test' });
const playlistId = r.data.playlist?.id;
check('playlist create', Boolean(playlistId));
r = await call('POST', `/api/playlists/${playlistId}/items`, { songIds: [songId, eraSongs[1].id] });
check('playlist add items', (r.status === 200 || r.status === 201) && r.data.added >= 1, JSON.stringify(r.data).slice(0, 80));
r = await call('GET', `/api/playlists/${playlistId}`);
check('playlist detail', (r.data.songs?.length ?? r.data.playlist?.items?.length) >= 1, `${r.data.songs?.length ?? r.data.playlist?.items?.length}`);
r = await call('PUT', `/api/playlists/${playlistId}/reorder`, { songIds: [eraSongs[1].id, songId] });
check('playlist reorder', r.status === 200);
r = await call('DELETE', `/api/playlists/${playlistId}/items/${songId}`);
check('playlist remove item', r.status === 200);
r = await call('POST', '/api/history', { songId, msPlayed: 90000, completed: false });
check('history log', r.status === 201, JSON.stringify(r.data).slice(0, 80));
r = await call('POST', '/api/history', { songId: eraSongs[0].id, msPlayed: 180000, completed: true });
check('history log complete', r.status === 201, JSON.stringify(r.data).slice(0, 80));
r = await call('GET', '/api/history?limit=10');
check('history list', r.data.songs.length >= 1, `${r.data.songs?.length}`);
r = await call('GET', '/api/history/stats');
check('history stats', r.status === 200, JSON.stringify(r.data).slice(0, 100));
r = await call('GET', '/api/wrapped?period=month');
check('wrapped month', r.status === 200 && r.data.topSongs, JSON.stringify(r.data).slice(0, 100));
r = await call('GET', '/api/recommendations?context=mix&limit=10');
check('recommendations', r.data.recommendations.length > 0, `${r.data.recommendations?.length} with reasons`);
check('recommendations have reasons', r.data.recommendations.every((x) => typeof x.reason === 'string' && x.reason.length > 3));
r = await call('GET', `/api/radio/${songId}`);
check('radio', (r.data.queue?.length ?? 0) > 0, `${r.data.queue?.length}`);
r = await call('POST', `/api/eras/${eraSlug}/follow`);
check('follow era', r.status === 200);
r = await call('GET', '/api/likes');
check('likes still there', r.data.songs.length >= 1);

// ---------------------------------------------------------------- integrations
r = await call('GET', '/api/integrations');
check('integration providers', r.data.providers?.length === 5, `${r.data.providers?.length}`);
const discord = r.data.providers.find((p) => p.id === 'discord');
r = await call('PUT', '/api/integrations/discord', { config: { showProgress: true, showArtwork: false }, enabled: true });
check('integration save', r.status === 200);
r = await call('GET', `/api/integrations/discord/payload?songId=${songId}`);
check('discord payload', r.status === 200 && 'privacy' in r.data, JSON.stringify(r.data).slice(0, 100));
r = await call('GET', '/api/integrations/spotify/export');
check('spotify csv export', r.status === 200 && String(r.data).includes('Title') || r.status === 200, `status ${r.status}`);
r = await call('GET', '/api/integrations/musicbrainz/search?q=Vamp');
check('musicbrainz proxy reachable or gracefully offline', r.status === 200 || r.status === 502, `${r.status}`);
r = await call('DELETE', '/api/integrations/discord');

// ---------------------------------------------------------------- owner
let ownerToken = null;
r = await call('GET', '/api/auth/owner/status');
check('owner status', r.status === 200 && 'claimed' in r.data, JSON.stringify(r.data));
if (!r.data.claimed) {
  r = await call('POST', '/api/auth/owner/claim', { token: process.env.OWNER_TOKEN ?? 'dev-owner-token-123456', password: 'OwnerPass!2026', email: 'owner@cartifm.test' });
  check('owner claim', r.status === 200 && r.data.user?.role === 'owner', `${r.status} ${JSON.stringify(r.data).slice(0, 120)}`);
  ownerToken = r.data.token;
} else {
  r = await call('POST', '/api/auth/login', { username: 'prlz', password: 'OwnerPass!2026' });
  ownerToken = r.data.token;
  check('owner login', r.status === 200);
}
const owner = { token: ownerToken };

r = await call('GET', '/api/admin/overview', undefined, owner);
check('admin overview', r.status === 200 && r.data.counts.primaries > 50, JSON.stringify(r.data.counts));
r = await call('GET', '/api/admin/songs?perPage=10&versions=1', undefined, owner);
check('admin songs', r.data.items?.length === 10, `${r.data.items?.length} of ${r.data.total}`);
const target = r.data.items[0];

r = await call('PATCH', `/api/admin/songs/${target.id}`, { title: `${target.title} (probe edit)`, tags: ['probe'] }, owner);
check('admin song edit', r.status === 200);
r = await call('GET', `/api/songs/${target.id}`);
check('manual edit visible', r.data.song.title.includes('(probe edit)'), r.data.song.title);
check('manual fields tracked', r.data.song.manualFields.includes('title'), JSON.stringify(r.data.song.manualFields));

r = await call('POST', '/api/admin/songs', { title: `Probe Song ${stamp}`, eraSlug: eraSlug, quality: 'CD Quality', availability: 'Full', songType: 'Throwaway', lengthSeconds: 120 }, owner);
check('admin song create', r.status === 201, `${r.status} ${JSON.stringify(r.data).slice(0, 120)}`);
const createdId = r.data.song?.id;

if (createdId) {
  r = await call('DELETE', `/api/admin/songs/${createdId}`, undefined, owner);
  check('admin song remove (tombstone)', r.status === 200);
  r = await call('GET', '/api/admin/songs?perPage=100&status=removed', undefined, owner);
  const removed = r.data.items.find((s) => s.id === createdId);
  check('removed song still restorable', Boolean(removed) && removed.status === 'removed', `status=${removed?.status}`);
  r = await call('POST', `/api/admin/songs/${createdId}/restore`, undefined, owner);
  check('admin restore', r.status === 200);
  r = await call('POST', '/api/admin/songs/bulk', { ids: [createdId], action: 'setTags', value: 'probe,bulk' }, owner);
  check('admin bulk edit', r.status === 200, JSON.stringify(r.data).slice(0, 100));
}

r = await call('POST', `/api/admin/songs/${target.id}/sources`, { url: 'https://pillows.su/f/probe-source', quality: 'High Quality' }, owner);
check('admin add source', (r.status === 201 || r.status === 200) && Boolean(r.data.source?.id), `${r.status}`);
const sourceId = r.data.source?.id;
if (sourceId) {
  r = await call('PATCH', `/api/admin/sources/${sourceId}`, { selectNow: true }, owner);
  check('admin select source', r.status === 200);
  r = await call('DELETE', `/api/admin/sources/${sourceId}`, undefined, owner);
  check('admin delete source', r.status === 200);
}

r = await call('GET', '/api/admin/audit?limit=20', undefined, owner);
check('audit log', r.data.entries.length > 3, `${r.data.entries?.length}`);
const undoable = r.data.entries.find((e) => e.action === 'song.update' || e.action.startsWith('song.bulk.') || e.action === 'song.merge');
if (undoable) {
  r = await call('POST', `/api/admin/audit/${undoable.id}/undo`, undefined, owner);
  check(`audit undo (${undoable.action})`, r.status === 200, `${r.status} ${JSON.stringify(r.data).slice(0, 100)}`);
}

r = await call('POST', '/api/admin/announcements', { title: `Probe announcement ${stamp}`, body: 'Body from the flow probe', category: 'news', priority: 3, pinned: true, status: 'published' }, owner);
check('announcement create', r.status === 201);
const announcementId = r.data.announcement?.id;
r = await call('PATCH', `/api/admin/announcements/${announcementId}`, { title: 'Probe announcement edited' }, owner);
check('announcement edit', r.status === 200);
r = await call('GET', '/api/announcements');
check('announcement published publicly', r.data.announcements.some((a) => a.id === announcementId));
r = await call('DELETE', `/api/admin/announcements/${announcementId}`, undefined, owner);
check('announcement delete', r.status === 200);

r = await call('GET', '/api/admin/settings', undefined, owner);
check('settings read', r.status === 200);
r = await call('PUT', '/api/admin/settings', { tagline: 'The archive of a generation' }, owner);
check('settings write', r.status === 200);

r = await call('GET', `/api/admin/users?q=${username}`, undefined, owner);
check('admin user search', r.data.users?.length === 1, `${r.data.users?.length}`);
const probeUser = r.data.users[0];
r = await call('PATCH', `/api/admin/users/${probeUser.id}/role`, { role: 'supporter' }, owner);
check('role assign', r.status === 200);
r = await call('POST', `/api/admin/users/${probeUser.id}/reset-password`, { password: 'Res3tPass!z' }, owner);
check('admin password reset', r.status === 200);

const removable = (await call('GET', '/api/admin/songs?perPage=3&versions=1', undefined, owner)).data.items;
r = await call('POST', '/api/admin/songs/merge', { targetId: removable[0].id, sourceIds: [removable[1].id] }, owner);
check('merge duplicates', r.status === 200 && r.data.merged === 1, JSON.stringify(r.data).slice(0, 100));
r = await call('POST', '/api/admin/songs/merge', { targetId: removable[0].id, sourceIds: [] }, owner);
check('merge rejects empty list', r.status === 400, `${r.status}`);

r = await call('GET', '/api/admin/export?format=csv', undefined, owner);
check('export csv', r.status === 200 && String(r.data).length > 100, `${String(r.data).length} bytes`);
r = await call('GET', '/api/admin/export?format=json', undefined, owner);
check('export json', r.status === 200 && r.data.songs?.length > 50, `${r.data.songs?.length} songs`);

r = await call('POST', '/api/admin/import/seed', undefined, owner);
check('seed re-import idempotent', r.status === 200, JSON.stringify(r.data).slice(0, 120));

// privilege escalation checks
r = await call('PATCH', `/api/admin/users/${probeUser.id}/role`, { role: 'owner' }, owner);
check('cannot assign owner role', r.status === 400 || r.status === 403, `${r.status}`);
r = await call('POST', '/api/auth/login', { username, password: 'Res3tPass!z' });
const plainToken = r.data.token;
r = await call('GET', '/api/admin/overview', undefined, { token: plainToken });
check('non-staff blocked from admin', r.status === 403, `${r.status}`);
r = await call('PATCH', `/api/admin/users/${probeUser.id}/role`, { role: 'owner' }, { token: plainToken });
check('self-elevation blocked', r.status === 403, `${r.status}`);
r = await call('PATCH', `/api/admin/songs/${target.id}`, { title: 'hacked' }, { token: plainToken });
check('non-staff cannot edit catalog', r.status === 403, `${r.status}`);

// account deletion + tombstones
r = await call('DELETE', '/api/auth/me', undefined, { token: plainToken });
check('account deletion', r.status === 200, `${r.status}`);

console.log(results.join('\n'));
console.log(`\n${pass} passed, ${fail} failed`);
console.log(fail ? '\nprobe FAILED' : '\nprobe passed');
process.exit(fail ? 1 : 0);
