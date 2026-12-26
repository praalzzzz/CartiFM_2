#!/usr/bin/env node
/** Bundles the UI smoke entry for jsdom with esbuild (no browser required). */
import { build } from 'esbuild';
import path from 'node:path';

const here = import.meta.dirname;
await build({
  entryPoints: [path.join(here, 'entry.tsx')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  jsx: 'automatic',
  loader: { '.css': 'empty' },
  alias: { 'socket.io-client': path.join(here, 'stub-socket.js') },
  outfile: path.join(here, 'out.mjs'),
  logLevel: 'warning',
});
console.log('[uismoke] bundle built');
