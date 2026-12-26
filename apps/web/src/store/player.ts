import { create } from 'zustand';
import { api, streamUrl, type Song } from '../lib/api';
import engine, { DEFAULT_SETTINGS, EQ_PRESETS, type AudioSettings } from '../lib/audio';

type Repeat = 'off' | 'all' | 'one';

type PlayerState = {
  queue: Song[];
  index: number;
  song: Song | null;
  isPlaying: boolean;
  loading: boolean;
  position: number;
  duration: number;
  error: string | null;
  repeat: Repeat;
  shuffle: boolean;
  autoplayRadio: boolean;
  settings: AudioSettings;
  eqPresetName: string;
  likedIds: number[];
  recentIds: number[];
  fullOpen: boolean;
  queueOpen: boolean;
  eqOpen: boolean;
  proxyMode: 'proxy' | 'direct';
  lastErrorAt: number;

  init: () => void;
  play: (songs: Song[], index?: number) => void;
  playSong: (song: Song) => void;
  toggle: () => void;
  next: (auto?: boolean) => void;
  prev: () => void;
  seek: (seconds: number) => void;
  enqueue: (song: Song, opts?: { next?: boolean }) => void;
  removeFromQueue: (index: number) => void;
  clearQueue: () => void;
  jumpTo: (index: number) => void;
  setRepeat: (repeat: Repeat) => void;
  cycleRepeat: () => void;
  toggleShuffle: () => void;
  setSetting: <K extends keyof AudioSettings>(key: K, value: AudioSettings[K]) => void;
  applyEqPreset: (name: string) => void;
  saveEqPreset: (name: string) => void;
  deleteEqPreset: (name: string) => void;
  resetAudio: () => void;
  setLiked: (ids: number[]) => void;
  toggleLike: (song: Song) => Promise<void>;
  setFullOpen: (open: boolean) => void;
  setQueueOpen: (open: boolean) => void;
  setEqOpen: (open: boolean) => void;
  setProxyMode: (mode: 'proxy' | 'direct') => void;
  retry: () => void;
};

const SESSION_KEY = 'cartifm.session';
let playStartedAt = 0;
let listenedMs = 0;

const persistSession = (state: PlayerState) => {
  try {
    localStorage.setItem(
      SESSION_KEY,
      JSON.stringify({
        queue: state.queue.slice(0, 200),
        index: state.index,
        position: state.position,
        repeat: state.repeat,
        shuffle: state.shuffle,
      }),
    );
  } catch {
    /* ignore quota errors */
  }
};

const reportPlay = (song: Song | null, ctx: { completed?: boolean; skipped?: boolean } = {}) => {
  if (!song) return;
  const ms = Math.round(listenedMs);
  if (ms < 4000) return;
  api
    .post('/api/history', {
      songId: song.id,
      msPlayed: Math.min(ms, 6 * 60 * 60 * 1000),
      completed: Boolean(ctx.completed),
      skipped: Boolean(ctx.skipped),
      source: 'web',
    })
    .catch(() => {});
};

const mediaSessionSet = (song: Song | null, playing: boolean) => {
  const ms: any = navigator.mediaSession;
  if (!ms || !('metadata' in navigator)) return;
  if (song) {
    try {
      ms.metadata = new (window as any).MediaMetadata({
        title: song.title + (song.versionLabel ? ` [${song.versionLabel}]` : ''),
        artist: 'Playboi Carti',
        album: song.era?.name ?? 'CartiFM',
        artwork: song.era?.coverUrl ? [{ src: song.era.coverUrl, sizes: '512x512', type: 'image/svg+xml' }] : [],
      });
      ms.playbackState = playing ? 'playing' : 'paused';
    } catch {
      /* unsupported */
    }
  }
};

export const usePlayer = create<PlayerState>((set, get) => ({
  queue: [],
  index: 0,
  song: null,
  isPlaying: false,
  loading: false,
  position: 0,
  duration: 0,
  error: null,
  repeat: 'off',
  shuffle: false,
  autoplayRadio: true,
  settings: engine.settings,
  eqPresetName: 'Flat',
  likedIds: [],
  recentIds: [],
  fullOpen: false,
  queueOpen: false,
  eqOpen: false,
  proxyMode: 'proxy',
  lastErrorAt: 0,

  init: () => {
    engine.on('time', (t: number) => {
      listenedMs += 0;
      set({ position: t });
    });
    engine.on('duration', (d: number) => set({ duration: d }));
    engine.on('playing', () => set({ isPlaying: true, loading: false, error: null }));
    engine.on('paused', () => set({ isPlaying: false }));
    engine.on('error', (message: string) => {
      const state = get();
      // Automatic fallback: if the proxy fails, try the direct source once.
      if (state.proxyMode === 'proxy' && state.song && Date.now() - state.lastErrorAt > 1500) {
        set({ proxyMode: 'direct', lastErrorAt: Date.now(), error: `Proxy failed (${message}) — retrying direct` });
        const direct = streamUrl(state.song, 'direct');
        if (direct) engine.load(direct, { crossfade: 0 }).then(() => engine.play()).catch(() => {});
        return;
      }
      set({ isPlaying: false, loading: false, error: message, lastErrorAt: Date.now() });
    });
    engine.on('ended', () => get().next(true));

    // Restore the previous session (paused, at the same position).
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        if (Array.isArray(saved.queue) && saved.queue.length) {
          set({
            queue: saved.queue,
            index: Math.min(saved.index ?? 0, saved.queue.length - 1),
            song: saved.queue[Math.min(saved.index ?? 0, saved.queue.length - 1)],
            position: saved.position ?? 0,
            repeat: saved.repeat ?? 'off',
            shuffle: Boolean(saved.shuffle),
          });
        }
      }
    } catch {
      /* ignore */
    }

    const ms: any = navigator.mediaSession;
    if (ms) {
      try {
        ms.setActionHandler('play', () => get().toggle());
        ms.setActionHandler('pause', () => get().toggle());
        ms.setActionHandler('nexttrack', () => get().next());
        ms.setActionHandler('previoustrack', () => get().prev());
        ms.setActionHandler('seekto', (details: any) => get().seek(details.seekTime));
        ms.setActionHandler('seekbackward', () => get().seek(Math.max(0, get().position - 10)));
        ms.setActionHandler('seekforward', () => get().seek(get().position + 10));
      } catch {
        /* unsupported actions */
      }
    }
  },

  play: (songs, index = 0) => {
    if (!songs.length) return;
    const safeIndex = Math.max(0, Math.min(index, songs.length - 1));
    const song = songs[safeIndex];
    set({ queue: songs, index: safeIndex, song, loading: true, error: null, position: 0, duration: 0, proxyMode: 'proxy' });
    const url = streamUrl(song, get().proxyMode);
    if (!url) {
      set({ loading: false, error: `${song.title} has no playable source` });
      return;
    }
    playStartedAt = Date.now();
    listenedMs = 0;
    engine.load(url, { crossfade: get().settings.crossfade }).then((duration) => {
      set({ duration: duration || song.lengthSeconds || 0, isPlaying: true });
    });
    mediaSessionSet(song, true);
    const nextSong = songs[safeIndex + 1];
    engine.preload(nextSong ? streamUrl(nextSong, get().proxyMode) : null);
    persistSession(get());
  },

  playSong: (song) => {
    const { queue } = get();
    const existing = queue.findIndex((s) => s.id === song.id);
    if (existing >= 0) return get().play(queue, existing);
    return get().play([song], 0);
  },

  toggle: () => {
    const { song, isPlaying } = get();
    if (!song) return;
    if (isPlaying) {
      engine.pause();
      set({ isPlaying: false });
      mediaSessionSet(song, false);
      reportPlay(song, { skipped: false });
      persistSession(get());
    } else {
      engine.play();
      set({ isPlaying: true });
      mediaSessionSet(song, true);
    }
  },

  next: (auto = false) => {
    const state = get();
    const { queue, index, repeat, shuffle, song } = state;
    if (song) reportPlay(song, { completed: auto, skipped: !auto });
    if (!queue.length) return;
    if (repeat === 'one' && auto) {
      get().seek(0);
      engine.play();
      return;
    }
    let nextIndex = index + 1;
    if (shuffle && queue.length > 1) {
      nextIndex = Math.floor(Math.random() * queue.length);
      if (nextIndex === index) nextIndex = (index + 1) % queue.length;
    }
    if (nextIndex >= queue.length) {
      if (repeat === 'all') nextIndex = 0;
      else if (auto && state.autoplayRadio) {
        // AI DJ keeps the session going with real recommendations.
        api
          .get<{ recommendations: { song: Song; reason: string }[] }>(
            `/api/recommendations?context=mix&limit=8&exclude=${queue.map((s) => s.id).join(',')}`,
          )
          .then((data) => {
            const songs = data.recommendations.map((r) => r.song);
            if (songs.length) {
              const merged = [...queue, ...songs];
              set({ queue: merged });
              get().play(merged, queue.length);
            }
          })
          .catch(() => set({ isPlaying: false }));
        return;
      } else {
        set({ isPlaying: false });
        return;
      }
    }
    get().play(queue, nextIndex);
  },

  prev: () => {
    const { queue, index, position } = get();
    if (position > 4 || index === 0) {
      get().seek(0);
      return;
    }
    get().play(queue, index - 1);
  },

  seek: (seconds) => {
    engine.seek(seconds);
    set({ position: seconds });
  },

  enqueue: (song, opts) => {
    const { queue, index } = get();
    if (!queue.length) return get().play([song], 0);
    const next = [...queue];
    const insertAt = opts?.next ? index + 1 : next.length;
    next.splice(insertAt, 0, song);
    set({ queue: next });
    persistSession(get());
    if (opts?.next) engine.preload(streamUrl(song, get().proxyMode));
  },

  removeFromQueue: (index) => {
    const { queue, index: current } = get();
    const next = queue.filter((_, i) => i !== index);
    set({ queue: next, index: index < current ? current - 1 : current });
    persistSession(get());
  },

  clearQueue: () => {
    engine.stop();
    set({ queue: [], index: 0, song: null, isPlaying: false, position: 0, duration: 0 });
    persistSession(get());
  },

  jumpTo: (index) => {
    const { queue } = get();
    if (index >= 0 && index < queue.length) get().play(queue, index);
  },

  setRepeat: (repeat) => {
    set({ repeat });
    persistSession(get());
  },

  cycleRepeat: () => {
    const order: Repeat[] = ['off', 'all', 'one'];
    const next = order[(order.indexOf(get().repeat) + 1) % order.length];
    set({ repeat: next });
    persistSession(get());
  },

  toggleShuffle: () => {
    set({ shuffle: !get().shuffle });
    persistSession(get());
  },

  setSetting: (key, value) => {
    engine.applySettings({ [key]: value } as any);
    set({ settings: { ...engine.settings } });
    if (key === 'crossfade') {
      const nextSong = get().queue[get().index + 1];
      engine.preload(nextSong ? streamUrl(nextSong, get().proxyMode) : null);
    }
  },

  applyEqPreset: (name) => {
    const bands = EQ_PRESETS[name] ?? engine.settings.customPresets[name];
    if (!bands) return;
    engine.applySettings({ bands: [...bands], eqEnabled: true });
    set({ settings: { ...engine.settings }, eqPresetName: name });
  },

  saveEqPreset: (name) => {
    if (!name.trim()) return;
    const custom = { ...engine.settings.customPresets, [name]: [...engine.settings.bands] };
    engine.applySettings({ customPresets: custom });
    set({ settings: { ...engine.settings }, eqPresetName: name });
  },

  deleteEqPreset: (name) => {
    const custom = { ...engine.settings.customPresets };
    delete custom[name];
    engine.applySettings({ customPresets: custom });
    set({ settings: { ...engine.settings } });
  },

  resetAudio: () => {
    engine.applySettings({ ...DEFAULT_SETTINGS, crossfade: engine.settings.crossfade });
    set({ settings: { ...engine.settings }, eqPresetName: 'Flat' });
  },

  setLiked: (ids) => set({ likedIds: ids }),

  toggleLike: async (song) => {
    const { likedIds } = get();
    const liked = likedIds.includes(song.id);
    set({ likedIds: liked ? likedIds.filter((id) => id !== song.id) : [...likedIds, song.id] });
    try {
      if (liked) await api.del(`/api/likes/${song.id}`);
      else await api.post(`/api/likes/${song.id}`);
    } catch {
      set({ likedIds }); // revert when not authenticated
    }
  },

  setFullOpen: (open) => set({ fullOpen: open }),
  setQueueOpen: (open) => set({ queueOpen: open }),
  setEqOpen: (open) => set({ eqOpen: open }),
  setProxyMode: (mode) => set({ proxyMode: mode }),
  retry: () => {
    const { song, proxyMode } = get();
    if (!song) return;
    const url = streamUrl(song, proxyMode === 'proxy' ? 'direct' : 'proxy');
    if (!url) return;
    set({ proxyMode: proxyMode === 'proxy' ? 'direct' : 'proxy', loading: true, error: null });
    engine.load(url, { crossfade: 0 }).then(() => set({ isPlaying: true }));
  },
}));
