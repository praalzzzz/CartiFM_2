#!/usr/bin/env node
/**
 * Generates the era artwork set.
 *
 * CartiFM ships generated, in-house artwork for every era so the catalog is
 * never dependent on redistributing community art. The owner can replace any
 * cover from the console (upload or URL) and the attribution is stored with it.
 */
import fs from 'node:fs';
import path from 'node:path';

const ERAS = [
  ['aviation-class', 'AVIATION CLASS', '2010', ['#101319', '#2b3244', '#8b93a8'], 'JCEE'],
  ['killing-me-softly', 'KILLING ME SOFTLY', '2011', ['#0d0a12', '#2a2140', '#9a7fb5'], '$IR CARTIER'],
  ['thc', 'THE HIGH CHRONICAL$', '2011', ['#080f0b', '#123324', '#4f9d76'], 'THC'],
  ['00cactus', '00CACTUS', '2013', ['#0b0c05', '#2b3010', '#c9d94f'], '00CACTUS'],
  ['cash-carti-season', 'CA$H CARTI', '2016', ['#120d03', '#3a2a0a', '#e0a63a'], 'CA$H CARTI SEASON'],
  ['self-titled', 'PLAYBOI CARTI', '2017', ['#0a0a0a', '#232323', '#d8d8d8'], 'SELF TITLED'],
  ['die-lit', 'DIE LIT', '2018', ['#100707', '#3a1512', '#e2564a'], 'DIE LIT'],
  ['1629', '16*29', '2018', ['#050e12', '#0f3340', '#7ad7e8'], 'WITH LIL UZI VERT'],
  ['digital-nas-collab', 'DIGITAL NAS', '2019', ['#0a0a0b', '#26262a', '#b0b0b0'], 'COLLAB SESSIONS'],
  ['wlr-v1', 'WHOLE LOTTA RED V1', '2019', ['#0b0405', '#3a0a12', '#c0203a'], 'V1'],
  ['wlr-v2', 'WHOLE LOTTA RED V2', '2019', ['#0a0304', '#2c0a10', '#8e1c2c'], 'V2'],
  ['wlr-v3', 'WHOLE LOTTA RED V3', '2020', ['#080304', '#22080c', '#701420'], 'V3'],
  ['wlr', 'WHOLE LOTTA RED', '2020', ['#0a0000', '#310505', '#ff2d2d'], 'CHRISTMAS 2020'],
  ['narcissist', 'NARCISSIST', '2021', ['#0b0812', '#241a3a', '#b39ddb'], 'NARCISSIST'],
  ['music-v1', 'MUSIC V1', '2023', ['#100806', '#36180f', '#e07a5f'], 'MUSIC V1'],
  ['music-v2', 'MUSIC V2', '2024', ['#0e0507', '#330d13', '#d1495b'], 'MUSIC V2'],
  ['music-v3', 'I AM MUSIC', '2025', ['#0c0203', '#2e070b', '#c1121f'], 'I AM MUSIC'],
  ['baby-boi', 'BABY BOI', '2026', ['#0d0206', '#360a1c', '#ff4d8d'], 'BABY BOI'],
];

const outDir = path.resolve(process.cwd(), 'apps/web/public/art/eras');
fs.mkdirSync(outDir, { recursive: true });

const hash = (s) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
};

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

for (const [slug, title, year, palette, kicker] of ERAS) {
  const [bg, mid, accent] = palette;
  const seed = hash(slug);
  const variant = seed % 4;
  const words = title.split(' ');
  const lines = [];
  let line = '';
  for (const word of words) {
    if ((line + ' ' + word).trim().length > 11) {
      lines.push(line.trim());
      line = word;
    } else line += ` ${word}`;
  }
  if (line.trim()) lines.push(line.trim());
  const titleSize = lines.length > 2 ? 62 : 78;

  let motif = '';
  if (variant === 0) {
    // concentric rings
    motif = Array.from({ length: 7 })
      .map((_, i) => `<circle cx="${520 - i * 6}" cy="${300 + i * 12}" r="${60 + i * 46}" fill="none" stroke="${accent}" stroke-opacity="${0.32 - i * 0.035}" stroke-width="1.4"/>`)
      .join('');
  } else if (variant === 1) {
    // vertical bars
    motif = Array.from({ length: 22 })
      .map((_, i) => {
        const h = 40 + ((seed >> (i % 12)) % 240);
        return `<rect x="${330 + i * 26}" y="${620 - h}" width="12" height="${h}" fill="${accent}" fill-opacity="${0.10 + (i % 5) * 0.05}"/>`;
      })
      .join('');
  } else if (variant === 2) {
    // grid
    motif = Array.from({ length: 12 })
      .map((_, i) => `<rect x="${300 + (i % 4) * 150}" y="${120 + Math.floor(i / 4) * 150}" width="140" height="140" fill="none" stroke="${accent}" stroke-opacity="0.20"/>`)
      .join('');
  } else {
    // diagonal shards
    motif = Array.from({ length: 6 })
      .map((_, i) => `<path d="M${260 + i * 70} 760 L${560 + i * 40} 90 L${640 + i * 40} 90 L${340 + i * 70} 760Z" fill="${accent}" fill-opacity="${0.05 + i * 0.014}"/>`)
      .join('');
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 760" width="760" height="760" role="img" aria-label="${esc(title)} artwork">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${bg}"/>
      <stop offset="0.55" stop-color="${mid}"/>
      <stop offset="1" stop-color="${bg}"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.75" cy="0.15" r="0.85">
      <stop offset="0" stop-color="${accent}" stop-opacity="0.55"/>
      <stop offset="1" stop-color="${accent}" stop-opacity="0"/>
    </radialGradient>
    <filter id="grain">
      <feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="3" stitchTiles="stitch"/>
      <feColorMatrix type="saturate" values="0"/>
      <feComponentTransfer><feFuncA type="linear" slope="0.055"/></feComponentTransfer>
    </filter>
  </defs>
  <rect width="760" height="760" fill="url(#g)"/>
  <rect width="760" height="760" fill="url(#glow)"/>
  ${motif}
  <rect width="760" height="760" filter="url(#grain)" opacity="0.7"/>
  <g font-family="Helvetica Neue, Helvetica, Arial, sans-serif" fill="#ffffff">
    <text x="48" y="72" font-size="15" letter-spacing="6" fill-opacity="0.62">${esc(kicker)}</text>
    <text x="48" y="106" font-size="13" letter-spacing="4" fill-opacity="0.4">${esc(year)}</text>
    ${lines
      .map(
        (l, i) =>
          `<text x="48" y="${760 - (lines.length - 1 - i) * (titleSize + 4) - 108}" font-size="${titleSize}" font-weight="800" letter-spacing="-3" fill-opacity="0.96">${esc(l)}</text>`,
      )
      .join('\n    ')}
    <text x="48" y="708" font-size="13" letter-spacing="5" fill-opacity="0.5">CARTIFM · ERA ARCHIVE</text>
    <rect x="48" y="${760 - 78}" width="86" height="3" fill="${accent}"/>
  </g>
</svg>
`;
  fs.writeFileSync(path.join(outDir, `${slug}.svg`), svg);
}

console.log(`[art] wrote ${ERAS.length} era covers to apps/web/public/art/eras`);
