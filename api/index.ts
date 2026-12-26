/**
 * Serverless entry point (Vercel).
 *
 * Vercel serves the built SPA statically and forwards `/api/*` here. The Express app from
 * apps/api is reused unchanged, with three serverless differences:
 *
 *   - SQLite lives in /tmp (the only writable path) and is re-seeded from
 *     `data/seed/tracker-rows.tsv` per instance. That makes this deployment a *demo*: accounts,
 *     likes and playlists can reset when an instance is recycled.
 *   - Socket.io needs a long-lived process, so Jam does not work here (the UI says so).
 *   - A module that fails to load would otherwise surface as an opaque 500 on every request,
 *     so the import is lazy and failures are reported as structured HTML/JSON diagnostics.
 */

type Loaded = { app: (req: any, res: any) => void };

let loaded: Loaded | null = null;
let failure: { message: string; stack: string[]; at: string } | null = null;
let attempts = 0;

export const config = { maxDuration: 30 };

async function load(): Promise<Loaded | null> {
  if (loaded) return loaded;
  if (failure) return null;
  attempts += 1;
  try {
    const mod: any = await import('../apps/api/src/index.ts');
    loaded = { app: mod.app };
    return loaded;
  } catch (error: any) {
    failure = {
      message: String(error?.message ?? error),
      stack: String(error?.stack ?? '')
        .split('\n')
        .slice(0, 8)
        .map((line) => line.trim()),
      at: new Date().toISOString(),
    };
    // eslint-disable-next-line no-console
    console.error('[cartifm] module load failed:', failure.message);
    return null;
  }
}

const escapeHtml = (value: unknown) =>
  String(value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] as string);

function report(wantsHtml: boolean): { status: number; body: string; type: string } {
  const payload = {
    ok: false,
    stage: 'module-load',
    message: failure?.message ?? 'unknown failure',
    stack: failure?.stack ?? [],
    at: failure?.at ?? null,
    attempts,
    node: process.version,
    root: process.env.CARTIFM_ROOT ?? null,
    dbPath: process.env.DB_PATH ?? null,
    env: {
      JWT_SECRET: Boolean(process.env.JWT_SECRET),
      OWNER_SETUP_TOKEN: Boolean(process.env.OWNER_SETUP_TOKEN),
      CARTIFM_ROOT: Boolean(process.env.CARTIFM_ROOT),
      DB_PATH: Boolean(process.env.DB_PATH),
    },
  };
  if (!wantsHtml) {
    return { status: 500, body: JSON.stringify(payload, null, 2), type: 'application/json; charset=utf-8' };
  }
  const rows = [
    ['stage', 'module-load'],
    ['message', `<code>${escapeHtml(payload.message)}</code>`],
    ['node', escapeHtml(payload.node)],
    ['root', escapeHtml(payload.root ?? 'unset')],
    ['db', escapeHtml(payload.dbPath ?? 'unset')],
    ['attempts', String(payload.attempts)],
  ]
    .map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`)
    .join('');
  return {
    status: 500,
    type: 'text/html; charset=utf-8',
    body:
      `<!doctype html><meta charset="utf-8"><title>CartiFM — API failed to start</title>` +
      `<style>body{font:14px/1.6 ui-monospace,monospace;background:#08080a;color:#e7e7ea;padding:24px;max-width:900px}` +
      `code{background:#161619;padding:1px 4px;border-radius:4px;white-space:pre-wrap;word-break:break-word}` +
      `td{padding:3px 12px 3px 0;vertical-align:top}pre{background:#111116;padding:12px;border-radius:10px;overflow:auto}</style>` +
      `<h1>CartiFM API failed to start</h1><table>${rows}</table>` +
      `<h2>stack</h2><pre>${escapeHtml(payload.stack.join('\n'))}</pre>`,
  };
}

export default async function handler(req: any, res: any) {
  const mod = await load();
  if (!mod) {
    const wantsHtml = !String(req?.headers?.accept ?? '').includes('application/json') && !String(req?.url ?? '').startsWith('/api/health');
    const out = report(wantsHtml);
    res.statusCode = out.status;
    res.setHeader('content-type', out.type);
    res.setHeader('cache-control', 'no-store');
    return res.end(out.body);
  }
  res.setHeader?.('x-cartifm-runtime', 'serverless-demo');
  return mod.app(req, res);
}
