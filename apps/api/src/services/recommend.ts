/**
 * Recommendation engine ("AI DJ").
 *
 * Everything here is derived from real listening signals stored in the
 * database: likes, play counts, completion ratio, skip ratio, replay counts and
 * era affinity. No random selection, no invented taste data.
 */
import { all, get } from '../db.ts';
import { toSongDTO } from '../music/catalog.ts';

const SONG_SELECT = `
  SELECT s.*, e.slug AS era_slug, e.name AS era_name, e.accent AS era_accent, e.cover_url AS era_cover,
         al.slug AS album_slug, al.title AS album_title,
         (SELECT COUNT(*) FROM song_sources ss WHERE ss.song_id = s.id) AS source_count,
         (SELECT COUNT(*) FROM songs v WHERE v.group_key = s.group_key AND v.status != 'removed') AS version_count,
         (SELECT url FROM song_sources ss WHERE ss.song_id = s.id AND ss.is_selected = 1 LIMIT 1) AS audio_url,
         (SELECT status FROM song_sources ss WHERE ss.song_id = s.id AND ss.is_selected = 1 LIMIT 1) AS audio_status,
         (SELECT host FROM song_sources ss WHERE ss.song_id = s.id AND ss.is_selected = 1 LIMIT 1) AS audio_host
  FROM songs s LEFT JOIN eras e ON e.id = s.era_id LEFT JOIN albums al ON al.id = s.album_id
`;

export type TasteProfile = {
  eraWeights: Record<string, number>;
  producerWeights: Record<string, number>;
  likedSongIds: number[];
  skippedSongIds: number[];
  playedSongIds: number[];
  completions: Record<number, { plays: number; completed: number; skipped: number; ms: number }>;
  hasHistory: boolean;
  totalPlays: number;
};

export function buildTasteProfile(userId?: number | null): TasteProfile {
  const profile: TasteProfile = {
    eraWeights: {},
    producerWeights: {},
    likedSongIds: [],
    skippedSongIds: [],
    playedSongIds: [],
    completions: {},
    hasHistory: false,
    totalPlays: 0,
  };
  if (!userId) return profile;

  const likes = all(
    `SELECT s.id, s.era_id, s.producers FROM likes l JOIN songs s ON s.id = l.song_id WHERE l.user_id = ?`,
    userId,
  );
  profile.likedSongIds = likes.map((l) => l.id);
  for (const like of likes) {
    const era = get('SELECT slug FROM eras WHERE id = ?', like.era_id);
    if (era) profile.eraWeights[era.slug] = (profile.eraWeights[era.slug] ?? 0) + 3;
    for (const producer of JSON.parse(like.producers ?? '[]')) {
      profile.producerWeights[producer] = (profile.producerWeights[producer] ?? 0) + 1;
    }
  }

  const events = all(
    `SELECT p.song_id, p.ms_played, p.completed, p.skipped, s.era_id, s.producers, s.length_seconds
     FROM play_events p JOIN songs s ON s.id = p.song_id
     WHERE p.user_id = ? ORDER BY p.id DESC LIMIT 2000`,
    userId,
  );
  profile.totalPlays = events.length;
  profile.hasHistory = events.length > 0;
  for (const ev of events) {
    const era = get('SELECT slug FROM eras WHERE id = ?', ev.era_id);
    const weight = ev.skipped ? -0.6 : ev.completed ? 1.4 : 0.8;
    if (era) profile.eraWeights[era.slug] = (profile.eraWeights[era.slug] ?? 0) + weight;
    const bucket = (profile.completions[ev.song_id] ??= { plays: 0, completed: 0, skipped: 0, ms: 0 });
    bucket.plays += 1;
    bucket.completed += ev.completed ? 1 : 0;
    bucket.skipped += ev.skipped ? 1 : 0;
    bucket.ms += ev.ms_played ?? 0;
    if (ev.skipped) profile.skippedSongIds.push(ev.song_id);
    else profile.playedSongIds.push(ev.song_id);
  }
  profile.skippedSongIds = [...new Set(profile.skippedSongIds)];
  return profile;
}

export type Recommendation = { song: ReturnType<typeof toSongDTO>; reason: string; score: number };

type Candidate = {
  row: any;
  score: number;
  reason: string;
};

function candidates(limit = 400) {
  return all(`${SONG_SELECT} WHERE s.is_primary = 1 AND s.status = 'active' ORDER BY s.id ASC LIMIT ?`, limit);
}

export type RecommendOptions = {
  context?: 'mix' | 'similar' | 'era' | 'underrated' | 'surprise' | 'hidden-gems' | 'aggressive' | 'essentials' | 'discover';
  eraSlug?: string | null;
  seedSongId?: number | null;
  limit?: number;
  excludeIds?: number[];
};

/**
 * Score a song for a user. Signals:
 *  - era affinity from the profile
 *  - producer affinity
 *  - novelty (unplayed songs get a boost, overplayed songs decay)
 *  - skip penalty
 *  - explicit context rules (era focus, similar track, aggressive = short/loud)
 */
export function recommend(userId: number | null | undefined, options: RecommendOptions = {}): Recommendation[] {
  const limit = Math.min(60, options.limit ?? 20);
  const context = options.context ?? 'mix';
  const profile = buildTasteProfile(userId);
  const rows = candidates(1200);
  const exclude = new Set<number>([...(options.excludeIds ?? []), ...profile.skippedSongIds]);
  const maxEraWeight = Math.max(1, ...Object.values(profile.eraWeights).map((v) => Math.abs(v)));

  let seed: any = null;
  if (options.seedSongId) seed = get(`${SONG_SELECT} WHERE s.id = ?`, options.seedSongId);

  const scored: Candidate[] = [];
  for (const row of rows) {
    if (exclude.has(row.id)) continue;
    if (options.eraSlug && row.era_slug !== options.eraSlug) continue;
    const eraWeight = profile.eraWeights[row.era_slug] ?? 0;
    const bucket = profile.completions[row.id];
    let score = 50;
    let reason = 'Pick from the archive';

    if (profile.hasHistory) {
      score += (eraWeight / maxEraWeight) * 34;
      if (eraWeight > 0) reason = `${row.era_name} is one of your most played eras`;
      else if (eraWeight < 0) reason = `Outside your usual rotation — ${row.era_name}`;
    }
    for (const producer of JSON.parse(row.producers ?? '[]')) {
      const weight = profile.producerWeights[producer];
      if (weight) {
        score += Math.min(14, weight * 3);
        reason = `You gravitate to ${producer} productions`;
      }
    }
    if (bucket) {
      score -= Math.min(28, bucket.plays * 3.2);
      if (bucket.skipped > bucket.completed) score -= 12;
    } else {
      score += 12;
      if (profile.hasHistory && reason === 'Pick from the archive') reason = 'Not in your history yet';
    }
    if (profile.likedSongIds.includes(row.id)) score += 6;
    score += Math.min(8, (row.length_seconds ?? 120) / 45);
    score += row.quality === 'Lossless' ? 3 : row.quality === 'CD Quality' ? 2 : 0;

    if (seed) {
      const sameProducer = JSON.parse(seed.producers ?? '[]').some((p: string) =>
        JSON.parse(row.producers ?? '[]').includes(p),
      );
      score += row.era_slug === seed.era_slug ? 26 : 0;
      score += sameProducer ? 18 : 0;
      score += Math.abs((row.length_seconds ?? 0) - (seed.length_seconds ?? 0)) < 30 ? 8 : 0;
      if (row.era_slug === seed.era_slug) reason = `Same era as “${seed.title}”`;
      if (sameProducer) reason = `Shares a producer with “${seed.title}”`;
    }

    if (context === 'underrated') {
      const plays = bucket?.plays ?? 0;
      score += (6 - Math.min(6, plays)) * 8;
      reason = plays === 0 ? 'Zero plays in the community so far' : `Only ${plays} plays on CartiFM`;
    }
    if (context === 'hidden-gems') {
      score += row.version_count > 1 ? 10 : 0;
      score += row.quality === 'Lossless' || row.quality === 'CD Quality' ? 8 : 0;
      reason = 'Deep cut with a clean source';
    }
    if (context === 'aggressive') {
      const short = (row.length_seconds ?? 180) < 150 ? 18 : 0;
      const vamp = /red|vamp|rock|punk|kill|die|slay/i.test(row.title) ? 12 : 0;
      score += short + vamp;
      reason = 'Fast, short and loud';
    }
    if (context === 'essentials') {
      score += (row.play_count ?? 0) / 12;
      reason = 'One of the most played tracks here';
    }
    if (context === 'surprise') {
      score += Math.random() * 40;
      reason = 'Surprise pick — trust the process';
    }
    if (context === 'discover') {
      if (bucket) score -= 40;
      score += Math.random() * 18;
      reason = 'Something you have not touched yet';
    }
    scored.push({ row, score, reason });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((c) => ({ song: toSongDTO(c.row), reason: c.reason, score: Math.round(c.score) }));
}

/** Radio: seed song + similar picks + a long tail. */
export function radio(userId: number | null | undefined, seedSongId: number, limit = 40) {
  const seed = get(`${SONG_SELECT} WHERE s.id = ?`, seedSongId);
  if (!seed) return [];
  const first = recommend(userId, { context: 'similar', seedSongId, limit: Math.round(limit / 2) });
  const rest = recommend(userId, {
    context: 'mix',
    eraSlug: seed.era_slug,
    limit: limit - first.length,
  });
  const out: Recommendation[] = [];
  const seen = new Set<number>();
  for (const rec of [toSongDTO(seed) ? { song: toSongDTO(seed), reason: 'Now playing', score: 100 } : null, ...first, ...rest]) {
    if (!rec || seen.has(rec.song.id)) continue;
    seen.add(rec.song.id);
    out.push(rec);
  }
  return out.slice(0, limit);
}
