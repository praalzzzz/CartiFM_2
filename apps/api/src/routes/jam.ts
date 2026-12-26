import express from 'express';
import { all, get } from '../db.ts';
import { requireAuth } from '../auth.ts';
import { createSession, endSession, joinSession, sessionState } from '../services/jam.ts';

const router = express.Router();

router.post('/', requireAuth, (req, res) => {
  const state = createSession(req.user!, req.body?.name ? String(req.body.name) : undefined);
  res.status(201).json({ session: state });
});

router.get('/:code', (req, res) => {
  const session = get('SELECT * FROM jam_sessions WHERE code = ?', String(req.params.code).toUpperCase());
  if (!session) return res.status(404).json({ error: 'Session not found' });
  res.json({ session: sessionState(session.id) });
});

router.post('/:code/join', requireAuth, (req, res) => {
  const result = joinSession(String(req.params.code), req.user!);
  if ('error' in result) return res.status(404).json({ error: result.error });
  res.json({ session: result.state });
});

router.get('/:code/state', requireAuth, (req, res) => {
  const session = get('SELECT * FROM jam_sessions WHERE code = ?', String(req.params.code).toUpperCase());
  if (!session) return res.status(404).json({ error: 'Session not found' });
  res.json({ session: sessionState(session.id) });
});

router.delete('/:code', requireAuth, (req, res) => {
  const session = get('SELECT * FROM jam_sessions WHERE code = ?', String(req.params.code).toUpperCase());
  if (!session) return res.status(404).json({ error: 'Session not found' });
  if (session.host_user_id !== req.user!.id && req.user!.role !== 'owner') {
    return res.status(403).json({ error: 'Only the host can end the session' });
  }
  res.json({ session: endSession(session.id) });
});

router.get('/', (_req, res) => {
  const sessions = all(
    `SELECT js.code, js.name, js.status, js.is_playing, u.username AS host,
       (SELECT COUNT(*) FROM jam_participants p WHERE p.session_id = js.id) AS participants
     FROM jam_sessions js LEFT JOIN users u ON u.id = js.host_user_id
     WHERE js.status = 'open' ORDER BY js.updated_at DESC LIMIT 20`,
  );
  res.json({ sessions });
});

export default router;
