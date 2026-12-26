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
import { attachUser, ensureOwnerSetup } from './auth.ts';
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
    version: '0.5.0',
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

// Journal the boot once so the console shows a sync row for first start.
const SERVERLESS = Boolean(process.env.VERCEL);
if (!SERVERLESS) registerJamSockets(io);

// --- boot -------------------------------------------------------------------
ensureEras();
ensureEraAlbums();
const seedStats = catalogStats();
if (seedStats.songs === 0) {
  const result = importSeed();
  console.log(`[cartifm] seeded catalog: ${result.imported} songs imported, ${result.skipped} skipped`);
}
ensureOwnerSetup((msg) => console.log(msg));

const host = '0.0.0.0';
if (SERVERLESS) {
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
