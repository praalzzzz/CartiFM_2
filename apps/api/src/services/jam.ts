/**
 * CartiFM Jam — synchronised group listening over Socket.IO.
 *
 * State lives in SQLite (so a rejoin restores the session) and is broadcast to
 * every participant. Playback control is gated by `host_only`: when it is on,
 * only the host (or a transferred host) can play/pause/seek/skip.
 */
import crypto from 'node:crypto';
import type { Server, Socket } from 'socket.io';
import { all, get, run } from '../db.ts';
import { verifyToken, loadUser, type AuthUser } from '../auth.ts';
import { toSongDTO } from '../music/catalog.ts';

const SONG_FIELDS = `
  s.*, e.slug AS era_slug, e.name AS era_name, e.accent AS era_accent, e.cover_url AS era_cover,
  al.slug AS album_slug, al.title AS album_title,
  (SELECT COUNT(*) FROM song_sources ss WHERE ss.song_id = s.id) AS source_count,
  (SELECT COUNT(*) FROM songs v WHERE v.group_key = s.group_key AND v.status != 'removed') AS version_count,
  (SELECT url FROM song_sources ss WHERE ss.song_id = s.id AND ss.is_selected = 1 LIMIT 1) AS audio_url,
  (SELECT status FROM song_sources ss WHERE ss.song_id = s.id AND ss.is_selected = 1 LIMIT 1) AS audio_status,
  (SELECT host FROM song_sources ss WHERE ss.song_id = s.id AND ss.is_selected = 1 LIMIT 1) AS audio_host
`;

const makeCode = (): string => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) code += alphabet[crypto.randomInt(alphabet.length)];
  return get('SELECT id FROM jam_sessions WHERE code = ?', code) ? makeCode() : code;
};

export function createSession(host: AuthUser, name?: string) {
  const id = crypto.randomUUID();
  const code = makeCode();
  run(
    'INSERT INTO jam_sessions (id, code, host_user_id, name) VALUES (?, ?, ?, ?)',
    id,
    code,
    host.id,
    name?.slice(0, 80) ?? `${host.displayName}'s Jam`,
  );
  run("INSERT INTO jam_participants (session_id, user_id, role) VALUES (?, ?, 'host')", id, host.id);
  return sessionState(id);
}

export function joinSession(code: string, user: AuthUser) {
  const session = get('SELECT * FROM jam_sessions WHERE code = ?', code.toUpperCase());
  if (!session) return { error: 'Session not found' as const };
  if (session.status !== 'open') return { error: 'Session has ended' as const };
  const existing = get('SELECT * FROM jam_participants WHERE session_id = ? AND user_id = ?', session.id, user.id);
  if (!existing) {
    run("INSERT INTO jam_participants (session_id, user_id, role) VALUES (?, ?, 'listener')", session.id, user.id);
  }
  return { state: sessionState(session.id) };
}

export function sessionState(sessionId: string) {
  const session = get('SELECT * FROM jam_sessions WHERE id = ?', sessionId);
  if (!session) return null;
  const participants = all(
    `SELECT p.user_id, p.role, p.joined_at, u.username, u.display_name, u.avatar_url
     FROM jam_participants p JOIN users u ON u.id = p.user_id WHERE p.session_id = ? ORDER BY p.joined_at ASC`,
    sessionId,
  ).map((p) => ({
    userId: p.user_id,
    role: p.role,
    username: p.username,
    displayName: p.display_name,
    avatarUrl: p.avatar_url,
    joinedAt: p.joined_at,
  }));
  const queue = all(
    `SELECT q.id, q.song_id, q.votes, q.position, q.added_by, u.username AS added_by_username
     FROM jam_queue q LEFT JOIN users u ON u.id = q.added_by WHERE q.session_id = ? ORDER BY q.position ASC, q.id ASC`,
    sessionId,
  ).map((q) => {
    const song = get(`${SONG_FIELDS} FROM songs s LEFT JOIN eras e ON e.id = s.era_id LEFT JOIN albums al ON al.id = s.album_id WHERE s.id = ?`, q.song_id);
    return {
      id: q.id,
      songId: q.song_id,
      votes: q.votes,
      addedBy: q.added_by_username,
      song: song ? toSongDTO(song) : null,
    };
  });
  const current = session.current_song_id
    ? get(`${SONG_FIELDS} FROM songs s LEFT JOIN eras e ON e.id = s.era_id LEFT JOIN albums al ON al.id = s.album_id WHERE s.id = ?`, session.current_song_id)
    : null;
  const hostUser = session.host_user_id ? get('SELECT username, display_name FROM users WHERE id = ?', session.host_user_id) : null;
  return {
    id: session.id,
    code: session.code,
    name: session.name,
    status: session.status,
    hostUserId: session.host_user_id,
    hostName: hostUser?.display_name ?? hostUser?.username ?? null,
    hostOnly: !!session.host_only,
    isPlaying: !!session.is_playing,
    positionMs: session.position_ms,
    updatedAt: session.updated_at,
    serverTime: Date.now(),
    currentSong: current ? toSongDTO(current) : null,
    queue,
    participants,
  };
}

export function updatePlayback(
  sessionId: string,
  patch: { currentSongId?: number | null; isPlaying?: boolean; positionMs?: number },
) {
  const session = get('SELECT * FROM jam_sessions WHERE id = ?', sessionId);
  if (!session) return null;
  if (patch.currentSongId !== undefined)
    run('UPDATE jam_sessions SET current_song_id = ? WHERE id = ?', patch.currentSongId, sessionId);
  if (patch.isPlaying !== undefined) run('UPDATE jam_sessions SET is_playing = ? WHERE id = ?', patch.isPlaying ? 1 : 0, sessionId);
  if (patch.positionMs !== undefined)
    run('UPDATE jam_sessions SET position_ms = ? WHERE id = ?', Math.max(0, Math.round(patch.positionMs)), sessionId);
  run("UPDATE jam_sessions SET updated_at = datetime('now') WHERE id = ?", sessionId);
  return sessionState(sessionId);
}

export function addToQueue(sessionId: string, songId: number, userId: number) {
  const session = get('SELECT id FROM jam_sessions WHERE id = ?', sessionId);
  if (!session) return null;
  const max = get('SELECT COALESCE(MAX(position), 0) AS p FROM jam_queue WHERE session_id = ?', sessionId).p;
  run(
    'INSERT INTO jam_queue (session_id, song_id, added_by, position) VALUES (?, ?, ?, ?)',
    sessionId,
    songId,
    userId,
    max + 1,
  );
  const queue = sessionState(sessionId)!.queue;
  const first = queue[0];
  if (first && !get('SELECT current_song_id FROM jam_sessions WHERE id = ?', sessionId).current_song_id) {
    updatePlayback(sessionId, { currentSongId: first.songId, positionMs: 0, isPlaying: false });
  }
  return sessionState(sessionId);
}

export function voteQueueItem(sessionId: string, itemId: number, delta = 1) {
  run('UPDATE jam_queue SET votes = votes + ? WHERE id = ? AND session_id = ?', delta, itemId, sessionId);
  run(
    `UPDATE jam_queue SET position = (
       SELECT COUNT(*) FROM jam_queue q2 WHERE q2.session_id = jam_queue.session_id
       AND (q2.votes > jam_queue.votes OR (q2.votes = jam_queue.votes AND q2.id < jam_queue.id))
     ) WHERE session_id = ?`,
    sessionId,
  );
  return sessionState(sessionId);
}

export function removeFromQueue(sessionId: string, itemId: number) {
  run('DELETE FROM jam_queue WHERE id = ? AND session_id = ?', itemId, sessionId);
  return sessionState(sessionId);
}

export function transferHost(sessionId: string, toUserId: number) {
  const session = get('SELECT * FROM jam_sessions WHERE id = ?', sessionId);
  if (!session) return null;
  if (!get('SELECT user_id FROM jam_participants WHERE session_id = ? AND user_id = ?', sessionId, toUserId)) return null;
  run('UPDATE jam_sessions SET host_user_id = ? WHERE id = ?', toUserId, sessionId);
  run("UPDATE jam_participants SET role = 'listener' WHERE session_id = ?", sessionId);
  run("UPDATE jam_participants SET role = 'host' WHERE session_id = ? AND user_id = ?", sessionId, toUserId);
  return sessionState(sessionId);
}

export function endSession(sessionId: string) {
  run("UPDATE jam_sessions SET status = 'ended', is_playing = 0 WHERE id = ?", sessionId);
  return sessionState(sessionId);
}

/** Wire the /jam namespace. */
export function registerJamSockets(io: Server) {
  const jam = io.of('/jam');

  jam.use((socket, next) => {
    const token =
      (socket.handshake.auth?.token as string | undefined) ??
      parseCookie(socket.handshake.headers.cookie ?? '')['cartifm_session'];
    if (!token) return next(new Error('Authentication required'));
    const payload = verifyToken(token);
    if (!payload) return next(new Error('Invalid session'));
    const user = loadUser(payload.sub);
    if (!user) return next(new Error('Unknown user'));
    (socket.data as any).user = user;
    next();
  });

  jam.on('connection', (socket: Socket) => {
    const user = (socket.data as any).user as AuthUser;
    let currentSession: string | null = null;

    const broadcast = () => {
      if (!currentSession) return;
      const state = sessionState(currentSession);
      if (state) jam.to(currentSession!).emit('jam:state', state);
    };

    const canControl = () => {
      if (!currentSession) return false;
      const session = get('SELECT * FROM jam_sessions WHERE id = ?', currentSession);
      if (!session) return false;
      if (!session.host_only) return true;
      return session.host_user_id === user.id;
    };

    socket.on('jam:join', (payload: { code?: string }, ack?: (res: unknown) => void) => {
      const code = String(payload?.code ?? '').toUpperCase();
      const result = joinSession(code, user);
      if ('error' in result) {
        ack?.({ error: result.error });
        return;
      }
      currentSession = result.state!.id;
      socket.join(currentSession);
      ack?.({ state: result.state });
      broadcast();
    });

    socket.on('jam:control', (payload: { action: string; positionMs?: number; songId?: number }, ack?: (r: unknown) => void) => {
      if (!currentSession) return ack?.({ error: 'Not in a session' });
      if (!canControl()) return ack?.({ error: 'Only the host can control playback' });
      const state = sessionState(currentSession);
      if (!state) return ack?.({ error: 'Session missing' });
      const action = payload?.action;
      if (action === 'play') updatePlayback(currentSession, { isPlaying: true });
      else if (action === 'pause') updatePlayback(currentSession, { isPlaying: false });
      else if (action === 'seek') updatePlayback(currentSession, { positionMs: payload.positionMs ?? 0 });
      else if (action === 'next') {
        const queue = state.queue;
        const index = queue.findIndex((q) => q.songId === state.currentSong?.id);
        const next = queue[index + 1] ?? queue[0];
        if (next) updatePlayback(currentSession, { currentSongId: next.songId, positionMs: 0, isPlaying: true });
      } else if (action === 'setSong' && payload.songId) {
        updatePlayback(currentSession, { currentSongId: payload.songId, positionMs: 0, isPlaying: true });
      }
      broadcast();
      ack?.({ ok: true });
    });

    socket.on('jam:queue:add', (payload: { songId: number }, ack?: (r: unknown) => void) => {
      if (!currentSession) return ack?.({ error: 'Not in a session' });
      if (!payload?.songId || !get('SELECT id FROM songs WHERE id = ?', payload.songId)) return ack?.({ error: 'Unknown song' });
      addToQueue(currentSession, payload.songId, user.id);
      broadcast();
      ack?.({ ok: true });
    });

    socket.on('jam:queue:vote', (payload: { itemId: number; delta?: number }, ack?: (r: unknown) => void) => {
      if (!currentSession) return ack?.({ error: 'Not in a session' });
      voteQueueItem(currentSession, Number(payload?.itemId), payload?.delta === -1 ? -1 : 1);
      broadcast();
      ack?.({ ok: true });
    });

    socket.on('jam:queue:remove', (payload: { itemId: number }, ack?: (r: unknown) => void) => {
      if (!currentSession) return ack?.({ error: 'Not in a session' });
      const session = get('SELECT * FROM jam_sessions WHERE id = ?', currentSession);
      if (session.host_user_id !== user.id) return ack?.({ error: 'Only the host can remove queue items' });
      removeFromQueue(currentSession, Number(payload?.itemId));
      broadcast();
      ack?.({ ok: true });
    });

    socket.on('jam:host', (payload: { userId: number }, ack?: (r: unknown) => void) => {
      if (!currentSession) return ack?.({ error: 'Not in a session' });
      const session = get('SELECT * FROM jam_sessions WHERE id = ?', currentSession);
      if (session.host_user_id !== user.id) return ack?.({ error: 'Only the host can transfer host' });
      transferHost(currentSession, Number(payload?.userId));
      broadcast();
      ack?.({ ok: true });
    });

    socket.on('jam:leave', () => {
      if (!currentSession) return;
      socket.leave(currentSession);
      run('DELETE FROM jam_participants WHERE session_id = ? AND user_id = ?', currentSession, user.id);
      broadcast();
      currentSession = null;
    });

    socket.on('disconnect', () => {
      // Participants stay in the session so their queue additions survive a refresh.
    });
  });

  return jam;
}

function parseCookie(header: string): Record<string, string> {
  return header.split(';').reduce<Record<string, string>>((acc, part) => {
    const [k, ...rest] = part.trim().split('=');
    if (k) acc[k] = decodeURIComponent(rest.join('='));
    return acc;
  }, {});
}
