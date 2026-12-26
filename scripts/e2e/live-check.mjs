#!/usr/bin/env node
/**
 * Live end-to-end check against a deployed CartiFM origin.
 *
 *   BASE_URL=https://… node scripts/e2e/live-check.mjs
 *   BASE_URL=https://… OWNER_USERNAME=prlz OWNER_PASSWORD=… node scripts/e2e/live-check.mjs
 *
 * It exercises the paths a real visitor takes — health, catalog, signup, login, session,
 * owner-only endpoints, privilege boundaries — over the public internet, so it catches the
 * things a local test cannot (module bundling, read-only roots, env wiring, rewrites).
 *
 * Exits non-zero when a check fails. Prints nothing secret: passwords are generated per run and
 * the owner password is only reported as pass/fail.
 */
const BASE = (process.env.BASE_URL || '').replace(/\/$/, '');
const OWNER_USERNAME = process.env.OWNER_USERNAME || 'prlz';
const OWNER_PASSWORD = process.env.OWNER_PASSWORD || '';

if (!BASE) {
  console.error('BASE_URL is required');
  process.exit(2);
}

const results = [];
const log = (name, ok, detail) => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
};

async function request(path, { method = 'GET', body, cookie } = {}) {
  const headers = { accept: 'application/json' };
  if (body) headers['content-type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* html or plain text */
  }
  return { status: res.status, json, text, setCookie: res.headers.getSetCookie?.() ?? [] };
}

const cookieFrom = (res) =>
  (res.setCookie || []).map((c) => c.split(';')[0]).join('; ') ||
  (res.headers?.get?.('set-cookie') || '').split(';')[0];

const suffix = Math.random().toString(36).slice(2, 8);
const username = `e2e_${suffix}`;
const password = `E2e-${suffix}-Passw0rd`;

// 1. health
{
  const res = await request('/api/health');
  const catalog = res.json?.catalog;
  log(
    'health',
    res.status === 200 && res.json?.ok === true,
    res.status === 200 ? `${res.json.version} · ${catalog?.songs ?? '?'} songs / ${catalog?.versions ?? '?'} versions` : `HTTP ${res.status} ${res.text.slice(0, 160)}`,
  );
}

// 2. catalog is real data, not a placeholder
{
  const res = await request('/api/eras');
  const eras = res.json?.eras ?? [];
  log('eras', res.status === 200 && eras.length > 0, `${eras.length} eras`);
  const one = await request('/api/eras/' + (eras[0]?.slug ?? 'x'));
  log('era detail', one.status === 200, `HTTP ${one.status}`);
  const songs = await request('/api/songs?limit=3');
  log('songs', songs.status === 200 && (songs.json?.items?.length ?? 0) > 0, `${songs.json?.items?.length ?? 0} rows on page 1`);
}

// 3. signup
let memberCookie = '';
{
  // The web form always sends its optional inputs, blank ones included.
  const res = await request('/api/auth/register', {
    method: 'POST',
    body: { username, password, displayName: '', email: '' },
  });
  memberCookie = cookieFrom(res);
  log('signup', (res.status === 201 || res.status === 200) && Boolean(memberCookie), `HTTP ${res.status}${res.json?.error ? ` — ${res.json.error}` : ''}`);
  const me = await request('/api/auth/me', { cookie: memberCookie });
  const user = me.json?.user;
  log('session after signup', user?.username === username, `role: ${user?.role ?? 'none'}`);
  log('no self-elevation', Boolean(user) && user.isOwner !== true && user.role !== 'owner', `role: ${user?.role ?? 'none'}`);
}

// 4. owner wiring, verified without moving the secret around
{
  const status = await request('/api/auth/owner/status');
  const s = status.json ?? {};
  log('owner account exists', s.claimed === true, `username ${s.ownerUsername}, claimed ${s.claimed}`);
  log(
    'owner password accepts the deployment password',
    s.bootstrapConfigured ? s.bootstrapPasswordVerified === true : true,
    s.bootstrapConfigured ? `configured ${s.bootstrapConfigured}, verified ${s.bootstrapPasswordVerified}` : 'no bootstrap password configured (token claim flow)',
  );
  const wrong = await request('/api/auth/login', { method: 'POST', body: { username: OWNER_USERNAME, password: 'definitely-not-the-password' } });
  log('login endpoint rejects wrong passwords', wrong.status === 401, `HTTP ${wrong.status}`);
}

// 5. owner login + owner-only access (needs the password; skipped when absent)
if (OWNER_PASSWORD) {
  const res = await request('/api/auth/login', { method: 'POST', body: { username: OWNER_USERNAME, password: OWNER_PASSWORD } });
  const ownerCookie = cookieFrom(res);
  const me = await request('/api/auth/me', { cookie: ownerCookie });
  const who = me.json?.user;
  const isOwner = who?.role === 'owner' && who?.isOwner === true;
  log(
    'owner login',
    res.status === 200 && isOwner,
    res.status === 200 ? `role: ${who?.role}, isOwner: ${who?.isOwner}, permissions: ${(who?.permissions ?? []).length}` : `HTTP ${res.status}${res.json?.error ? ` — ${res.json.error}` : ''}`,
  );
  const overview = await request('/api/admin/overview', { cookie: ownerCookie });
  log('owner-only endpoint', overview.status === 200, `HTTP ${overview.status}`);
  const asMember = await request('/api/admin/overview', { cookie: memberCookie });
  log('owner-only endpoint closed to members', asMember.status === 401 || asMember.status === 403, `HTTP ${asMember.status}`);
} else {
  console.log('skip owner login (OWNER_PASSWORD not provided — /api/auth/owner/status covered the wiring)');
}

// 6. member login round-trip (proves the account really persisted)
{
  const res = await request('/api/auth/login', { method: 'POST', body: { username, password } });
  log('login round-trip', res.status === 200 && Boolean(cookieFrom(res)), `HTTP ${res.status}`);
}

// 7. anonymous is anonymous
{
  const res = await request('/api/auth/me');
  log('anonymous session empty', res.status === 200 && res.json?.user === null, `HTTP ${res.status}`);
}

// 8. SPA shell is served
{
  const res = await fetch(`${BASE}/`);
  const html = await res.text();
  // A long-lived dev server without a web build serves a small API-only page; a deployed origin
  // must serve the real SPA shell.
  log(
    'app shell',
    res.status === 200 && /<div id="root"/.test(html),
    res.status === 200 && !/<div id="root"/.test(html) ? `HTTP ${res.status}, ${html.length} bytes (API-only page: build the web client)` : `HTTP ${res.status}, ${html.length} bytes`,
  );
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} live checks passed against ${BASE}`);
if (failed.length) {
  console.log('failed: ' + failed.map((f) => f.name).join(', '));
  process.exit(1);
}
