/**
 * CartiFM API + realtime server.
 *
 * Serves:
 *  - /api/*        REST API
 *  - /socket.io    realtime (Jam)
 *  - /art/*        generated era artwork
 *  - /api/audio/local/* uploaded audio
 *  - /*            the built web app (apps/web/dist) when present
 */
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { Server as SocketServer } from 'socket.io';

import { env, ROOT_DIR } from './env.ts';
import { get, run } from './db.ts';
import { attachUser, ensureOwnerSetup, ownerDiagnostics } from './auth.ts';
import { catalogStats, ensureEraAlbums, ensureEras, importSeed } from './music/catalog.ts';
import { allSettings } from './settings.ts';
import { registerJamSockets } from './services/jam.ts';

import authRoutes from './routes/auth.ts';
import catalogRoutes from './routes/catalog.ts';
import libraryRoutes from './routes/library.ts';
import audioRoutes from './routes/audio.ts';
import jamRoutes from './routes/jam.ts';
import adminRoutes from './routes/admin.ts';
import integrationRoutes from './routes/integrations.ts';

/** Version reported by /api/health and /api/_diag. */
const SERVICE_VERSION = '0.5.2';

/** Serverless (Vercel): the platform owns the HTTP server and there is no Socket.io. */
const SERVERLESS = Boolean(process.env.VERCEL);

const escapeHtml = (value: unknown) =>
  String(value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] as string);

const app = express();
const server = http.createServer(app);
const io = new SocketServer(server, {
  cors: { origin: true, credentials: true },
  path: '/socket.io',
});

app.set('trust proxy', 1);

/** CORS: same-origin, configured origins, and sandbox preview hosts. */
const allowedOrigins = new Set([
  env.PUBLIC_WEB_URL,
  env.PUBLIC_API_URL,
  'http://localhost:5173',
  'http://localhost:4000',
  'http://127.0.0.1:5173',
  ...env.CORS_ORIGINS,
]);

app.use(
  cors({
    origin(origin, callback) {
      if (!origin) return callback(null, true);
      if (allowedOrigins.has(origin)) return callback(null, true);
      if (/^https:\/\/[a-z0-9-]+\.e2b\.app$/i.test(origin)) return callback(null, true);
      if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return callback(null, true);
      callback(null, false);
    },
    credentials: true,
  }),
);

app.use(
  helmet({
    contentSecurityPolicy: false, // the web app serves media/art from many hosts
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    crossOriginEmbedderPolicy: false,
  }),
);
app.use(express.json({ limit: '8mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(cookieParser());
app.use(attachUser);

app.use(
  rateLimit({
    windowMs: 60 * 1000,
    limit: 600,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: (req) => req.path.startsWith('/api/audio'),
    message: { error: 'Rate limit exceeded. Slow down.' },
  }),
);

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'cartifm-api',
    version: SERVICE_VERSION,
    time: new Date().toISOString(),
    catalog: catalogStats(),
    settings: allSettings(),
  });
});

app.use('/api/auth', authRoutes);
app.use('/api/audio', audioRoutes);
app.use('/api/jam', jamRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/integrations', integrationRoutes);
app.use('/api', catalogRoutes);
app.use('/api', libraryRoutes);

// --- boot + ops diagnostics --------------------------------------------------
// Registered before the SPA/404 handlers: Express matches in order, so a catch-all 404 above
// this route would swallow /api/_diag exactly when it is needed most.
// Journal the boot once so the console shows a sync row for first start.
if (!SERVERLESS) registerJamSockets(io);

// --- boot -------------------------------------------------------------------
/** Captured so /api/_diag can explain a half-started instance instead of just 500s. */
const bootReport: { ok: boolean; step: string; error?: string; at: string } = {
  ok: true,
  step: 'done',
  at: new Date().toISOString(),
};

function boot() {
  const step = (name: string, fn: () => void) => {
    bootReport.step = name;
    fn();
  };
  step('ensureEras', () => ensureEras());
  step('ensureEraAlbums', () => ensureEraAlbums());
  const seedStats = catalogStats();
  if (seedStats.songs === 0) {
    step('importSeed', () => {
      const result = importSeed();
      console.log(`[cartifm] seeded catalog: ${result.imported} songs imported, ${result.skipped} skipped`);
    });
  }
  step('ensureOwnerSetup', () => ensureOwnerSetup((msg) => console.log(msg)));
}

try {
  boot();
} catch (error: any) {
  bootReport.ok = false;
  bootReport.error = error?.message ?? String(error);
  console.error('[cartifm] boot failed at', bootReport.step, '-', bootReport.error);
}

/**
 * Ops endpoint: enough to diagnose a deployment without leaking secrets — versions,
 * resolved paths, which env keys are present (booleans) and the boot failure, if any.
 */
app.get(['/api/_diag', '/_diag'], (req, res) => {
  // Always 200: proxies and monitors treat a 5xx as "no body", which is exactly when the
  // report matters. The verdict lives in the `boot` row / `ok` field.
  res.status(200);
  if (req.query.format === 'text') {
    res.type('text/plain; charset=utf-8');
    return res.send(
      [
        `service    ${SERVICE_VERSION}`,
        `node       ${process.version}`,
        `mode       ${SERVERLESS ? 'serverless' : 'long-lived'}`,
        `boot       ${bootReport.ok ? 'ok' : `FAILED at ${bootReport.step}`}${bootReport.error ? `: ${bootReport.error}` : ''}`,
        `root       ${ROOT_DIR}`,
        `data dir   ${env.DATA_DIR} (${fs.existsSync(env.DATA_DIR) ? 'present' : 'missing'})`,
        `owner      ${JSON.stringify(ownerDiagnostics())}`,
        `seed file  ${path.join(env.DATA_DIR, 'seed/tracker-rows.tsv')} (${fs.existsSync(path.join(env.DATA_DIR, 'seed/tracker-rows.tsv')) ? 'present' : `missing${globalThis.__CARTIFM_SEED_TSV__ ? ' — embedded snapshot in use' : ''}`})`,
        `db         ${env.DB_PATH} (${fs.existsSync(env.DB_PATH) ? 'written' : 'not created'})`,
        `upload dir ${env.UPLOAD_DIR}`,
        `catalog    ${JSON.stringify(catalogStats())}`,
        `env        JWT_SECRET=${Boolean(process.env.JWT_SECRET)} OWNER_SETUP_TOKEN=${Boolean(env.OWNER_SETUP_TOKEN)} CARTIFM_ROOT=${Boolean(process.env.CARTIFM_ROOT)} DB_PATH=${Boolean(process.env.DB_PATH)}`,
      ].join('\n'),
    );
  }
  res.format({
    html: () =>
      res.send(
        `<!doctype html><meta charset="utf-8"><title>CartiFM diagnostics</title>` +
          `<style>body{font:14px/1.5 ui-monospace,monospace;background:#08080a;color:#e7e7ea;padding:24px}` +
          `code{background:#161619;padding:1px 4px;border-radius:4px}td{padding:2px 10px 2px 0;vertical-align:top}</style>` +
          `<h1>CartiFM diagnostics</h1><table>` +
          `<tr><td>service</td><td>${SERVICE_VERSION}</td></tr>` +
          `<tr><td>node</td><td>${process.version}</td></tr>` +
          `<tr><td>mode</td><td>${SERVERLESS ? 'serverless' : 'long-lived'}</td></tr>` +
          `<tr><td>boot</td><td><b>${bootReport.ok ? 'ok' : `FAILED at ${bootReport.step}`}</b> ` +
          `${bootReport.error ? `<code>${escapeHtml(bootReport.error)}</code>` : ''}</td></tr>` +
          `<tr><td>root</td><td>${escapeHtml(ROOT_DIR)}</td></tr>` +
          `<tr><td>data dir</td><td>${escapeHtml(env.DATA_DIR)} (${fs.existsSync(env.DATA_DIR) ? 'present' : 'missing'})</td></tr>` +
          `<tr><td>seed file</td><td>${escapeHtml(path.join(env.DATA_DIR, 'seed/tracker-rows.tsv'))} ` +
          `(${fs.existsSync(path.join(env.DATA_DIR, 'seed/tracker-rows.tsv')) ? 'present' : 'missing'})</td></tr>` +
          `<tr><td>db</td><td>${escapeHtml(env.DB_PATH)} (${fs.existsSync(env.DB_PATH) ? 'written' : 'not created'})</td></tr>` +
          `<tr><td>upload dir</td><td>${escapeHtml(env.UPLOAD_DIR)}</td></tr>` +
          `<tr><td>catalog</td><td>${JSON.stringify(catalogStats())}</td></tr>` +
          `<tr><td>env present</td><td>JWT_SECRET=${Boolean(process.env.JWT_SECRET)} ` +
          `OWNER_SETUP_TOKEN=${Boolean(env.OWNER_SETUP_TOKEN)} CARTIFM_ROOT=${Boolean(process.env.CARTIFM_ROOT)} ` +
          `DB_PATH=${Boolean(process.env.DB_PATH)}</td></tr>` +
          `</table>`,
      ),
    json: () => res.json({ ...bootReport, node: process.version, serverless: SERVERLESS, root: ROOT_DIR, catalog: catalogStats() }),
    default: () => res.json({ ...bootReport, node: process.version }),
  });
});


// Static artwork + uploads
const artDirs = [path.join(ROOT_DIR, 'apps/web/public/art'), path.join(ROOT_DIR, 'apps/web/dist/art')];
for (const dir of artDirs) {
  if (fs.existsSync(dir)) app.use('/art', express.static(dir, { maxAge: '7d', extensions: ['svg', 'png', 'jpg', 'webp'] }));
}
app.use('/media', express.static(env.UPLOAD_DIR, { maxAge: '1d' }));

// SPA
const webDist = path.join(ROOT_DIR, 'apps/web/dist');
if (fs.existsSync(path.join(webDist, 'index.html'))) {
  app.use(express.static(webDist, { maxAge: '1h', index: false }));
  app.get(/^(?!\/api|\/socket\.io|\/art|\/media).*/, (_req, res) => {
    res.sendFile(path.join(webDist, 'index.html'));
  });
} else {
  app.get('/', (_req, res) => {
    res.type('html').send(
      `<!doctype html><html><body style="font-family:system-ui;background:#0a0a0b;color:#f5f5f5;padding:40px">
        <h1>CartiFM API</h1><p>The API is running, but the web client has not been built yet.</p>
        <p>Run <code>npm run build</code> (production) or <code>npm run dev:web</code> (development, http://localhost:5173).</p>
        <p><a style="color:#ff2d2d" href="/api/health">/api/health</a></p></body></html>`,
    );
  });
}

app.use((req, res) => {
  if (req.path.startsWith('/api')) return res.status(404).json({ error: 'Not found' });
  res.status(404).send('Not found');
});

app.use((error: any, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('[cartifm] error', req.method, req.path, error?.message ?? error);
  if (res.headersSent) return;
  res.status(error?.status ?? 500).json({ error: error?.message ?? 'Internal server error' });
});

const host = '0.0.0.0';
// CARTIFM_NO_LISTEN is set by the serverless wrapper when it imports the bundle as a library.
if (SERVERLESS || process.env.CARTIFM_NO_LISTEN === '1') {
  // The platform owns the HTTP server; api/index.ts forwards requests into `app`.
  console.log(`[cartifm] serverless mode — catalog: ${catalogStats().songs} songs`);
} else server.listen(env.PORT, host, () => {
  const stats = catalogStats();
  console.log(
    `[cartifm] API listening on http://${host}:${env.PORT} — ${stats.songs} songs / ${stats.versions} versions / ${stats.eras} eras`,
  );
  console.log(`[cartifm] web client: ${fs.existsSync(path.join(webDist, 'index.html')) ? 'built (served by this process)' : 'not built (use npm run dev:web)'}`);
  if (env.SYNC_ON_BOOT) {
    run("INSERT INTO sync_runs (source, status, message) VALUES ('boot', 'skipped', 'SYNC_ON_BOOT handled by npm run sync')");
  }
});

process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('SIGINT', () => server.close(() => process.exit(0)));

export { app, server, io };
