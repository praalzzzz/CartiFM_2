import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../store/auth';
import { Field, useToast } from '../components/ui';
import { CartiLogo } from '../components/icons';

function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth-shell">
      <aside className="auth-art">
        <Link to="/" className="brand">
          <CartiLogo size={34} />
          <span className="brand-text">
            <strong>CartiFM</strong>
            <span>The archive of a generation</span>
          </span>
        </Link>
        <div>
          <h1>
            Every era.
            <br />
            Every version.
            <br />
            One player.
          </h1>
          <p className="muted" style={{ marginTop: 18, maxWidth: '42ch' }}>
            Released albums, scrapped sessions and the unreleased archive — imported from the community trackers, deduplicated and organised by era.
          </p>
        </div>
        <p className="small muted">Artwork on this build is generated in-house and replaceable by the owner.</p>
      </aside>
      <main className="auth-form">{children}</main>
    </div>
  );
}

export function LoginPage() {
  const login = useAuth((s) => s.login);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const toast = useToast();

  return (
    <AuthShell>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await login(username, password);
            toast('Signed in', 'ok');
            navigate('/');
          } catch (err: any) {
            setError(err.message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <h2 style={{ fontSize: 24, letterSpacing: '-0.03em', marginBottom: 4 }}>Sign in</h2>
        <p className="muted small" style={{ marginBottom: 20 }}>
          New here? <Link to="/register" style={{ color: 'var(--accent)' }}>Create an account</Link>
        </p>
        <Field label="Username">
          <input className="input" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" />
        </Field>
        <Field label="Password">
          <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        </Field>
        {error ? <div className="form-error">{error}</div> : null}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={busy} type="submit">
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <p className="form-hint" style={{ marginTop: 16 }}>
          Owner? Use the <Link to="/owner" style={{ color: 'var(--accent)' }}>one-time owner claim</Link> instead.
        </p>
      </form>
    </AuthShell>
  );
}

export function RegisterPage() {
  const register = useAuth((s) => s.register);
  const [form, setForm] = useState({ username: '', password: '', displayName: '', email: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const toast = useToast();

  return (
    <AuthShell>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await register(form);
            toast('Welcome to CartiFM', 'ok');
            navigate('/');
          } catch (err: any) {
            setError(err.message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <h2 style={{ fontSize: 24, letterSpacing: '-0.03em', marginBottom: 4 }}>Create account</h2>
        <p className="muted small" style={{ marginBottom: 20 }}>
          Already have one? <Link to="/login" style={{ color: 'var(--accent)' }}>Sign in</Link>
        </p>
        <div className="row">
          <Field label="Username">
            <input className="input" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} autoComplete="username" required minLength={3} />
          </Field>
          <Field label="Display name">
            <input className="input" value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} />
          </Field>
        </div>
        <Field label="Password" hint="At least 8 characters.">
          <input className="input" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="new-password" required minLength={8} />
        </Field>
        <Field label="Email (optional)">
          <input className="input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} autoComplete="email" />
        </Field>
        {error ? <div className="form-error">{error}</div> : null}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={busy} type="submit">
          {busy ? 'Creating…' : 'Create account'}
        </button>
      </form>
    </AuthShell>
  );
}

/**
 * Owner claim UI. This is NOT a "message the bot to become owner" flow: it
 * requires the one-time setup token that the server prints on first boot.
 */
export function OwnerClaimPage() {
  const claimOwner = useAuth((s) => s.claimOwner);
  const [token, setToken] = useState('');
  const [password, setPassword] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const toast = useToast();

  return (
    <AuthShell>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await claimOwner({ token: token.trim(), password, email });
            toast('Owner access granted', 'ok');
            navigate('/admin');
          } catch (err: any) {
            setError(err.message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <h2 style={{ fontSize: 24, letterSpacing: '-0.03em', marginBottom: 4 }}>Owner claim</h2>
        <p className="muted small" style={{ marginBottom: 18, lineHeight: 1.6 }}>
          One-time bootstrap for the <strong>prlz</strong> account. The setup token is printed once in the server log on first boot
          (<code>POST /api/auth/owner/claim</code>). It is stored hashed, works once, and cannot be guessed or requested through the API.
        </p>
        <Field label="Setup token">
          <input className="input" value={token} onChange={(e) => setToken(e.target.value)} placeholder="printed in the server log" autoFocus />
        </Field>
        <Field label="Password" hint="If the account already exists, this must be its current password.">
          <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} required />
        </Field>
        <Field label="Email (optional)">
          <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        {error ? <div className="form-error">{error}</div> : null}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={busy} type="submit">
          {busy ? 'Verifying…' : 'Claim owner account'}
        </button>
        <p className="form-hint" style={{ marginTop: 16 }}>
          No token? Check the API logs, or set <code>OWNER_SETUP_TOKEN</code> in <code>.env</code> before first boot.
        </p>
      </form>
    </AuthShell>
  );
}
