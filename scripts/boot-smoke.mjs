#!/usr/bin/env node
/**
 * Boot smoke test.
 *
 * Starts the API from a clean database, waits for it to come up, then walks the
 * public surface and the owner bootstrap with real HTTP calls. Any failure prints a
 * GitHub Actions annotation (`::error::…`) so the reason is visible without the job log.
 *
 *   node scripts/boot-smoke.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cartifm-smoke-'));
const port = Number(process.env.SMOKE_PORT ?? 4111);
const base = `http://127.0.0.1:${port}`;
const ownerToken = 'ci-owner-setup-token-please-change';

const env = {
  ...process.env,
  NODE_ENV: 'test',
  DB_PATH: path.join(workDir, 'smoke.db'),
  UPLOAD_DIR: path.join(workDir, 'uploads'),
  PORT: String(port),
  JWT_SECRET: 'ci-only-secret-not-for-production',
  OWNER_SETUP_TOKEN: ownerToken,
};

let serverOutput = '';
const server = spawn(process.execPath, ['--experimental-sqlite', 'apps/api/src/index.ts'], {
  cwd: root,
  env,
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stdout.on('data', (chunk) => {
  serverOutput += chunk.toString();
});
server.stderr.on('data', (chunk) => {
  serverOutput += chunk.toString();
});

let cookie = '';
async function call(method, path_, body, token) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await fetch(base + path_, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = response.headers.getSetCookie?.() ?? [];
  if (setCookie.length) cookie = setCookie.map((entry) => entry.split(';')[0]).join('; ');
  const text = await response.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: response.status, data };
}

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok, detail: String(detail).slice(0, 400) });
  if (ok) console.log(`  ok   ${name} ${detail}`);
  else console.log(`  FAIL ${name} ${detail}`), process.stdout.write(`::error::${name} — ${String(detail).slice(0, 800)}\n`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForHealth() {
  for (let attempt = 0; attempt < 60; attempt++) {
    if (server.exitCode !== null) return null;
    try {
      const response = await fetch(`${base}/api/health`);
      if (response.ok) return await response.json();
    } catch {
      /* not listening yet */
    }
    await sleep(500);
  }
  return null;
}

let exitCode = 0;
try {
  const health = await waitForHealth();
  if (!health) {
    process.stdout.write(`::error::API did not become healthy. Server output:\n${serverOutput.slice(-1500)}\n`);
    throw new Error('server did not start');
  }
  check('health endpoint', health.ok === true, JSON.stringify(health.catalog ?? {}));
  check('catalog seeded on boot', (health.catalog?.songs ?? 0) > 0, `${health.catalog?.songs} songs`);

  const home = await call('GET', '/api/home');
  check('home payload', home.status === 200 && Boolean(home.data.hero?.era?.slug), `hero=${home.data.hero?.era?.slug}`);
  check('home recent rail', (home.data.recent?.length ?? 0) > 0, `${home.data.recent?.length} songs`);

  const eras = await call('GET', '/api/eras');
  check('eras', eras.status === 200 && (eras.data.eras?.length ?? 0) >= 10, `${eras.data.eras?.length} eras`);

  // Search for a word that provably exists in the imported snapshot.
  const sampleTitle = String(home.data.recent?.[0]?.title ?? 'carti');
  const query =
    (sampleTitle.split(/\s+/).find((word) => word.replace(/[^a-z0-9]/gi, '').length >= 4) ?? 'carti').replace(/[^a-z0-9]/gi, '') || 'carti';
  const search = await call('GET', `/api/search?q=${encodeURIComponent(query)}`);
  check(
    'search',
    search.status === 200 && (search.data.songs?.length ?? 0) > 0,
    `q=${query} (from "${sampleTitle}") -> ${search.data.songs?.length ?? 0} hits`,
  );

  const news = await call('GET', '/api/announcements');
  check('announcements feed', news.status === 200 && Array.isArray(news.data.announcements), `${news.data.announcements?.length ?? 'none'}`);

  const songId = home.data.recent?.[0]?.id;
  const song = await call('GET', `/api/songs/${songId}`);
  check('song detail', song.status === 200 && song.data.song?.id === songId, `id=${songId}`);
  check('song has versions', (song.data.versions?.length ?? 0) > 0, `${song.data.versions?.length} versions`);

  const claim = await call('POST', '/api/auth/owner/claim', { token: ownerToken, password: 'SmokeTest!2026' });
  check(
    'owner claim',
    (claim.status === 200 || claim.status === 201) && claim.data.user?.role === 'owner' && claim.data.user?.isOwner === true,
    `${claim.status} ${claim.data.user?.username ?? claim.data.error ?? ''}`,
  );
  const adminToken = claim.data.token;

  const again = await call('POST', '/api/auth/owner/claim', { token: ownerToken, password: 'SmokeTest!2026' });
  check('owner token is single-use', again.status === 403 || again.status === 409, `${again.status} ${again.data.error ?? ''}`);

  const overview = await call('GET', '/api/admin/overview', undefined, adminToken);
  check('admin overview with bearer token', overview.status === 200 && (overview.data.counts?.primaries ?? 0) > 0, JSON.stringify(overview.data.counts ?? {}).slice(0, 120));

  // Drop the session cookie so this really is an anonymous request.
  cookie = '';
  const anon = await call('GET', '/api/admin/overview');
  check('admin requires auth', anon.status === 401 || anon.status === 403, `${anon.status}`);

  const proxy = await call('GET', '/api/audio/check/1');
  check('audio check endpoint', [200, 401, 404].includes(proxy.status), `${proxy.status}`);
} catch (error) {
  check('boot smoke completed', false, error?.message ?? String(error));
} finally {
  server.kill('SIGTERM');
  await sleep(300);
  if (server.exitCode === null) server.kill('SIGKILL');
  fs.rmSync(workDir, { recursive: true, force: true });
}

const failed = checks.filter((entry) => !entry.ok);
console.log(`\nboot smoke: ${checks.length - failed.length}/${checks.length} checks passed`);
if (failed.length) {
  console.log('server output tail:\n' + serverOutput.split('\n').slice(-20).join('\n'));
  exitCode = 1;
}
process.exit(exitCode);
