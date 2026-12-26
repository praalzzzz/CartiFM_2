/**
 * Serverless entry point (Vercel).
 *
 * Vercel serves the built SPA statically and forwards `/api/*` here. The Express
 * app from apps/api is reused unchanged; the only differences are:
 *
 *   - SQLite lives in /tmp because serverless filesystems are read-only except /tmp,
 *     and it is re-seeded from `data/seed/tracker-rows.tsv` on every cold start.
 *     That makes this deployment a *demo*: accounts, likes and playlists can reset
 *     when an instance is recycled. Use the Docker image for a durable instance.
 *   - Socket.io needs a long-lived process, so Jam does not work here (the UI says so).
 *
 * The Express instance is created once per lambda instance and reused.
 */
import { app } from '../apps/api/src/index.ts';

const expressHandler = app as unknown as (req: any, res: any) => void;

export default function handler(req: any, res: any) {
  // Audio proxying can be slow on the first byte; do not let the platform cut it short.
  res.setHeader?.('x-cartifm-runtime', 'serverless-demo');
  return expressHandler(req, res);
}

export const config = { maxDuration: 30 };
