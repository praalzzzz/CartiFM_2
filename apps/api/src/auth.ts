/**
 * Authentication + authorization.
 *
 * - Passwords: bcrypt (12 rounds).
 * - Sessions: signed JWT in an httpOnly cookie (and Bearer support for the
 *   desktop/mobile clients).
 * - Authorization is enforced server-side only. The Owner role can never be
 *   granted through an API call that a normal user can reach.
 * - Owner bootstrap: a one-time token is generated on first boot, hashed at
 *   rest, printed only to the server log and consumed by a single claim call.
 */
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { NextFunction, Request, Response } from 'express';
import { all, get, run } from './db.ts';
import { env } from './env.ts';
import { jsonParse } from './lib/util.ts';
import { audit } from './settings.ts';

export type Role = 'owner' | 'admin' | 'announcer' | 'moderator' | 'supporter' | 'veteran' | 'member';

export const ROLES: Role[] = ['owner', 'admin', 'announcer', 'moderator', 'supporter', 'veteran', 'member'];

export type Permission =
  | 'catalog.manage'
  | 'album.manage'
  | 'user.manage'
  | 'role.assign'
  | 'announcement.manage'
  | 'settings.manage'
  | 'integration.manage'
  | 'sync.run'
  | 'lyrics.manage'
  | 'jam.moderate';

const ROLE_PERMISSIONS: Record<Role, Permission[] | ['*']> = {
  owner: ['*'],
  admin: [
    'catalog.manage',
    'album.manage',
    'user.manage',
    'announcement.manage',
    'integration.manage',
    'sync.run',
    'lyrics.manage',
    'jam.moderate',
  ],
  announcer: ['announcement.manage', 'lyrics.manage'],
  moderator: ['announcement.manage', 'jam.moderate', 'lyrics.manage'],
  supporter: [],
  veteran: [],
  member: [],
};

export function hasPermission(role: Role, permission: Permission): boolean {
  const perms: string[] = ROLE_PERMISSIONS[role] ?? [];
  return perms.includes('*') || perms.includes(permission);
}

export type AuthUser = {
  id: number;
  username: string;
  displayName: string;
  role: Role;
  isOwner: boolean;
  avatarUrl: string | null;
  permissions: Permission[] | ['*'];
};

export const publicUser = (row: any): AuthUser & Record<string, any> => ({
  id: row.id,
  username: row.username,
  displayName: row.display_name ?? row.username,
  avatarUrl: row.avatar_url ?? null,
  bio: row.bio ?? null,
  role: row.role as Role,
  isOwner: !!row.is_owner,
  badges: jsonParse<string[]>(row.badges, []),
  createdAt: row.created_at,
  permissions: ROLE_PERMISSIONS[row.role as Role] ?? [],
});

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      token?: string;
    }
  }
}

export const signToken = (user: { id: number; username: string; role: string; is_owner: number }) =>
  jwt.sign(
    { sub: user.id, username: user.username, role: user.role, owner: !!user.is_owner },
    env.JWT_SECRET,
    { expiresIn: env.SESSION_TTL },
  );

export function verifyToken(token: string): { sub: number } | null {
  try {
    return jwt.verify(token, env.JWT_SECRET) as unknown as { sub: number };
  } catch {
    return null;
  }
}

export function loadUser(id: number): AuthUser | null {
  const row = get('SELECT * FROM users WHERE id = ? AND deleted_at IS NULL', id);
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role as Role,
    isOwner: !!row.is_owner,
    avatarUrl: row.avatar_url,
    permissions: ROLE_PERMISSIONS[row.role as Role] ?? [],
  };
}

export function attachUser(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  const bearer = header?.startsWith('Bearer ') ? header.slice(7) : null;
  const cookieToken = (req as any).cookies?.cartifm_session ?? null;
  const token = bearer || cookieToken;
  if (token) {
    const payload = verifyToken(token);
    if (payload?.sub) {
      const user = loadUser(payload.sub);
      if (user) {
        req.user = user;
        req.token = token;
      }
    }
  }
  next();
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.user) return res.status(401).json({ error: 'Authentication required' });
  next();
}

export function requirePermission(permission: Permission) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) return res.status(401).json({ error: 'Authentication required' });
    if (!hasPermission(req.user.role, permission)) {
      return res.status(403).json({ error: `Missing permission: ${permission}` });
    }
    next();
  };
}

export const requireOwner = (req: Request, res: Response, next: NextFunction) => {
  if (!req.user) return res.status(401).json({ error: 'Authentication required' });
  if (req.user.role !== 'owner') return res.status(403).json({ error: 'Owner only' });
  next();
};

export const hashPassword = (password: string) => bcrypt.hashSync(password, 12);
export const checkPassword = (password: string, hash: string) => bcrypt.compareSync(password, hash);

const USERNAME_RE = /^[a-z0-9_.]{3,24}$/;

export function validateUsername(username: string): string | null {
  const normalized = String(username ?? '').toLowerCase().trim();
  if (!USERNAME_RE.test(normalized)) return 'Username must be 3-24 characters (a-z, 0-9, _ or .)';
  return null;
}

export function validatePassword(password: string): string | null {
  if (typeof password !== 'string' || password.length < 8) return 'Password must be at least 8 characters';
  if (password.length > 200) return 'Password is too long';
  return null;
}

// ---------------------------------------------------------------------------
// Owner bootstrap
// ---------------------------------------------------------------------------

const sha256 = (v: string) => crypto.createHash('sha256').update(v).digest('hex');

/**
 * Ensure the owner account can be claimed. If `OWNER_USERNAME` already exists
 * with an owner role we do nothing. Otherwise a single-use setup token is
 * created (hashed at rest) and printed to the server log exactly once.
 */
export function ensureOwnerSetup(log: (msg: string) => void = console.log): {
  needsClaim: boolean;
  ownerExists: boolean;
} {
  const owner = get('SELECT * FROM users WHERE username = ? AND deleted_at IS NULL', env.OWNER_USERNAME);
  const isOwner = !!owner && owner.role === 'owner' && !!owner.is_owner;
  if (isOwner) return { needsClaim: false, ownerExists: true };

  // Deployment-configured bootstrap (see env.OWNER_BOOTSTRAP_PASSWORD). Only ever runs on the
  // server, only for OWNER_USERNAME, and only while no owner exists.
  if (env.OWNER_BOOTSTRAP_PASSWORD) {
    if (!owner) {
      run(
        `INSERT INTO users (username, email, password_hash, display_name, role, is_owner, bio)
         VALUES (?, NULL, ?, ?, 'owner', 1, 'CartiFM owner')`,
        env.OWNER_USERNAME,
        hashPassword(env.OWNER_BOOTSTRAP_PASSWORD),
        env.OWNER_USERNAME,
      );
      const created = get('SELECT * FROM users WHERE username = ?', env.OWNER_USERNAME);
      run("UPDATE owner_setup SET used_at = datetime('now') WHERE used_at IS NULL");
      audit({ actorId: created.id, action: 'owner.bootstrap.create', entity: 'user', entityId: created.id });
      log(`[cartifm] owner account "${env.OWNER_USERNAME}" created from OWNER_BOOTSTRAP_PASSWORD`);
      return { needsClaim: false, ownerExists: true };
    }
    // An account with that username already exists: promote it only if it proves it is the
    // same person, by presenting the configured password.
    if (checkPassword(env.OWNER_BOOTSTRAP_PASSWORD, owner.password_hash)) {
      run("UPDATE users SET role = 'owner', is_owner = 1, updated_at = datetime('now') WHERE id = ?", owner.id);
      run("UPDATE owner_setup SET used_at = datetime('now') WHERE used_at IS NULL");
      audit({ actorId: owner.id, action: 'owner.bootstrap.promote', entity: 'user', entityId: owner.id });
      log(`[cartifm] existing account "${env.OWNER_USERNAME}" promoted to owner (password matched)`);
      return { needsClaim: false, ownerExists: true };
    }
    log(
      `[cartifm] "${env.OWNER_USERNAME}" exists but does not match OWNER_BOOTSTRAP_PASSWORD — ` +
        'owner access still requires the one-time setup token.',
    );
    return { needsClaim: true, ownerExists: true };
  }

  const active = get('SELECT * FROM owner_setup WHERE used_at IS NULL ORDER BY id DESC LIMIT 1');
  if (active) return { needsClaim: true, ownerExists: false };

  const token = env.OWNER_SETUP_TOKEN || crypto.randomBytes(24).toString('base64url');
  run('INSERT INTO owner_setup (token_hash) VALUES (?)', sha256(token));
  log('');
  log('  ┌───────────────────────────────────────────────────────────────┐');
  log('  │ CartiFM owner bootstrap                                       │');
  log('  │ The Owner account can be claimed exactly once with:           │');
  log(`  │   username: ${env.OWNER_USERNAME.padEnd(49)}│`);
  log(`  │   setup token: ${token.padEnd(46)}│`);
  log('  │ POST /api/auth/owner/claim  { token, password, username }     │');
  log('  │ The token is stored hashed and is single-use.                 │');
  log('  └───────────────────────────────────────────────────────────────┘');
  log('');
  return { needsClaim: true, ownerExists: !!owner };
}

export function consumeOwnerToken(token: string): boolean {
  if (!token) return false;
  const hash = sha256(token);
  const row = get('SELECT * FROM owner_setup WHERE token_hash = ? AND used_at IS NULL', hash);
  if (!row) return false;
  run("UPDATE owner_setup SET used_at = datetime('now') WHERE id = ?", row.id);
  return true;
}

/**
 * Owner wiring as the instance sees it. `bootstrapPasswordVerified` is the important one for
 * deployments: it hashes nothing and reveals nothing, it just confirms that the password the
 * deployment was configured with is the password the owner account actually accepts — which is
 * what makes "log in as the owner" verifiable without ever moving a secret around.
 */
export function ownerDiagnostics() {
  const owner = get(
    'SELECT id, username, role, is_owner, password_hash FROM users WHERE username = ? AND deleted_at IS NULL',
    env.OWNER_USERNAME,
  );
  return {
    username: env.OWNER_USERNAME,
    exists: !!owner,
    role: (owner?.role as string | undefined) ?? null,
    isOwner: !!owner?.is_owner,
    bootstrapConfigured: Boolean(env.OWNER_BOOTSTRAP_PASSWORD),
    bootstrapPasswordVerified:
      !!owner && Boolean(env.OWNER_BOOTSTRAP_PASSWORD) && checkPassword(env.OWNER_BOOTSTRAP_PASSWORD, owner.password_hash),
  };
}

export function ownerStatus() {
  const owner = get('SELECT id, username, role, is_owner FROM users WHERE username = ?', env.OWNER_USERNAME);
  const pending = get('SELECT id FROM owner_setup WHERE used_at IS NULL');
  const diag = ownerDiagnostics();
  return {
    ownerUsername: env.OWNER_USERNAME,
    claimed: !!owner && owner.role === 'owner',
    pendingSetup: !!pending,
    bootstrapConfigured: diag.bootstrapConfigured,
    bootstrapPasswordVerified: diag.bootstrapPasswordVerified,
  };
}

export function usersCount() {
  return get('SELECT COUNT(*) AS c FROM users').c as number;
}

export function listRoles() {
  return ROLES.map((role) => ({
    role,
    permissions: ROLE_PERMISSIONS[role],
    users: all('SELECT id, username FROM users WHERE role = ? AND deleted_at IS NULL', role).map((u) => ({
      id: u.id,
      username: u.username,
    })),
  }));
}
