/**
 * Native bridge (Windows/Tauri and iOS/Capacitor).
 *
 * Everything here is feature-detected: in a normal browser these functions are
 * no-ops, so the same bundle runs as a PWA, as the Windows app and inside the
 * iOS wrapper. Nothing is faked — if the native layer is missing, the UI says so.
 */
import { useEffect, useRef } from 'react';
import { api, API_BASE } from './api';
import { usePlayer } from '../store/player';
import { useAuth } from '../store/auth';

type TauriGlobal = {
  core?: { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };
  event?: { listen: (event: string, handler: (payload: any) => void) => Promise<() => void> };
};

const tauri = (): TauriGlobal | null => (globalThis as any).__TAURI__ ?? null;

export const isDesktop = (): boolean => Boolean(tauri()?.core?.invoke);
export const isNative = (): boolean => isDesktop() || Boolean((globalThis as any).Capacitor?.isNative);

export async function invokeNative<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T | null> {
  const bridge = tauri();
  if (!bridge?.core?.invoke) return null;
  try {
    return (await bridge.core.invoke(cmd, args)) as T;
  } catch (error) {
    console.warn(`[native] ${cmd} failed`, error);
    return null;
  }
}

export async function listenNative(event: string, handler: (payload: any) => void): Promise<() => void> {
  const bridge = tauri();
  if (!bridge?.event?.listen) return () => {};
  const unlisten = await bridge.event.listen(event, handler);
  return typeof unlisten === 'function' ? unlisten : () => {};
}

export type DesktopSettings = {
  discordEnabled: boolean;
  discordClientId: string | null;
  rememberVolume: boolean;
  launchMinimised: boolean;
};

export async function loadDesktopSettings(): Promise<DesktopSettings | null> {
  if (!isDesktop()) return null;
  return invokeNative<DesktopSettings>('desktop_settings_load');
}

export async function saveDesktopSettings(patch: Partial<DesktopSettings>): Promise<DesktopSettings | null> {
  if (!isDesktop()) return null;
  return invokeNative<DesktopSettings>('desktop_settings_save', { patch });
}

/** Push the current track to Discord Rich Presence (desktop only). */
export async function pushDiscordPresence(playing: boolean) {
  if (!isDesktop()) return;
  const song = usePlayer.getState().song;
  const user = useAuth.getState().user;
  if (!song || !user) {
    await invokeNative('discord_clear');
    return;
  }
  try {
    const payload = await api.get<{ enabled: boolean; clientId: string | null; activity: any }>(
      `/api/integrations/discord/payload?songId=${song.id}`,
    );
    if (!payload.enabled || !payload.activity) {
      await invokeNative('discord_clear');
      return;
    }
    await invokeNative('discord_set_activity', {
      clientId: payload.clientId,
      activity: {
        details: payload.activity.details,
        state: payload.activity.state,
        // Discord requires int64 timestamps in milliseconds
        startTimestamp: playing ? Date.now() : null,
        largeImageKey: payload.activity.assets ? 'cartifm' : null,
        largeImageText: payload.activity.assets?.large_text ?? null,
        smallImageKey: playing ? 'play' : 'pause',
        smallImageText: playing ? 'Playing' : 'Paused',
      },
    });
  } catch {
    /* not signed in or integration disabled */
  }
}

/** Wire media keys, tray transport controls and Discord presence. */
export function useDesktopBridge() {
  const player = usePlayer();
  const songIdRef = useRef<number | null>(null);
  const pauseRef = useRef(false);

  // native transport events: tray + global media keys
  useEffect(() => {
    if (!isDesktop()) return;
    const cleanups: Array<() => void> = [];
    let cancelled = false;
    const wire = async () => {
      const handlers: Array<[string, () => void]> = [
        ['media:play-pause', () => usePlayer.getState().toggle()],
        ['media:next', () => usePlayer.getState().next()],
        ['media:prev', () => usePlayer.getState().prev()],
        ['media:play', () => { const state = usePlayer.getState(); if (!state.isPlaying) state.toggle(); }],
        ['media:pause', () => { const state = usePlayer.getState(); if (state.isPlaying) state.toggle(); }],
      ];
      for (const [event, handler] of handlers) {
        const off = await listenNative(event, handler);
        if (cancelled) off();
        else cleanups.push(off);
      }
    };
    wire();
    return () => {
      cancelled = true;
      cleanups.forEach((off) => off());
    };
  }, []);

  // Discord RPC: only when the track/play state actually changes (2s throttle).
  useEffect(() => {
    if (!isDesktop()) return;
    const changed = songIdRef.current !== (player.song?.id ?? null) || pauseRef.current !== !player.isPlaying;
    if (!changed) return;
    songIdRef.current = player.song?.id ?? null;
    pauseRef.current = !player.isPlaying;
    const timer = setTimeout(() => void pushDiscordPresence(player.isPlaying), 1200);
    return () => clearTimeout(timer);
  }, [player.song?.id, player.isPlaying]);

  // Native title bar / taskbar progress and media session artwork.
  useEffect(() => {
    if (!isDesktop()) return;
    const title = player.song ? `${player.song.title}${player.song.era ? ` · ${player.song.era.name}` : ''} — CartiFM` : 'CartiFM';
    document.title = title;
    invokeNative('set_now_playing', {
      title: player.song?.title ?? null,
      artist: player.song?.era?.name ?? null,
      playing: player.isPlaying,
      position: Math.round(player.position * 1000),
      duration: Math.round((player.duration || player.song?.lengthSeconds || 0) * 1000),
    });
  }, [player.song?.id, player.isPlaying, Math.floor(player.position)]);
}

export const apiOrigin = API_BASE || (typeof window !== 'undefined' ? window.location.origin : '');

// ----------------------------------------------------------------- iOS bridge
const capacitorPlugin = (name: string): any => (globalThis as any).Capacitor?.Plugins?.[name] ?? null;

export const isIOSNative = (): boolean => Boolean((globalThis as any).Capacitor?.getPlatform?.() === 'ios');

/** Update the iOS lock-screen / Control Center card. No-op in the browser. */
export async function updateNowPlaying(state: {
  title: string;
  artist: string;
  duration: number;
  position: number;
  playing: boolean;
  artworkUrl?: string | null;
}) {
  const plugin = capacitorPlugin('NowPlaying');
  if (!plugin?.update) return;
  try {
    await plugin.update({
      title: state.title,
      artist: state.artist,
      duration: Math.round(state.duration || 0),
      position: Math.round(state.position || 0),
      playing: state.playing,
      artworkUrl: state.artworkUrl ? absoluteArtUrl(state.artworkUrl) : null,
    });
  } catch (error) {
    console.warn('[native] now-playing update failed', error);
  }
}

export async function clearNowPlaying() {
  const plugin = capacitorPlugin('NowPlaying');
  try {
    await plugin?.clear?.();
  } catch {
    /* ignore */
  }
}

const absoluteArtUrl = (url: string): string => (url.startsWith('http') ? url : `${apiOrigin}${url}`);

/**
 * Remote transport commands from the OS (lock screen, headphone buttons, CarPlay)
 * arrive as DOM events and are applied to the single WebAudio player.
 */
export function useNativeRemoteCommands() {
  useEffect(() => {
    const handler = (event: Event) => {
      const action = String((event as CustomEvent).detail ?? '');
      const player = usePlayer.getState();
      if (action === 'play') {
        if (!player.isPlaying) player.toggle();
      } else if (action === 'pause') {
        if (player.isPlaying) player.toggle();
      } else if (action === 'toggle') {
        player.toggle();
      } else if (action === 'next') {
        player.next();
      } else if (action === 'prev') {
        player.prev();
      } else if (action.startsWith('seek:')) {
        const seconds = Number(action.slice(5));
        if (Number.isFinite(seconds)) player.seek(seconds);
      }
    };
    window.addEventListener('cartifm:remote', handler as EventListener);
    return () => window.removeEventListener('cartifm:remote', handler as EventListener);
  }, []);
}

/** Publish track metadata to the iOS lock screen whenever playback state changes. */
export function useIOSNowPlaying() {
  const player = usePlayer();
  useEffect(() => {
    if (!isIOSNative()) return;
    if (!player.song) {
      void clearNowPlaying();
      return;
    }
    void updateNowPlaying({
      title: player.song.title,
      artist: player.song.era?.name ?? 'CartiFM',
      duration: player.duration || player.song.lengthSeconds || 0,
      position: player.position,
      playing: player.isPlaying,
      artworkUrl: player.song.era?.coverUrl ?? null,
    });
  }, [player.song?.id, player.isPlaying, Math.floor(player.position / 5)]);
}

/** One hook that wires every native capability the platform actually provides. */
export function useNativeBridge() {
  useDesktopBridge();
  useNativeRemoteCommands();
  useIOSNowPlaying();
}
