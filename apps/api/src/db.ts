/**
 * CartiFM data model (SQLite via node:sqlite).
 *
 * Design notes
 * ------------
 * - `songs` stores ONE row per *recording version*. Rows belonging to the same
 *   underlying song share a `group_key`; exactly one row per group is flagged
 *   `is_primary = 1` (the version the catalog plays by default). Nothing is
 *   ever destroyed: alternate versions stay queryable and reachable through the
 *   version selector.
 * - `song_sources` keeps every audio URL we ever saw for a version, including
 *   which tracker it came from and whether it is the currently selected source.
 * - `manual_fields` (JSON) records field names that were edited by a human. The
 *   tracker synchronizer is not allowed to overwrite those fields.
 * - `audit_log` is append-only and powers change history + undo.
 */
import fs from 'node:fs';
import path from 'node:path';
import { env } from './env.ts';

const { DatabaseSync } = (await import('node:sqlite')) as any;

fs.mkdirSync(path.dirname(env.DB_PATH), { recursive: true });

export const db = new DatabaseSync(env.DB_PATH);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA busy_timeout = 5000;');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT NOT NULL UNIQUE,
  email         TEXT UNIQUE,
  password_hash TEXT NOT NULL,
  display_name  TEXT NOT NULL,
  avatar_url    TEXT,
  bio           TEXT,
  role          TEXT NOT NULL DEFAULT 'member',
  badges        TEXT NOT NULL DEFAULT '[]',
  links         TEXT NOT NULL DEFAULT '{}',
  is_owner      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen_at  TEXT,
  deleted_at    TEXT
);

CREATE TABLE IF NOT EXISTS eras (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  slug            TEXT NOT NULL UNIQUE,
  name            TEXT NOT NULL,
  year            TEXT,
  description     TEXT,
  cover_url       TEXT,
  cover_source    TEXT,
  cover_attribution TEXT,
  accent          TEXT,
  sort_order      INTEGER NOT NULL DEFAULT 0,
  hide_when_empty INTEGER NOT NULL DEFAULT 1,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS albums (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  slug        TEXT NOT NULL UNIQUE,
  title       TEXT NOT NULL,
  era_id      INTEGER REFERENCES eras(id) ON DELETE SET NULL,
  year        TEXT,
  kind        TEXT NOT NULL DEFAULT 'sessions',
  description TEXT,
  cover_url   TEXT,
  cover_source TEXT,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS songs (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  slug             TEXT NOT NULL UNIQUE,
  title            TEXT NOT NULL,
  alt_titles       TEXT NOT NULL DEFAULT '[]',
  group_key        TEXT NOT NULL,
  version_label    TEXT,
  is_primary       INTEGER NOT NULL DEFAULT 0,
  era_id           INTEGER REFERENCES eras(id) ON DELETE SET NULL,
  album_id         INTEGER REFERENCES albums(id) ON DELETE SET NULL,
  track_number     INTEGER,
  producers        TEXT NOT NULL DEFAULT '[]',
  features         TEXT NOT NULL DEFAULT '[]',
  length_seconds   INTEGER,
  song_type        TEXT,
  availability     TEXT,
  quality          TEXT,
  recording_date   TEXT,
  tags             TEXT NOT NULL DEFAULT '[]',
  notes            TEXT,
  lyrics           TEXT,
  synced_lyrics    TEXT,
  selected_source_id INTEGER,
  status           TEXT NOT NULL DEFAULT 'active',
  merged_into_id   INTEGER,
  manual_fields    TEXT NOT NULL DEFAULT '[]',
  origin           TEXT NOT NULL DEFAULT 'tracker',
  import_date      TEXT NOT NULL DEFAULT (datetime('now')),
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT NOT NULL DEFAULT (datetime('now')),
  play_count       INTEGER NOT NULL DEFAULT 0,
  like_count       INTEGER NOT NULL DEFAULT 0,
  bpm              REAL,
  musical_key      TEXT
);
CREATE INDEX IF NOT EXISTS idx_songs_group ON songs(group_key);
CREATE INDEX IF NOT EXISTS idx_songs_era ON songs(era_id);
CREATE INDEX IF NOT EXISTS idx_songs_primary ON songs(is_primary, status);
CREATE INDEX IF NOT EXISTS idx_songs_title ON songs(title);

CREATE TABLE IF NOT EXISTS song_sources (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  song_id         INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  url             TEXT NOT NULL,
  host            TEXT,
  source_tracker  TEXT,
  quality         TEXT,
  availability    TEXT,
  song_type       TEXT,
  length_seconds  INTEGER,
  score           REAL NOT NULL DEFAULT 0,
  is_selected     INTEGER NOT NULL DEFAULT 0,
  status          TEXT NOT NULL DEFAULT 'unknown',
  status_detail   TEXT,
  last_checked_at TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sources_song ON song_sources(song_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sources_unique ON song_sources(song_id, url);

CREATE TABLE IF NOT EXISTS playlists (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  description TEXT,
  cover_url   TEXT,
  is_public   INTEGER NOT NULL DEFAULT 1,
  is_system   INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS playlist_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  song_id     INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  position    INTEGER NOT NULL DEFAULT 0,
  added_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_playlist_items ON playlist_items(playlist_id, position);

CREATE TABLE IF NOT EXISTS likes (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  song_id    INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, song_id)
);

CREATE TABLE IF NOT EXISTS era_follows (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  era_id     INTEGER NOT NULL REFERENCES eras(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, era_id)
);

CREATE TABLE IF NOT EXISTS play_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  song_id     INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  played_at   TEXT NOT NULL DEFAULT (datetime('now')),
  ms_played   INTEGER NOT NULL DEFAULT 0,
  completed   INTEGER NOT NULL DEFAULT 0,
  skipped     INTEGER NOT NULL DEFAULT 0,
  source      TEXT NOT NULL DEFAULT 'web'
);
CREATE INDEX IF NOT EXISTS idx_play_events_user ON play_events(user_id, played_at);
CREATE INDEX IF NOT EXISTS idx_play_events_song ON play_events(song_id);

CREATE TABLE IF NOT EXISTS announcements (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  image_url  TEXT,
  category   TEXT NOT NULL DEFAULT 'general',
  priority   INTEGER NOT NULL DEFAULT 0,
  pinned     INTEGER NOT NULL DEFAULT 0,
  status     TEXT NOT NULL DEFAULT 'published',
  publish_at TEXT NOT NULL DEFAULT (datetime('now')),
  author_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS jam_sessions (
  id             TEXT PRIMARY KEY,
  code           TEXT NOT NULL UNIQUE,
  host_user_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  name           TEXT NOT NULL DEFAULT 'CartiFM Jam',
  status         TEXT NOT NULL DEFAULT 'open',
  current_song_id INTEGER REFERENCES songs(id) ON DELETE SET NULL,
  position_ms    INTEGER NOT NULL DEFAULT 0,
  is_playing     INTEGER NOT NULL DEFAULT 0,
  host_only      INTEGER NOT NULL DEFAULT 1,
  updated_at     TEXT NOT NULL DEFAULT (datetime('now')),
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS jam_participants (
  session_id TEXT NOT NULL REFERENCES jam_sessions(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       TEXT NOT NULL DEFAULT 'listener',
  joined_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (session_id, user_id)
);

CREATE TABLE IF NOT EXISTS jam_queue (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES jam_sessions(id) ON DELETE CASCADE,
  song_id    INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  added_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  votes      INTEGER NOT NULL DEFAULT 0,
  position   INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS integrations (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider   TEXT NOT NULL,
  config     TEXT NOT NULL DEFAULT '{}',
  enabled    INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, provider)
);

CREATE TABLE IF NOT EXISTS sync_runs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  source      TEXT NOT NULL,
  status      TEXT NOT NULL,
  imported    INTEGER NOT NULL DEFAULT 0,
  updated     INTEGER NOT NULL DEFAULT 0,
  skipped     INTEGER NOT NULL DEFAULT 0,
  message     TEXT,
  started_at  TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at TEXT
);

CREATE TABLE IF NOT EXISTS audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action     TEXT NOT NULL,
  entity     TEXT NOT NULL,
  entity_id  TEXT,
  before     TEXT,
  after      TEXT,
  ip         TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at DESC);

CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS owner_setup (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  used_at    TEXT,
  used_by    INTEGER REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS rate_events (
  bucket     TEXT NOT NULL,
  ts         INTEGER NOT NULL
);
`;

export function migrate() {
  db.exec(SCHEMA);
}

migrate();

export type Row = Record<string, any>;

export const all = (sql: string, ...params: any[]): Row[] => db.prepare(sql).all(...params) as Row[];
export const get = (sql: string, ...params: any[]): Row | undefined =>
  db.prepare(sql).get(...params) as Row | undefined;
export const run = (sql: string, ...params: any[]) => db.prepare(sql).run(...params);
export const tx = <T>(fn: () => T): T => {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {}
    throw err;
  }
};
