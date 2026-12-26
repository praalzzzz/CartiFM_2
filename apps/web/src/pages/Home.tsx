import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtDuration, type Era, type Song } from '../lib/api';
import { usePlayer } from '../store/player';
import { useAuth } from '../store/auth';
import { Cover, EraCard, TrackList } from '../components/tracks';
import { Section, SkeletonRows, Empty } from '../components/ui';
import { IconPlay, IconSparkle } from '../components/icons';

type HomeData = {
  hero: { era: Era; songs: Song[]; spotlight: { slug: string; title: string; coverUrl: string; eraName: string } | null } | null;
  announcements: { id: number; title: string; body: string; category: string; pinned: boolean; publishedAt: string; author: string; priority: number }[];
  recent: Song[];
  eras: Era[];
  forYou: { song: Song; reason: string }[];
  picks: { song: Song; reason: string }[];
  stats: { songs: number; versions: number; eras: number; durationSeconds: number };
};

export default function Home() {
  const [data, setData] = useState<HomeData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { play, playSong } = usePlayer();
  const user = useAuth((s) => s.user);

  useEffect(() => {
    api
      .get<HomeData>('/api/home')
      .then(setData)
      .catch((e) => setError(e.message));
  }, [user?.id]);

  if (error) {
    return (
      <div className="page">
        <div className="banner-error">{error}</div>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="page">
        <div className="skeleton" style={{ height: 300, marginBottom: 26 }} />
        <SkeletonRows count={6} />
      </div>
    );
  }

  const hero = data.hero;
  const heroAccent = hero?.era.accent ?? '#ff2d2d';

  return (
    <div className="page">
      {hero ? (
        <section className="hero" style={{ ['--hero-accent' as any]: `${heroAccent}38` }}>
          <div className="hero-content">
            <div className="eyebrow">Featured era</div>
            <h1>{hero.era.name}</h1>
            <div className="hero-meta">
              <span>{hero.era.year}</span>
              <span>{hero.era.trackCount} tracks</span>
              <span>{fmtDuration(hero.era.totalSeconds)}</span>
              <span>{data.stats.versions} archived versions</span>
            </div>
            <p>{hero.era.description}</p>
            <div className="hero-actions">
              <button className="btn btn-primary" onClick={() => play(hero.songs, 0)}>
                <IconPlay size={14} /> Play era
              </button>
              <button className="btn" onClick={() => play([...hero.songs].sort(() => Math.random() - 0.5), 0)}>
                Shuffle
              </button>
              <Link className="btn btn-ghost" to={`/era/${hero.era.slug}`}>
                Open era →
              </Link>
            </div>
          </div>
          <div className="hero-art">
            <Cover src={hero.era.coverUrl} alt={hero.era.name} accent={heroAccent} />
            {hero.songs.slice(0, 2).map((song) => (
              <Cover key={song.id} src={song.era?.coverUrl} alt="" accent={song.era?.accent} />
            ))}
          </div>
        </section>
      ) : null}

      {data.announcements.length ? (
        <Section title="Announcements" action={<Link to="/announcements">All →</Link>}>
          <div className="stack" style={{ gap: 10 }}>
            {data.announcements.slice(0, 3).map((a) => (
              <article key={a.id} className={`announcement ${a.pinned ? 'pinned' : ''}`}>
                <div className="announcement-body">
                  <div className="inline" style={{ gap: 8, marginBottom: 6 }}>
                    {a.pinned ? <span className="tag accent">Pinned</span> : null}
                    <span className="tag">{a.category}</span>
                  </div>
                  <h3>{a.title}</h3>
                  <p>{a.body}</p>
                  <div className="announcement-meta">
                    <span>{a.author ?? 'CartiFM'}</span>
                    <span>{new Date(a.publishedAt.replace(' ', 'T') + 'Z').toLocaleDateString()}</span>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </Section>
      ) : null}

      <Section title={user ? `Made for ${user.displayName}` : 'Start here'} action={<span className="small muted">derived from real listening data</span>}>
        {data.forYou.length ? (
          <div className="card-grid">
            {data.forYou.slice(0, 8).map(({ song, reason }) => (
              <button
                key={song.id}
                className="panel tight"
                style={{ display: 'flex', gap: 12, alignItems: 'center', textAlign: 'left', cursor: 'pointer' }}
                onClick={() => playSong(song)}
              >
                <Cover src={song.era?.coverUrl} alt="" size={52} accent={song.era?.accent} />
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: 'block', fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{song.title}</span>
                  <span style={{ display: 'block', fontSize: 11.5, color: 'var(--muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{reason}</span>
                </span>
              </button>
            ))}
          </div>
        ) : (
          <Empty title="No listening data yet">Like a few songs or play an era and the recommendation engine will start personalising this rail.</Empty>
        )}
      </Section>

      <Section title="Eras" action={<Link to="/eras">All eras →</Link>}>
        <div className="era-grid">
          {data.eras.slice(0, 8).map((era) => (
            <EraCard key={era.slug} era={era} />
          ))}
        </div>
      </Section>

      <Section
        title="Recently added to the archive"
        action={
          <span className="small muted">
            {data.stats.songs} songs · {data.stats.versions} versions · {fmtDuration(data.stats.durationSeconds)}
          </span>
        }
      >
        <TrackList songs={data.recent.slice(0, 10)} queueAllLabel="Play recent" />
      </Section>

      {data.picks.length ? (
        <Section title="Hidden gems" action={<span className="small muted">low-play, high-quality sources</span>}>
          <div className="card-grid">
            {data.picks.slice(0, 6).map(({ song, reason }) => (
              <button key={song.id} className="panel tight" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => playSong(song)}>
                <div className="inline" style={{ gap: 10, marginBottom: 8 }}>
                  <IconSparkle size={14} />
                  <span className="tag">{song.era?.name}</span>
                </div>
                <strong style={{ fontSize: 13.5 }}>{song.title}</strong>
                <p style={{ marginTop: 4 }}>{reason}</p>
              </button>
            ))}
          </div>
        </Section>
      ) : null}
    </div>
  );
}
