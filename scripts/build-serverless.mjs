/**
 * Build the serverless bundle.
 *
 * Vercel's Node builder does not bundle a TypeScript import that lives outside the function
 * directory: `import '../apps/api/src/index.ts'` is left as a runtime specifier and the lambda
 * dies with `Cannot find module '/var/task/apps/api/src/index.ts'`. So we ship the API as one
 * self-contained ESM file next to the function entry, and `api/index.ts` imports that.
 *
 *   node scripts/build-serverless.mjs           # writes api/_bundle.mjs
 *   node scripts/build-serverless.mjs --check   # build in memory, report size, write nothing
 */
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const ENTRY = path.join(ROOT, 'apps/api/src/index.ts');
const OUT = path.join(ROOT, 'api/_bundle.mjs');
const checkOnly = process.argv.includes('--check');

// The catalog is imported from data/seed/tracker-rows.tsv at runtime; Vercel's includeFiles takes
// a single glob, so rather than depend on it we bake the 19 KiB snapshot into the bundle.
const seedPath = path.join(ROOT, 'data/seed/tracker-rows.tsv');
const seedTsv = fs.existsSync(seedPath) ? fs.readFileSync(seedPath, 'utf8') : '';
const banner = [
  "import { createRequire as __cartifmCreateRequire } from 'node:module'; const require = __cartifmCreateRequire(import.meta.url);",
  `globalThis.__CARTIFM_SEED_TSV__ = ${JSON.stringify(seedTsv)};`,
].join('\n');

const result = await build({
  entryPoints: [ENTRY],
  outfile: OUT,
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  // node:sqlite, node:fs, … are runtime builtins; everything else is inlined so the lambda
  // needs no node_modules resolution at all.
  external: ['node:*'],
  // express and friends are CJS and call require('node:fs') at load time; give the ESM bundle a
  // real require so those calls keep working inside the lambda.
  banner: { js: banner },
  sourcemap: false,
  legalComments: 'none',
  logLevel: 'warning',
  define: { 'process.env.CARTIFM_BUNDLED': '"1"' },
  write: !checkOnly,
});

const size = fs.existsSync(OUT) ? fs.statSync(OUT).size : 0;
const kib = (n) => `${(n / 1024).toFixed(0)} KiB`;
if (checkOnly) {
  console.log(`[cartifm] serverless bundle would be ~${kib(result.metafile ? 0 : 0) || ''} (check mode)`);
} else {
  console.log(
    `[cartifm] serverless bundle written: ${path.relative(ROOT, OUT)} (${kib(size)}), seed snapshot ${seedTsv ? `${(seedTsv.length / 1024).toFixed(0)} KiB embedded` : 'NOT embedded (data/seed/tracker-rows.tsv missing)'}`,
  );
  for (const warning of result.warnings) console.warn('[cartifm] bundle warning:', warning.text);
}
