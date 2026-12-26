/**
 * Serverless entry point (Vercel).
 *
 * Vercel's Node builder only packs the import graph it can see from this file, and it does not
 * compile TypeScript that lives outside the function directory — `import '../apps/api/src/index.ts'`
 * reaches the lambda as an unresolved runtime specifier and the process dies with
 * `Cannot find module '/var/task/apps/api/src/index.ts'`.
 *
 * So the build step (`scripts/build-serverless.mjs`, run by `buildCommand`) compiles the whole API
 * into `api/_bundle.mjs`: one self-contained ESM file with Express and every dependency inlined.
 * `includeFiles` below copies it into the function, and this file imports it at runtime.
 *
 * If the bundle is missing the handler answers 503 with the exact fix instead of an opaque crash,
 * and `api/diag.ts` (which imports nothing from apps/api) still explains the instance.
 *
 * Serverless differences from the long-lived server:
 *   - SQLite lives in /tmp (the only writable path) and is re-seeded from
 *     `data/seed/tracker-rows.tsv` per instance, so this deployment is a demo tier: accounts
 *     and edits can reset when an instance is recycled.
 *   - Socket.io needs a long-lived process, so Jam does not work here (the UI says so).
 */
process.env.CARTIFM_NO_LISTEN = '1';

type NodeHandler = (req: any, res: any) => unknown;

let cached: NodeHandler | null = null;
let failure: { message: string; stack?: string[] } | null = null;

async function load(): Promise<NodeHandler> {
  if (cached) return cached;
  try {
    // Plain .mjs, produced by scripts/build-serverless.mjs and shipped via includeFiles.
    const mod = await import(/* @vite-ignore */ './_bundle.mjs');
    if (!mod?.app) throw new Error('api/_bundle.mjs loaded but did not export `app`');
    cached = mod.app as NodeHandler;
    return cached;
  } catch (err) {
    const e = err as Error & { code?: string };
    failure = {
      message: `${e.code ? `${e.code}: ` : ''}${e.message}`,
      stack: (e.stack || '').split('\n').slice(0, 6),
    };
    throw err;
  }
}

export const config = { maxDuration: 30 };

export default async function handler(req: any, res: any) {
  try {
    res.setHeader('x-cartifm-runtime', 'serverless-demo');
  } catch {
    /* headers may be frozen on some runtimes; not fatal */
  }
  try {
    const handle = await load();
    return handle(req, res);
  } catch {
    const payload = {
      ok: false,
      stage: 'bundle-load',
      message: failure?.message ?? 'unknown bundle load failure',
      stack: failure?.stack ?? [],
      hint: 'The buildCommand must run `node scripts/build-serverless.mjs` before deploy, and vercel.json must include api/_bundle.mjs in the function\'s includeFiles.',
    };
    try {
      res.statusCode = 503;
      res.setHeader('content-type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(payload));
    } catch {
      /* nothing else to do */
    }
  }
}
