import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { api, type Era, type Song } from './lib/api';
import { useNativeBridge } from './lib/desktop';
import { useAuth } from './store/auth';
import { usePlayer } from './store/player';
import Home from './pages/Home';
import { EraPage, AlbumPage } from './pages/EraPage';
import { BrowsePage, LibraryPage, PlaylistPage, AnnouncementsPage } from './pages/Library';
import { SearchPage } from './pages/Search';
import WrappedPage from './pages/Wrapped';
import MixStudio from './pages/MixStudio';
import JamPage from './pages/Jam';
import DownloadsPage from './pages/Downloads';
import ProfilePage from './pages/Profile';
import AccountPage from './pages/Account';
import AdminPage from './pages/Admin';
import { LoginPage, RegisterPage, OwnerClaimPage } from './pages/Auth';
import { PlayerBar, FullPlayer, QueueDrawer, EqDrawer } from './components/player';
import { EraCard, Cover } from './components/tracks';
import { ServerGate } from './components/ServerGate';
import { Empty } from './components/ui';
import {
  CartiLogo,
  IconAdmin,
  IconBell,
  IconEras,
  IconHome,
  IconJam,
  IconLibrary,
  IconMix,
  IconSearch,
  IconSettings,
  IconSparkle,
  IconUser,
  IconWrapped,
  IconDownload,
} from './components/icons';

function ErasPage() {
  const [eras, setEras] = useState<Era[]>([]);
  useEffect(() => {
    api.get<{ eras: Era[] }>('/api/eras').then((d) => setEras(d.eras.filter((e) => e.trackCount > 0)));
  }, []);
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">Eras</div>
          <h1 className="page-title">The eras</h1>
          <p className="page-sub">From JCee bedroom recordings to Baby Boi. Every chapter of the archive.</p>
        </div>
      </div>
      {eras.length ? (
        <div className="era-grid">
          {eras.map((era) => <EraCard key={era.slug} era={era} />)}
        </div>
      ) : (
        <Empty title="Eras are loading" />
      )}
    </div>
  );
}

function AiDjPage() {
  const [context, setContext] = useState('mix');
  const [items, setItems] = useState<{ song: Song; reason: string }[]>([]);
  const [loading, setLoading] = useState(false);
  const { play } = usePlayer();
  const user = useAuth((s) => s.user);

  const load = (ctx: string) => {
    setContext(ctx);
    setLoading(true);
    api
      .get<{ recommendations: { song: Song; reason: string }[] }>(`/api/recommendations?context=${ctx}&limit=24`)
      .then((d) => setItems(d.recommendations))
      .finally(() => setLoading(false));
  };

  useEffect(() => load('mix'), []);

  const contexts = [
    { id: 'mix', label: 'For you' },
    { id: 'underrated', label: 'Underrated' },
    { id: 'hidden-gems', label: 'Hidden gems' },
    { id: 'aggressive', label: 'Aggressive Carti' },
    { id: 'essentials', label: 'Essentials' },
    { id: 'discover', label: 'Discover' },
    { id: 'surprise', label: 'Surprise me' },
  ];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">AI DJ</div>
          <h1 className="page-title">Recommendations that learn</h1>
          <p className="page-sub">
            {user ? 'Scored from your likes, skips, replays and era affinity.' : 'Sign in for personalised scoring — currently showing the community picks.'}
          </p>
        </div>
        <button className="btn btn-primary" onClick={() => items.length && play(items.map((i) => i.song), 0)} disabled={!items.length}>
          <IconSparkle size={14} /> Play this set
        </button>
      </div>

      <div className="toolbar">
        {contexts.map((ctx) => (
          <button key={ctx.id} className={`preset-chip ${context === ctx.id ? 'active' : ''}`} onClick={() => load(ctx.id)}>
            {ctx.label}
          </button>
        ))}
      </div>

      {loading ? <div className="skeleton" style={{ height: 180 }} /> : null}

      <div className="card-grid">
        {items.map(({ song, reason }) => (
          <button
            key={song.id}
            className="panel tight"
            style={{ textAlign: 'left', display: 'flex', gap: 12, alignItems: 'center', cursor: 'pointer' }}
            onClick={() => play([song], 0)}
          >
            <Cover src={song.era?.coverUrl} alt="" size={54} accent={song.era?.accent} />
            <span style={{ minWidth: 0 }}>
              <strong style={{ display: 'block', fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{song.title}</strong>
              <span className="small muted" style={{ display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{reason}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

function NotFound() {
  return (
    <div className="page">
      <Empty title="404 — lost in the archive">
        <Link to="/">Back to the home page</Link>
      </Empty>
    </div>
  );
}

function Sidebar() {
  const user = useAuth((s) => s.user);
  const canManage = user?.permissions.includes('*') || user?.permissions.includes('catalog.manage') || user?.permissions.includes('announcement.manage');
  return (
    <nav className="sidebar">
      <Link to="/" className="brand">
        <CartiLogo size={32} />
        <span className="brand-text">
          <strong>CartiFM</strong>
          <span>Archive player</span>
        </span>
      </Link>

      <div className="nav-group">
        <NavLink to="/" end className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
          <IconHome size={17} /> Home
        </NavLink>
        <NavLink to="/eras" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
          <IconEras size={17} /> Eras
        </NavLink>
        <NavLink to="/browse" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
          <IconLibrary size={17} /> Browse
        </NavLink>
        <NavLink to="/search" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
          <IconSearch size={17} /> Search
        </NavLink>
      </div>

      <div className="nav-group">
        <span className="nav-label">Play</span>
        <NavLink to="/library" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
          <IconLibrary size={17} /> Library
        </NavLink>
        <NavLink to="/ai-dj" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
          <IconSparkle size={17} /> AI DJ
        </NavLink>
        <NavLink to="/mix" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
          <IconMix size={17} /> Mix Studio
        </NavLink>
        <NavLink to="/jam" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
          <IconJam size={17} /> Jam
        </NavLink>
        <NavLink to="/wrapped" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
          <IconWrapped size={17} /> Wrapped
        </NavLink>
        <NavLink to="/downloads" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
          <IconDownload size={17} /> Downloads
        </NavLink>
      </div>

      <div className="nav-group">
        <span className="nav-label">More</span>
        <NavLink to="/announcements" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
          <IconBell size={17} /> Announcements
        </NavLink>
        {canManage ? (
          <NavLink to="/admin" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
            <IconAdmin size={17} /> Console
          </NavLink>
        ) : null}
        <NavLink to="/settings" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
          <IconSettings size={17} /> Settings
        </NavLink>
      </div>

      <div className="sidebar-footer">
        {user ? (
          <NavLink to={`/u/${user.username}`} className="nav-item">
            <IconUser size={17} /> {user.displayName}
            {user.role !== 'member' ? <span className="tag" style={{ marginLeft: 'auto' }}>{user.role}</span> : null}
          </NavLink>
        ) : (
          <div className="sidebar-card">
            <strong>Listen for free</strong>
            Create an account to like songs, build playlists and get a Wrapped.
            <div className="inline" style={{ gap: 6, marginTop: 10 }}>
              <Link className="btn btn-sm btn-primary" to="/register">Sign up</Link>
              <Link className="btn btn-sm" to="/login">Sign in</Link>
            </div>
          </div>
        )}
      </div>
    </nav>
  );
}

function TopBar() {
  const navigate = useNavigate();
  const location = useLocation();
  const [q, setQ] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName ?? '');
      if (event.key === '/' && !typing) {
        event.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  useEffect(() => setQ(new URLSearchParams(location.search).get('q') ?? ''), [location.pathname]);

  return (
    <div className="topbar">
      <form
        className="search-input"
        onSubmit={(e) => {
          e.preventDefault();
          if (q.trim()) navigate(`/search?q=${encodeURIComponent(q.trim())}`);
        }}
      >
        <IconSearch size={16} style={{ color: 'var(--muted)' }} />
        <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the archive — press / to focus" aria-label="Search" />
      </form>
      <div className="topbar-actions">
        <Link className="btn btn-sm btn-ghost" to="/ai-dj">Surprise me</Link>
      </div>
    </div>
  );
}

function MobileNav() {
  const links = [
    { to: '/', label: 'Home', icon: <IconHome size={16} />, end: true },
    { to: '/eras', label: 'Eras', icon: <IconEras size={16} /> },
    { to: '/search', label: 'Search', icon: <IconSearch size={16} /> },
    { to: '/library', label: 'Library', icon: <IconLibrary size={16} /> },
    { to: '/settings', label: 'You', icon: <IconUser size={16} /> },
  ];
  return (
    <nav className="mobile-nav">
      {links.map((link) => (
        <NavLink key={link.to} to={link.to} end={(link as any).end} className={({ isActive }) => (isActive ? 'active' : '')}>
          {link.icon}
          {link.label}
        </NavLink>
      ))}
    </nav>
  );
}

function useHotkeys() {
  const player = usePlayer();
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName ?? '') || target?.isContentEditable) return;
      switch (event.key) {
        case ' ':
          event.preventDefault();
          player.toggle();
          break;
        case 'ArrowRight':
          if (event.shiftKey) player.next();
          else player.seek(Math.min(player.duration || 0, player.position + 5));
          break;
        case 'ArrowLeft':
          if (event.shiftKey) player.prev();
          else player.seek(Math.max(0, player.position - 5));
          break;
        case 'n':
          player.next();
          break;
        case 'p':
          player.prev();
          break;
        case 'm':
          player.setSetting('muted', !player.settings.muted);
          break;
        case 's':
          player.toggleShuffle();
          break;
        case 'r':
          player.cycleRepeat();
          break;
        case 'f':
          player.setFullOpen(!player.fullOpen);
          break;
        case 'Escape':
          if (player.fullOpen) player.setFullOpen(false);
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [player.position, player.duration, player.fullOpen, player.settings.muted]);
}

export default function App() {
  const location = useLocation();
  const initAuth = useAuth((s) => s.init);
  const user = useAuth((s) => s.user);
  const { init, setLiked, fullOpen, queueOpen, setQueueOpen, eqOpen, setEqOpen, song } = usePlayer();
  useHotkeys();
  useNativeBridge();

  useEffect(() => {
    initAuth();
    init();
    document.getElementById('boot')?.remove();
  }, []);

  useEffect(() => {
    if (!user) return;
    api.get<{ songs: Song[] }>('/api/likes').then((d) => setLiked(d.songs.map((s) => s.id))).catch(() => {});
  }, [user?.id]);

  const isAuthRoute = ['/login', '/register', '/owner'].includes(location.pathname);

  if (isAuthRoute) {
    return (
      <ServerGate>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/owner" element={<OwnerClaimPage />} />
        </Routes>
      </ServerGate>
    );
  }

  return (
    <ServerGate>
      <div className="app">
        <Sidebar />
        <main className="main">
          <TopBar />
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/eras" element={<ErasPage />} />
            <Route path="/era/:slug" element={<EraPage />} />
            <Route path="/album/:slug" element={<AlbumPage />} />
            <Route path="/browse" element={<BrowsePage />} />
            <Route path="/search" element={<SearchPage />} />
            <Route path="/library" element={<LibraryPage />} />
            <Route path="/playlist/:id" element={<PlaylistPage />} />
            <Route path="/ai-dj" element={<AiDjPage />} />
            <Route path="/mix" element={<MixStudio />} />
            <Route path="/jam" element={<JamPage />} />
            <Route path="/jam/:code" element={<JamPage />} />
            <Route path="/wrapped" element={<WrappedPage />} />
            <Route path="/downloads" element={<DownloadsPage />} />
            <Route path="/announcements" element={<AnnouncementsPage />} />
            <Route path="/u/:username" element={<ProfilePage />} />
            <Route path="/settings" element={<AccountPage />} />
            <Route path="/admin" element={<AdminPage />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </main>
        <MobileNav />
      </div>
      <PlayerBar />
      {fullOpen && song ? <FullPlayer /> : null}
      {queueOpen ? <QueueDrawer /> : null}
      {eqOpen ? <EqDrawer /> : null}
    </ServerGate>
  );
}
