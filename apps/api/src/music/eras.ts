/**
 * Era taxonomy. Raw tracker labels are mapped onto these normalized eras.
 * `palette` drives the generated artwork (see scripts/generate-era-art.mjs) and
 * the per-era accent colour used across the UI.
 */
export type EraSeed = {
  slug: string;
  name: string;
  year: string;
  accent: string;
  palette: [string, string, string];
  label?: string;
  description: string;
  sortOrder: number;
  hideWhenEmpty?: boolean;
};

export const ERA_SEEDS: EraSeed[] = [
  {
    slug: 'aviation-class',
    name: 'Aviation Class',
    year: '2009 – 2011',
    accent: '#8b93a8',
    palette: ['#101319', '#2b3244', '#8b93a8'],
    label: 'as JCee',
    description:
      'Jordan Carter as JCee: bedroom recordings, the “Jordan acting stupid” freestyle and the mixtape that never arrived. The first sparks of a decade-long mythology.',
    sortOrder: 10,
  },
  {
    slug: 'killing-me-softly',
    name: 'Killing Me Softly',
    year: '2011',
    accent: '#9a7fb5',
    palette: ['#0d0a12', '#2a2140', '#9a7fb5'],
    label: '$ir Cartier',
    description:
      'Announced on April 27, 2011 under the name $ir Cartier and quietly abandoned. Nearly everything from this chapter is lost media.',
    sortOrder: 20,
  },
  {
    slug: 'thc',
    name: 'The High Chronical$',
    year: '2011 – 2012',
    accent: '#4f9d76',
    palette: ['#080f0b', '#123324', '#4f9d76'],
    label: 'THC',
    description:
      'The first mixtape that actually came out: November 5, 2011, DatPiff and Limelinx. “Carolina Blue” still lives on his own pages.',
    sortOrder: 30,
  },
  {
    slug: '00cactus',
    name: '00Cactus',
    year: '2013 – 2014',
    accent: '#c9d94f',
    palette: ['#0b0c05', '#2b3010', '#c9d94f'],
    description:
      'The A&AP Rocky-era hustle years. Loosies, SoundCloud drops and friends from the A$AP mob orbit before anyone knew what was coming.',
    sortOrder: 40,
  },
  {
    slug: 'cash-carti-season',
    name: 'Ca$h Carti Season',
    year: '2015 – 2016',
    accent: '#e0a63a',
    palette: ['#120d03', '#3a2a0a', '#e0a63a'],
    label: 'Ca$h Carti',
    description:
      '“Broke Boi”, “Fetti”, the SoundCloud run that invented a whole subgenre of ad-lib. Loud, cheap, brilliant.',
    sortOrder: 50,
  },
  {
    slug: 'self-titled',
    name: 'Playboi Carti',
    year: '2016 – 2017',
    accent: '#d8d8d8',
    palette: ['#0a0a0a', '#232323', '#d8d8d8'],
    label: 'Self-Titled sessions',
    description:
      'The debut mixtape sessions with Pi’erre Bourne, Milan and Dolan Beats. The era that turned a SoundCloud kid into a rock star.',
    sortOrder: 60,
  },
  {
    slug: 'die-lit',
    name: 'Die Lit',
    year: '2018',
    accent: '#e2564a',
    palette: ['#100707', '#3a1512', '#e2564a'],
    description:
      'Pi’erre Bourne, Paramount Studios and a wall of distortion. Die Lit sessions are the deepest well of Carti throwaways that exist.',
    sortOrder: 70,
  },
  {
    slug: '1629',
    name: '16*29',
    year: '2018',
    accent: '#7ad7e8',
    palette: ['#050e12', '#0f3340', '#7ad7e8'],
    label: 'with Lil Uzi Vert',
    description:
      'The mythical Carti × Lil Uzi Vert joint project. Never released, endlessly traded, permanently “coming soon”.',
    sortOrder: 80,
  },
  {
    slug: 'digital-nas-collab',
    name: 'Digital Nas Collab',
    year: '2017 – 2023',
    accent: '#b0b0b0',
    palette: ['#0a0a0b', '#26262a', '#b0b0b0'],
    description:
      'Sessions with Digital Nas: minimal, percussive, and — according to everyone with a Telegram account — mostly still sitting on a hard drive.',
    sortOrder: 90,
  },
  {
    slug: 'wlr-v1',
    name: 'Whole Lotta Red V1',
    year: '2018 – 2019',
    accent: '#c0203a',
    palette: ['#0b0405', '#3a0a12', '#c0203a'],
    description:
      'The first Whole Lotta Red. Melodic, Pi’erre-produced, and scrapped practically overnight. Red Ice, Pvris and RiRi are its crown jewels.',
    sortOrder: 100,
  },
  {
    slug: 'wlr-v2',
    name: 'Whole Lotta Red V2',
    year: '2019 – 2020',
    accent: '#8e1c2c',
    palette: ['#0a0304', '#2c0a10', '#8e1c2c'],
    description:
      'The punk turn begins. Guitars, screams and the sessions that bridged V1 into the vamp era.',
    sortOrder: 110,
  },
  {
    slug: 'wlr-v3',
    name: 'Whole Lotta Red V3',
    year: '2020',
    accent: '#701420',
    palette: ['#080304', '#22080c', '#701420'],
    description:
      'The third pass at Whole Lotta Red. Dense, minimal, loud — the version that finally pointed at the December 2020 record.',
    sortOrder: 120,
  },
  {
    slug: 'wlr',
    name: 'Whole Lotta Red',
    year: '2020',
    accent: '#ff2d2d',
    palette: ['#0a0000', '#310505', '#ff2d2d'],
    label: 'Released · Christmas 2020',
    description:
      'The album that dropped on Christmas Day 2020 and split the internet in half. Masters, alternates and the vamp-era outtakes live here.',
    sortOrder: 130,
  },
  {
    slug: 'narcissist',
    name: 'Narcissist',
    year: '2021',
    accent: '#b39ddb',
    palette: ['#0b0812', '#241a3a', '#b39ddb'],
    description:
      'The Narcissist chapter: Ye-era sessions, Future features and “@ MEH”. A pivot nobody was ready for.',
    sortOrder: 140,
  },
  {
    slug: 'music-v1',
    name: 'MUSIC V1',
    year: '2022 – 2023',
    accent: '#e07a5f',
    palette: ['#100806', '#36180f', '#e07a5f'],
    description:
      'The first MUSIC era: Rolling Loud previews, Omertà, All Red. The sound of Carti discovering the stadium.',
    sortOrder: 150,
  },
  {
    slug: 'music-v2',
    name: 'MUSIC V2',
    year: '2023 – 2024',
    accent: '#d1495b',
    palette: ['#0e0507', '#330d13', '#d1495b'],
    description:
      'The second MUSIC era. Rock out, unlimited, and the scrapped releases that leaked straight off the DSP pipeline.',
    sortOrder: 160,
  },
  {
    slug: 'music-v3',
    name: 'MUSIC (I AM MUSIC)',
    year: '2024 – 2025',
    accent: '#c1121f',
    palette: ['#0c0203', '#2e070b', '#c1121f'],
    label: 'Released · March 2025',
    description:
      'I AM MUSIC. Clean masters, feature verses and the K Pop / Radar / Mojo Jojo sessions that leaked from inside the label.',
    sortOrder: 170,
  },
  {
    slug: 'baby-boi',
    name: 'Baby Boi',
    year: '2025 – 2026',
    accent: '#ff4d8d',
    palette: ['#0d0206', '#360a1c', '#ff4d8d'],
    description:
      'The next era. Baby Boi sessions, tour intros and features — the most recent leaks in the tracker.',
    sortOrder: 180,
  },
];

const normalizeLabel = (raw: string): string =>
  raw
    .toLowerCase()
    .replace(/[\u2018\u2019`]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

/** Map a raw tracker "Era" cell onto a normalized era slug. */
export function resolveEraSlug(rawEra: string | null | undefined): string | null {
  if (!rawEra) return null;
  const s = normalizeLabel(rawEra);
  if (!s) return null;
  if (s.includes('aviation')) return 'aviation-class';
  if (s.includes('killing me softly') || s.includes('softly')) return 'killing-me-softly';
  if (s.startsWith('thc') || s.includes('high chronical')) return 'thc';
  if (s.includes('00cactus') || s.includes('00 cactus')) return '00cactus';
  if (s.includes('cash carti') || s.includes('ca$h carti')) return 'cash-carti-season';
  if (s.includes('digital nas')) return 'digital-nas-collab';
  if (s.includes('16*29') || s.includes('1629') || s.includes('16 29')) return '1629';
  if (s.includes('whole lotta red')) {
    if (s.includes('v1')) return 'wlr-v1';
    if (s.includes('v2')) return 'wlr-v2';
    if (s.includes('v3')) return 'wlr-v3';
    return 'wlr';
  }
  if (s.includes('narcissist')) return 'narcissist';
  if (s.includes('music')) {
    if (s.includes('v1')) return 'music-v1';
    if (s.includes('v2')) return 'music-v2';
    return 'music-v3';
  }
  if (s.includes('baby boi') || s.includes('babyboi')) return 'baby-boi';
  if (s.includes('die lit')) return 'die-lit';
  if (s.includes('playboi carti') || s.includes('self') || s.includes('self-titled')) return 'self-titled';
  return null;
}

export const eraBySlug = (slug: string) => ERA_SEEDS.find((e) => e.slug === slug);
