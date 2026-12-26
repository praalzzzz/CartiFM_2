import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, fmtDuration, type Era, type Song } from '../lib/api';
import { useAuth } from '../store/auth';
import { usePlayer } from '../store/player';
import { Cover, EraCard, TrackList } from '../components/tracks';
import { Empty, Modal, Tabs, useToast } from '../components/ui';
import { IconPlus, IconDownload } from '../components/icons';

type Playlist = { id: number; name: string; description: string | null; coverUrl: string | null; isPublic: boolean; trackCount: number; updatedAt: string };

export function LibraryPage() {
  const user = useAuth((s) => s.user);
  const [tab, setTab] = useState<'liked' | 'eras' | 'playlists' | 'history'>('liked');
  const [liked, setLiked] = useState<Song[]>([]);
  const [eras, setEras] = useState<Era[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [history, setHistory] = useState<Song[]>([]);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const toast = useToast();
  const navigate = useNavigate();
  const setLikedIds = usePlayer((s) => s.setLiked);

  const load = () => {
    if (!user) return;
    api.get<{ songs: Song[] }>('/api/likes').then((d) => {
      setLiked(d.songs);
      setLikedIds(d.songs.map((s) => s.id));
    });
    api.get<{ playlists: Playlist[] }>('/api/playlists').then((d) => setPlaylists(d.playlists));
    api.get<{ songs: Song[] }>('/api/history?limit=80').then((d) => setHistory(d.songs));
    api.get<{ eras: Era[] }>('/api/eras').then((d) => setEras(d.eras.filter((e) => e.trackCount > 0)));
  };

  useEffect(load, [user?.id]);

  if (!user) {
    return (
      <div className="page">
        <div className="page-head">
          <div>
            <div className="eyebrow">Library</div>
            <h1 className="page-title">Your archive</h1>
          </div>
        </div>
        <Empty title="Sign in to build a library">
          Likes, playlists, saved eras and listening history are stored on your account. <Link to="/login">Sign in</Link> or{' '}
          <Link to="/register">create an account</Link>.
        </Empty>
      </div>
    );
  }

  const createPlaylist = async () => {
    if (!name.trim()) return;
    const data = await api.post<{ playlist: Playlist }>('/api/playlists', { name: name.trim() });
    setCreating(false);
    setName('');
    setPlaylists([data.playlist, ...playlists]);
    toast('Playlist created', 'ok');
    navigate(`/playlist/${data.playlist.id}`);
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">Library</div>
          <h1 className="page-title">Your archive</h1>
          <p className="page-sub">
            {liked.length} liked · {playlists.length} playlists · {history.length} recently played
          </p>
        </div>
        <div className="inline" style={{ gap: 8 }}>
          <button className="btn" onClick={() => setCreating(true)}>
            <IconPlus size={14} /> New playlist
          </button>
          <Link className="btn btn-ghost btn-sm" to="/downloads" title="Store music offline / import local files">Downloads</Link>
          <a className="btn btn-ghost btn-sm" href="/api/integrations/spotify/export?likes=1" title="CSV of your liked songs for Soundiiz / TuneMyMusic">
            <IconDownload size={13} /> Export CSV
          </a>
        </div>
      </div>

      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'liked', label: `Liked (${liked.length})` },
          { id: 'playlists', label: `Playlists (${playlists.length})` },
          { id: 'eras', label: 'Saved eras' },
          { id: 'history', label: 'History' },
        ]}
      />

      {tab === 'liked' ? <TrackList songs={liked} emptyTitle="No liked songs yet" /> : null}

      {tab === 'playlists' ? (
        playlists.length ? (
          <div className="card-grid">
            {playlists.map((p) => (
              <Link key={p.id} to={`/playlist/${p.id}`} className="panel tight" style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                <Cover src={p.coverUrl} alt={p.name} size={52} />
                <span>
                  <strong style={{ fontSize: 13 }}>{p.name}</strong>
                  <p style={{ marginTop: 2 }}>
                    {p.trackCount} tracks · {p.isPublic ? 'public' : 'private'}
                  </p>
                </span>
              </Link>
            ))}
          </div>
        ) : (
          <Empty title="No playlists yet">Create a playlist and start dragging the archive into it.</Empty>
        )
      ) : null}

      {tab === 'eras' ? (
        <div className="era-grid">
          {eras.slice(0, 12).map((era) => (
            <EraCard key={era.slug} era={era} />
          ))}
        </div>
      ) : null}

      {tab === 'history' ? <TrackList songs={history} emptyTitle="Nothing played yet" /> : null}

      {creating ? (
        <Modal title="New playlist" subtitle="Give it a name — you can rename it later." onClose={() => setCreating(false)} footer={<button className="btn btn-primary" onClick={createPlaylist}>Create</button>}>
          <div className="field">
            <label>Name</label>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Late night WLR V1" autoFocus />
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

export function PlaylistPage() {
  const { id } = useParams();
  const [data, setData] = useState<{ playlist: any; songs: Song[] } | null>(null);
  const user = useAuth((s) => s.user);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const { play } = usePlayer();

  const load = () => api.get<{ playlist: any; songs: Song[] }>(`/api/playlists/${id}`).then(setData).catch(() => setData(null));
  useEffect(() => {
    load();
  }, [id]);

  if (!data) return <div className="page"><Empty title="Playlist not available">It may be private or deleted.</Empty></div>;

  const isOwner = user && user.id === data.playlist.userId;

  const remove = async (song: Song) => {
    setBusy(true);
    await api.del(`/api/playlists/${id}/items/${song.id}`);
    await load();
    setBusy(false);
  };

  const totalSeconds = data.songs.reduce((acc, s) => acc + (s.lengthSeconds ?? 0), 0);

  return (
    <div className="page">
      <div className="era-head">
        <Cover src={data.playlist.coverUrl ?? data.songs[0]?.era?.coverUrl} alt={data.playlist.name} />
        <div>
          <div className="eyebrow">Playlist · {data.playlist.isPublic ? 'public' : 'private'}</div>
          <h1>{data.playlist.name}</h1>
          <p className="era-desc">{data.playlist.description ?? 'A CartiFM playlist.'}</p>
          <div className="era-stats">
            <span>{data.songs.length} tracks</span>
            <span>{fmtDuration(totalSeconds)}</span>
          </div>
          <div className="inline" style={{ gap: 8 }}>
            <button className="btn btn-primary" onClick={() => play(data.songs.filter((s) => s.audio), 0)} disabled={!data.songs.length}>
              Play
            </button>
            <a className="btn btn-ghost btn-sm" href={`/api/integrations/spotify/export?playlist=${id}`} title="Export this playlist as CSV">
              <IconDownload size={13} /> Export
            </a>
            {isOwner ? (
              <button className="btn btn-danger btn-sm" onClick={async () => { await api.del(`/api/playlists/${id}`); toast('Playlist deleted', 'ok'); history.back(); }}>
                Delete playlist
              </button>
            ) : null}
          </div>
        </div>
      </div>
      <TrackList songs={data.songs} onRemove={isOwner && !busy ? remove : undefined} emptyTitle="This playlist is empty" />
    </div>
  );
}

export function BrowsePage() {
  const [q, setQ] = useState('');
  const [era, setEra] = useState('');
  const [quality, setQuality] = useState('');
  const [sort, setSort] = useState('era');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ items: Song[]; total: number; totalPages: number } | null>(null);
  const [eras, setEras] = useState<Era[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    api.get<{ eras: Era[] }>('/api/eras').then((d) => setEras(d.eras));
  }, []);

  useEffect(() => {
    setLoading(true);
    const params = new URLSearchParams({ page: String(page), perPage: '50', sort });
    if (q) params.set('q', q);
    if (era) params.set('era', era);
    if (quality) params.set('quality', quality);
    api
      .get<any>(`/api/songs?${params}`)
      .then(setData)
      .finally(() => setLoading(false));
  }, [q, era, quality, sort, page]);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">Browse</div>
          <h1 className="page-title">The full archive</h1>
          <p className="page-sub">{data ? `${data.total} primary recordings` : 'Loading…'} · paginated, version-aware</p>
        </div>
      </div>

      <div className="toolbar">
        <input className="input" style={{ minWidth: 220 }} placeholder="Search titles / producers" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <select className="select" value={era} onChange={(e) => { setEra(e.target.value); setPage(1); }}>
          <option value="">All eras</option>
          {eras.map((e) => (
            <option key={e.slug} value={e.slug}>{e.name}</option>
          ))}
        </select>
        <select className="select" value={quality} onChange={(e) => { setQuality(e.target.value); setPage(1); }}>
          <option value="">Any quality</option>
          <option value="Lossless">Lossless</option>
          <option value="CD Quality">CD Quality</option>
          <option value="High Quality">High Quality</option>
        </select>
        <select className="select" value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="era">Era order</option>
          <option value="recent">Recently added</option>
          <option value="title">Title A–Z</option>
          <option value="length">Longest</option>
          <option value="plays">Most played</option>
          <option value="quality">Best quality</option>
        </select>
        {data && data.totalPages > 1 ? (
          <div className="inline" style={{ marginLeft: 'auto', gap: 6 }}>
            <button className="btn btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Prev</button>
            <span className="small muted">{page} / {data.totalPages}</span>
            <button className="btn btn-sm" disabled={page >= data.totalPages} onClick={() => setPage(page + 1)}>Next</button>
          </div>
        ) : null}
      </div>

      {data ? <TrackList songs={data.items} queueAllLabel="Play page" /> : null}
      {loading && !data ? <div className="skeleton" style={{ height: 200 }} /> : null}
    </div>
  );
}

export function AnnouncementsPage() {
  const [items, setItems] = useState<any[]>([]);
  useEffect(() => {
    api.get<{ announcements: any[] }>('/api/announcements?limit=50').then((d) => setItems(d.announcements)).catch(() => setItems([]));
  }, []);
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">Newsroom</div>
          <h1 className="page-title">Announcements</h1>
          <p className="page-sub">Group buys, leaks, drops and site updates.</p>
        </div>
      </div>
      {items.length ? (
        <div className="stack" style={{ gap: 12 }}>
          {items.map((a) => (
            <article key={a.id} className={`announcement ${a.pinned ? 'pinned' : ''}`} style={{ padding: 20 }}>
              {a.imageUrl ? <img src={a.imageUrl} alt="" style={{ width: 160, height: 100, objectFit: 'cover', borderRadius: 8 }} /> : null}
              <div className="announcement-body">
                <div className="inline" style={{ gap: 8, marginBottom: 8 }}>
                  {a.pinned ? <span className="tag accent">Pinned</span> : null}
                  <span className="tag">{a.category}</span>
                </div>
                <h3 style={{ fontSize: 17 }}>{a.title}</h3>
                <p style={{ fontSize: 13.5, lineHeight: 1.6 }}>{a.body}</p>
                <div className="announcement-meta">
                  <span>{a.author ?? 'CartiFM'}</span>
                  <span>{new Date(String(a.publishedAt).replace(' ', 'T') + 'Z').toLocaleString()}</span>
                </div>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <Empty title="No announcements yet">When the owner publishes news it will appear here and on the home page.</Empty>
      )}
    </div>
  );
}
