import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { io, type Socket } from 'socket.io-client';
import { api, fmtTime, type Song } from '../lib/api';
import { useAuth } from '../store/auth';
import { usePlayer } from '../store/player';
import { Cover } from '../components/tracks';
import { Empty, useToast } from '../components/ui';
import { IconPlay, IconPause, IconNext, IconPlus, IconJam } from '../components/icons';

type JamState = {
  id: string;
  code: string;
  name: string;
  status: string;
  hostUserId: number;
  hostName: string;
  hostOnly: boolean;
  isPlaying: boolean;
  positionMs: number;
  serverTime: number;
  currentSong: Song | null;
  queue: { id: number; songId: number; votes: number; addedBy: string; song: Song | null }[];
  participants: { userId: number; role: string; username: string; displayName: string; avatarUrl: string | null }[];
};

export default function JamPage() {
  const { code } = useParams();
  const user = useAuth((s) => s.user);
  const toast = useToast();
  const navigate = useNavigate();
  const socketRef = useRef<Socket | null>(null);
  const [connected, setConnected] = useState(false);
  const [state, setState] = useState<JamState | null>(null);
  const [joinCode, setJoinCode] = useState(code ?? '');
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<Song[]>([]);
  const [error, setError] = useState<string | null>(null);
  const player = usePlayer();
  const lastSongRef = useRef<number | null>(null);

  useEffect(() => {
    const socket = io('/jam', { transports: ['websocket', 'polling'], withCredentials: true });
    socketRef.current = socket;
    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => setConnected(false));
    socket.on('connect_error', (err) =>
      setError(
        `Realtime link unavailable (${err.message}). Jam rooms need the long-lived API server; the serverless demo build cannot keep WebSocket rooms open — see docs/DEPLOY.md.`,
      ),
    );
    socket.on('jam:state', (next: JamState) => setState(next));
    return () => {
      socket.disconnect();
    };
  }, []);

  // Sync local playback with the jam state (with network-latency compensation).
  useEffect(() => {
    if (!state) return;
    const song = state.currentSong;
    if (!song) return;
    const target = state.isPlaying ? state.positionMs / 1000 + (Date.now() - state.serverTime) / 1000 : state.positionMs / 1000;
    if (lastSongRef.current !== song.id) {
      lastSongRef.current = song.id;
      player.play([song], 0);
      window.setTimeout(() => player.seek(target), 500);
      return;
    }
    if (Math.abs(player.position - target) > 2.5) player.seek(target);
    if (state.isPlaying && !player.isPlaying) player.toggle();
    if (!state.isPlaying && player.isPlaying) player.toggle();
  }, [state?.currentSong?.id, state?.isPlaying, state?.serverTime]);

  useEffect(() => {
    if (code && user && connected && socketRef.current) {
      socketRef.current.emit('jam:join', { code }, (res: any) => {
        if (res?.error) setError(res.error);
        else setState(res.state);
      });
    }
  }, [code, user?.id, connected]);

  useEffect(() => {
    if (search.trim().length < 2) return setResults([]);
    const timer = window.setTimeout(() => {
      api
        .get<{ songs: { items: Song[] } }>(`/api/search?q=${encodeURIComponent(search)}`)
        .then((d) => setResults(d.songs.items))
        .catch(() => setResults([]));
    }, 180);
    return () => window.clearTimeout(timer);
  }, [search]);

  const isHost = useMemo(() => state && user && state.hostUserId === user.id, [state?.hostUserId, user?.id]);

  if (!user) {
    return (
      <div className="page">
        <div className="page-head"><div><div className="eyebrow">Jam</div><h1 className="page-title">Listen together</h1></div></div>
        <Empty title="Sign in to start or join a Jam">
          Jam uses your account so the queue, votes and host controls are tied to real users. <Link to="/login">Sign in</Link>.
        </Empty>
      </div>
    );
  }

  const create = async () => {
    const data = await api.post<{ session: JamState }>('/api/jam', { name: `${user.displayName}'s Jam` });
    navigate(`/jam/${data.session.code}`);
  };

  const join = async () => {
    const target = joinCode.trim().toUpperCase();
    if (!target) return;
    navigate(`/jam/${target}`);
  };

  const control = (action: string, extra: Record<string, unknown> = {}) => {
    socketRef.current?.emit('jam:control', { action, ...extra }, (res: any) => {
      if (res?.error) toast(res.error, 'error');
    });
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">Jam</div>
          <h1 className="page-title">{state?.name ?? 'Listen together'}</h1>
          <p className="page-sub">
            {state ? `Code ${state.code} · host ${state.hostName} · ${state.participants.length} listening` : 'Synchronised group listening over websockets.'}
          </p>
        </div>
        <div className="inline" style={{ gap: 8 }}>
          {state ? (
            <button className="btn btn-sm" onClick={() => navigator.clipboard?.writeText(window.location.href).then(() => toast('Invite link copied', 'ok'))}>
              Copy invite link
            </button>
          ) : (
            <button className="btn btn-primary" onClick={create}>
              <IconJam size={14} /> Create Jam
            </button>
          )}
        </div>
      </div>

      {error ? <div className="banner-error">{error}</div> : null}

      {!state ? (
        <div className="split-2">
          <div className="panel">
            <h3>Join with a code</h3>
            <p style={{ marginBottom: 12 }}>Six characters, shared by the host.</p>
            <div className="inline" style={{ gap: 8 }}>
              <input className="input" value={joinCode} onChange={(e) => setJoinCode(e.target.value.toUpperCase())} placeholder="ABC123" maxLength={6} />
              <button className="btn btn-primary" onClick={join}>Join</button>
            </div>
          </div>
          <div className="panel">
            <h3>How Jam works</h3>
            <p>
              The host controls playback; everyone can add to the shared queue and vote tracks up. Playback position is broadcast on every change and
              corrected locally, so all participants hear the same moment.
            </p>
          </div>
        </div>
      ) : (
        <div className="split-2">
          <div className="panel">
            <div className="inline" style={{ gap: 14, marginBottom: 14 }}>
              <Cover src={state.currentSong?.era?.coverUrl} alt="" size={92} />
              <div style={{ minWidth: 0 }}>
                <div className="eyebrow" style={{ marginBottom: 4 }}>Now playing</div>
                <strong style={{ fontSize: 17, display: 'block', letterSpacing: '-0.02em' }}>{state.currentSong?.title ?? 'Nothing yet'}</strong>
                <span className="small muted">{state.currentSong?.era?.name ?? 'Add a track to the queue'}</span>
              </div>
            </div>
            <div className="inline" style={{ gap: 6 }}>
              <button className="btn btn-sm" disabled={!isHost} onClick={() => control(state.isPlaying ? 'pause' : 'play')}>
                {state.isPlaying ? <IconPause size={13} /> : <IconPlay size={13} />} {isHost ? (state.isPlaying ? 'Pause' : 'Play') : 'Host only'}
              </button>
              <button className="btn btn-sm" disabled={!isHost} onClick={() => control('next')}>
                <IconNext size={13} /> Skip
              </button>
              <button className="btn btn-sm" disabled={!isHost} onClick={() => control('seek', { positionMs: 0 })}>
                Restart
              </button>
              <span className="small muted mono">{fmtTime(state.positionMs / 1000)}</span>
            </div>

            <div className="divider" />
            <h3 style={{ fontSize: 12, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--muted)' }}>Participants</h3>
            <div className="stack" style={{ gap: 6, marginTop: 8 }}>
              {state.participants.map((p) => (
                <div key={p.userId} className="inline" style={{ justifyContent: 'space-between' }}>
                  <span className="inline" style={{ gap: 8 }}>
                    <span style={{ width: 26, height: 26, borderRadius: '50%', background: 'var(--elevated)', display: 'grid', placeItems: 'center', fontSize: 11 }}>
                      {p.displayName.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="small">{p.displayName}</span>
                    {p.role === 'host' ? <span className="tag accent">host</span> : null}
                  </span>
                  {isHost && p.role !== 'host' ? (
                    <button className="btn btn-sm btn-ghost" onClick={() => socketRef.current?.emit('jam:host', { userId: p.userId })}>
                      Make host
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          </div>

          <div className="panel">
            <h3 style={{ marginBottom: 10 }}>Shared queue</h3>
            <div className="stack" style={{ gap: 4, marginBottom: 14 }}>
              {state.queue.map((item) => (
                <div key={item.id} className="inline" style={{ justifyContent: 'space-between', padding: '5px 0', borderBottom: '1px solid rgba(255,255,255,.04)' }}>
                  <span style={{ minWidth: 0 }}>
                    <span className="small" style={{ display: 'block' }}>{item.song?.title ?? 'Unknown'}</span>
                    <span className="small muted">added by {item.addedBy ?? 'someone'}</span>
                  </span>
                  <span className="inline" style={{ gap: 4 }}>
                    <button className="btn btn-sm btn-ghost" onClick={() => socketRef.current?.emit('jam:queue:vote', { itemId: item.id, delta: 1 })}>▲</button>
                    <span className="mono small">{item.votes}</span>
                    <button className="btn btn-sm btn-ghost" onClick={() => socketRef.current?.emit('jam:queue:vote', { itemId: item.id, delta: -1 })}>▼</button>
                    {isHost ? (
                      <button className="btn btn-sm btn-ghost" onClick={() => socketRef.current?.emit('jam:queue:remove', { itemId: item.id })}>✕</button>
                    ) : null}
                  </span>
                </div>
              ))}
              {!state.queue.length ? <p className="small muted">Queue is empty — search below to add the first track.</p> : null}
            </div>
            <input className="input" placeholder="Search songs to add…" value={search} onChange={(e) => setSearch(e.target.value)} />
            <div className="stack" style={{ gap: 2, marginTop: 8 }}>
              {results.slice(0, 8).map((song) => (
                <div key={song.id} className="inline" style={{ justifyContent: 'space-between' }}>
                  <span className="small truncate" style={{ maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{song.title}</span>
                  <button
                    className="btn-icon"
                    onClick={() => {
                      socketRef.current?.emit('jam:queue:add', { songId: song.id }, (res: any) => res?.error && toast(res.error, 'error'));
                      setSearch('');
                    }}
                    aria-label="Add to queue"
                  >
                    <IconPlus size={14} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
