import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, fmtDuration, type Era, type Song } from '../lib/api';
import { usePlayer } from '../store/player';
import { useAuth } from '../store/auth';
import { Cover, EraCard, TrackList } from '../components/tracks';
import { Empty, SkeletonRows, useToast } from '../components/ui';
import { IconHeart, IconPlay } from '../components/icons';

type EraData = {
  era: Era & { followed: boolean };
  songs: Song[];
  albums: { id: number; slug: string; title: string; year: string; kind: string; coverUrl: string; description: string }[];
  related: { slug: string; name: string; year: string; accent: string; coverUrl: string; trackCount: number }[];
};

export function EraPage() {
  const { slug } = useParams();
  const [data, setData] = useState<EraData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showVersions, setShowVersions] = useState(false);
  const { play } = usePlayer();
  const user = useAuth((s) => s.user);
  const toast = useToast();

  useEffect(() => {
    setData(null);
    api
      .get<EraData>(`/api/eras/${slug}`)
      .then(setData)
      .catch((e) => setError(e.message));
  }, [slug]);

  const songs = useMemo(() => {
    if (!data) return [];
    const primaries = data.songs.filter((s) => s.isPrimary);
    return showVersions ? data.songs : primaries;
  }, [data, showVersions]);

  if (error) return <div className="page"><div className="banner-error">{error}</div></div>;
  if (!data)
    return (
      <div className="page">
        <div className="skeleton" style={{ height: 220, marginBottom: 20 }} />
        <SkeletonRows />
      </div>
    );

  const { era } = data;
  const followed = era.followed;

  const toggleFollow = async () => {
    if (!user) return toast('Sign in to save eras', 'error');
    await api.post(`/api/eras/${era.slug}/follow`);
    setData({ ...data, era: { ...era, followed: !followed } });
    toast(followed ? 'Removed from your eras' : 'Saved to your eras', 'ok');
  };

  return (
    <div className="page" style={{ ['--accent' as any]: era.accent }}>
      <div className="era-head">
        <Cover src={era.coverUrl} alt={era.name} accent={era.accent} />
        <div>
          <div className="eyebrow">Era · {era.year}</div>
          <h1>{era.name}</h1>
          <p className="era-desc">{era.description}</p>
          <div className="era-stats">
            <span>{era.trackCount} tracks</span>
            <span>{data.songs.length} versions archived</span>
            <span>{fmtDuration(era.totalSeconds)}</span>
            {era.coverAttribution ? <span>art: {era.coverAttribution}</span> : null}
          </div>
          <div className="inline" style={{ gap: 8, flexWrap: 'wrap' }}>
            <button className="play-circle" onClick={() => play(songs.filter((s) => s.audio), 0)} aria-label="Play era">
              <IconPlay size={18} />
            </button>
            <button className="btn" onClick={() => play([...songs.filter((s) => s.audio)].sort(() => Math.random() - 0.5), 0)}>
              Shuffle
            </button>
            <button className={`btn ${followed ? 'btn-primary' : ''}`} onClick={toggleFollow}>
              <IconHeart size={14} filled={followed} /> {followed ? 'Saved' : 'Save era'}
            </button>
            <button className="btn btn-ghost" onClick={() => setShowVersions(!showVersions)}>
              {showVersions ? 'Hide alternate versions' : 'Show all versions'}
            </button>
          </div>
        </div>
      </div>

      <TrackList songs={songs} showEra={false} emptyTitle="No tracks in this era yet" />

      {data.albums.length ? (
        <section className="section" style={{ marginTop: 34 }}>
          <div className="section-head">
            <h2>Projects</h2>
          </div>
          <div className="card-grid">
            {data.albums.map((album) => (
              <Link key={album.id} to={`/album/${album.slug}`} className="panel tight" style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                <Cover src={album.coverUrl} alt={album.title} size={54} />
                <div>
                  <strong style={{ fontSize: 13 }}>{album.title}</strong>
                  <p style={{ marginTop: 2 }}>{album.kind} · {album.year}</p>
                </div>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {data.related.length ? (
        <section className="section" style={{ marginTop: 34 }}>
          <div className="section-head">
            <h2>Related eras</h2>
          </div>
          <div className="era-grid">
            {data.related.map((r) => (
              <EraCard key={r.slug} era={{ ...r, id: 0, description: '', coverSource: '', coverAttribution: null, versionCount: 0, totalSeconds: 0 } as Era} />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

export function AlbumPage() {
  const { slug } = useParams();
  const [data, setData] = useState<{ album: any; songs: Song[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { play } = usePlayer();

  useEffect(() => {
    api
      .get<{ album: any; songs: Song[] }>(`/api/albums/${slug}`)
      .then(setData)
      .catch((e) => setError(e.message));
  }, [slug]);

  if (error) return <div className="page"><div className="banner-error">{error}</div></div>;
  if (!data) return <div className="page"><SkeletonRows /></div>;

  const totalPlayable = data.songs.filter((s) => s.audio);
  return (
    <div className="page">
      <div className="era-head">
        <Cover src={data.album.coverUrl} alt={data.album.title} accent={data.album.era?.accent} />
        <div>
          <div className="eyebrow">{data.album.kind} · {data.album.year ?? 'undated'}</div>
          <h1>{data.album.title}</h1>
          <p className="era-desc">{data.album.description ?? 'Session archive compiled from the trackers.'}</p>
          <div className="era-stats">
            <span>{data.album.trackCount} tracks</span>
            <span>{fmtDuration(data.album.totalSeconds)}</span>
            {data.album.era ? <Link to={`/era/${data.album.era.slug}`}>{data.album.era.name} →</Link> : null}
          </div>
          <div className="inline" style={{ gap: 8 }}>
            <button className="play-circle" onClick={() => play(totalPlayable, 0)} aria-label="Play album">
              <IconPlay size={18} />
            </button>
            <button className="btn" onClick={() => play([...totalPlayable].sort(() => Math.random() - 0.5), 0)}>Shuffle</button>
          </div>
        </div>
      </div>
      {data.songs.length ? <TrackList songs={data.songs} showEra={false} /> : <Empty title="This project has no tracks yet" />}
    </div>
  );
}
