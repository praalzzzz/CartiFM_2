import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtTime, streamUrl, type Era, type Song } from '../lib/api';
import { usePlayer } from '../store/player';
import { useAuth } from '../store/auth';
import { useToast, Empty } from '../components/ui';
import { Cover } from '../components/tracks';
import { IconDownload, IconPlay, IconTrash, IconUpload, IconCheck } from '../components/icons';
import {
  cacheTrack,
  cachedObjectUrl,
  clearAllCached,
  fmtBytes,
  importLocalFile,
  listCached,
  listLocalFiles,
  localAsSong,
  offlineSupported,
  removeCached,
  removeLocalFile,
  requestPersistence,
  spotifyLocalFilesCsv,
  usageEstimate,
  type CachedTrack,
  type LocalTrack,
} from '../lib/offline';

type Playlist = { id: number; name: string; songCount: number };

export default function DownloadsPage() {
  const [tab, setTab] = useState<'cache' | 'local' | 'export'>('cache');
  const [cached, setCached] = useState<CachedTrack[]>([]);
  const [local, setLocal] = useState<LocalTrack[]>([]);
  const [usage, setUsage] = useState<{ usage: number; quota: number } | null>(null);
  const [eras, setEras] = useState<Era[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [eraSlug, setEraSlug] = useState('');
  const [playlistId, setPlaylistId] = useState('');
  const [progress, setProgress] = useState<{ done: number; total: number; label: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const { play } = usePlayer();
  const user = useAuth((s) => s.user);
  const toast = useToast();

  const refresh = async () => {
    setCached(listCached());
    setLocal(await listLocalFiles());
    setUsage(await usageEstimate());
  };

  useEffect(() => {
    refresh();
    api.get<{ eras: Era[] }>('/api/eras').then((d) => setEras(d.eras.filter((e) => e.trackCount > 0))).catch(() => {});
    if (user) api.get<{ playlists: Playlist[] }>('/api/playlists').then((d) => setPlaylists(d.playlists)).catch(() => {});
  }, [user?.id]);

  const downloadSongs = async (songs: Song[], label: string) => {
    const playable = songs.filter((song) => streamUrl(song));
    if (!playable.length) return toast('Nothing to download in this selection', 'error');
    setBusy(true);
    let ok = 0;
    setProgress({ done: 0, total: playable.length, label });
    for (const song of playable) {
      try {
        await cacheTrack(song, streamUrl(song)!);
        ok += 1;
      } catch {
        /* broken source — the tracker failover already logged it */
      }
      setProgress((current) => (current ? { ...current, done: current.done + 1 } : null));
    }
    setProgress(null);
    setBusy(false);
    await refresh();
    toast(`${ok} of ${playable.length} tracks stored offline`, ok ? 'ok' : 'error');
  };

  const playCached = async (track: CachedTrack) => {
    const url = await cachedObjectUrl(track.songId);
    if (!url) return toast('This track is no longer stored on the device', 'error');
    try {
      const data = await api.get<{ song: Song }>(`/api/songs/${track.songId}`);
      play([{ ...data.song, audio: { url, status: 'cached', host: 'offline copy' } }], 0);
    } catch {
      play(
        [
          {
            id: track.songId,
            slug: track.slug,
            title: track.title,
            altTitles: [],
            versionLabel: 'Offline',
            isPrimary: true,
            era: track.eraSlug ? { slug: track.eraSlug, name: track.era ?? '', accent: '#ff2d2d', coverUrl: track.coverUrl ?? '' } : null,
            album: null,
            producers: [],
            features: [],
            lengthSeconds: track.duration,
            type: null,
            availability: 'Full',
            quality: 'Cached',
            tags: ['offline'],
            lyrics: null,
            syncedLyrics: [],
            notes: null,
            trackNumber: null,
            status: 'active',
            origin: 'cache',
            manualFields: [],
            playCount: 0,
            likeCount: 0,
            bpm: null,
            recordingDate: null,
            importDate: track.cachedAt,
            sourceCount: 1,
            versionCount: 1,
            audio: { url, status: 'cached', host: 'offline copy' },
            groupKey: `cached:${track.songId}`,
          },
        ],
        0,
      );
    }
  };

  const playLocal = async (track: LocalTrack) => {
    const song = await localAsSong(track);
    if (!song) return toast('File missing from device storage', 'error');
    play([song], 0);
  };

  const totalBytes = cached.reduce((sum, track) => sum + track.bytes, 0) + local.reduce((sum, track) => sum + track.size, 0);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">Offline</div>
          <h1 className="page-title">Downloads & local files</h1>
          <p className="page-sub">
            {fmtBytes(totalBytes)} on this device
            {usage?.quota ? ` of ${fmtBytes(usage.quota)} available` : ''} · {cached.length} cached tracks · {local.length} imported files
          </p>
        </div>
        {tab === 'cache' && cached.length ? (
          <button className="btn btn-sm btn-ghost" onClick={async () => { await clearAllCached(); refresh(); toast('Offline cache cleared', 'ok'); }}>
            Clear all cached
          </button>
        ) : null}
      </div>

      <div className="banner-info" style={{ marginBottom: 16 }}>
        <IconCheck size={15} />
        <span>
          Three different things, kept separate: <strong>streaming</strong> (nothing stored), <strong>cached offline copies</strong> (stored on this device, listed here,
          removable) and <strong>your own imported files</strong> (stored locally, never uploaded). Playback of external sources still requires the source host to be
          online unless you cached it.
        </span>
      </div>

      <div className="tabs" role="tablist">
        {(
          [
            ['cache', 'Offline copies'],
            ['local', 'Local files'],
            ['export', 'Export'],
          ] as const
        ).map(([id, label]) => (
          <button key={id} className={`tab ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)} role="tab">
            {label}
          </button>
        ))}
      </div>

      {tab === 'cache' ? (
        <div className="stack" style={{ gap: 16 }}>
          <div className="panel">
            <h3>Store a selection offline</h3>
            <p className="small muted" style={{ marginBottom: 10 }}>
              Copies are written to the browser cache for this device. Storage is limited by the browser quota shown above.
            </p>
            <div className="toolbar">
              <select className="select" value={eraSlug} onChange={(e) => setEraSlug(e.target.value)}>
                <option value="">Choose an era…</option>
                {eras.map((era) => (
                  <option key={era.slug} value={era.slug}>{era.name} · {era.trackCount}</option>
                ))}
              </select>
              <button
                className="btn btn-sm"
                disabled={!eraSlug || busy}
                onClick={async () => {
                  const data = await api.get<{ songs: Song[] }>(`/api/songs?era=${eraSlug}&perPage=200`);
                  await requestPersistence();
                  await downloadSongs(data.songs, `Era · ${eras.find((e) => e.slug === eraSlug)?.name ?? eraSlug}`);
                }}
              >
                <IconDownload size={13} /> Download era
              </button>
              {playlists.length ? (
                <>
                  <select className="select" value={playlistId} onChange={(e) => setPlaylistId(e.target.value)}>
                    <option value="">Choose a playlist…</option>
                    {playlists.map((playlist) => (
                      <option key={playlist.id} value={playlist.id}>{playlist.name}</option>
                    ))}
                  </select>
                  <button
                    className="btn btn-sm"
                    disabled={!playlistId || busy}
                    onClick={async () => {
                      const data = await api.get<{ songs: Song[] }>(`/api/playlists/${playlistId}`);
                      await requestPersistence();
                      await downloadSongs(data.songs, 'Playlist');
                    }}
                  >
                    <IconDownload size={13} /> Download playlist
                  </button>
                </>
              ) : null}
            </div>
            {progress ? (
              <div style={{ marginTop: 12 }}>
                <p className="small muted">{progress.label} — {progress.done} / {progress.total}</p>
                <div className="progress"><span style={{ width: `${(progress.done / progress.total) * 100}%` }} /></div>
              </div>
            ) : null}
          </div>

          {cached.length ? (
            <div className="stack" style={{ gap: 2 }}>
              {cached.map((track) => (
                <div key={track.songId} className="track-row">
                  <span className="idx"><IconDownload size={12} /></span>
                  <div className="track-main">
                    <Cover src={track.coverUrl} alt="" className="track-cover" size={38} />
                    <div className="track-text">
                      <div className="track-title">
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{track.title}</span>
                        {track.authorised ? <span className="tag ok">authorised</span> : <span className="tag muted">cached</span>}
                      </div>
                      <div className="track-sub">{track.era ?? 'Unassigned'} · stored offline</div>
                    </div>
                  </div>
                  <div className="track-cell">{fmtTime(track.duration)}</div>
                  <div className="track-cell">{track.era ?? '—'}</div>
                  <div className="track-cell">{fmtBytes(track.bytes)}</div>
                  <div className="track-cell">{track.cachedAt.slice(0, 10)}</div>
                  <div className="track-actions">
                    <button className="btn-icon" onClick={() => playCached(track)} aria-label="Play offline"><IconPlay size={14} /></button>
                    <button className="btn-icon" onClick={async () => { await removeCached(track.songId); refresh(); }} aria-label="Remove"><IconTrash size={14} /></button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <Empty title="Nothing stored offline yet">
              {offlineSupported() ? 'Download an era or playlist to listen without a connection.' : 'This browser does not expose the Cache API.'}
            </Empty>
          )}
        </div>
      ) : null}

      {tab === 'local' ? (
        <div className="stack" style={{ gap: 16 }}>
          <div className="panel">
            <h3>Import from this device</h3>
            <p className="small muted" style={{ marginBottom: 10 }}>
              Files stay in this browser's IndexedDB — nothing is uploaded. Use them for your own rips, edits or reference tracks.
            </p>
            <input
              ref={fileRef}
              type="file"
              accept="audio/*"
              multiple
              style={{ display: 'none' }}
              onChange={async (event) => {
                const files = Array.from(event.target.files ?? []);
                for (const file of files) await importLocalFile(file);
                event.target.value = '';
                await refresh();
                toast(`${files.length} file${files.length === 1 ? '' : 's'} imported`, 'ok');
              }}
            />
            <button className="btn btn-sm" onClick={() => fileRef.current?.click()}><IconUpload size={13} /> Choose audio files</button>
          </div>

          {local.length ? (
            <div className="stack" style={{ gap: 2 }}>
              {local.map((track) => (
                <div key={track.id} className="track-row">
                  <span className="idx"><IconUpload size={12} /></span>
                  <div className="track-main">
                    <div className="cover track-cover" aria-hidden><div className="cover-fallback" /></div>
                    <div className="track-text">
                      <div className="track-title">
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{track.title}</span>
                        <span className="tag muted">local file</span>
                      </div>
                      <div className="track-sub">{track.name}</div>
                    </div>
                  </div>
                  <div className="track-cell">{track.type || 'audio'}</div>
                  <div className="track-cell">this device</div>
                  <div className="track-cell">{fmtBytes(track.size)}</div>
                  <div className="track-cell">{track.addedAt.slice(0, 10)}</div>
                  <div className="track-actions">
                    <button className="btn-icon" onClick={() => playLocal(track)} aria-label="Play"><IconPlay size={14} /></button>
                    <button className="btn-icon" onClick={async () => { await removeLocalFile(track.id); refresh(); }} aria-label="Delete"><IconTrash size={14} /></button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <Empty title="No local files imported" />
          )}
        </div>
      ) : null}

      {tab === 'export' ? (
        <div className="split-2">
          <div className="panel stack" style={{ gap: 10 }}>
            <h3>Spotify Local Files</h3>
            <p className="small muted">
              Exports a CSV of your imported files in the field order Spotify's local-file scanner expects (<code>title, artist, album, filename, added_at</code>).
              Add the folder to Spotify → Settings → Local Files to play them there. CartiFM cannot push files into Spotify.
            </p>
            <div className="inline" style={{ gap: 8 }}>
              <button
                className="btn btn-sm"
                disabled={!local.length}
                onClick={() => {
                  const blob = new Blob([spotifyLocalFilesCsv(local)], { type: 'text/csv' });
                  const url = URL.createObjectURL(blob);
                  const link = document.createElement('a');
                  link.href = url;
                  link.download = 'cartifm-spotify-local-files.csv';
                  link.click();
                  URL.revokeObjectURL(url);
                }}
              >
                <IconDownload size={13} /> Spotify local CSV
              </button>
              <a className="btn btn-sm btn-ghost" href="/api/integrations/spotify/export">Streaming playlist CSV</a>
            </div>
          </div>
          <div className="panel stack" style={{ gap: 10 }}>
            <h3>Metadata backup</h3>
            <p className="small muted">
              Owner accounts can export the full catalog as JSON or CSV from the console. Your own library (likes, playlists, follows) can be exported from{' '}
              <Link to="/library">Library</Link>.
            </p>
            <div className="inline" style={{ gap: 8 }}>
              <Link className="btn btn-sm" to="/library">Open library export</Link>
              <a className="btn btn-sm btn-ghost" href="/api/admin/export?format=json">Catalog JSON (staff)</a>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
