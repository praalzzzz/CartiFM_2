#!/usr/bin/env node
/**
 * Browser-level auth flow check: the "sign up and it just works" claim, tested as a user does it.
 *
 *   BASE_URL=http://127.0.0.1:4000 node scripts/checks/ui-flow.mjs [--shots ./shots]
 *
 * 1. open /register on a phone viewport, fill the form, submit;
 * 2. assert the app navigated away from /register and the session is real (`/api/auth/me`);
 * 3. log out, then log back in with the same credentials on /login;
 * 4. confirm the wrong password shows an error instead of a broken screen.
 *
 * Everything runs against the real UI — no API shortcuts — so a form that silently fails or a
 * redirect that never happens fails the check.
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const BASE = (process.env.BASE_URL || 'http://127.0.0.1:4000').replace(/\/$/, '');
const shotsDir = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : null;
if (shotsDir) fs.mkdirSync(shotsDir, { recursive: true });

const results = [];
const log = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
};

const suffix = Math.random().toString(36).slice(2, 7);
const username = `ui_${suffix}`;
const password = `Ui-${suffix}-Passw0rd`;

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
const page = await context.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
// Keep the network visible: a form that renders but whose request fails is the exact defect this
// check exists for, so record every auth call and surface it in the report.
const authCalls = [];
page.on('response', async (res) => {
  const url = res.url();
  if (!url.includes('/api/auth/')) return;
  let body = '';
  try {
    body = (await res.text()).slice(0, 200);
  } catch {
    /* ignore */
  }
  authCalls.push(`${res.request().method()} ${url.replace(BASE, '')} -> ${res.status()} ${body}`);
});

const shot = async (name) => {
  if (shotsDir) await page.screenshot({ path: path.join(shotsDir, `${name}.png`), fullPage: false });
};

// 1 + 2: sign up through the form
await page.goto(`${BASE}/register`, { waitUntil: 'networkidle' });
await shot('01-register');
const hasForm = await page.locator('input[autocomplete="username"]').count();
log('register form renders', hasForm > 0);
if (hasForm > 0) {
  await page.fill('input[autocomplete="username"]', username);
  await page.fill('input[autocomplete="new-password"]', password);
  // Scope to the auth form: the top bar has its own submit button (search), which is what the
  // first `button[type=submit]` on the page used to hit.
  const registerSubmit = page.getByRole('button', { name: /create account/i }).first();
  await registerSubmit.click();
  await page.waitForTimeout(3000);
  const url = page.url();
  log('signup navigates away from /register', !url.endsWith('/register'), url.replace(BASE, '') || '/');
  await shot('02-after-signup');
  const me = await page.evaluate(async () => {
    const res = await fetch('/api/auth/me', { credentials: 'include' });
    return res.json();
  });
  const formError = await page.locator('.form-error').first().innerText().catch(() => '');
  log(
    'session is real after signup',
    me?.user?.username === username,
    `role ${me?.user?.role ?? 'none'}${formError ? ` | form error: ${formError.slice(0, 120)}` : ''}`,
  );
}

// 3: log out, log back in through the form
{
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  // Log out first if the session persists.
  await page.evaluate(async () => {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
  });
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await shot('03-login');
  const hasLoginForm = await page.locator('input[autocomplete="username"]').count();
  log('login form renders', hasLoginForm > 0);
  if (hasLoginForm > 0) {
    await page.fill('input[autocomplete="username"]', username);
    await page.fill('input[autocomplete="current-password"], input[type="password"]', password);
    await page.getByRole('button', { name: /^sign in$/i }).first().click();
    await page.waitForTimeout(3000);
    const me = await page.evaluate(async () => {
      const res = await fetch('/api/auth/me', { credentials: 'include' });
      return res.json();
    });
    log('login works with the same credentials', me?.user?.username === username, `role ${me?.user?.role ?? 'none'}`);
    await shot('04-after-login');
  }
}

// 4: a wrong password must show a message, not a dead screen
{
  await page.evaluate(async () => {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
  });
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await page.fill('input[autocomplete="username"]', username);
  await page.fill('input[autocomplete="current-password"], input[type="password"]', 'wrong-password-123');
  await page.getByRole('button', { name: /^sign in$/i }).first().click();
  await page.waitForTimeout(2500);
  const bodyText = await page.locator('body').innerText();
  log('wrong password shows an error', /invalid|incorrect|wrong|try again/i.test(bodyText), (bodyText.match(/[^\n]*(invalid|incorrect|wrong)[^\n]*/i)?.[0] ?? 'no message found').slice(0, 80));
  await shot('05-wrong-password');
}

log('no runtime errors', pageErrors.length === 0, pageErrors[0] ?? '');
// Printed last and compactly so it survives log truncation in CI annotations.
if (authCalls.length) {
  console.log('AUTH CALLS: ' + authCalls.join(' | ').slice(0, 900));
}

await browser.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} UI flow checks passed against ${BASE}`);
if (failed.length) {
  console.log('failed: ' + failed.map((f) => f.name).join(', '));
  process.exit(1);
}
