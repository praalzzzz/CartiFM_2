/** Audit trail (change history + undo) and key/value settings. */
import { all, get, run } from './db.ts';
import { json, jsonParse } from './lib/util.ts';

export function audit(input: {
  actorId?: number | null;
  action: string;
  entity: string;
  entityId?: string | number | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
}) {
  run(
    `INSERT INTO audit_log (actor_id, action, entity, entity_id, before, after, ip)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    input.actorId ?? null,
    input.action,
    input.entity,
    input.entityId == null ? null : String(input.entityId),
    input.before == null ? null : json(input.before),
    input.after == null ? null : json(input.after),
    input.ip ?? null,
  );
}

export function auditList(limit = 60, entity?: string) {
  const rows = entity
    ? all(
        `SELECT a.*, u.username FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
         WHERE a.entity = ? ORDER BY a.id DESC LIMIT ?`,
        entity,
        limit,
      )
    : all(
        `SELECT a.*, u.username FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
         ORDER BY a.id DESC LIMIT ?`,
        limit,
      );
  return rows.map((r) => ({
    id: r.id,
    actor: r.username ?? 'system',
    action: r.action,
    entity: r.entity,
    entityId: r.entity_id,
    before: jsonParse(r.before, null),
    after: jsonParse(r.after, null),
    createdAt: r.created_at,
  }));
}

const DEFAULT_SETTINGS: Record<string, unknown> = {
  siteTitle: 'CartiFM',
  tagline: 'The archive of a generation',
  heroEraSlug: 'music-v3',
  accentColor: '#ff2d2d',
  allowSignups: true,
  scrobblingEnabled: true,
  announcementBanner: true,
  audioProxyEnabled: true,
};

export function getSetting<T = unknown>(key: string, fallback?: T): T {
  const row = get('SELECT value FROM settings WHERE key = ?', key);
  if (!row) return (fallback ?? (DEFAULT_SETTINGS[key] as T)) as T;
  return jsonParse<T>(row.value, (fallback ?? DEFAULT_SETTINGS[key]) as T);
}

export function setSetting(key: string, value: unknown) {
  run(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
    key,
    json(value),
  );
}

export function allSettings() {
  const out: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const row of all('SELECT key, value FROM settings')) out[row.key] = jsonParse(row.value, null);
  return out;
}
