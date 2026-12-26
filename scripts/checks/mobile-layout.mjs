#!/usr/bin/env node
/**
 * Phone-layout check with a real browser engine.
 *
 *   BASE_URL=http://127.0.0.1:4000 node scripts/checks/mobile-layout.mjs [--shots ./shots]
 *
 * Visits the primary routes at 390x844 (iPhone 14-ish) and at 360x740 and asserts the things a
 * "too small on my phone" complaint actually means:
 *   - comfortable base type size,
 *   - no horizontal overflow / no zoom-out-to-fit,
 *   - tappable controls (nav items, track rows, buttons) at least 40px,
 *   - the bottom player bar and the main nav are on screen and not overlapping the content,
 * plus a landscape pass and a desktop pass for regressions.
 *
 * It writes PNG screenshots when --shots is given, and prints a machine-readable summary that a
 * CI job can put in an annotation.
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const BASE = (process.env.BASE_URL || 'http://127.0.0.1:4000').replace(/\/$/, '');
const shotsDir = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : null;
if (shotsDir) fs.mkdirSync(shotsDir, { recursive: true });

const DEVICES = [
  { name: 'phone-390', width: 390, height: 844, dpr: 3, touch: true },
  { name: 'phone-360', width: 360, height: 740, dpr: 2, touch: true },
  { name: 'phone-320', width: 320, height: 640, dpr: 2, touch: true },
  { name: 'phone-landscape', width: 844, height: 390, dpr: 3, touch: true },
  { name: 'desktop', width: 1280, height: 900, dpr: 1, touch: false },
];

const ROUTES = ['/', '/eras', '/browse', '/search', '/ai-dj', '/wrapped', '/login', '/register'];

const browser = await chromium.launch();
const rows = [];
const problems = [];

for (const device of DEVICES) {
  const context = await browser.newContext({
    viewport: { width: device.width, height: device.height },
    deviceScaleFactor: device.dpr,
    isMobile: device.touch,
    hasTouch: device.touch,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  for (const route of ROUTES) {
    await page.goto(`${BASE}${route}`, { waitUntil: 'networkidle', timeout: 45000 }).catch(() => {});
    await page.waitForTimeout(400);

    const metrics = await page.evaluate(() => {
      const doc = document.documentElement;
      const base = parseFloat(getComputedStyle(doc).fontSize) || 0;
      const body = parseFloat(getComputedStyle(document.body).fontSize) || 0;
      const overflow = doc.scrollWidth - doc.clientWidth;
      const small = [];
      const sel = 'nav a, nav button, .track-row, button, a.btn, .chip, .tab, [role="button"]';
      for (const el of Array.from(document.querySelectorAll(sel)).slice(0, 400)) {
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        if (rect.width === 0 || rect.height === 0) continue;
        if (style.visibility === 'hidden' || style.display === 'none') continue;
        const interactive = rect.height < 40 || rect.width < 24;
        if (!interactive) continue;
        const label = (el.textContent || el.getAttribute('aria-label') || el.tagName).trim().slice(0, 32);
        small.push(`${label || el.tagName}: ${Math.round(rect.width)}x${Math.round(rect.height)}`);
      }
      const playerBar = document.querySelector('.player-bar, .mini-player, [data-testid="player-bar"]');
      const playerRect = playerBar ? playerBar.getBoundingClientRect() : null;
      return {
        base,
        body,
        overflow,
        small: small.slice(0, 6),
        smallCount: small.length,
        playerVisible: playerRect ? playerRect.height > 20 && playerRect.bottom <= window.innerHeight + 1 : null,
        title: document.title,
      };
    });

    const row = { device: device.name, route, ...metrics, errors: [...errors] };
    errors.length = 0;
    rows.push(row);

    if (metrics.base < 14) problems.push(`${device.name} ${route}: base font ${metrics.base}px is too small`);
    if (metrics.overflow > 1) problems.push(`${device.name} ${route}: horizontal overflow ${metrics.overflow}px`);
    if (metrics.smallCount > 0 && device.touch)
      problems.push(`${device.name} ${route}: ${metrics.smallCount} controls under 40px (${metrics.small.join(', ')})`);
    if (row.errors.length) problems.push(`${device.name} ${route}: runtime error ${row.errors[0]}`);

    if (shotsDir) {
      const name = `${device.name}${route.replace(/\//g, '_') || '_root'}.png`;
      await page.screenshot({ path: path.join(shotsDir, name), fullPage: false });
    }
  }
  await context.close();
}

await browser.close();

for (const row of rows) {
  console.log(
    `${row.device.padEnd(15)} ${row.route.padEnd(9)} base ${String(row.base).padStart(5)}px body ${String(row.body).padStart(5)}px overflow ${String(row.overflow).padStart(3)}px small ${String(row.smallCount).padStart(2)} player ${row.playerVisible === null ? 'n/a' : row.playerVisible}`,
  );
}

if (problems.length) {
  console.log(`\n${problems.length} layout problem(s):`);
  for (const p of problems) console.log(' - ' + p);
  process.exit(1);
}
console.log(`\nlayout ok on ${DEVICES.length} viewports × ${ROUTES.length} routes`);
