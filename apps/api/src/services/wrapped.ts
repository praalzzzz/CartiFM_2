/**
 * Wrapped: real listening statistics for a month or a year.
 * Everything is aggregated from `play_events`; empty results are reported
 * honestly instead of being padded with fake numbers.
 */
import { all, get } from '../db.ts';
import { secondsToClock } from '../lib/util.ts';

export type WrappedPeriod = { kind: 'month' | 'year'; year: number; month?: number };

export function wrapped(userId: number, period: WrappedPeriod) {
  const { start, end, label, previous } = periodBounds(period);
  const base = `FROM play_events p JOIN songs s ON s.id = p.song_id LEFT JOIN eras e ON e.id = s.era_id
    LEFT JOIN albums al ON al.id = s.album_id
    WHERE p.user_id = ? AND p.played_at >= ? AND p.played_at < ?`;
  const args = [userId, start, end];

  const totals = get(
    `SELECT COUNT(*) AS plays, COALESCE(SUM(p.ms_played),0) AS ms,
       COALESCE(SUM(p.completed),0) AS completed, COALESCE(SUM(p.skipped),0) AS skipped ${base}`,
    ...args,
  );
  const prev = get(
    `SELECT COUNT(*) AS plays, COALESCE(SUM(p.ms_played),0) AS ms ${base}`,
    userId,
    previous.start,
    previous.end,
  );

  const topSongs = all(
    `SELECT s.id, s.title, s.length_seconds, e.slug AS era_slug, e.name AS era_name, e.cover_url AS cover,
       COUNT(*) AS plays, SUM(p.ms_played) AS ms, SUM(p.completed) AS completed ${base}
     GROUP BY s.id ORDER BY plays DESC, ms DESC LIMIT 10`,
    ...args,
  ).map((r) => ({
    id: r.id,
    title: r.title,
    eraSlug: r.era_slug,
    eraName: r.era_name,
    cover: r.cover,
    plays: r.plays,
    ms: r.ms,
    duration: secondsToClock(r.length_seconds),
  }));

  const topEras = all(
    `SELECT e.slug, e.name, e.cover_url AS cover, COUNT(*) AS plays, SUM(p.ms_played) AS ms ${base}
     GROUP BY e.id ORDER BY plays DESC LIMIT 6`,
    ...args,
  ).map((r) => ({ slug: r.slug, name: r.name, cover: r.cover, plays: r.plays, ms: r.ms }));

  const topAlbums = all(
    `SELECT al.slug, al.title, al.cover_url AS cover, COUNT(*) AS plays ${base}
     GROUP BY al.id ORDER BY plays DESC LIMIT 6`,
    ...args,
  ).map((r) => ({ slug: r.slug, title: r.title, cover: r.cover, plays: r.plays }));

  const replays = all(
    `SELECT s.id, s.title, COUNT(*) AS plays ${base} GROUP BY s.id HAVING plays > 1 ORDER BY plays DESC LIMIT 5`,
    ...args,
  ).map((r) => ({ id: r.id, title: r.title, plays: r.plays }));

  const byMonth = all(
    `SELECT substr(p.played_at, 1, 7) AS bucket, COUNT(*) AS plays, SUM(p.ms_played) AS ms
     FROM play_events p WHERE p.user_id = ? AND p.played_at >= ? GROUP BY bucket ORDER BY bucket ASC`,
    userId,
    previous.start,
  ).map((r) => ({ bucket: r.bucket, plays: r.plays, ms: r.ms }));

  const minutes = Math.round((totals.ms ?? 0) / 60000);
  const completionRate = totals.plays ? (totals.completed ?? 0) / totals.plays : 0;
  const personality = derivePersonality(topEras, completionRate, totals.plays ?? 0);
  const deltaPlays = prev.plays ? Math.round((((totals.plays - prev.plays) / prev.plays) * 100 + Number.EPSILON) * 10) / 10 : null;

  return {
    period: { kind: period.kind, year: period.year, month: period.month ?? null, label, start, end },
    totals: {
      plays: totals.plays ?? 0,
      minutes,
      hours: Math.round(minutes / 6) / 10,
      completed: totals.completed ?? 0,
      skipped: totals.skipped ?? 0,
      completionRate: Math.round(completionRate * 100),
      uniqueSongs: topSongs.length,
    },
    comparison: { previousPlays: prev.plays ?? 0, previousMinutes: Math.round((prev.ms ?? 0) / 60000), deltaPercent: deltaPlays },
    topSongs,
    topEras,
    topAlbums,
    replays,
    byMonth,
    personality,
  };
}

function periodBounds(period: WrappedPeriod) {
  const now = new Date();
  const year = period.year ?? now.getUTCFullYear();
  if (period.kind === 'month') {
    const month = period.month ?? now.getUTCMonth() + 1;
    const start = new Date(Date.UTC(year, month - 1, 1));
    const end = new Date(Date.UTC(year, month, 1));
    const prevStart = new Date(Date.UTC(year, month - 2, 1));
    return {
      start: iso(start),
      end: iso(end),
      label: `${start.toLocaleString('en-US', { month: 'long', timeZone: 'UTC' })} ${year}`,
      previous: { start: iso(prevStart), end: iso(start) },
    };
  }
  const start = new Date(Date.UTC(year, 0, 1));
  const end = new Date(Date.UTC(year + 1, 0, 1));
  const prevStart = new Date(Date.UTC(year - 1, 0, 1));
  return {
    start: iso(start),
    end: iso(end),
    label: String(year),
    previous: { start: iso(prevStart), end: iso(start) },
  };
}

const iso = (d: Date) => d.toISOString().slice(0, 19).replace('T', ' ');

function derivePersonality(topEras: any[], completionRate: number, plays: number) {
  if (!plays) {
    return { title: 'Untouched Archive', description: 'No listening data for this period yet — press play and come back.' };
  }
  const top = topEras[0];
  const era = (top?.name ?? 'the archive').toLowerCase();
  if (completionRate > 0.75) {
    return {
      title: 'Full-Song Purist',
      description: `You finish what you start — ${Math.round(completionRate * 100)}% of your plays made it to the end, mostly in ${top?.name ?? 'the archive'}.`,
    };
  }
  if (completionRate < 0.4) {
    return {
      title: 'Snippet Surfer',
      description: `You skip around ${era} like a tracker browser. ${Math.round(completionRate * 100)}% completion rate.`,
    };
  }
  return {
    title: 'Era Loyalist',
    description: `${top?.name ?? 'The archive'} owns your rotation this period, with ${top?.plays ?? 0} plays.`,
  };
}
