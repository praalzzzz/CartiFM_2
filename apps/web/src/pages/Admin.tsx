import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtTime, qualityRank, type Era, type Song } from '../lib/api';
import { useAuth } from '../store/auth';
import { Cover } from '../components/tracks';
import { Empty, Field, Modal, Tabs, useToast } from '../components/ui';
import { IconDownload, IconEdit, IconPlus, IconSync, IconTrash, IconUndo, IconUpload, IconCheck, IconChain } from '../components/icons';

type Overview = {
  counts: Record<string, number>;
  sync: { lastRun: any; songs: number; sources: string[] };
  recentSync: any[];
  recentActivity: any[];
  duplicateGroups: { group_key: string; versions: number }[];
  eras: { slug: string; name: string; tracks: number }[];
};

export default function AdminPage() {
  const user = useAuth((s) => s.user);
  const [tab, setTab] = useState<'overview' | 'catalog' | 'eras' | 'users' | 'news' | 'activity' | 'settings'>('overview');

  if (!user) {
    return (
      <div className="page">
        <Empty title="Staff only">
          <Link to="/login">Sign in</Link> with an owner or admin account to open the console.
        </Empty>
      </div>
    );
  }
  const canManage = user.permissions.includes('*') || user.permissions.includes('catalog.manage');
  if (!canManage && !user.permissions.includes('announcement.manage')) {
    return (
      <div className="page">
        <Empty title="You do not have access to the console">Your role ({user.role}) has no management permissions.</Empty>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">Console · {user.role}</div>
          <h1 className="page-title">Music management</h1>
          <p className="page-sub">Everything here writes to the database and is logged for undo.</p>
        </div>
      </div>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'overview', label: 'Overview' },
          { id: 'catalog', label: 'Catalog' },
          { id: 'eras', label: 'Eras & artwork' },
          { id: 'users', label: 'Users & roles' },
          { id: 'news', label: 'Announcements' },
          { id: 'activity', label: 'Activity' },
          { id: 'settings', label: 'Settings & sync' },
        ]}
      />
      {tab === 'overview' ? <OverviewTab /> : null}
      {tab === 'catalog' ? <CatalogTab /> : null}
      {tab === 'eras' ? <ErasTab /> : null}
      {tab === 'users' ? <UsersTab /> : null}
      {tab === 'news' ? <NewsTab /> : null}
      {tab === 'activity' ? <ActivityTab /> : null}
      {tab === 'settings' ? <SettingsTab /> : null}
    </div>
  );
}

// ----------------------------------------------------------------- overview
function OverviewTab() {
  const [data, setData] = useState<Overview | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const load = useCallback(() => {
    api.get<Overview>('/api/admin/overview').then(setData).catch(() => setData(null));
  }, []);
  useEffect(load, [load]);

  const sync = async () => {
    setBusy(true);
    try {
      const result = await api.post<any>('/api/admin/sync');
      toast(result.message ?? 'Sync finished', result.ok ? 'ok' : 'error');
      load();
    } catch (error: any) {
      toast(error.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!data) return <div className="skeleton" style={{ height: 240 }} />;
  const c = data.counts;

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="stat-grid">
        <div className="stat"><b>{c.primaries}</b><span>songs</span></div>
        <div className="stat"><b>{c.versions}</b><span>versions archived</span></div>
        <div className="stat"><b>{c.eras}</b><span>eras</span></div>
        <div className="stat"><b>{c.albums}</b><span>projects</span></div>
        <div className="stat"><b>{c.sources}</b><span>audio sources</span></div>
        <div className="stat"><b>{c.brokenSources}</b><span>broken sources</span></div>
        <div className="stat"><b>{c.users}</b><span>users</span></div>
        <div className="stat"><b>{c.plays}</b><span>plays logged</span></div>
      </div>

      <div className="split-2">
        <div className="panel">
          <div className="inline" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
            <h3 style={{ margin: 0 }}>Tracker sync</h3>
            <button className="btn btn-sm" onClick={sync} disabled={busy}>
              <IconSync size={13} /> {busy ? 'Syncing…' : 'Sync now'}
            </button>
          </div>
          <p className="small muted" style={{ marginBottom: 8 }}>
            Sources: {data.sync.sources.length} sheet endpoints · {data.sync.songs} songs in DB
          </p>
          {data.recentSync.length ? (
            <table className="table">
              <thead><tr><th>When</th><th>Status</th><th>Imported</th><th>Updated</th><th>Message</th></tr></thead>
              <tbody>
                {data.recentSync.map((run) => (
                  <tr key={run.id}>
                    <td className="mono small">{run.started_at}</td>
                    <td><span className={`tag ${run.status === 'success' ? 'ok' : 'warn'}`}>{run.status}</span></td>
                    <td>{run.imported}</td>
                    <td>{run.updated}</td>
                    <td className="small truncate">{run.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="small muted">No sync has run yet. The catalog was seeded from a verified tracker snapshot.</p>
          )}
        </div>

        <div className="panel">
          <h3>Era coverage</h3>
          <div className="stack" style={{ gap: 4, marginTop: 8 }}>
            {data.eras.map((era) => (
              <Link key={era.slug} to={`/era/${era.slug}`} className="inline" style={{ justifyContent: 'space-between' }}>
                <span className="small">{era.name}</span>
                <span className="mono small muted">{era.tracks}</span>
              </Link>
            ))}
          </div>
        </div>
      </div>

      <div className="split-2">
        <div className="panel">
          <h3>Duplicate groups</h3>
          <p className="small muted" style={{ marginBottom: 8 }}>Groups with more than one version — merge them from the catalog tab if they are the same recording.</p>
          <div className="stack" style={{ gap: 4 }}>
            {data.duplicateGroups.slice(0, 10).map((group) => (
              <span key={group.group_key} className="inline small" style={{ justifyContent: 'space-between' }}>
                <span className="mono truncate" style={{ maxWidth: 260 }}>{group.group_key}</span>
                <span className="tag">{group.versions} versions</span>
              </span>
            ))}
            {!data.duplicateGroups.length ? <span className="small muted">No duplicate groups.</span> : null}
          </div>
        </div>
        <div className="panel">
          <h3>Recent activity</h3>
          <div className="stack" style={{ gap: 5, marginTop: 8 }}>
            {data.recentActivity.slice(0, 10).map((entry) => (
              <span key={entry.id} className="small" style={{ display: 'flex', gap: 8 }}>
                <span className="mono muted" style={{ minWidth: 60 }}>{entry.createdAt.slice(11, 16)}</span>
                <span>{entry.actor}</span>
                <span className="tag">{entry.action}</span>
              </span>
            ))}
            {!data.recentActivity.length ? <span className="small muted">No activity yet.</span> : null}
          </div>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ catalog
function CatalogTab() {
  const [q, setQ] = useState('');
  const [era, setEra] = useState('');
  const [statusFilter, setStatusFilter] = useState<'active' | 'removed' | 'all'>('active');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<any>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [editing, setEditing] = useState<Song | null>(null);
  const [creating, setCreating] = useState(false);
  const [merging, setMerging] = useState(false);
  const toast = useToast();

  const load = useCallback(() => {
    const params = new URLSearchParams({ page: String(page), perPage: '50', versions: '1' });
    if (q) params.set('q', q);
    if (era) params.set('era', era);
    if (statusFilter !== 'active') params.set('status', statusFilter);
    api.get<any>(`/api/admin/songs?${params}`).then(setData).catch(() => setData(null));
  }, [q, era, page, statusFilter]);
  useEffect(load, [load]);

  const bulk = async (action: string, value?: string) => {
    if (!selected.length) return;
    await api.post('/api/admin/songs/bulk', { ids: selected, action, value });
    toast(`${action} applied to ${selected.length} songs`, 'ok');
    setSelected([]);
    load();
  };

  if (!data) return <div className="skeleton" style={{ height: 200 }} />;

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="toolbar">
        <input className="input" placeholder="Search catalog…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} style={{ minWidth: 220 }} />
        <select className="select" value={era} onChange={(e) => { setEra(e.target.value); setPage(1); }}>
          <option value="">All eras</option>
          {(data.eras ?? []).map((e: any) => (
            <option key={e.slug} value={e.slug}>{e.name}</option>
          ))}
        </select>
        <select className="select" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value as any); setPage(1); }} title="Show active songs, removed tombstones, or both">
          <option value="active">Active only</option>
          <option value="removed">Removed (restorable)</option>
          <option value="all">Everything</option>
        </select>
        <button className="btn btn-sm" onClick={() => setCreating(true)}>
          <IconPlus size={13} /> Add song
        </button>
        <button className="btn btn-sm" onClick={() => setMerging(true)} disabled={selected.length < 2}>
          <IconChain size={13} /> Merge selected
        </button>
        {selected.length ? (
          <>
            <span className="small muted">{selected.length} selected</span>
            <button className="btn btn-sm" onClick={() => bulk('remove')}>Remove</button>
            <button className="btn btn-sm" onClick={() => { bulk('restore'); setStatusFilter('active'); }}>Restore</button>
            <select className="select" onChange={(e) => e.target.value && bulk('setQuality', e.target.value)} defaultValue="">
              <option value="">Set quality…</option>
              {['Lossless', 'CD Quality', 'High Quality', 'Recording', 'Unknown'].map((q) => (<option key={q} value={q}>{q}</option>))}
            </select>
            <select className="select" onChange={(e) => e.target.value && bulk('setEra', e.target.value)} defaultValue="">
              <option value="">Move to era…</option>
              {(data.eras ?? []).map((e: any) => (<option key={e.slug} value={e.slug}>{e.name}</option>))}
            </select>
          </>
        ) : null}
        <div className="spacer" />
        <a className="btn btn-sm btn-ghost" href="/api/admin/export?format=csv"><IconDownload size={13} /> CSV</a>
        <a className="btn btn-sm btn-ghost" href="/api/admin/export?format=json"><IconDownload size={13} /> JSON</a>
      </div>

      <div style={{ maxHeight: '62vh', overflow: 'auto', border: '1px solid var(--line)', borderRadius: 10 }}>
        <table className="table">
          <thead>
            <tr>
              <th style={{ width: 30 }}>
                <input
                  type="checkbox"
                  checked={selected.length > 0 && selected.length === data.items.length}
                  onChange={(e) => setSelected(e.target.checked ? data.items.map((s: Song) => s.id) : [])}
                />
              </th>
              <th>Title</th>
              <th>Era</th>
              <th>Version</th>
              <th>Quality</th>
              <th>Type</th>
              <th>Len</th>
              <th>Src</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.items.map((song: Song) => (
              <tr key={song.id}>
                <td>
                  <input
                    type="checkbox"
                    checked={selected.includes(song.id)}
                    onChange={(e) => setSelected(e.target.checked ? [...selected, song.id] : selected.filter((id) => id !== song.id))}
                  />
                </td>
                <td className="truncate" style={{ maxWidth: 240 }}>
                  {song.title}
                  {song.isPrimary ? <span className="tag ok" style={{ marginLeft: 6 }}>default</span> : null}
                  {song.manualFields.length ? <span className="tag accent" style={{ marginLeft: 6 }}>edited</span> : null}
                </td>
                <td className="small">{song.era?.name}</td>
                <td className="small mono">{song.versionLabel ?? '—'}</td>
                <td className="small">{song.quality ?? '—'}</td>
                <td className="small">{song.type ?? '—'}</td>
                <td className="small mono">{fmtTime(song.lengthSeconds)}</td>
                <td className="small mono">{song.sourceCount}</td>
                <td><span className={`tag ${song.status === 'active' ? 'ok' : 'warn'}`}>{song.status}</span></td>
                <td>
                  <div className="inline" style={{ gap: 2 }}>
                    <button className="btn-icon" onClick={() => setEditing(song)} aria-label="Edit"><IconEdit size={13} /></button>
                    <button className="btn-icon" onClick={async () => { await api.del(`/api/admin/songs/${song.id}`); load(); }} aria-label="Remove"><IconTrash size={13} /></button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="inline" style={{ justifyContent: 'space-between' }}>
        <span className="small muted">{data.total} rows · page {data.page} / {data.totalPages}</span>
        <div className="inline" style={{ gap: 6 }}>
          <button className="btn btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Prev</button>
          <button className="btn btn-sm" disabled={page >= data.totalPages} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      </div>

      {editing ? <SongEditor song={editing} onClose={() => { setEditing(null); load(); }} /> : null}
      {creating ? <SongEditor song={null} onClose={() => { setCreating(false); load(); }} /> : null}
      {merging ? (
        <MergeModal ids={selected} songs={data.items} onClose={() => { setMerging(false); setSelected([]); load(); }} />
      ) : null}
    </div>
  );
}

function SongEditor({ song, onClose }: { song: Song | null; onClose: () => void }) {
  const [form, setForm] = useState<any>({
    title: song?.title ?? '',
    eraSlug: song?.era?.slug ?? '',
    versionLabel: song?.versionLabel ?? '',
    altTitles: (song?.altTitles ?? []).join(', '),
    producers: (song?.producers ?? []).join(', '),
    features: (song?.features ?? []).join(', '),
    lengthSeconds: song?.lengthSeconds ?? 0,
    quality: song?.quality ?? 'CD Quality',
    availability: song?.availability ?? 'Full',
    songType: song?.type ?? 'Throwaway',
    tags: (song?.tags ?? []).join(', '),
    notes: song?.notes ?? '',
    lyrics: song?.lyrics ?? '',
    recordingDate: song?.recordingDate ?? '',
    sourceUrl: '',
  });
  const [eras, setEras] = useState<Era[]>([]);
  const [sources, setSources] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const toast = useToast();

  useEffect(() => {
    api.get<{ eras: Era[] }>('/api/eras').then((d) => setEras(d.eras));
    if (song) {
      api.get<any>(`/api/songs/${song.id}`).then((d) => setSources(d.sources)).catch(() => {});
    }
  }, [song?.id]);

  const save = async () => {
    setSaving(true);
    setError(null);
    const payload: any = {
      title: form.title,
      eraSlug: form.eraSlug || undefined,
      versionLabel: form.versionLabel || null,
      altTitles: form.altTitles ? String(form.altTitles).split(',').map((s: string) => s.trim()).filter(Boolean) : [],
      producers: form.producers ? String(form.producers).split(',').map((s: string) => s.trim()).filter(Boolean) : [],
      features: form.features ? String(form.features).split(',').map((s: string) => s.trim()).filter(Boolean) : [],
      lengthSeconds: Number(form.lengthSeconds) || null,
      quality: form.quality,
      availability: form.availability,
      songType: form.songType,
      tags: form.tags ? String(form.tags).split(',').map((s: string) => s.trim()).filter(Boolean) : [],
      notes: form.notes,
      lyrics: form.lyrics || null,
      recordingDate: form.recordingDate,
    };
    try {
      if (song) {
        await api.patch(`/api/admin/songs/${song.id}`, payload);
        if (form.sourceUrl) await api.post(`/api/admin/songs/${song.id}/sources`, { url: form.sourceUrl });
        toast('Saved', 'ok');
      } else {
        await api.post('/api/admin/songs', { ...payload, sourceUrl: form.sourceUrl || undefined });
        toast('Song created', 'ok');
      }
      onClose();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const uploadAudio = async (file: File) => {
    if (!song) return toast('Save the song first', 'error');
    const form = new FormData();
    form.append('file', file);
    form.append('songId', String(song.id));
    form.append('quality', 'Lossless');
    const data = await api.upload<{ url: string }>('/api/admin/upload/audio', form);
    toast(`Uploaded ${data.url}`, 'ok');
    const detail = await api.get<any>(`/api/songs/${song.id}`);
    setSources(detail.sources);
  };

  return (
    <Modal
      title={song ? `Edit · ${song.title}` : 'Add a song'}
      subtitle={song ? `${song.era?.name} · ${song.versionLabel ?? 'no version label'}` : 'Manual entries are marked as manually-edited and survive tracker sync.'}
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button>
        </>
      }
    >
      {error ? <div className="form-error">{error}</div> : null}
      <div className="row">
        <Field label="Title"><input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
        <Field label="Era">
          <select className="select" value={form.eraSlug} onChange={(e) => setForm({ ...form, eraSlug: e.target.value })}>
            <option value="">Unassigned</option>
            {eras.map((era) => (<option key={era.slug} value={era.slug}>{era.name}</option>))}
          </select>
        </Field>
        <Field label="Version label"><input className="input" value={form.versionLabel} onChange={(e) => setForm({ ...form, versionLabel: e.target.value })} placeholder="V1 / V2" /></Field>
      </div>
      <Field label="Alternate titles" hint="Comma separated — used by search and duplicate detection.">
        <input className="input" value={form.altTitles} onChange={(e) => setForm({ ...form, altTitles: e.target.value })} />
      </Field>
      <div className="row">
        <Field label="Producers"><input className="input" value={form.producers} onChange={(e) => setForm({ ...form, producers: e.target.value })} /></Field>
        <Field label="Features"><input className="input" value={form.features} onChange={(e) => setForm({ ...form, features: e.target.value })} /></Field>
      </div>
      <div className="row">
        <Field label="Length (seconds)"><input className="input" type="number" value={form.lengthSeconds} onChange={(e) => setForm({ ...form, lengthSeconds: e.target.value })} /></Field>
        <Field label="Quality">
          <select className="select" value={form.quality} onChange={(e) => setForm({ ...form, quality: e.target.value })}>
            {['Lossless', 'CD Quality', 'High Quality', 'Recording', 'Unknown'].map((q) => (<option key={q}>{q}</option>))}
          </select>
        </Field>
        <Field label="Availability">
          <select className="select" value={form.availability} onChange={(e) => setForm({ ...form, availability: e.target.value })}>
            {['Full', 'Partial', 'Snippet', 'Not Available', 'Confirmed', 'Questionable', 'Beat Only'].map((q) => (<option key={q}>{q}</option>))}
          </select>
        </Field>
        <Field label="Type">
          <select className="select" value={form.songType} onChange={(e) => setForm({ ...form, songType: e.target.value })}>
            {['Album Track', 'OG', 'OG File', 'Alt Mix', 'Demo', 'Throwaway', 'Snippet', 'Feature', 'Remix', 'Freestyle', 'Scrapped Release', 'Ref Track'].map((q) => (<option key={q}>{q}</option>))}
          </select>
        </Field>
      </div>
      <div className="row">
        <Field label="Recording date"><input className="input" value={form.recordingDate} onChange={(e) => setForm({ ...form, recordingDate: e.target.value })} /></Field>
        <Field label="Tags"><input className="input" value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} /></Field>
      </div>
      <Field label="Add audio source URL"><input className="input" value={form.sourceUrl} onChange={(e) => setForm({ ...form, sourceUrl: e.target.value })} placeholder="https://pillows.su/f/…" /></Field>
      <Field label="Notes"><textarea className="textarea" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
      <Field label="Lyrics" hint="Plain text. Synced lyrics can be added through the API (syncedLyrics array).">
        <textarea className="textarea" value={form.lyrics} onChange={(e) => setForm({ ...form, lyrics: e.target.value })} />
      </Field>

      {song ? (
        <>
          <div className="divider" />
          <div className="inline" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
            <h3 style={{ margin: 0, fontSize: 13 }}>Audio sources</h3>
            <input ref={fileRef} type="file" accept="audio/*" style={{ display: 'none' }} onChange={(e) => e.target.files?.[0] && uploadAudio(e.target.files[0])} />
            <button className="btn btn-sm" onClick={() => fileRef.current?.click()}><IconUpload size={13} /> Upload audio</button>
          </div>
          <table className="table">
            <thead><tr><th>URL</th><th>Quality</th><th>Score</th><th>Status</th><th /></tr></thead>
            <tbody>
              {sources.map((source) => (
                <tr key={source.id}>
                  <td className="truncate small mono" style={{ maxWidth: 300 }}>{source.url}</td>
                  <td className="small">{source.quality ?? '—'}</td>
                  <td className="small mono">{Math.round(source.score)}</td>
                  <td>
                    {source.isSelected ? <span className="tag ok">selected</span> : null}
                    <span className={`tag ${source.status === 'broken' ? 'warn' : 'muted'}`}>{source.status}</span>
                  </td>
                  <td>
                    <div className="inline" style={{ gap: 2 }}>
                      <button className="btn-icon" onClick={async () => { await api.patch(`/api/admin/sources/${source.id}`, { selectNow: true }); const d = await api.get<any>(`/api/songs/${song.id}`); setSources(d.sources); }} aria-label="Use this source"><IconCheck size={13} /></button>
                      <button className="btn-icon" onClick={async () => { await api.del(`/api/admin/sources/${source.id}`); const d = await api.get<any>(`/api/songs/${song.id}`); setSources(d.sources); }} aria-label="Delete source"><IconTrash size={13} /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <button className="btn btn-sm" style={{ marginTop: 10 }} onClick={async () => { await api.post(`/api/admin/songs/${song.id}/split`); toast('Version split into its own group', 'ok'); onClose(); }}>
            Split this version into its own song
          </button>
        </>
      ) : null}
    </Modal>
  );
}

function MergeModal({ ids, songs, onClose }: { ids: number[]; songs: Song[]; onClose: () => void }) {
  const candidates = songs.filter((s) => ids.includes(s.id));
  const [target, setTarget] = useState(candidates[0]?.id ?? 0);
  const toast = useToast();
  return (
    <Modal
      title="Merge duplicates"
      subtitle="Every audio source moves to the target song. The others become tombstones (nothing is deleted)."
      onClose={onClose}
      footer={
        <button
          className="btn btn-primary"
          onClick={async () => {
            await api.post('/api/admin/songs/merge', { targetId: target, sourceIds: ids.filter((id) => id !== target) });
            toast('Merged', 'ok');
            onClose();
          }}
        >
          Merge
        </button>
      }
    >
      <Field label="Keep as the target song">
        <select className="select" value={target} onChange={(e) => setTarget(Number(e.target.value))}>
          {candidates.map((song) => (
            <option key={song.id} value={song.id}>
              {song.title} {song.versionLabel ? `[${song.versionLabel}]` : ''} — {song.quality}
            </option>
          ))}
        </select>
      </Field>
      <p className="small muted">Selected: {candidates.map((s) => s.title).join(', ')}</p>
    </Modal>
  );
}

// --------------------------------------------------------------------- eras
function ErasTab() {
  const [eras, setEras] = useState<Era[]>([]);
  const [editing, setEditing] = useState<Era | null>(null);
  const [form, setForm] = useState<any>({});
  const fileRef = useRef<HTMLInputElement>(null);
  const toast = useToast();

  const load = () => api.get<{ eras: Era[] }>('/api/eras').then((d) => setEras(d.eras));
  useEffect(() => { load(); }, []);

  const open = (era: Era) => {
    setEditing(era);
    setForm({ name: era.name, year: era.year, description: era.description, coverUrl: era.coverUrl, coverAttribution: era.coverAttribution ?? '', accent: era.accent });
  };

  const save = async () => {
    if (!editing) return;
    await api.patch(`/api/admin/eras/${editing.slug}`, form);
    toast('Era updated', 'ok');
    setEditing(null);
    load();
  };

  const upload = async (file: File) => {
    if (!editing) return;
    const data = new FormData();
    data.append('file', file);
    data.append('eraSlug', editing.slug);
    data.append('attribution', form.coverAttribution ?? '');
    const res = await api.upload<{ url: string }>('/api/admin/upload/artwork', data);
    setForm({ ...form, coverUrl: res.url });
    toast('Artwork uploaded — press save to apply', 'ok');
  };

  return (
    <div className="stack" style={{ gap: 14 }}>
      <p className="small muted">Generated artwork ships by default. Upload community artwork where you have the rights, or link a hosted image, and record attribution.</p>
      <div className="era-grid">
        {eras.map((era) => (
          <div key={era.slug} className="era-card">
            <Cover src={era.coverUrl} alt={era.name} accent={era.accent} />
            <div>
              <h3>{era.name}</h3>
              <p>{era.trackCount} tracks · {era.coverSource}</p>
              <button className="btn btn-sm" style={{ marginTop: 6 }} onClick={() => open(era)}><IconEdit size={12} /> Edit</button>
            </div>
          </div>
        ))}
      </div>
      {editing ? (
        <Modal
          title={`Edit ${editing.name}`}
          onClose={() => setEditing(null)}
          footer={<button className="btn btn-primary" onClick={save}>Save</button>}
        >
          <div className="row">
            <Field label="Name"><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label="Year"><input className="input" value={form.year} onChange={(e) => setForm({ ...form, year: e.target.value })} /></Field>
            <Field label="Accent colour"><input className="input" type="color" value={form.accent} onChange={(e) => setForm({ ...form, accent: e.target.value })} /></Field>
          </div>
          <Field label="Description"><textarea className="textarea" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
          <Field label="Cover URL"><input className="input" value={form.coverUrl} onChange={(e) => setForm({ ...form, coverUrl: e.target.value })} /></Field>
          <Field label="Artwork attribution"><input className="input" value={form.coverAttribution} onChange={(e) => setForm({ ...form, coverAttribution: e.target.value })} placeholder="Artist / source" /></Field>
          <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
          <button className="btn btn-sm" onClick={() => fileRef.current?.click()}><IconUpload size={13} /> Upload artwork</button>
        </Modal>
      ) : null}
    </div>
  );
}

// -------------------------------------------------------------------- users
function UsersTab() {
  const me = useAuth((s) => s.user);
  const [users, setUsers] = useState<any[]>([]);
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ username: '', password: '', role: 'member', displayName: '' });
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();

  const load = () => api.get<{ users: any[] }>(`/api/admin/users?q=${encodeURIComponent(q)}`).then((d) => setUsers(d.users));
  useEffect(() => { load(); }, [q]);

  const canAssign = me?.permissions.includes('*') || me?.permissions.includes('role.assign');

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="toolbar">
        <input className="input" placeholder="Search users…" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn btn-sm" onClick={() => setCreating(true)}><IconPlus size={13} /> Create user</button>
      </div>
      <table className="table">
        <thead><tr><th>User</th><th>Role</th><th>Plays</th><th>Joined</th><th>Last seen</th><th /></tr></thead>
        <tbody>
          {users.map((user) => (
            <tr key={user.id}>
              <td>
                <Link to={`/u/${user.username}`} className="small">{user.displayName}</Link>
                <span className="small muted"> @{user.username}</span>
              </td>
              <td>
                {user.role === 'owner' ? (
                  <span className="tag accent">owner</span>
                ) : (
                  <select
                    className="select"
                    style={{ padding: '3px 24px 3px 8px', fontSize: 11.5 }}
                    value={user.role}
                    disabled={!canAssign}
                    onChange={async (e) => {
                      try {
                        await api.patch(`/api/admin/users/${user.id}/role`, { role: e.target.value });
                        toast(`Role updated to ${e.target.value}`, 'ok');
                        load();
                      } catch (err: any) {
                        toast(err.message, 'error');
                      }
                    }}
                  >
                    {['admin', 'announcer', 'moderator', 'supporter', 'veteran', 'member'].map((role) => (<option key={role}>{role}</option>))}
                  </select>
                )}
              </td>
              <td className="mono small">{user.plays}</td>
              <td className="small mono">{String(user.createdAt).slice(0, 10)}</td>
              <td className="small mono">{user.lastSeenAt ?? '—'}</td>
              <td>
                {me?.role === 'owner' && user.role !== 'owner' ? (
                  <button className="btn-icon" title="Delete account" onClick={async () => {
                    if (!confirm(`Delete ${user.username}?`)) return;
                    await api.del(`/api/admin/users/${user.id}`);
                    load();
                  }}><IconTrash size={13} /></button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {creating ? (
        <Modal
          title="Create user"
          onClose={() => setCreating(false)}
          footer={<button className="btn btn-primary" onClick={async () => {
            try {
              await api.post('/api/admin/users', form);
              setCreating(false);
              setForm({ username: '', password: '', role: 'member', displayName: '' });
              load();
              toast('User created', 'ok');
            } catch (err: any) {
              setError(err.message);
            }
          }}>Create</button>}
        >
          {error ? <div className="form-error">{error}</div> : null}
          <div className="row">
            <Field label="Username"><input className="input" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} /></Field>
            <Field label="Display name"><input className="input" value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} /></Field>
          </div>
          <div className="row">
            <Field label="Password"><input className="input" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></Field>
            <Field label="Role">
              <select className="select" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                {['admin', 'announcer', 'moderator', 'supporter', 'veteran', 'member'].map((role) => (<option key={role}>{role}</option>))}
              </select>
            </Field>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------ announcements
function NewsTab() {
  const [items, setItems] = useState<any[]>([]);
  const [editing, setEditing] = useState<any | null>(null);
  const toast = useToast();

  const load = () => api.get<{ announcements: any[] }>('/api/admin/announcements').then((d) => setItems(d.announcements));
  useEffect(() => { load(); }, []);

  const blank = { title: '', body: '', category: 'general', priority: 0, pinned: false, status: 'published', imageUrl: '', publishAt: '' };

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="inline" style={{ justifyContent: 'flex-end' }}>
        <button className="btn btn-primary btn-sm" onClick={() => setEditing(blank)}><IconPlus size={13} /> New announcement</button>
      </div>
      <table className="table">
        <thead><tr><th>Title</th><th>Category</th><th>Status</th><th>Pinned</th><th>Publish at</th><th /></tr></thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id}>
              <td className="truncate" style={{ maxWidth: 300 }}>{item.title}</td>
              <td className="small">{item.category}</td>
              <td><span className={`tag ${item.status === 'published' ? 'ok' : 'muted'}`}>{item.status}</span></td>
              <td className="small">{item.pinned ? 'yes' : '—'}</td>
              <td className="small mono">{item.publish_at}</td>
              <td>
                <div className="inline" style={{ gap: 2 }}>
                  <button className="btn-icon" onClick={() => setEditing(item)}><IconEdit size={13} /></button>
                  <button className="btn-icon" onClick={async () => { await api.del(`/api/admin/announcements/${item.id}`); load(); }}><IconTrash size={13} /></button>
                </div>
              </td>
            </tr>
          ))}
          {!items.length ? <tr><td colSpan={6} className="small muted">No announcements yet.</td></tr> : null}
        </tbody>
      </table>

      {editing ? <AnnouncementEditor value={editing} onClose={() => { setEditing(null); load(); }} /> : null}
    </div>
  );
}

function AnnouncementEditor({ value, onClose }: { value: any; onClose: () => void }) {
  const [form, setForm] = useState<any>({
    title: value.title ?? '',
    body: value.body ?? '',
    category: value.category ?? 'general',
    priority: value.priority ?? 0,
    pinned: Boolean(value.pinned),
    status: value.status ?? 'published',
    imageUrl: value.image_url ?? '',
    publishAt: value.publish_at ?? '',
  });
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();

  const save = async () => {
    try {
      if (value.id) await api.patch(`/api/admin/announcements/${value.id}`, form);
      else await api.post('/api/admin/announcements', form);
      toast('Announcement saved', 'ok');
      onClose();
    } catch (err: any) {
      setError(err.message);
    }
  };

  return (
    <Modal title={value.id ? 'Edit announcement' : 'New announcement'} onClose={onClose} footer={<button className="btn btn-primary" onClick={save}>Save</button>}>
      {error ? <div className="form-error">{error}</div> : null}
      <Field label="Title"><input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="XTC Group Buy is Starting Soon!" /></Field>
      <Field label="Body"><textarea className="textarea" value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} /></Field>
      <div className="row">
        <Field label="Category"><input className="input" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} /></Field>
        <Field label="Priority (0-10)"><input className="input" type="number" min={0} max={10} value={form.priority} onChange={(e) => setForm({ ...form, priority: Number(e.target.value) })} /></Field>
        <Field label="Status">
          <select className="select" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
            <option value="published">published</option>
            <option value="draft">draft</option>
            <option value="archived">archived</option>
          </select>
        </Field>
      </div>
      <div className="row">
        <Field label="Image URL"><input className="input" value={form.imageUrl} onChange={(e) => setForm({ ...form, imageUrl: e.target.value })} /></Field>
        <Field label="Publish at (YYYY-MM-DD HH:MM)" hint="Leave empty to publish now."><input className="input" value={form.publishAt} onChange={(e) => setForm({ ...form, publishAt: e.target.value })} /></Field>
      </div>
      <label className="switch"><input type="checkbox" checked={form.pinned} onChange={(e) => setForm({ ...form, pinned: e.target.checked })} /><span>Pin to top</span></label>
    </Modal>
  );
}

// ----------------------------------------------------------------- activity
function ActivityTab() {
  const [entries, setEntries] = useState<any[]>([]);
  const toast = useToast();
  const load = () => api.get<{ entries: any[] }>('/api/admin/audit?limit=200').then((d) => setEntries(d.entries));
  useEffect(() => { load(); }, []);

  return (
    <div className="stack" style={{ gap: 12 }}>
      <p className="small muted">Every mutation is recorded with before/after snapshots. Undo restores the snapshot for the supported entity types.</p>
      <table className="table">
        <thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Entity</th><th>ID</th><th /></tr></thead>
        <tbody>
          {entries.map((entry) => (
            <tr key={entry.id}>
              <td className="small mono">{entry.createdAt}</td>
              <td className="small">{entry.actor}</td>
              <td className="small">{entry.action}</td>
              <td className="small">{entry.entity}</td>
              <td className="small mono" style={{ maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis' }}>{String(entry.entityId ?? '').slice(0, 30)}</td>
              <td>
                <button className="btn-icon" title="Undo" onClick={async () => {
                  try {
                    await api.post(`/api/admin/audit/${entry.id}/undo`);
                    toast('Restored', 'ok');
                    load();
                  } catch (err: any) {
                    toast(err.message, 'error');
                  }
                }}><IconUndo size={13} /></button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ----------------------------------------------------------------- settings
function SettingsTab() {
  const [settings, setSettings] = useState<Record<string, any>>({});
  const [csv, setCsv] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const load = () => api.get<{ settings: Record<string, any> }>('/api/admin/settings').then((d) => setSettings(d.settings)).catch(() => {});
  useEffect(() => { load(); }, []);

  const save = async (patch: Record<string, any>) => {
    setBusy(true);
    try {
      const data = await api.put<{ settings: Record<string, any> }>('/api/admin/settings', patch);
      setSettings(data.settings);
      toast('Settings saved', 'ok');
    } catch (err: any) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const runSync = async () => {
    setBusy(true);
    try {
      const result = await api.post<any>('/api/admin/sync');
      toast(result.message, result.ok ? 'ok' : 'error');
    } catch (err: any) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="split-2">
      <div className="panel stack" style={{ gap: 12 }}>
        <h3>Site</h3>
        <Field label="Site title"><input className="input" value={settings.siteTitle ?? ''} onChange={(e) => setSettings({ ...settings, siteTitle: e.target.value })} /></Field>
        <Field label="Tagline"><input className="input" value={settings.tagline ?? ''} onChange={(e) => setSettings({ ...settings, tagline: e.target.value })} /></Field>
        <Field label="Hero era slug"><input className="input" value={settings.heroEraSlug ?? ''} onChange={(e) => setSettings({ ...settings, heroEraSlug: e.target.value })} /></Field>
        <Field label="Accent colour"><input className="input" type="color" value={settings.accentColor ?? '#ff2d2d'} onChange={(e) => setSettings({ ...settings, accentColor: e.target.value })} /></Field>
        <label className="switch"><input type="checkbox" checked={Boolean(settings.allowSignups)} onChange={(e) => setSettings({ ...settings, allowSignups: e.target.checked })} /><span>Allow public signups</span></label>
        <label className="switch"><input type="checkbox" checked={Boolean(settings.audioProxyEnabled)} onChange={(e) => setSettings({ ...settings, audioProxyEnabled: e.target.checked })} /><span>Stream through the audio proxy</span></label>
        <button className="btn btn-primary" disabled={busy} onClick={() => save(settings)}>Save settings</button>
      </div>

      <div className="panel stack" style={{ gap: 12 }}>
        <h3>Data operations</h3>
        <div className="inline" style={{ gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-sm" disabled={busy} onClick={runSync}><IconSync size={13} /> Sync trackers</button>
          <button className="btn btn-sm" disabled={busy} onClick={async () => { const r = await api.post<any>('/api/admin/import/seed'); toast(`Seed: ${r.imported} new, ${r.updated} updated`, 'ok'); }}>Re-import snapshot</button>
          <a className="btn btn-sm btn-ghost" href="/api/admin/export?format=json"><IconDownload size={13} /> Export JSON</a>
        </div>
        <Field label="Import tracker CSV" hint="Paste a CSV exported from either tracker (same column layout).">
          <textarea className="textarea" value={csv} onChange={(e) => setCsv(e.target.value)} placeholder="Era,Name,Notes,Track Length,…" />
        </Field>
        <button
          className="btn btn-sm"
          disabled={!csv.trim() || busy}
          onClick={async () => {
            try {
              const result = await api.post<any>('/api/admin/import/csv', { csv });
              toast(`Imported ${result.imported}, updated ${result.updated}, skipped ${result.skipped}`, 'ok');
              setCsv('');
            } catch (err: any) {
              toast(err.message, 'error');
            }
          }}
        >
          Import CSV
        </button>
        <div className="divider" />
        <h3>Integrations</h3>
        <p className="small muted">
          Last.fm, ListenBrainz, Discord and Spotify export are configured per user under <Link to="/settings">account settings</Link>. Server-side API keys live in
          environment variables — never in the database.
        </p>
      </div>
    </div>
  );
}
