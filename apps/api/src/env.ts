import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import dotenv from 'dotenv';

/**
 * Repository root. Normally derived from this file's location, but bundled
 * environments (Vercel, esbuild output) relocate the module — set CARTIFM_ROOT
 * to the directory that still contains `data/` and `apps/`.
 */
export const ROOT_DIR = process.env.CARTIFM_ROOT
  ? path.resolve(process.env.CARTIFM_ROOT)
  : path.resolve(fileURLToPath(new URL('../../../', import.meta.url)));

// Load .env from the repo root and from apps/api (first wins)
for (const candidate of [path.join(ROOT_DIR, '.env'), path.join(ROOT_DIR, 'apps/api/.env')]) {
  if (fs.existsSync(candidate)) dotenv.config({ path: candidate });
}

const bool = (v: string | undefined, d = false) => (v == null ? d : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase()));
const int = (v: string | undefined, d: number) => {
  const n = Number.parseInt(String(v ?? ''), 10);
  return Number.isFinite(n) ? n : d;
};

export const env = {
  NODE_ENV: process.env.NODE_ENV ?? 'development',
  isProd: process.env.NODE_ENV === 'production',
  PORT: int(process.env.PORT, 4000),
  JWT_SECRET: process.env.JWT_SECRET || 'dev-only-insecure-secret-change-me',
  SESSION_TTL: int(process.env.SESSION_TTL, 60 * 60 * 24 * 30),
  OWNER_USERNAME: (process.env.OWNER_USERNAME || 'prlz').toLowerCase(),
  OWNER_SETUP_TOKEN: process.env.OWNER_SETUP_TOKEN || '',
  /**
   * Deliberate, configuration-only path for ephemeral deployments (the Vercel demo tier
   * re-seeds SQLite per instance, so a token claim would be lost on the next cold start).
   * When set, boot ensures the OWNER_USERNAME account exists with the owner role and this
   * password. Never a per-request elevation path: users cannot call it.
   */
  OWNER_BOOTSTRAP_PASSWORD: process.env.OWNER_BOOTSTRAP_PASSWORD || '',
  TRACKER_1_ID: process.env.TRACKER_1_ID || '1Irtfvymu26CShYowLMMfD-rM0o9CJqE6-BBSlYsAaF4',
  TRACKER_2_ID: process.env.TRACKER_2_ID || '1ivoRJskby8zykhH_szifY4a1HIQCTnVh6c2WfIfMbkM',
  SYNC_ON_BOOT: bool(process.env.SYNC_ON_BOOT, false),
  OUTBOUND_TIMEOUT: int(process.env.OUTBOUND_TIMEOUT, 20000),
  AUDIO_PROXY_ALLOWLIST: (process.env.AUDIO_PROXY_ALLOWLIST || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
  MAX_UPLOAD_BYTES: int(process.env.MAX_UPLOAD_BYTES, 100 * 1024 * 1024),
  UPLOAD_DIR: path.resolve(ROOT_DIR, process.env.UPLOAD_DIR || 'apps/api/data/uploads'),
  DB_PATH: path.resolve(ROOT_DIR, process.env.DB_PATH || 'data/cartifm.db'),
  DATA_DIR: path.join(ROOT_DIR, 'data'),
  PUBLIC_WEB_URL: process.env.PUBLIC_WEB_URL || 'http://localhost:5173',
  PUBLIC_API_URL: process.env.PUBLIC_API_URL || 'http://localhost:4000',
  CORS_ORIGINS: (process.env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
  LASTFM_API_KEY: process.env.LASTFM_API_KEY || '',
  LASTFM_API_SECRET: process.env.LASTFM_API_SECRET || '',
  DISCORD_CLIENT_ID: process.env.DISCORD_CLIENT_ID || '',
};

if (env.NODE_ENV === 'production' && env.JWT_SECRET === 'dev-only-insecure-secret-change-me') {
  console.error('[cartifm] FATAL: JWT_SECRET must be set in production.');
  process.exit(1);
}

/**
 * A read-only deployment root (Vercel's /var/task) cannot create `data/`, and it must not be a
 * fatal error: the seed snapshot is embedded in the serverless bundle and the database plus
 * uploads live in /tmp. Anything writable that the app truly needs is created below.
 */
for (const dir of [env.DATA_DIR, env.UPLOAD_DIR]) {
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (error: any) {
    if (error?.code !== 'EROFS' && error?.code !== 'EACCES') throw error;
    console.warn(`[cartifm] ${dir} is not writable (${error.code}) — continuing read-only`);
  }
}
