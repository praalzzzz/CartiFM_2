/**
 * Native-shell connection gate.
 *
 * The Windows and iOS bundles always talk to an absolute API origin. If that origin is
 * unreachable — a retired preview URL, a self-hosted box that is offline, a host behind an
 * access wall — the app cannot even reach Account → Server to fix it. This gate probes
 * `/api/health` once per launch on native shells and, when it fails, offers the server
 * picker up front. Web builds are unaffected: they are served by the API itself.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { API_BASE, BAKED_API_BASE, IS_NATIVE_SHELL, setRuntimeApiBase } from '../lib/api';

type Probe = { state: 'checking' | 'ok' | 'down'; detail: string };

export function ServerGate({ children }: { children: ReactNode }) {
  const [probe, setProbe] = useState<Probe>({ state: IS_NATIVE_SHELL ? 'checking' : 'ok', detail: '' });
  const [origin, setOrigin] = useState(API_BASE);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (probe.state !== 'checking') return;
    let cancelled = false;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/api/health`, { credentials: 'include', signal: controller.signal });
        const body = await res.text();
        let detail = `HTTP ${res.status}`;
        let ok = false;
        try {
          const json = JSON.parse(body);
          ok = Boolean(json?.ok);
          detail = ok ? `${json.service} ${json.version ?? ''}`.trim() : `unexpected payload (HTTP ${res.status})`;
        } catch {
          detail = `answered with HTML, not the CartiFM API (HTTP ${res.status}) — likely an access wall or a web server without the API`;
        }
        if (!cancelled) setProbe({ state: ok ? 'ok' : 'down', detail });
      } catch (err: any) {
        if (cancelled) return;
        setProbe({ state: 'down', detail: err?.name === 'AbortError' ? 'no answer within 6s' : String(err?.message ?? err) });
      } finally {
        clearTimeout(timer);
      }
    })();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [probe.state]);

  if (probe.state === 'ok') return <>{children}</>;

  const save = (next: string) => {
    const clean = next.trim().replace(/\/+$/, '');
    if (clean && !/^https?:\/\//i.test(clean)) {
      setProbe({ state: 'down', detail: 'Use a full http(s) origin, e.g. https://cartifm.example.com' });
      return;
    }
    setRuntimeApiBase(clean);
    window.location.reload();
  };

  return (
    <div className="server-gate">
      <div className="server-gate-card">
        <div className="eyebrow">CartiFM</div>
        <h1>Connect to a server</h1>
        {probe.state === 'checking' ? (
          <p className="muted">Checking {API_BASE || 'this origin'}…</p>
        ) : (
          <>
            <p className="muted">
              The app could not reach a CartiFM API at <code>{API_BASE || 'this origin'}</code>.
            </p>
            <p className="small muted">{probe.detail}</p>
            <label className="small muted" htmlFor="server-origin">
              API origin
            </label>
            <input
              id="server-origin"
              className="input"
              value={origin}
              placeholder="https://cartifm.example.com"
              onChange={(e) => setOrigin(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') save(origin);
              }}
            />
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <button className="btn btn-primary" disabled={busy} onClick={() => { setBusy(true); save(origin); }}>
                Connect
              </button>
              <button className="btn" disabled={busy} onClick={() => setProbe({ state: 'checking', detail: '' })}>
                Retry
              </button>
              {BAKED_API_BASE ? (
                <button className="btn btn-ghost" onClick={() => save(BAKED_API_BASE)}>
                  Default
                </button>
              ) : null}
              <button className="btn btn-ghost" onClick={() => setProbe({ state: 'ok', detail: '' })}>
                Continue offline
              </button>
            </div>
            <p className="small muted">
              Run the API yourself with <code>docker compose up</code> (<code>http://localhost:4000</code>) or point at your hosted instance. Cross-origin
              servers must list this app in <code>CORS_ORIGINS</code>.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
