/**
 * Serverless entry point (Vercel).
 *
 * The import is STATIC on purpose: Vercel's builder bundles a static import graph into the
 * function, while a dynamic `import('../apps/api/src/index.ts')` is left as a runtime
 * specifier and fails inside the lambda with
 * `Cannot find module '/var/task/apps/api/src/index.ts'`.
 *
 * Serverless differences from the long-lived server:
 *   - SQLite lives in /tmp (the only writable path) and is re-seeded from
 *     `data/seed/tracker-rows.tsv` per instance, so this deployment is a demo tier: accounts
 *     and edits can reset when an instance is recycled.
 *   - Socket.io needs a long-lived process, so Jam does not work here (the UI says so).
 *   - If this module ever fails to load, `api/diag.ts` still answers (it imports nothing from
 *     apps/api) and explains the instance.
 */
import { app } from '../apps/api/src/index.ts';

const handle = app as unknown as (req: any, res: any) => void;

export const config = { maxDuration: 30 };

export default function handler(req: any, res: any) {
  try {
    res.setHeader('x-cartifm-runtime', 'serverless-demo');
  } catch {
    /* headers may be frozen on some runtimes; not fatal */
  }
  return handle(req, res);
}
