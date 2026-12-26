/**
 * Google Sheets tracker synchronization.
 *
 * The two trackers are the primary metadata source. They are read as CSV via
 * Google's gviz endpoint, parsed with the column layout we observed in the live
 * sheets, then pushed through the same de-duplication pipeline as the seed
 * importer. Manual edits are never overwritten (see music/catalog.upsertRecord).
 *
 * Notes / limitations
 * -------------------
 *  - gviz can only address a sheet by name (`sheet=`) or id (`gid=`). Name
 *    addressing silently falls back to the first sheet for some documents, so we
 *    verify that the returned header looks like a tracker before importing.
 *  - The first sheet of both trackers ("Unreleased") is the canonical catalog.
 *    Extra sheets can be configured with TRACKER_1_GID / TRACKER_2_GID.
 *  - If Google is unreachable the sync fails loudly and the existing catalog is
 *    left untouched (nothing is deleted on failure).
 */
import { run, get, all } from '../db.ts';
import { env } from '../env.ts';
import { upsertRecord, ensureEras, ensureEraAlbums, assignTrackNumbers, type RawRecord } from '../music/catalog.ts';
import { ERA_SEEDS } from '../music/eras.ts';

export type SheetSource = { key: string; docId: string; sheet?: string; gid?: string };

export function trackerSources(): SheetSource[] {
  const sources: SheetSource[] = [
    { key: 'tracker1', docId: env.TRACKER_1_ID, sheet: process.env.TRACKER_1_SHEET || 'Unreleased' },
    { key: 'tracker2', docId: env.TRACKER_2_ID, sheet: process.env.TRACKER_2_SHEET || 'Unreleased' },
  ];
  if (process.env.TRACKER_1_GID) sources.push({ key: 'tracker1', docId: env.TRACKER_1_ID, gid: process.env.TRACKER_1_GID });
  if (process.env.TRACKER_2_GID) sources.push({ key: 'tracker2', docId: env.TRACKER_2_ID, gid: process.env.TRACKER_2_GID });
  return sources;
}

export function sheetUrl(source: SheetSource): string {
  const base = `https://docs.google.com/spreadsheets/d/${source.docId}/gviz/tq?tqx=out:csv`;
  if (source.gid) return `${base}&gid=${encodeURIComponent(source.gid)}`;
  if (source.sheet) return `${base}&sheet=${encodeURIComponent(source.sheet)}`;
  return base;
}

/** Minimal RFC4180 CSV parser (Google's gviz output). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += char;
      continue;
    }
    if (char === '"') {
      inQuotes = true;
      continue;
    }
    if (char === ',') {
      row.push(field);
      field = '';
      continue;
    }
    if (char === '\r') continue;
    if (char === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      continue;
    }
    field += char;
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

type ColumnMap = {
  era: number;
  name: number;
  notes: number;
  length: number;
  type: number;
  availability: number;
  quality: number;
  links: number;
  recording: number;
};

export function detectColumns(header: string[]): ColumnMap | null {
  const lower = header.map((h) => h.toLowerCase().replace(/\s+/g, ' ').trim());
  const find = (test: (h: string) => boolean) => lower.findIndex(test);
  const era = find((h) => h === 'era');
  const name = find((h) => h.startsWith('name'));
  if (era === -1 || name === -1) return null;
  return {
    era,
    name,
    notes: find((h) => h.startsWith('notes')),
    length: find((h) => h.includes('track length') || h === 'length'),
    type: find((h) => h === 'type' || h.startsWith('type')),
    availability: find((h) => h.includes('available length') || h === 'availability'),
    quality: find((h) => h.startsWith('quality')),
    links: find((h) => h.includes('link')),
    recording: find((h) => h.includes('recording') || h.includes('file date')),
  };
}

const htmlToLines = (cell: string): string[] =>
  (cell ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

/** Turn a tracker "Name" cell into title + credits. */
export function parseNameCell(cell: string): {
  title: string;
  producers: string;
  features: string;
  alts: string;
} {
  const lines = htmlToLines(cell);
  const title = lines[0] ?? '';
  let producers = '';
  let features = '';
  const altNames: string[] = [];
  for (const rawLine of lines.slice(1)) {
    let line = rawLine;
    // A single line can carry several credits: "(with X) (prod. Y)"
    const prodMatches = [...line.matchAll(/\(\s*prod\.?\s*([^)]+)\)/gi)];
    const featMatches = [...line.matchAll(/\(\s*(?:feat\.?|with|ft\.?)\s+([^)]+)\)/gi)];
    if (prodMatches.length) producers = prodMatches.map((m) => m[1].trim()).join(', ');
    if (featMatches.length) features = featMatches.map((m) => m[1].trim()).join(', ');
    line = line
      .replace(/\(\s*prod\.?\s*[^)]*\)/gi, '')
      .replace(/\(\s*(?:feat\.?|with|ft\.?)\s+[^)]*\)/gi, '')
      .trim();
    if (!line) continue;
    // Whatever is left in parentheses is an alternate title the community uses.
    for (const altMatch of line.matchAll(/\(([^)]+)\)/g)) {
      altNames.push(...altMatch[1].split(',').map((a) => a.trim()).filter(Boolean));
    }
  }
  return { title, producers, features, alts: [...new Set(altNames)].join('; ') };
}

export type ParseStats = { rows: number; records: RawRecord[]; skipped: number };

export function parseSheet(csv: string, sourceKey: string): ParseStats {
  const rows = parseCsv(csv);
  const headerIndex = rows.findIndex((r) => detectColumns(r) !== null);
  if (headerIndex === -1) return { rows: rows.length, records: [], skipped: rows.length };
  const cols = detectColumns(rows[headerIndex])!;
  const records: RawRecord[] = [];
  let skipped = 0;
  for (const row of rows.slice(headerIndex + 1)) {
    const era = (row[cols.era] ?? '').trim();
    const nameCell = (row[cols.name] ?? '').trim();
    // Era summary rows ("4 Total Full / 0 OG File ...") and blank rows
    if (!era && !nameCell) {
      skipped++;
      continue;
    }
    if (/^\d+\s+total/i.test(era) || /total full/i.test(era)) {
      skipped++;
      continue;
    }
    if (!nameCell || /^(unavailable|surfaced|snippets|masters|festival remixes|og files)/i.test(nameCell)) {
      skipped++;
      continue;
    }
    const parsed = parseNameCell(nameCell);
    if (!parsed.title) {
      skipped++;
      continue;
    }
    const get = (i: number) => (i >= 0 ? (row[i] ?? '').trim() : '');
    const links = htmlToLines(row[cols.links] ?? '')
      .filter((l) => /^https?:\/\//i.test(l))
      .join(' ');
    records.push({
      era,
      title: parsed.title,
      alts: parsed.alts,
      producers: parsed.producers,
      features: parsed.features,
      length: get(cols.length),
      type: get(cols.type),
      availability: get(cols.availability),
      quality: get(cols.quality),
      url: links,
      source: sourceKey,
      notes: htmlToLines(row[cols.notes] ?? '').join(' ').slice(0, 1200) || undefined,
    });
  }
  return { rows: rows.length, records, skipped };
}

async function fetchText(url: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.OUTBOUND_TIMEOUT);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'user-agent': 'CartiFM/0.5 (+tracker sync)' },
      redirect: 'follow',
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

export type SyncResult = {
  ok: boolean;
  sources: { key: string; rows: number; records: number; imported: number; updated: number; skipped: number; error?: string }[];
  message: string;
};

/**
 * Import records into the catalog. Exposed separately so tests can feed parsed
 * fixtures without touching the network.
 */
export function importRecords(records: RawRecord[], sourceKey: string) {
  ensureEras();
  ensureEraAlbums();
  let imported = 0;
  let updated = 0;
  let skipped = 0;
  for (const rec of records) {
    const outcome = upsertRecord(rec);
    if (outcome === 'inserted') imported++;
    else if (outcome === 'updated') updated++;
    else skipped++;
  }
  for (const era of ERA_SEEDS) assignTrackNumbers(era.slug);
  return { imported, updated, skipped, source: sourceKey };
}

export async function runSync(options: { sources?: SheetSource[] } = {}): Promise<SyncResult> {
  const sources = options.sources ?? trackerSources();
  const results: SyncResult['sources'] = [];
  const runId = run("INSERT INTO sync_runs (source, status) VALUES (?, 'running')", sources.map((s) => s.key).join(','))
    .lastInsertRowid;

  for (const source of sources) {
    try {
      const csv = await fetchText(sheetUrl(source));
      const parsed = parseSheet(csv, source.key);
      if (!parsed.records.length) {
        results.push({ key: `${source.key}:${source.sheet ?? source.gid ?? 'first'}`, rows: parsed.rows, records: 0, imported: 0, updated: 0, skipped: parsed.skipped, error: 'No tracker rows detected (unexpected sheet layout)' });
        continue;
      }
      const imported = importRecords(parsed.records, source.key);
      results.push({
        key: `${source.key}:${source.sheet ?? source.gid ?? 'first'}`,
        rows: parsed.rows,
        records: parsed.records.length,
        imported: imported.imported,
        updated: imported.updated,
        skipped: parsed.skipped + imported.skipped,
      });
    } catch (error: any) {
      results.push({
        key: `${source.key}:${source.sheet ?? source.gid ?? 'first'}`,
        rows: 0,
        records: 0,
        imported: 0,
        updated: 0,
        skipped: 0,
        error: error?.message ?? String(error),
      });
    }
  }

  const totals = results.reduce(
    (acc, r) => ({ imported: acc.imported + r.imported, updated: acc.updated + r.updated }),
    { imported: 0, updated: 0 },
  );
  const failures = results.filter((r) => r.error);
  const ok = failures.length < results.length;
  const message = ok
    ? `Imported ${totals.imported} new records, refreshed ${totals.updated}.`
    : `Tracker sync failed: ${failures.map((f) => f.error).join('; ')}`;
  run(
    `UPDATE sync_runs SET status = ?, imported = ?, updated = ?, message = ?, finished_at = datetime('now') WHERE id = ?`,
    ok ? 'success' : 'failed',
    totals.imported,
    totals.updated,
    message,
    runId,
  );
  return { ok, sources: results, message };
}

export function lastSyncRuns(limit = 10) {
  return all('SELECT * FROM sync_runs ORDER BY id DESC LIMIT ?', limit);
}

export function syncStatus() {
  const songs = get('SELECT COUNT(*) AS c FROM songs').c;
  const last = get('SELECT * FROM sync_runs ORDER BY id DESC LIMIT 1');
  return { songs, lastRun: last ?? null, sources: trackerSources().map(sheetUrl) };
}
