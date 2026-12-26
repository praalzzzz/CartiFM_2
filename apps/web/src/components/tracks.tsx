import { Link } from 'react-router-dom';
import type { Era, Song } from '../lib/api';
import { fmtTime } from '../lib/api';
import { usePlayer } from '../store/player';
import { IconHeart, IconPlay, IconPlus, IconPause, IconQueue } from './icons';
import { useAuth } from '../store/auth';
import { useToast } from './ui';

export function Cover({
  src,
  alt,
  className,
  size,
  accent,
}: {
  src?: string | null;
  alt: string;
  className?: string;
  size?: number;
  accent?: string;
}) {
  return (
    <div
      className={`cover ${className ?? ''}`}
      style={{ width: size, height: size, ...(accent ? { boxShadow: `0 12px 34px ${accent}22, 0 12px 34px rgba(0,0,0,.42)` } : {}) }}
    >
      {src ? <img src={src} alt={alt} loading="lazy" decoding="async" /> : <div className="cover-fallback" />}
    </div>
  );
}

export function EraCard({ era }: { era: Era }) {
  return (
    <Link to={`/era/${era.slug}`} className="era-card">
      <Cover src={era.coverUrl} alt={era.name} accent={era.accent} />
      <div>
        <h3>{era.name}</h3>
        <p>
          {era.year} · {era.trackCount} track{era.trackCount === 1 ? '' : 's'}
        </p>
      </div>
    </Link>
  );
}

export function QualityTag({ song }: { song: Song }) {
  const quality = song.quality;
  const unavailable = song.status !== 'active' || !song.audio;
  if (unavailable) return <span className="tag warn">{song.availability ?? 'Unavailable'}</span>;
  if (!quality) return null;
  const kind = quality === 'Lossless' ? 'ok' : quality === 'CD Quality' ? 'accent' : 'muted';
  return <span className={`tag ${kind}`}>{quality === 'CD Quality' ? 'CDQ' : quality === 'High Quality' ? 'HQ' : quality}</span>;
}

type TrackListProps = {
  songs: Song[];
  showEra?: boolean;
  showHeader?: boolean;
  compact?: boolean;
  queueAllLabel?: string;
  emptyTitle?: string;
  onEdit?: (song: Song) => void;
  onRemove?: (song: Song) => void;
};

export function TrackList({
  songs,
  showEra = true,
  showHeader = true,
  compact = false,
  queueAllLabel,
  emptyTitle = 'Nothing here yet',
  onEdit,
  onRemove,
}: TrackListProps) {
  const { play, song: current, isPlaying, toggle, likedIds, toggleLike, enqueue } = usePlayer();
  const user = useAuth((s) => s.user);
  const toast = useToast();

  if (!songs.length) {
    return (
      <div className="empty">
        <strong>{emptyTitle}</strong>
      </div>
    );
  }

  const like = async (song: Song) => {
    if (!user) return toast('Sign in to save songs to your library', 'error');
    await toggleLike(song);
  };

  return (
    <div className="track-list">
      {showHeader && !compact ? (
        <div className="track-list-head">
          <span>#</span>
          <span>Title</span>
          <span>Producers</span>
          <span>Era</span>
          <span>Quality</span>
          <span>Type</span>
          <span />
        </div>
      ) : null}
      {queueAllLabel ? (
        <div className="inline" style={{ padding: '0 12px 6px', gap: 8 }}>
          <button className="btn btn-sm" onClick={() => play(songs, 0)}>
            <IconPlay size={12} /> {queueAllLabel}
          </button>
          <button className="btn btn-sm btn-ghost" onClick={() => play([...songs].sort(() => Math.random() - 0.5), 0)}>
            Shuffle
          </button>
        </div>
      ) : null}
      {songs.map((song, index) => {
        const active = current?.id === song.id;
        const liked = likedIds.includes(song.id);
        const unavailable = !song.audio || song.status !== 'active';
        return (
          <div
            key={`${song.id}-${index}`}
            className={`track-row ${active ? 'playing' : ''} ${compact ? 'compact' : ''}`}
            onDoubleClick={() => (unavailable ? toast(`${song.title} has no playable source`, 'error') : play(songs, index))}
          >
            <span className="idx">
              <span className="row-num">{String(index + 1).padStart(2, '0')}</span>
              <button
                className="btn-icon row-play"
                style={{ width: 22, height: 22 }}
                onClick={() => (active ? toggle() : unavailable ? toast(`${song.title} has no playable source`, 'error') : play(songs, index))}
                aria-label={active && isPlaying ? 'Pause' : `Play ${song.title}`}
              >
                {active && isPlaying ? <IconPause size={12} /> : <IconPlay size={12} />}
              </button>
            </span>
            <div className="track-main">
              <Cover src={song.era?.coverUrl} alt="" className="track-cover" accent={song.era?.accent} />
              <div className="track-text">
                <div className="track-title">
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{song.title}</span>
                  {song.versionLabel ? <span className="tag muted">{song.versionLabel}</span> : null}
                  {song.versionCount > 1 ? (
                    <span className="tag" title={`${song.versionCount} versions available`}>
                      {song.versionCount}v
                    </span>
                  ) : null}
                </div>
                <div className="track-sub">
                  {song.features.length ? `feat. ${song.features.join(', ')}` : song.altTitles[0] ?? song.album?.title ?? 'Playboi Carti'}
                </div>
              </div>
            </div>
            <div className="track-cell">{song.producers.length ? song.producers.join(', ') : '—'}</div>
            <div className="track-cell">
              {showEra && song.era ? (
                <Link to={`/era/${song.era.slug}`} style={{ color: 'inherit' }}>
                  {song.era.name}
                </Link>
              ) : (
                '—'
              )}
            </div>
            <div className="track-cell">
              <QualityTag song={song} />
            </div>
            <div className="track-cell">{song.type ?? '—'}</div>
            <div className="track-actions">
              <button className="btn-icon" onClick={() => like(song)} aria-label="Like" title="Like">
                <IconHeart size={15} filled={liked} style={liked ? { color: 'var(--accent)' } : undefined} />
              </button>
              <button className="btn-icon" onClick={() => enqueue(song, { next: true })} aria-label="Add to queue" title="Play next">
                <IconQueue size={15} />
              </button>
              {onEdit ? (
                <button className="btn-icon" onClick={() => onEdit(song)} aria-label="Edit" title="Edit">
                  <span style={{ fontSize: 11, fontWeight: 700 }}>···</span>
                </button>
              ) : null}
              {onRemove ? (
                <button className="btn-icon" onClick={() => onRemove(song)} aria-label="Remove" title="Remove">
                  <IconPlus size={15} style={{ transform: 'rotate(45deg)' }} />
                </button>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function TrackDuration({ song }: { song: Song }) {
  return <span className="mono small muted">{fmtTime(song.lengthSeconds)}</span>;
}
