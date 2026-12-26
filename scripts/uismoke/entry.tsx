import { createRoot } from 'react-dom/client';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import Home from '../../apps/web/src/pages/Home';
import { EraPage, AlbumPage } from '../../apps/web/src/pages/EraPage';
import { BrowsePage, LibraryPage, PlaylistPage, AnnouncementsPage } from '../../apps/web/src/pages/Library';
import { SearchPage } from '../../apps/web/src/pages/Search';
import WrappedPage from '../../apps/web/src/pages/Wrapped';
import MixStudio from '../../apps/web/src/pages/MixStudio';
import JamPage from '../../apps/web/src/pages/Jam';
import ProfilePage from '../../apps/web/src/pages/Profile';
import AccountPage from '../../apps/web/src/pages/Account';
import AdminPage from '../../apps/web/src/pages/Admin';
import { LoginPage, RegisterPage, OwnerClaimPage } from '../../apps/web/src/pages/Auth';
import DownloadsPage from '../../apps/web/src/pages/Downloads';
import { PlayerBar, FullPlayer } from '../../apps/web/src/components/player';
import { ToastProvider } from '../../apps/web/src/components/ui';
import { useAuth } from '../../apps/web/src/store/auth';
import { usePlayer } from '../../apps/web/src/store/player';

export { useAuth, usePlayer };

export function mount(path: string, element: React.ReactElement) {
  const container = document.getElementById('root')!;
  const root = createRoot(container);
  root.render(
    <MemoryRouter initialEntries={[path]}>
      <ToastProvider>{element}</ToastProvider>
    </MemoryRouter>,
  );
  return root;
}

export function mountRoutes(path: string) {
  const container = document.getElementById('root')!;
  const root = createRoot(container);
  root.render(
    <MemoryRouter initialEntries={[path]}>
      <ToastProvider>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/eras" element={<BrowsePage />} />
          <Route path="/era/:slug" element={<EraPage />} />
          <Route path="/album/:slug" element={<AlbumPage />} />
          <Route path="/browse" element={<BrowsePage />} />
          <Route path="/search" element={<SearchPage />} />
          <Route path="/library" element={<LibraryPage />} />
          <Route path="/playlist/:id" element={<PlaylistPage />} />
          <Route path="/wrapped" element={<WrappedPage />} />
          <Route path="/mix" element={<MixStudio />} />
          <Route path="/jam" element={<JamPage />} />
          <Route path="/u/:username" element={<ProfilePage />} />
          <Route path="/settings" element={<AccountPage />} />
          <Route path="/admin" element={<AdminPage />} />
          <Route path="/announcements" element={<AnnouncementsPage />} />
          <Route path="/downloads" element={<DownloadsPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/owner" element={<OwnerClaimPage />} />
        </Routes>
      </ToastProvider>
    </MemoryRouter>,
  );
  return root;
}

export function mountPlayer() {
  const container = document.getElementById('root')!;
  const root = createRoot(container);
  root.render(
    <MemoryRouter>
      <ToastProvider>
        <PlayerBar />
      </ToastProvider>
    </MemoryRouter>,
  );
  return root;
}

export { FullPlayer };

export function mountFullPlayer() {
  const container = document.getElementById('root')!;
  const root = createRoot(container);
  root.render(
    <MemoryRouter>
      <ToastProvider>
        <FullPlayer />
      </ToastProvider>
    </MemoryRouter>,
  );
  return root;
}
