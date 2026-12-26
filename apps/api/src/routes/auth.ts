import express from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { all, get, run } from '../db.ts';
import { env } from '../env.ts';
import {
  checkPassword,
  consumeOwnerToken,
  ensureOwnerSetup,
  hashPassword,
  loadUser,
  ownerStatus,
  publicUser,
  requireAuth,
  signToken,
  validatePassword,
  validateUsername,
} from '../auth.ts';
import { audit, getSetting } from '../settings.ts';

const router = express.Router();

const authLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many attempts. Try again later.' },
});

const setSession = (res: express.Response, user: any) => {
  const token = signToken(user);
  res.cookie('cartifm_session', token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.isProd,
    maxAge: env.SESSION_TTL * 1000,
  });
  return token;
};

/**
 * Optional fields must tolerate the empty string: a form that always sends its inputs (as the
 * web client does) would otherwise fail validation with "String must contain at least 1
 * character(s)" the moment the user leaves an optional field blank.
 */
const optionalText = (max: number) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.string().trim().max(max).optional());

const registerSchema = z.object({
  username: z.string().min(3).max(24),
  password: z.string().min(8).max(200),
  email: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().trim().email().max(200).optional(),
  ),
  displayName: optionalText(60),
});

router.post('/register', authLimiter, (req, res) => {
  if (!getSetting('allowSignups', true)) return res.status(403).json({ error: 'Signups are currently closed' });
  const parsed = registerSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
  const username = parsed.data.username.toLowerCase().trim();
  const usernameError = validateUsername(username);
  if (usernameError) return res.status(400).json({ error: usernameError });
  const passwordError = validatePassword(parsed.data.password);
  if (passwordError) return res.status(400).json({ error: passwordError });
  // The owner username can never be self-assigned through public signup.
  if (username === env.OWNER_USERNAME) {
    return res.status(403).json({ error: 'This username is reserved for the application owner' });
  }
  if (get('SELECT id FROM users WHERE username = ?', username)) {
    return res.status(409).json({ error: 'Username already taken' });
  }
  const email = parsed.data.email?.trim() || null;
  if (email && get('SELECT id FROM users WHERE email = ?', email)) {
    return res.status(409).json({ error: 'Email already registered' });
  }
  run(
    'INSERT INTO users (username, email, password_hash, display_name, role) VALUES (?, ?, ?, ?, ?)',
    username,
    email,
    hashPassword(parsed.data.password),
    parsed.data.displayName?.trim() || username,
    'member',
  );
  const user = get('SELECT * FROM users WHERE username = ?', username);
  audit({ actorId: user.id, action: 'user.register', entity: 'user', entityId: user.id, ip: req.ip });
  const token = setSession(res, user);
  res.status(201).json({ token, user: publicUser(user) });
});

const loginSchema = z.object({ username: z.string().min(1), password: z.string().min(1) });

router.post('/login', authLimiter, (req, res) => {
  const parsed = loginSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid input' });
  const user = get(
    'SELECT * FROM users WHERE username = ? AND deleted_at IS NULL',
    parsed.data.username.toLowerCase().trim(),
  );
  if (!user || !checkPassword(parsed.data.password, user.password_hash)) {
    audit({ action: 'auth.failed', entity: 'user', entityId: parsed.data.username, ip: req.ip });
    return res.status(401).json({ error: 'Invalid username or password' });
  }
  run("UPDATE users SET last_seen_at = datetime('now') WHERE id = ?", user.id);
  audit({ actorId: user.id, action: 'auth.login', entity: 'user', entityId: user.id, ip: req.ip });
  const token = setSession(res, user);
  res.json({ token, user: publicUser(user) });
});

router.post('/logout', (req, res) => {
  res.clearCookie('cartifm_session');
  res.json({ ok: true });
});

router.get('/me', (req, res) => {
  if (!req.user) return res.json({ user: null, owner: ownerStatus() });
  const row = get('SELECT * FROM users WHERE id = ?', req.user.id);
  res.json({ user: row ? publicUser(row) : null, owner: ownerStatus() });
});

router.get('/owner/status', (_req, res) => res.json(ownerStatus()));

/**
 * One-time Owner claim. The username is fixed by configuration; the token is
 * single-use, hashed at rest, and never derivable from the API.
 */
const claimSchema = z.object({
  token: z.string().min(8),
  password: z.string().min(8).max(200),
  email: z.string().email().max(200).optional().or(z.literal('')),
  displayName: z.string().min(1).max(60).optional(),
});

router.post('/owner/claim', authLimiter, (req, res) => {
  const parsed = claimSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
  const passwordError = validatePassword(parsed.data.password);
  if (passwordError) return res.status(400).json({ error: passwordError });

  const existing = get('SELECT * FROM users WHERE username = ? AND deleted_at IS NULL', env.OWNER_USERNAME);

  // If an owner account already exists it must prove it owns the account (a
  // valid session for that user) *and* present the unused setup token.
  if (existing) {
    if (existing.role === 'owner' && existing.is_owner) {
      return res.status(409).json({ error: 'Owner account already claimed' });
    }
    if (!req.user || req.user.id !== existing.id) {
      return res.status(401).json({ error: 'Sign in to the existing account before claiming owner access' });
    }
    if (!checkPassword(parsed.data.password, existing.password_hash)) {
      // Either the token or the credentials are wrong; do not reveal which.
      return res.status(403).json({ error: 'Owner claim rejected' });
    }
    if (!consumeOwnerToken(parsed.data.token)) return res.status(403).json({ error: 'Owner claim rejected' });
    run("UPDATE users SET role = 'owner', is_owner = 1, updated_at = datetime('now') WHERE id = ?", existing.id);
    audit({ actorId: existing.id, action: 'owner.claim.promote', entity: 'user', entityId: existing.id, ip: req.ip });
    const user = get('SELECT * FROM users WHERE id = ?', existing.id);
    return res.json({ token: setSession(res, user), user: publicUser(user) });
  }

  if (!consumeOwnerToken(parsed.data.token)) return res.status(403).json({ error: 'Owner claim rejected' });
  const email = parsed.data.email?.trim() || null;
  run(
    `INSERT INTO users (username, email, password_hash, display_name, role, is_owner)
     VALUES (?, ?, ?, ?, 'owner', 1)`,
    env.OWNER_USERNAME,
    email,
    hashPassword(parsed.data.password),
    parsed.data.displayName?.trim() || env.OWNER_USERNAME,
  );
  const user = get('SELECT * FROM users WHERE username = ?', env.OWNER_USERNAME);
  audit({ actorId: user.id, action: 'owner.claim.create', entity: 'user', entityId: user.id, ip: req.ip });
  res.status(201).json({ token: setSession(res, user), user: publicUser(user) });
});

/** Owner-only: re-issue a setup token (e.g. after a lost claim). */
router.post('/owner/reissue', requireAuth, (req, res) => {
  if (req.user!.role !== 'owner') return res.status(403).json({ error: 'Owner only' });
  const { needsClaim } = ensureOwnerSetup(() => {});
  audit({ actorId: req.user!.id, action: 'owner.token.reissue', entity: 'owner_setup', ip: req.ip });
  res.json({ ok: true, pending: needsClaim });
});

const profileSchema = z.object({
  displayName: z.string().min(1).max(60).optional(),
  bio: z.string().max(500).optional(),
  avatarUrl: z.string().url().max(500).optional().or(z.literal('')),
});

router.patch('/me', requireAuth, (req, res) => {
  const parsed = profileSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
  const id = req.user!.id;
  if (parsed.data.displayName) run('UPDATE users SET display_name = ? WHERE id = ?', parsed.data.displayName, id);
  if (parsed.data.bio !== undefined) run('UPDATE users SET bio = ? WHERE id = ?', parsed.data.bio, id);
  if (parsed.data.avatarUrl !== undefined)
    run('UPDATE users SET avatar_url = ? WHERE id = ?', parsed.data.avatarUrl || null, id);
  run("UPDATE users SET updated_at = datetime('now') WHERE id = ?", id);
  const row = get('SELECT * FROM users WHERE id = ?', id);
  audit({ actorId: id, action: 'user.update', entity: 'user', entityId: id, after: parsed.data, ip: req.ip });
  res.json({ user: publicUser(row) });
});

const passwordSchema = z.object({ currentPassword: z.string().min(1), newPassword: z.string().min(8).max(200) });

router.post('/me/password', requireAuth, authLimiter, (req, res) => {
  const parsed = passwordSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid input' });
  const row = get('SELECT * FROM users WHERE id = ?', req.user!.id);
  if (!row || !checkPassword(parsed.data.currentPassword, row.password_hash)) {
    return res.status(403).json({ error: 'Current password is incorrect' });
  }
  run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(parsed.data.newPassword), req.user!.id);
  audit({ actorId: req.user!.id, action: 'user.password.change', entity: 'user', entityId: req.user!.id, ip: req.ip });
  res.json({ ok: true });
});

/** Account deletion (GDPR-ish): anonymises and removes personal data. */
router.delete('/me', requireAuth, (req, res) => {
  const id = req.user!.id;
  if (req.user!.role === 'owner') return res.status(400).json({ error: 'The owner account cannot be deleted' });
  run('DELETE FROM likes WHERE user_id = ?', id);
  run('DELETE FROM playlist_items WHERE playlist_id IN (SELECT id FROM playlists WHERE user_id = ?)', id);
  run('DELETE FROM playlists WHERE user_id = ?', id);
  run('DELETE FROM integrations WHERE user_id = ?', id);
  run('DELETE FROM era_follows WHERE user_id = ?', id);
  run(
    "UPDATE users SET deleted_at = datetime('now'), email = NULL, avatar_url = NULL, bio = NULL, display_name = 'Deleted user' WHERE id = ?",
    id,
  );
  audit({ actorId: id, action: 'user.delete', entity: 'user', entityId: id, ip: req.ip });
  res.clearCookie('cartifm_session');
  res.json({ ok: true });
});

router.get('/users/:username', (req, res) => {
  const row = get('SELECT * FROM users WHERE username = ? AND deleted_at IS NULL', String(req.params.username).toLowerCase());
  if (!row) return res.status(404).json({ error: 'User not found' });
  const publicFields = publicUser(row);
  const stats = get(
    `SELECT COUNT(*) AS plays, COALESCE(SUM(ms_played), 0) AS ms FROM play_events WHERE user_id = ?`,
    row.id,
  );
  const favorites = all(
    `SELECT s.title, s.id, e.slug AS era_slug FROM likes l JOIN songs s ON s.id = l.song_id
     LEFT JOIN eras e ON e.id = s.era_id WHERE l.user_id = ? ORDER BY l.created_at DESC LIMIT 6`,
    row.id,
  );
  const playlists = all('SELECT id, name, cover_url, is_public FROM playlists WHERE user_id = ? AND is_public = 1', row.id);
  const topEras = all(
    `SELECT e.slug, e.name, COUNT(*) AS plays FROM play_events p
     JOIN songs s ON s.id = p.song_id JOIN eras e ON e.id = s.era_id
     WHERE p.user_id = ? GROUP BY e.id ORDER BY plays DESC LIMIT 4`,
    row.id,
  );
  res.json({
    user: { ...publicFields, email: undefined },
    stats: { plays: stats.plays, msPlayed: stats.ms },
    favorites,
    playlists,
    topEras,
  });
});

export default router;
