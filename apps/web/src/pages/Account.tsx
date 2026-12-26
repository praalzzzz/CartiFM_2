import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, API_BASE, BAKED_API_BASE, effectiveApiOrigin, setRuntimeApiBase } from '../lib/api';
import { useAuth } from '../store/auth';
import { usePlayer } from '../store/player';
import { EQ_PRESETS } from '../lib/audio';
import { Field, Tabs, useToast } from '../components/ui';
import { IconEqualizer, IconChain, IconTrash } from '../components/icons';

type Provider = {
  id: string;
  name: string;
  description: string;
  limitation: string;
  configured: boolean;
  requires: string[];
  fields: { key: string; label: string; secret?: boolean; type?: string }[];
  connected: boolean;
  config: Record<string, any> | null;
};

export default function AccountPage() {
  const user = useAuth((s) => s.user);
  const refresh = useAuth((s) => s.refresh);
  const logout = useAuth((s) => s.logout);
  const [tab, setTab] = useState<'profile' | 'integrations' | 'audio' | 'server' | 'danger'>('profile');
  const [providers, setProviders] = useState<Provider[]>([]);
  const [profile, setProfile] = useState({ displayName: '', bio: '', avatarUrl: '' });
  const [passwords, setPasswords] = useState({ currentPassword: '', newPassword: '' });
  const toast = useToast();

  useEffect(() => {
    if (user) setProfile({ displayName: user.displayName, bio: user.bio ?? '', avatarUrl: user.avatarUrl ?? '' });
  }, [user?.id]);

  useEffect(() => {
    if (!user) return;
    api.get<{ providers: Provider[] }>('/api/integrations').then((d) => setProviders(d.providers)).catch(() => {});
  }, [user?.id]);

  if (!user) {
    return (
      <div className="page">
        <div className="empty">
          <strong>Sign in to manage your account</strong>
          <p>
            <Link to="/login">Sign in</Link> or <Link to="/register">create an account</Link>.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">Account</div>
          <h1 className="page-title">@{user.username}</h1>
          <p className="page-sub">
            Role: {user.role} · <Link to={`/u/${user.username}`}>public profile</Link>
          </p>
        </div>
        <button className="btn" onClick={async () => { await logout(); toast('Signed out', 'ok'); }}>Sign out</button>
      </div>

      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'profile', label: 'Profile' },
          { id: 'integrations', label: 'Integrations' },
          { id: 'audio', label: 'Audio' },
          { id: 'server', label: 'Server' },
          { id: 'danger', label: 'Privacy' },
        ]}
      />

      {tab === 'profile' ? (
        <div className="split-2">
          <div className="panel stack" style={{ gap: 12 }}>
            <h3>Profile</h3>
            <Field label="Display name"><input className="input" value={profile.displayName} onChange={(e) => setProfile({ ...profile, displayName: e.target.value })} /></Field>
            <Field label="Bio"><textarea className="textarea" value={profile.bio} onChange={(e) => setProfile({ ...profile, bio: e.target.value })} /></Field>
            <Field label="Avatar URL"><input className="input" value={profile.avatarUrl} onChange={(e) => setProfile({ ...profile, avatarUrl: e.target.value })} /></Field>
            <button className="btn btn-primary" onClick={async () => { await api.patch('/api/auth/me', profile); await refresh(); toast('Profile saved', 'ok'); }}>Save profile</button>
          </div>
          <div className="panel stack" style={{ gap: 12 }}>
            <h3>Change password</h3>
            <Field label="Current password"><input className="input" type="password" value={passwords.currentPassword} onChange={(e) => setPasswords({ ...passwords, currentPassword: e.target.value })} /></Field>
            <Field label="New password"><input className="input" type="password" value={passwords.newPassword} onChange={(e) => setPasswords({ ...passwords, newPassword: e.target.value })} /></Field>
            <button
              className="btn"
              onClick={async () => {
                try {
                  await api.post('/api/auth/me/password', passwords);
                  setPasswords({ currentPassword: '', newPassword: '' });
                  toast('Password updated', 'ok');
                } catch (err: any) {
                  toast(err.message, 'error');
                }
              }}
            >
              Update password
            </button>
          </div>
        </div>
      ) : null}

      {tab === 'integrations' ? (
        <div className="stack" style={{ gap: 12 }}>
          <div className="banner-info">
            <IconChain size={15} /> Integrations are optional and honest about their limits. Server API keys (Last.fm secret, Discord client id) belong in
            environment variables, never in the browser.
          </div>
          {providers.map((provider) => (
            <IntegrationCard key={provider.id} provider={provider} onSaved={async () => {
              const d = await api.get<{ providers: Provider[] }>('/api/integrations');
              setProviders(d.providers);
            }} />
          ))}
          {!providers.length ? <p className="small muted">No providers available.</p> : null}
        </div>
      ) : null}

      {tab === 'audio' ? <AudioTab /> : null}

      {tab === 'server' ? <ServerTab toast={toast} /> : null}

      {tab === 'danger' ? (
        <div className="panel stack" style={{ gap: 12, maxWidth: 560 }}>
          <h3>Delete account</h3>
          <p className="small muted">
            This anonymises your account and removes likes, playlists, follows and integration tokens. Listening statistics stay anonymised for aggregate
            counts. The owner account cannot be deleted.
          </p>
          <button
            className="btn btn-danger"
            onClick={async () => {
              if (!confirm('Delete your account permanently?')) return;
              await api.del('/api/auth/me');
              await logout();
              toast('Account deleted', 'ok');
            }}
          >
            <IconTrash size={13} /> Delete my account
          </button>
        </div>
      ) : null}
    </div>
  );
}

function ServerTab({ toast }: { toast: (msg: string, kind?: 'ok' | 'error') => void }) {
  const [value, setValue] = useState(API_BASE);
  const baked = BAKED_API_BASE || '(same origin as this page)';
  const current = effectiveApiOrigin();

  return (
    <div className="panel stack" style={{ gap: 12, maxWidth: 620 }}>
      <h3>API server</h3>
      <p className="small muted">
        The web build talks to the API it was served from. Native apps (Windows, iOS) ship with the hosted origin baked in; point them at a different
        server here — your own Docker instance, a LAN machine or a preview URL — without reinstalling.
      </p>
      <Field label="Active origin">
        <code className="small">{current}</code>
      </Field>
      <Field label="Baked default">
        <code className="small">{baked}</code>
      </Field>
      <Field label="API origin (blank = same origin / baked default)">
        <input
          className="input"
          placeholder="https://cartifm.example.com"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </Field>
      <div className="row" style={{ gap: 8 }}>
        <button
          className="btn btn-primary"
          onClick={() => {
            const next = setRuntimeApiBase(value);
            if (next && !/^https?:\/\//i.test(next)) {
              toast('Use a full http(s) origin, e.g. https://cartifm.example.com', 'error');
              return;
            }
            window.location.reload();
          }}
        >
          Save and reload
        </button>
        <button
          className="btn"
          onClick={() => {
            setRuntimeApiBase('');
            window.location.reload();
          }}
        >
          Reset to default
        </button>
      </div>
      <p className="small muted">
        Cross-origin servers must allow this app's origin in <code>CORS_ORIGINS</code>; the desktop and iOS shells authenticate with a bearer token instead
        of a cookie.
      </p>
    </div>
  );
}

function IntegrationCard({ provider, onSaved }: { provider: Provider; onSaved: () => Promise<void> }) {
  const [config, setConfig] = useState<Record<string, any>>(provider.config ?? {});
  const [busy, setBusy] = useState(false);
  const [mbQuery, setMbQuery] = useState('');
  const [mbResults, setMbResults] = useState<any[] | null>(null);
  const toast = useToast();

  const searchMusicBrainz = async () => {
    if (mbQuery.trim().length < 2) return;
    setBusy(true);
    try {
      const data = await api.get<{ releases?: any[]; results?: any[] }>(`/api/integrations/musicbrainz/search?q=${encodeURIComponent(mbQuery.trim())}`);
      setMbResults(data.releases ?? data.results ?? []);
    } catch (err: any) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const save = async (enabled = true) => {
    setBusy(true);
    try {
      await api.put(`/api/integrations/${provider.id}`, { config, enabled });
      await onSaved();
      toast(`${provider.name} ${enabled ? 'connected' : 'disconnected'}`, 'ok');
    } catch (err: any) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel">
      <div className="inline" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
        <h3 style={{ margin: 0 }}>{provider.name}</h3>
        <div className="inline" style={{ gap: 6 }}>
          {provider.connected ? <span className="tag ok">connected</span> : null}
          {!provider.configured ? <span className="tag warn">server key missing</span> : null}
        </div>
      </div>
      <p className="small muted" style={{ marginBottom: 10 }}>{provider.description}</p>
      {provider.requires.length ? (
        <p className="form-hint" style={{ marginBottom: 10 }}>
          Server env required: {provider.requires.join(', ')}
        </p>
      ) : null}
      <div className="row">
        {provider.fields.map((field) => (
          <Field key={field.key} label={field.label}>
            {field.type === 'boolean' ? (
              <label className="switch" style={{ marginTop: 6 }}>
                <input
                  type="checkbox"
                  checked={config[field.key] !== false}
                  onChange={(e) => setConfig({ ...config, [field.key]: e.target.checked })}
                />
                <span>enabled</span>
              </label>
            ) : (
              <input
                className="input"
                type={field.secret ? 'password' : 'text'}
                value={config[field.key] === '••••••' ? '' : (config[field.key] ?? '')}
                placeholder={provider.connected && field.secret ? '•••••• (saved)' : ''}
                onChange={(e) => setConfig({ ...config, [field.key]: e.target.value })}
              />
            )}
          </Field>
        ))}
      </div>
      <div className="inline" style={{ gap: 8, marginTop: 8 }}>
        <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => save(true)}>Save</button>
        {provider.connected ? (
          <button className="btn btn-sm btn-ghost" onClick={async () => { await api.del(`/api/integrations/${provider.id}`); await onSaved(); toast('Disconnected', 'ok'); }}>
            Disconnect
          </button>
        ) : null}
        {provider.id === 'spotify' ? (
          <a className="btn btn-sm" href="/api/integrations/spotify/export">Download CSV</a>
        ) : null}
        {provider.id === 'lastfm' ? (
          <button
            className="btn btn-sm"
            onClick={async () => {
              try {
                const result = await api.post<any>('/api/integrations/lastfm/scrobble', { songId: 1, nowPlaying: true });
                toast(result.ok ? 'Now-playing sent' : `Last.fm: ${JSON.stringify(result.result)}`, result.ok ? 'ok' : 'error');
              } catch (err: any) {
                toast(err.message, 'error');
              }
            }}
          >
            Test now-playing
          </button>
        ) : null}
      </div>
      {provider.id === 'musicbrainz' ? (
        <div style={{ marginTop: 10 }}>
          <div className="inline" style={{ gap: 6 }}>
            <input
              className="input"
              placeholder="Search MusicBrainz releases…"
              value={mbQuery}
              onChange={(e) => setMbQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && searchMusicBrainz()}
            />
            <button className="btn btn-sm" onClick={searchMusicBrainz} disabled={busy || mbQuery.trim().length < 2}>Search</button>
          </div>
          {mbResults ? (
            mbResults.length ? (
              <ul className="small" style={{ margin: '8px 0 0', paddingLeft: 16, lineHeight: 1.7 }}>
                {mbResults.slice(0, 6).map((recording, index) => {
                  const release = recording.releases?.[0];
                  return (
                    <li key={recording.id ?? index}>
                      <strong>{recording.title}</strong>
                      {release?.title ? ` · ${release.title}` : ''}
                      {release?.date ? ` · ${release.date}` : ''}
                      {recording.length ? ` · ${Math.round(recording.length / 1000)}s` : ''}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="form-hint" style={{ marginTop: 8 }}>No MusicBrainz matches for “{mbQuery}”.</p>
            )
          ) : null}
        </div>
      ) : null}
      <p className="form-hint" style={{ marginTop: 8 }}>{provider.limitation}</p>
    </div>
  );
}

function AudioTab() {
  const { settings, setSetting, applyEqPreset, resetAudio, eqPresetName } = usePlayer();
  return (
    <div className="split-2">
      <div className="panel stack" style={{ gap: 12 }}>
        <h3><IconEqualizer size={14} /> Quick presets</h3>
        <div className="preset-row">
          {Object.keys(EQ_PRESETS).map((name) => (
            <button key={name} className={`preset-chip ${eqPresetName === name ? 'active' : ''}`} onClick={() => applyEqPreset(name)}>
              {name}
            </button>
          ))}
        </div>
        <label className="switch"><input type="checkbox" checked={settings.eqEnabled} onChange={(e) => setSetting('eqEnabled', e.target.checked)} /><span>Equalizer enabled</span></label>
        <label className="switch"><input type="checkbox" checked={settings.normalize} onChange={(e) => setSetting('normalize', e.target.checked)} /><span>Volume normalisation</span></label>
        <label className="switch"><input type="checkbox" checked={settings.mono} onChange={(e) => setSetting('mono', e.target.checked)} /><span>Mono audio</span></label>
        <label className="switch"><input type="checkbox" checked={settings.preservePitch} onChange={(e) => setSetting('preservePitch', e.target.checked)} /><span>Pitch lock</span></label>
        <button className="btn btn-sm" onClick={resetAudio}>Reset audio settings</button>
      </div>
      <div className="panel">
        <h3>Current chain</h3>
        <p className="small muted" style={{ lineHeight: 1.7 }}>
          preamp {settings.preamp} dB → 10-band EQ {settings.eqEnabled ? 'on' : 'bypassed'} → bass boost {settings.bassBoost} dB → balance{' '}
          {settings.balance.toFixed(2)} → {settings.mono ? 'mono' : 'stereo'} → normalisation {settings.normalize ? 'on' : 'off'} → master{' '}
          {Math.round(settings.volume * 100)}%. Crossfade {settings.crossfade}s ({settings.fadeCurve}), speed {settings.rate.toFixed(2)}×.
        </p>
        <p className="form-hint">
          The full equalizer with 10 bands and custom presets lives in the player drawer (equalizer icon in the player bar) so you can tweak while listening.
        </p>
      </div>
    </div>
  );
}
