import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, fmtDuration, type Song } from '../lib/api';
import { useAuth } from '../store/auth';
import { Cover } from '../components/tracks';
import { Empty } from '../components/ui';

type ProfileData = {
  user: { id: number; username: string; displayName: string; avatarUrl: string | null; bio: string | null; role: string; badges: string[]; createdAt: string };
  stats: { plays: number; msPlayed: number };
  favorites: { id: number; title: string; era_slug: string }[];
  playlists: { id: number; name: string; cover_url: string | null }[];
  topEras: { slug: string; name: string; plays: number }[];
};

export default function ProfilePage() {
  const { username } = useParams();
  const me = useAuth((s) => s.user);
  const [data, setData] = useState<ProfileData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<ProfileData>(`/api/auth/users/${username}`)
      .then(setData)
      .catch((e) => setError(e.message));
  }, [username]);

  if (error) return <div className="page"><div className="banner-error">{error}</div></div>;
  if (!data) return <div className="page"><div className="skeleton" style={{ height: 220 }} /></div>;

  const isMe = me?.id === data.user.id;

  return (
    <div className="page">
      <div className="era-head">
        <div className="cover" style={{ width: 180, height: 180, display: 'grid', placeItems: 'center', fontSize: 54, fontWeight: 800 }}>
          {data.user.avatarUrl ? <img src={data.user.avatarUrl} alt="" /> : data.user.displayName.slice(0, 1).toUpperCase()}
        </div>
        <div>
          <div className="eyebrow">Profile</div>
          <h1>{data.user.displayName}</h1>
          <div className="era-stats">
            <span>@{data.user.username}</span>
            <span className={`tag ${data.user.role === 'owner' ? 'accent' : ''}`}>{data.user.role}</span>
            <span>{fmtDuration(data.stats.msPlayed / 1000)} listened</span>
            <span>{data.stats.plays} plays</span>
            <span>joined {new Date(String(data.user.createdAt).replace(' ', 'T') + 'Z').toLocaleDateString()}</span>
          </div>
          <p className="era-desc">{data.user.bio ?? 'No bio yet.'}</p>
          {isMe ? (
            <div className="inline" style={{ gap: 8 }}>
              <Link className="btn btn-sm" to="/library">My library</Link>
              <Link className="btn btn-sm btn-ghost" to="/wrapped">My Wrapped</Link>
            </div>
          ) : null}
        </div>
      </div>

      <div className="split-2">
        <div className="panel">
          <h3>Top eras</h3>
          {data.topEras.length ? (
            <div className="stack" style={{ gap: 6, marginTop: 8 }}>
              {data.topEras.map((era) => (
                <Link key={era.slug} to={`/era/${era.slug}`} className="inline" style={{ justifyContent: 'space-between' }}>
                  <span className="small">{era.name}</span>
                  <span className="mono small muted">{era.plays} plays</span>
                </Link>
              ))}
            </div>
          ) : (
            <p>No listening history yet.</p>
          )}
        </div>
        <div className="panel">
          <h3>Favourites</h3>
          {data.favorites.length ? (
            <div className="stack" style={{ gap: 6, marginTop: 8 }}>
              {data.favorites.map((song) => (
                <Link key={song.id} to={`/era/${song.era_slug}`} className="small">
                  {song.title}
                </Link>
              ))}
            </div>
          ) : (
            <p>No liked songs yet.</p>
          )}
        </div>
      </div>

      <section className="section" style={{ marginTop: 28 }}>
        <div className="section-head"><h2>Public playlists</h2></div>
        {data.playlists.length ? (
          <div className="card-grid">
            {data.playlists.map((playlist) => (
              <Link key={playlist.id} to={`/playlist/${playlist.id}`} className="panel tight" style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                <Cover src={playlist.cover_url} alt={playlist.name} size={48} />
                <strong style={{ fontSize: 13 }}>{playlist.name}</strong>
              </Link>
            ))}
          </div>
        ) : (
          <Empty title="No public playlists">{isMe ? 'Make a playlist public to show it here.' : 'This user has not shared any playlists.'}</Empty>
        )}
      </section>
    </div>
  );
}
