#!/usr/bin/env node
/**
 * Generates the CartiFM app icon set (SVG + PNG + ICO) with zero dependencies.
 * PNGs are written with a tiny hand-rolled encoder (zlib deflate + CRC32).
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const root = process.cwd();

// ---------------------------------------------------------------- png writer
const crcTable = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function png(width, height, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([signature, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// ---------------------------------------------------------------- drawing
function drawIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const S = size;
  const radius = S * 0.235;
  const setPixel = (x, y, r, g, b, a) => {
    if (x < 0 || y < 0 || x >= S || y >= S) return;
    const i = (y * S + x) * 4;
    const alpha = a / 255;
    buf[i] = Math.round(buf[i] * (1 - alpha) + r * alpha);
    buf[i + 1] = Math.round(buf[i + 1] * (1 - alpha) + g * alpha);
    buf[i + 2] = Math.round(buf[i + 2] * (1 - alpha) + b * alpha);
    buf[i + 3] = Math.max(buf[i + 3], a);
  };

  const inRounded = (x, y) => {
    const r = radius;
    const cx = Math.min(Math.max(x, r), S - r);
    const cy = Math.min(Math.max(y, r), S - r);
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
  };

  // background: near-black with a subtle vertical gradient
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      if (!inRounded(x + 0.5, y + 0.5)) continue;
      const t = y / S;
      const r = Math.round(10 + t * 6);
      const g = Math.round(10 + t * 5);
      const b = Math.round(13 + t * 8);
      setPixel(x, y, r, g, b, 255);
    }
  }

  // accent glow behind the mark
  const glowCx = S * 0.5;
  const glowCy = S * 0.5;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const d = Math.hypot(x - glowCx, y - glowCy) / (S * 0.62);
      if (d > 1) continue;
      const a = Math.round(26 * (1 - d) ** 2);
      if (a > 0) setPixel(x, y, 255, 45, 45, a);
    }
  }

  // play triangle (red) — the CartiFM mark
  const triTop = { x: S * 0.42, y: S * 0.3 };
  const triBottom = { x: S * 0.42, y: S * 0.7 };
  const triTip = { x: S * 0.72, y: S * 0.5 };
  const sign = (p1, p2, p3) => (p1.x - p3.x) * (p2.y - p3.y) - (p2.x - p3.x) * (p1.y - p3.y);
  const inTri = (p) => {
    const d1 = sign(p, triTop, triBottom);
    const d2 = sign(p, triBottom, triTip);
    const d3 = sign(p, triTip, triTop);
    const neg = d1 < 0 || d2 < 0 || d3 < 0;
    const pos = d1 > 0 || d2 > 0 || d3 > 0;
    return !(neg && pos);
  };
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const p = { x: x + 0.5, y: y + 0.5 };
      if (inTri(p)) setPixel(x, y, 255, 45, 45, 255);
    }
  }

  // white play-head bar on the left (the "FM" cue)
  const barX = Math.round(S * 0.27);
  const barW = Math.max(2, Math.round(S * 0.055));
  const barTop = Math.round(S * 0.33);
  const barBottom = Math.round(S * 0.67);
  for (let y = barTop; y < barBottom; y++) {
    for (let x = barX; x < barX + barW; x++) setPixel(x, y, 244, 244, 246, 255);
  }

  // hairline inner border
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const edge = !inRounded(x + 0.5, y + 0.5);
      const near = inRounded(x + 0.5, y + 0.5) && (!inRounded(x - 0.5, y + 0.5) || !inRounded(x + 1.5, y + 0.5) || !inRounded(x + 0.5, y - 0.5) || !inRounded(x + 0.5, y + 1.5));
      if (near && !edge) setPixel(x, y, 255, 255, 255, 26);
    }
  }
  return buf;
}

const makePng = (size) => png(size, size, drawIcon(size));

const ICO_SIZES = [16, 32, 48, 64, 128, 256];
function makeIco() {
  const images = ICO_SIZES.map((size) => ({ size, data: makePng(size) }));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  const entries = [];
  let offset = 6 + images.length * 16;
  for (const image of images) {
    const entry = Buffer.alloc(16);
    entry[0] = image.size >= 256 ? 0 : image.size;
    entry[1] = image.size >= 256 ? 0 : image.size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(image.data.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += image.data.length;
    entries.push(entry);
  }
  return Buffer.concat([header, ...entries, ...images.map((i) => i.data)]);
}

const targets = [
  ['apps/web/public/brand/icon-192.png', 192],
  ['apps/web/public/brand/icon-512.png', 512],
  ['apps/web/public/brand/icon-1024.png', 1024],
  ['apps/web/public/brand/icon-maskable-512.png', 512],
  ['apps/web/public/apple-touch-icon.png', 180],
  ['apps/desktop/src-tauri/icons/32x32.png', 32],
  ['apps/desktop/src-tauri/icons/128x128.png', 128],
  ['apps/desktop/src-tauri/icons/128x128@2x.png', 256],
  ['apps/desktop/src-tauri/icons/256x256.png', 256],
  ['apps/desktop/src-tauri/icons/icon.png', 1024],
  ['apps/mobile/resources/icon.png', 1024],
  ['apps/mobile/resources/splash.png', 1024],
];

for (const [relative, size] of targets) {
  const full = path.join(root, relative);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, makePng(size));
}

fs.writeFileSync(path.join(root, 'apps/web/public/favicon.ico'), makeIco());
fs.writeFileSync(path.join(root, 'apps/desktop/src-tauri/icons/icon.ico'), makeIco());

const iconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
  <rect width="64" height="64" rx="15" fill="#0d0d11"/>
  <rect x="0.75" y="0.75" width="62.5" height="62.5" rx="14.2" fill="none" stroke="rgba(255,255,255,0.12)"/>
  <circle cx="32" cy="32" r="21" fill="#ff2d2d" fill-opacity="0.10"/>
  <path d="M27 21.5 44 32 27 42.5V21.5Z" fill="#ff2d2d"/>
  <rect x="17" y="21.5" width="3.6" height="21" rx="1.8" fill="#f4f4f6"/>
</svg>
`;
fs.writeFileSync(path.join(root, 'apps/web/public/brand/icon.svg'), iconSvg);
fs.writeFileSync(path.join(root, 'apps/web/public/favicon.svg'), iconSvg);

console.log('[icons] wrote PNG/ICO/SVG icon set');
