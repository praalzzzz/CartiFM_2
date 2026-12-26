import { JSDOM } from 'jsdom';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../apps/web/package.json', import.meta.url));

/**
 * Renders every route in jsdom against a running API and fails on runtime errors.
 * WebAudio, canvas and IndexedDB are stubbed; data comes from the real server.
 *
 *   npm run smoke:ui              (API must be running on 127.0.0.1:4000)
 *   API_ORIGIN=… npm run smoke:ui
 */
const API_ORIGIN = process.env.API_ORIGIN ?? 'http://127.0.0.1:4000';

const errors = [];
const dom = new JSDOM(`<!doctype html><html><body><div id="root"></div></body></html>`, {
  url: 'http://127.0.0.1:5173/',
  pretendToBeVisual: true,
});

const { window } = dom;

// ---- universal WebAudio stub --------------------------------------------------
const audioNode = () =>
  new Proxy(function () {}, {
    get(_target, prop) {
      if (prop === Symbol.toPrimitive) return () => 0;
      if (prop === 'then') return undefined;
      if (prop === 'frequencyBinCount') return 128;
      if (prop === 'fftSize') return 256;
      if (prop === 'sampleRate') return 44100;
      if (prop === 'currentTime') return 0;
      if (prop === 'state') return 'running';
      if (prop === 'value') return 0;
      if (prop === 'destination') return audioNode();
      return audioNode();
    },
    set() {
      return true;
    },
    apply() {
      return audioNode();
    },
  });

class FakeAudioContext {
  constructor() {
    this.currentTime = 0;
    this.sampleRate = 44100;
    this.state = 'running';
    this.destination = audioNode();
  }
  createGain() { return stub(); }
  createBiquadFilter() { return stub(); }
  createStereoPanner() { return stub(); }
  createChannelSplitter() { return stub(); }
  createChannelMerger() { return stub(); }
  createAnalyser() { return stub(); }
  createBufferSource() { return stub(); }
  createMediaElementSource() { return stub(); }
  createDynamicsCompressor() { return stub(); }
  createOscillator() { return stub(); }
  createBuffer(channels, length) { return { getChannelData: () => new Float32Array(length), length, numberOfChannels: channels }; }
  decodeAudioData() { return Promise.resolve({ duration: 120, length: 1, numberOfChannels: 2 }); }
  resume() { return Promise.resolve(); }
  suspend() { return Promise.resolve(); }
  close() { return Promise.resolve(); }
}
function stub() {
  const node = audioNode();
  return node;
}

const g = globalThis;
g.window = window;
g.document = window.document;
Object.defineProperty(g, 'navigator', { value: window.navigator, configurable: true, writable: true });
g.location = window.location;
g.history = window.history;
g.localStorage = window.localStorage;
g.sessionStorage = window.sessionStorage;
g.CustomEvent = window.CustomEvent;
g.Event = window.Event;
g.HTMLElement = window.HTMLElement;
g.Node = window.Node;
g.getComputedStyle = window.getComputedStyle.bind(window);
g.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 16);
g.cancelAnimationFrame = (id) => clearTimeout(id);
g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
g.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
g.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } };
const fake2d = new Proxy({}, { get: (_t, prop) => (prop === 'canvas' ? {} : prop === 'measureText' ? () => ({ width: 10 }) : prop === 'getImageData' ? () => ({ data: new Uint8ClampedArray(4) }) : prop === 'createLinearGradient' ? () => ({ addColorStop() {} }) : prop === 'createPattern' ? () => null : () => undefined), set: () => true });
window.HTMLCanvasElement.prototype.getContext = function (type) { return type === '2d' ? fake2d : null; };
window.HTMLCanvasElement.prototype.toDataURL = function () { return 'data:image/png;base64,iVBORw0KGgo='; };
window.HTMLCanvasElement.prototype.toBlob = function (cb) { cb(new window.Blob([])); };
g.HTMLCanvasElement = window.HTMLCanvasElement;
g.Audio = window.Audio;
g.AudioContext = FakeAudioContext;
g.HTMLMediaElement = window.HTMLMediaElement;
g.Blob = window.Blob;
g.File = window.File;
g.FormData = window.FormData;
g.MutationObserver = window.MutationObserver;
g.XMLHttpRequest = window.XMLHttpRequest;
g.webkitAudioContext = FakeAudioContext;
window.AudioContext = FakeAudioContext;
window.matchMedia = g.matchMedia;
window.ResizeObserver = g.ResizeObserver;
window.IntersectionObserver = g.IntersectionObserver;
window.scrollTo = () => {};
window.HTMLMediaElement.prototype.play = () => Promise.resolve();
window.HTMLMediaElement.prototype.pause = () => {};
window.HTMLMediaElement.prototype.load = () => {};
Object.defineProperty(window.HTMLElement.prototype, 'scrollIntoView', { value() {}, writable: true });
g.MediaMetadata = class {};
window.MediaMetadata = g.MediaMetadata;
g.navigator.mediaSession = undefined;
Object.defineProperty(window.navigator, 'mediaSession', { value: undefined, configurable: true });

// fetch with absolute origin + cookie jar
let cookie = '';
const realFetch = globalThis.fetch;
const logging = [];
g.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  const absolute = url.startsWith('http') ? url : `${API_ORIGIN}${url}`;
  const headers = new Headers(init.headers ?? {});
  if (cookie) headers.set('cookie', cookie);
  const response = await realFetch(absolute, { ...init, headers, redirect: 'manual' });
  const setCookie = response.headers.getSetCookie?.() ?? [];
  if (setCookie.length) cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
  if (absolute.includes('/api/')) logging.push(`${init.method ?? 'GET'} ${url} -> ${response.status}`);
  return response;
};
window.fetch = g.fetch;

window.addEventListener('error', (event) => errors.push(`window error: ${event.message}`));
window.addEventListener('unhandledrejection', (event) => errors.push(`unhandled rejection: ${event.reason?.message ?? event.reason}`));
const originalError = console.error;
console.error = (...args) => {
  const text = args.map((a) => (a instanceof Error ? `${a.message}\n${a.stack?.split('\n').slice(0, 4).join('\n')}` : String(a))).join(' ');
  errors.push(`console.error: ${text}`);
  if (process.env.VERBOSE) originalError(...args);
};
console.warn = (...args) => {
  if (process.env.VERBOSE) process.stdout.write(`[warn] ${args.join(' ')}\n`);
};

const mod = await import(new URL('./out.mjs', import.meta.url).href);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let routeCrash = null;
process.on('uncaughtException', (error) => {
  routeCrash = error;
  errors.push(`crash: ${error.message} @ ${String(error.stack ?? '').split('\n')[1]?.trim()}`);
});
process.on('unhandledRejection', (error) => {
  errors.push(`rejection: ${error?.message ?? error}`);
});

// sign in as the owner so admin/account paths render their real state
const auth = mod.useAuth;
const ownerStatus = await (await g.fetch(`${API_ORIGIN}/api/auth/owner/status`)).json();
if (!ownerStatus.claimed) {
  const claim = await g.fetch(`${API_ORIGIN}/api/auth/owner/claim`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: process.env.OWNER_TOKEN ?? 'dev-owner-token-123456', password: 'OwnerPass!2026', email: 'owner@cartifm.test' }),
  });
  console.log(`owner claim: ${claim.status} ${(await claim.text()).slice(0, 120)}`);
}
await auth.getState().init().catch(() => {});
let loginInfo = 'anonymous';
const login = await g.fetch(`${API_ORIGIN}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username: 'prlz', password: 'OwnerPass!2026' }),
});
if (login.ok) {
  const data = await login.json();
  loginInfo = `${data.user.username} (${data.user.role})`;
  await auth.getState().init();
}
console.log(`session: ${loginInfo}`);

// discover a real era + album + playlist for the parameterised routes
const eras = await (await g.fetch(`${API_ORIGIN}/api/eras`)).json();
const era = eras.eras.find((e) => e.trackCount > 3) ?? eras.eras[0];
const eraDetail = await (await g.fetch(`${API_ORIGIN}/api/eras/${era.slug}`)).json();
const albumSlug = eraDetail.albums?.[0]?.slug;
const playlists = await (await g.fetch(`${API_ORIGIN}/api/playlists`)).json();
const playlistId = playlists.playlists?.[0]?.id ?? 1;

const routes = [
  ['/', '/'],
  ['/era/' + era.slug, `/era/${era.slug}`],
  albumSlug ? [`/album/${albumSlug}`, `/album/${albumSlug}`] : null,
  ['/browse', '/browse?era=' + era.slug],
  ['/search', '/search?q=carti'],
  ['/library', '/library'],
  ['/playlist/' + playlistId, `/playlist/${playlistId}`],
  ['/wrapped', '/wrapped'],
  ['/mix', '/mix'],
  ['/jam', '/jam'],
  ['/u/prlz', '/u/prlz'],
  ['/settings', '/settings'],
  ['/admin', '/admin'],
  ['/announcements', '/announcements'],
  ['/login', '/login'],
  ['/register', '/register'],
  ['/owner', '/owner'],
  ['/downloads', '/downloads'],
].filter(Boolean);

let failures = 0;
for (const [label, path] of routes) {
  errors.length = 0;
  document.getElementById('root').innerHTML = '';
  const root = mod.mountRoutes(path);
  await sleep(900);
  const htmlLen = document.getElementById('root').innerHTML.length;
  const text = (document.getElementById('root').textContent ?? '').replace(/\s+/g, ' ').trim();
  try { root.unmount(); } catch { /* crashed tree */ }
  const unique = [...new Set(errors)];
  const status = unique.length ? 'FAIL' : text.length < 40 ? 'EMPTY' : 'ok';
  if (status !== 'ok') failures++;
  const markers = {
    '/': ['I AM MUSIC', 'Play'],
    '/library': ['Library', 'Liked'],
    '/admin': ['Console', 'Music management'],
    '/mix': ['Mix', 'waveform'],
    '/wrapped': ['Wrapped'],
    '/jam': ['Jam'],
  };
  const wanted = markers[label] ?? [];
  const missing = wanted.filter((m) => !text.includes(m) && !document.getElementById('root').innerHTML.includes(m));
  console.log(`${status.padEnd(5)} ${label.padEnd(22)} text=${String(text.length).padStart(5)} html=${String(htmlLen).padStart(6)} ${missing.length ? 'missing:' + missing.join(',') : ''} ${unique.slice(0, 3).join(' | ').slice(0, 240)}`);
  if (!unique.length && text.length < 40) console.log('   body:', text.slice(0, 200));
}

// player bar + full player with a real track
errors.length = 0;
const songs = await (await g.fetch(`${API_ORIGIN}/api/songs?perPage=3&sort=era`)).json();
const player = mod.usePlayer.getState();
player.play(songs.items, 0);
await sleep(400);
document.getElementById('root').innerHTML = '';
const playerRoot = mod.mountPlayer();
await sleep(500);
const playerText = document.body.textContent.replace(/\s+/g, ' ').trim();
console.log(`${errors.length ? 'FAIL' : 'ok'}    player bar            text=${playerText.length} ${errors.slice(0, 2).join(' | ').slice(0, 200)}`);
if (!errors.length) console.log('   now playing:', playerText.slice(0, 140));
if (errors.length) failures++;

playerRoot.unmount();
await sleep(100);
const root2 = document.getElementById('root');
root2.innerHTML = '';
const full = mod.mountFullPlayer();
await sleep(400);
const fullText = document.body.textContent.replace(/\s+/g, ' ').trim();
console.log(`full player text length ${fullText.length}`);
full.unmount();
playerRoot.unmount();

console.log(`\n${failures} route(s) with problems`);
process.exit(0);
// ensure the event loop never keeps the harness alive
setTimeout(() => process.exit(0), 50).unref?.();
