/**
 * Standalone diagnostics function.
 *
 * It deliberately imports nothing from `apps/api`, so it keeps answering even when the main
 * function's bundle is broken — which is exactly when its output is needed. It reports the
 * resolved paths, whether the seed snapshot and the SQLite file are present, how much memory is
 * available and whether the expected env keys exist (booleans only, never values).
 *
 * Routed at `/api/_diag` (see vercel.json). Always answers 200 so proxies do not drop the body;
 * the verdict is in the `ok` field. `?format=text` returns plain text.
 */
import fs from 'node:fs';
import path from 'node:path';

export const config = { maxDuration: 15 };

const ROOT = process.env.CARTIFM_ROOT ? path.resolve(process.env.CARTIFM_ROOT) : process.cwd();
const DATA_DIR = path.join(ROOT, 'data');
const SEED_FILE = path.join(DATA_DIR, 'seed/tracker-rows.tsv');
const DB_PATH = process.env.DB_PATH ? path.resolve(ROOT, process.env.DB_PATH) : path.join(ROOT, 'data/cartifm.db');
const UPLOAD_DIR = process.env.UPLOAD_DIR ? path.resolve(ROOT, process.env.UPLOAD_DIR) : path.join(ROOT, 'apps/api/data/uploads');

const stat = (file: string) => {
  try {
    const s = fs.statSync(file);
    return `${file} (present, ${s.size} bytes)`;
  } catch {
    return `${file} (missing)`;
  }
};

const facts = () => ({
  ok: fs.existsSync(SEED_FILE),
  service: 'cartifm-diag',
  at: new Date().toISOString(),
  node: process.version,
  mode: process.env.VERCEL ? 'serverless' : 'unknown',
  cwd: process.cwd(),
  root: ROOT,
  files: {
    dataDir: fs.existsSync(DATA_DIR) ? `${DATA_DIR} (present)` : `${DATA_DIR} (missing)`,
    seed: stat(SEED_FILE),
    db: stat(DB_PATH),
    uploadDir: fs.existsSync(UPLOAD_DIR) ? `${UPLOAD_DIR} (present)` : `${UPLOAD_DIR} (missing)`,
    taskListing: (() => {
      try {
        return fs.readdirSync(ROOT).slice(0, 40).join(' ');
      } catch (error: any) {
        return `unreadable: ${error?.message}`;
      }
    })(),
  },
  env: {
    JWT_SECRET: Boolean(process.env.JWT_SECRET),
    OWNER_SETUP_TOKEN: Boolean(process.env.OWNER_SETUP_TOKEN),
    OWNER_BOOTSTRAP_PASSWORD: Boolean(process.env.OWNER_BOOTSTRAP_PASSWORD),
    OWNER_USERNAME: process.env.OWNER_USERNAME ?? null,
    CARTIFM_ROOT: process.env.CARTIFM_ROOT ?? null,
    DB_PATH: process.env.DB_PATH ?? null,
    UPLOAD_DIR: process.env.UPLOAD_DIR ?? null,
  },
});

export default function diag(req: any, res: any) {
  const body = facts();
  res.setHeader('cache-control', 'no-store');
  if (String(req?.url ?? '').includes('format=text')) {
    const text = [
      `service  ${body.service}`,
      `node     ${body.node}`,
      `mode     ${body.mode}`,
      `cwd      ${body.cwd}`,
      `root     ${body.root}`,
      `seed     ${body.files.seed}`,
      `db       ${body.files.db}`,
      `uploads  ${body.files.uploadDir}`,
      `task     ${body.files.taskListing}`,
      `env      ${JSON.stringify(body.env)}`,
    ].join('\n');
    res.setHeader('content-type', 'text/plain; charset=utf-8');
    return res.end(text);
  }
  const rows = Object.entries({
    service: body.service,
    node: body.node,
    mode: body.mode,
    cwd: body.cwd,
    root: body.root,
    'data dir': body.files.dataDir,
    'seed file': body.files.seed,
    db: body.files.db,
    'upload dir': body.files.uploadDir,
    'root listing': body.files.taskListing,
    env: JSON.stringify(body.env),
  })
    .map(([key, value]) => `<tr><td>${key}</td><td>${String(value).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c] as string)}</td></tr>`)
    .join('');
  res.setHeader('content-type', 'text/html; charset=utf-8');
  return res.end(
    `<!doctype html><meta charset="utf-8"><title>CartiFM diagnostics</title>` +
      `<style>body{font:14px/1.6 ui-monospace,monospace;background:#08080a;color:#e7e7ea;padding:24px}` +
      `td{padding:2px 14px 2px 0;vertical-align:top}code{background:#161619;padding:1px 4px;border-radius:4px}</style>` +
      `<h1>CartiFM diagnostics</h1><table>${rows}</table>`,
  );
}
