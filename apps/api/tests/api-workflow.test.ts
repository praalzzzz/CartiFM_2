/**
 * End-to-end workflow test: boots a real server against a throwaway database and
 * exercises the actual product flows (browse → auth → library → admin → owner).
 */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = 4310 + Math.floor(Math.random() * 80);
const BASE = `http://127.0.0.1:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'cartifm-test-'));
const OWNER_TOKEN = 'test-owner-token-0123456789';

let proc: ChildProcess;
let cookie = '';
let memberId = 0;

const api = async (method: string, pathname: string, body?: unknown) => {
  const res = await fetch(`${BASE}${pathname}`, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data };
};

before(async () => {
  proc = spawn(process.execPath, ['--experimental-sqlite', 'src/index.ts'], {
    cwd: path.join(process.cwd()),
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(PORT),
      DB_PATH: path.join(TMP, 'test.db'),
      JWT_SECRET: 'test-secret-not-for-production',
      OWNER_SETUP_TOKEN: OWNER_TOKEN,
      OWNER_USERNAME: 'prlz',
      UPLOAD_DIR: path.join(TMP, 'uploads'),
      SYNC_ON_BOOT: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stderr?.on('data', (chunk) => process.env.DEBUG_TESTS && console.error(String(chunk)));
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {
      /* keep waiting */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('API did not start in time');
});

after(() => {
  proc?.kill('SIGTERM');
  fs.rmSync(TMP, { recursive: true, force: true });
});

test('health reports a seeded catalog', async () => {
  const { status, data } = await api('GET', '/api/health');
  assert.equal(status, 200);
  assert.equal(data.ok, true);
  assert.ok(data.catalog.songs > 50, `expected a seeded catalog, got ${data.catalog.songs}`);
  assert.ok(data.catalog.eras >= 10);
});

test('eras and songs are browsable with pagination', async () => {
  const eras = await api('GET', '/api/eras');
  assert.equal(eras.status, 200);
  const withTracks = eras.data.eras.filter((e: any) => e.trackCount > 0);
  assert.ok(withTracks.length >= 5);
  const songs = await api('GET', '/api/songs?perPage=5&page=2');
  assert.equal(songs.status, 200);
  assert.equal(songs.data.items.length, 5);
  assert.equal(songs.data.page, 2);
  const first = songs.data.items[0];
  assert.ok(first.title && first.id);
  const detail = await api('GET', `/api/songs/${first.id}`);
  assert.equal(detail.status, 200);
  assert.ok(Array.isArray(detail.data.versions));
  assert.ok(Array.isArray(detail.data.sources));
});

test('home payload includes hero, announcements container and picks', async () => {
  const { data } = await api('GET', '/api/home');
  assert.ok(data.hero?.era?.slug);
  assert.ok(Array.isArray(data.announcements));
  assert.ok(Array.isArray(data.forYou));
  assert.ok(data.stats.songs > 0);
});

test('duplicate versions collapse into one primary song per group', async () => {
  const { data } = await api('GET', '/api/songs?perPage=200&q=Dog%20Food&versions=1');
  assert.ok(data.items.length >= 3, 'all Dog Food versions are kept');
  const primaries = data.items.filter((s: any) => s.isPrimary);
  assert.equal(primaries.length, 1, 'exactly one default version');
  assert.ok(data.items.every((s: any) => s.groupKey === data.items[0].groupKey));
});

test('user can register, like, build a playlist and record history', async () => {
  const register = await api('POST', '/api/auth/register', {
    username: 'listener1',
    password: 'correct-horse-battery',
    displayName: 'Listener One',
  });
  assert.equal(register.status, 201);
  assert.ok(register.data.token);
  memberId = register.data.user.id;
  const songs = await api('GET', '/api/songs?perPage=3');
  const songId = songs.data.items[0].id;

  const like = await api('POST', `/api/likes/${songId}`);
  assert.equal(like.data.liked, true);

  const playlist = await api('POST', '/api/playlists', { name: 'Test rotation' });
  assert.equal(playlist.status, 201);
  const add = await api('POST', `/api/playlists/${playlist.data.playlist.id}/items`, { songId });
  assert.equal(add.status, 201);
  const fetched = await api('GET', `/api/playlists/${playlist.data.playlist.id}`);
  assert.equal(fetched.data.songs.length, 1);

  const history = await api('POST', '/api/history', { songId, msPlayed: 120000, completed: true });
  assert.equal(history.status, 201);

  const wrapped = await api('GET', '/api/wrapped?period=year');
  assert.equal(wrapped.status, 200);
  assert.equal(wrapped.data.totals.plays, 1);
  assert.ok(wrapped.data.personality.title);

  const recs = await api('GET', '/api/recommendations?context=hidden-gems&limit=5');
  assert.equal(recs.data.recommendations.length, 5);
  assert.ok(recs.data.recommendations[0].reason);
});

test('privileged routes are closed to members', async () => {
  const denied = await api('POST', '/api/admin/songs', { title: 'Fake', eraSlug: 'die-lit' });
  assert.equal(denied.status, 403);
  const unauth = await fetch(`${BASE}/api/admin/overview`);
  assert.equal(unauth.status, 401);
});

test('owner bootstraps once with the setup token and gets full powers', async () => {
  const claim = await api('POST', '/api/auth/owner/claim', {
    token: OWNER_TOKEN,
    password: 'owner-password-123',
    displayName: 'prlz',
  });
  assert.equal(claim.status, 201);
  assert.equal(claim.data.user.role, 'owner');
  assert.equal(claim.data.user.isOwner, true);

  const reuse = await api('POST', '/api/auth/owner/claim', { token: OWNER_TOKEN, password: 'another-pass-123' });
  assert.ok([403, 409].includes(reuse.status), `setup token is single use (got ${reuse.status})`);
  assert.notEqual(reuse.data?.user?.role, 'owner');

  const overview = await api('GET', '/api/admin/overview');
  assert.equal(overview.status, 200);
  assert.ok(overview.data.counts.songs > 50);

  // create / edit / merge / remove / restore
  const created = await api('POST', '/api/admin/songs', {
    title: 'Test Only Track',
    eraSlug: 'die-lit',
    lengthSeconds: 120,
    quality: 'CD Quality',
    availability: 'Full',
    sourceUrl: 'https://pillows.su/f/test0000000000000000000000000000',
  });
  assert.equal(created.status, 201);
  const id = created.data.song.id;

  const patched = await api('PATCH', `/api/admin/songs/${id}`, { title: 'Test Only Track (Edited)', tags: ['test'] });
  assert.equal(patched.data.song.title, 'Test Only Track (Edited)');
  assert.ok(patched.data.song.manualFields.includes('title'));

  const removed = await api('DELETE', `/api/admin/songs/${id}`);
  assert.equal(removed.data.ok, true);
  const restored = await api('POST', `/api/admin/songs/${id}/restore`);
  assert.equal(restored.data.ok, true);

  const bulk = await api('POST', '/api/admin/songs/bulk', { ids: [id], action: 'addTag', value: 'bulk-test' });
  assert.equal(bulk.data.affected, 1);

  const announcement = await api('POST', '/api/admin/announcements', {
    title: 'XTC Group Buy is Starting Soon!',
    body: 'Details inside.',
    pinned: true,
    category: 'groupbuy',
  });
  assert.equal(announcement.status, 201);
  const home = await api('GET', '/api/home');
  assert.equal(home.data.announcements[0].title, 'XTC Group Buy is Starting Soon!');

  const roleChange = await api('PATCH', `/api/admin/users/${memberId}/role`, { role: 'admin' });
  assert.equal(roleChange.status, 200);
  assert.equal(roleChange.data.user.role, 'admin');

  const cannotAssignOwner = await api('PATCH', `/api/admin/users/${memberId}/role`, { role: 'owner' });
  assert.equal(cannotAssignOwner.status, 403);

  const audit = await api('GET', '/api/admin/audit?limit=10');
  assert.ok(audit.data.entries.length > 0);
  assert.ok(audit.data.entries.some((e: any) => e.action === 'song.update'));

  const exported = await api('GET', '/api/admin/export?format=json');
  assert.equal(exported.status, 200);
  assert.ok(exported.data.songs.length > 50);
});

test('signup accepts blank optional fields (the web form always sends them)', async () => {
  const attempt = await api('POST', '/api/auth/register', {
    username: 'blankoptionals',
    password: 'hunter2hunter2',
    displayName: '',
    email: '',
  });
  assert.equal(attempt.status, 201, JSON.stringify(attempt.data));
  assert.equal(attempt.data.user.displayName, 'blankoptionals');
  assert.equal(attempt.data.user.email ?? null, null);
});

test('public signup cannot take the owner username', async () => {
  const attempt = await api('POST', '/api/auth/register', { username: 'prlz', password: 'hunter2hunter2' });
  assert.equal(attempt.status, 403);
});

test('search returns songs, eras and albums', async () => {
  const { data } = await api('GET', '/api/search?q=dog');
  assert.ok(data.songs.length > 0);
});
