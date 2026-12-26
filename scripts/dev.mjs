#!/usr/bin/env node
/**
 * One-command development runner.
 *
 * - Ensures `.env` exists (copied from `.env.example` when missing).
 * - Ensures the database is seeded from the verified tracker snapshot.
 * - Starts the API (port 4000) and the Vite dev server (port 5173) together,
 *   forwarding output with a prefix and shutting both down on Ctrl-C.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const root = path.resolve(import.meta.dirname, '..');
const apiDir = path.join(root, 'apps', 'api');
const webDir = path.join(root, 'apps', 'web');

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

if (!fs.existsSync(path.join(root, '.env'))) {
  if (fs.existsSync(path.join(root, '.env.example'))) {
    fs.copyFileSync(path.join(root, '.env.example'), path.join(root, '.env'));
    console.log('[dev] created .env from .env.example — set JWT_SECRET before deploying');
  }
}

const dbPath = process.env.DB_PATH ?? path.join(root, 'data', 'cartifm.db');
fs.mkdirSync(path.dirname(dbPath), { recursive: true });
if (!fs.existsSync(dbPath)) {
  console.log('[dev] first run: seeding the catalog from data/seed/tracker-rows.tsv');
  const seed = spawn(npm, ['run', 'seed'], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
  await new Promise((resolve, reject) => {
    seed.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`seed exited with ${code}`))));
  });
}

const children = [];
const colours = ['\u001b[31m', '\u001b[36m', '\u001b[33m'];
let colourIndex = 0;

function start(label, command, args, cwd, extraEnv = {}) {
  const colour = colours[colourIndex++ % colours.length];
  const child = spawn(command, args, {
    cwd,
    env: { ...process.env, ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32',
  });
  const prefix = `${colour}[${label}]\u001b[0m `;
  const pipe = (stream, target) => {
    let buffer = '';
    stream.on('data', (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) target.write(prefix + line + '\n');
    });
  };
  pipe(child.stdout, process.stdout);
  pipe(child.stderr, process.stderr);
  child.on('exit', (code) => {
    process.stdout.write(`${prefix}exited with code ${code}\n`);
    if (code !== 0) shutdown(code ?? 1);
  });
  children.push(child);
  return child;
}

let shuttingDown = false;
function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    try {
      child.kill('SIGTERM');
    } catch {
      /* already gone */
    }
  }
  setTimeout(() => process.exit(code), 300);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

start('api', npm, ['run', 'dev'], apiDir);
start('web', npm, ['run', 'dev'], webDir);

console.log(`
  CartiFM is starting
  ───────────────────────────────
  web   http://localhost:5173
  api   http://localhost:4000/api/health
  owner claim page  http://localhost:5173/owner
`);
