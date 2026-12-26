/**
 * CartiFM audio engine.
 *
 * A single Web Audio graph fed by two <audio> decks:
 *   deck A/B  ->  deck gain  ->  preamp -> 10-band EQ -> bass boost
 *             ->  balance -> mono switch -> normalisation -> analyser -> master
 *
 * Everything the settings panel exposes is wired to real nodes. Playback uses
 * HTMLAudioElement so streaming + range requests work with any remote host and
 * the browser handles decoding/buffering.
 */

export type FadeCurve = 'linear' | 'equalPower' | 'exponential';

export type AudioSettings = {
  volume: number;
  muted: boolean;
  eqEnabled: boolean;
  preamp: number;
  bands: number[];
  bassBoost: number;
  rate: number;
  preservePitch: boolean;
  normalize: boolean;
  crossfade: number;
  fadeCurve: FadeCurve;
  balance: number;
  mono: boolean;
  customPresets: Record<string, number[]>;
};

export const EQ_FREQS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

export const EQ_PRESETS: Record<string, number[]> = {
  Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  'Bass Boost': [7, 6, 5, 3.5, 2, 0, -0.5, -1, -1, -1],
  'Deep Bass': [10, 9, 7, 4, 1.5, -0.5, -1.5, -2, -2, -2],
  'Hip-Hop': [6, 5.5, 3, 0.5, -1, -0.5, 1.5, 3, 3.5, 2.5],
  Trap: [8, 7, 4, 0, -2, -1, 2, 4, 4.5, 3],
  Vocal: [-3, -2, -0.5, 2, 4.5, 5, 4, 2, 0, -1],
  Warm: [3, 2.5, 1.5, 1, 0.5, 0, -0.5, -1, -1.5, -2],
  'Treble Boost': [-2, -1.5, -1, -0.5, 0, 1, 3, 4.5, 5.5, 5],
};

export const DEFAULT_SETTINGS: AudioSettings = {
  volume: 0.82,
  muted: false,
  eqEnabled: true,
  preamp: 0,
  bands: [...EQ_PRESETS.Flat],
  bassBoost: 0,
  rate: 1,
  preservePitch: true,
  normalize: false,
  crossfade: 0,
  fadeCurve: 'equalPower',
  balance: 0,
  mono: false,
  customPresets: {},
};

type Deck = {
  el: HTMLAudioElement;
  src: MediaElementAudioSourceNode | null;
  gain: GainNode;
  url: string | null;
};

export type EngineEvent = 'time' | 'duration' | 'ended' | 'playing' | 'paused' | 'error' | 'loaded';

const STORAGE_KEY = 'cartifm.audio.settings';

export class AudioEngine {
  settings: AudioSettings = { ...DEFAULT_SETTINGS };
  private ctx: AudioContext | null = null;
  private decks: Record<'a' | 'b', Deck>;
  private active: 'a' | 'b' = 'a';
  private listeners: Record<EngineEvent, Set<(payload?: any) => void>> = {
    time: new Set(),
    duration: new Set(),
    ended: new Set(),
    playing: new Set(),
    paused: new Set(),
    error: new Set(),
    loaded: new Set(),
  };
  private nodes: {
    preamp?: GainNode;
    bands: BiquadFilterNode[];
    bass?: BiquadFilterNode;
    balance?: StereoPannerNode;
    norm?: GainNode;
    analyser?: AnalyserNode;
    master?: GainNode;
    monoParts?: { splitter: ChannelSplitterNode; merge: ChannelMergerNode; l: GainNode; r: GainNode };
  } = { bands: [] };
  private normTimer: number | null = null;
  private preloadedUrl: string | null = null;

  constructor() {
    this.settings = this.loadSettings();
    const make = (): Deck => {
      const el = new Audio();
      el.crossOrigin = 'anonymous';
      el.preload = 'auto';
      el.setAttribute('playsinline', 'true');
      return { el, src: null, gain: null as unknown as GainNode, url: null };
    };
    this.decks = { a: make(), b: make() };
    for (const key of ['a', 'b'] as const) {
      const deck = this.decks[key];
      deck.el.addEventListener('timeupdate', () => {
        if (this.active === key) this.emit('time', this.getPosition());
      });
      deck.el.addEventListener('durationchange', () => {
        if (this.active === key) this.emit('duration', deck.el.duration || 0);
      });
      deck.el.addEventListener('ended', () => {
        if (this.active === key) this.emit('ended');
      });
      deck.el.addEventListener('playing', () => {
        if (this.active === key) this.emit('playing');
      });
      deck.el.addEventListener('pause', () => {
        if (this.active === key) this.emit('paused');
      });
      deck.el.addEventListener('error', () => {
        if (this.active === key) this.emit('error', deck.el.error?.message ?? 'Playback error');
      });
      deck.el.addEventListener('canplay', () => {
        if (this.active === key) this.emit('loaded');
      });
    }
  }

  // --- persistence ---------------------------------------------------------
  loadSettings(): AudioSettings {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_SETTINGS };
      const parsed = JSON.parse(raw);
      return { ...DEFAULT_SETTINGS, ...parsed, bands: parsed.bands?.length === 10 ? parsed.bands : [...EQ_PRESETS.Flat] };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  saveSettings() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings));
    } catch {
      /* storage full / blocked */
    }
  }

  on(event: EngineEvent, handler: (payload?: any) => void) {
    this.listeners[event].add(handler);
    return () => this.listeners[event].delete(handler);
  }

  private emit(event: EngineEvent, payload?: any) {
    for (const l of this.listeners[event]) l(payload);
  }

  // --- graph ---------------------------------------------------------------
  private ensureContext(): AudioContext {
    if (this.ctx) return this.ctx;
    const Ctor = window.AudioContext ?? (window as any).webkitAudioContext;
    const ctx = new Ctor({ latencyHint: 'interactive' });
    this.ctx = ctx;

    const bands = EQ_FREQS.map((freq) => {
      const filter = ctx.createBiquadFilter();
      filter.type = 'peaking';
      filter.frequency.value = freq;
      filter.Q.value = 1.1;
      filter.gain.value = 0;
      return filter;
    });
    const preamp = ctx.createGain();
    const bass = ctx.createBiquadFilter();
    bass.type = 'lowshelf';
    bass.frequency.value = 110;
    const balance = ctx.createStereoPanner();
    const norm = ctx.createGain();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.75;
    const master = ctx.createGain();

    this.nodes = { preamp, bands, bass, balance, norm, analyser, master };

    for (const key of ['a', 'b'] as const) {
      const deck = this.decks[key];
      deck.src = ctx.createMediaElementSource(deck.el);
      deck.gain = ctx.createGain();
      deck.gain.gain.value = 0;
      deck.src.connect(deck.gain);
      deck.gain.connect(preamp);
    }

    this.rebuildChain();
    this.applySettings(this.settings);
    this.startNormalizer();
    return ctx;
  }

  /** (Re)connect preamp → EQ → … → master, honouring the mono switch. */
  private rebuildChain() {
    const { preamp, bands, bass, balance, norm, analyser, master } = this.nodes;
    if (!this.ctx || !preamp || !balance || !norm || !analyser || !master || !bass) return;
    preamp.disconnect();
    for (const b of bands) b.disconnect();
    bass.disconnect();
    balance.disconnect();
    norm.disconnect();
    if (this.nodes.monoParts) {
      this.nodes.monoParts.splitter.disconnect();
      this.nodes.monoParts.merge.disconnect();
      this.nodes.monoParts.l.disconnect();
      this.nodes.monoParts.r.disconnect();
      this.nodes.monoParts = undefined;
    }

    let head: AudioNode = preamp;
    if (this.settings.eqEnabled) {
      for (const band of bands) {
        head.connect(band);
        head = band;
      }
    }
    head.connect(bass);
    head = bass;

    if (this.settings.mono) {
      const splitter = this.ctx.createChannelSplitter(2);
      const merge = this.ctx.createChannelMerger(1);
      const l = this.ctx.createGain();
      const r = this.ctx.createGain();
      l.gain.value = 0.5;
      r.gain.value = 0.5;
      head.connect(splitter);
      splitter.connect(l, 0);
      splitter.connect(r, 1);
      l.connect(merge, 0, 0);
      r.connect(merge, 0, 0);
      head = merge;
      this.nodes.monoParts = { splitter, merge, l, r };
    }

    head.connect(balance);
    balance.connect(norm);
    norm.connect(analyser);
    analyser.connect(master);
    master.connect(this.ctx.destination);
  }

  applySettings(next: Partial<AudioSettings>) {
    const prevMono = this.settings.mono;
    const prevEq = this.settings.eqEnabled;
    this.settings = { ...this.settings, ...next };
    this.saveSettings();
    if (!this.ctx) return;

    const { preamp, bands, bass, balance, norm, master } = this.nodes;
    const now = this.ctx.currentTime;
    if (master) master.gain.setTargetAtTime(this.settings.muted ? 0 : this.settings.volume, now, 0.02);
    if (preamp) preamp.gain.setTargetAtTime(10 ** (this.settings.preamp / 20), now, 0.02);
    bands.forEach((band, i) => band.gain.setTargetAtTime(this.settings.bands[i] ?? 0, now, 0.03));
    if (bass) bass.gain.setTargetAtTime(this.settings.bassBoost, now, 0.03);
    if (balance) balance.pan.setTargetAtTime(this.settings.balance, now, 0.02);
    if (norm && !this.settings.normalize) norm.gain.setTargetAtTime(1, now, 0.05);

    for (const key of ['a', 'b'] as const) {
      const deck = this.decks[key];
      deck.el.playbackRate = this.settings.rate;
      (deck.el as any).preservesPitch = this.settings.preservePitch;
      (deck.el as any).mozPreservesPitch = this.settings.preservePitch;
    }

    if (this.settings.mono !== prevMono || this.settings.eqEnabled !== prevEq) this.rebuildChain();
  }

  private startNormalizer() {
    if (this.normTimer) return;
    const buffer = new Float32Array(2048);
    this.normTimer = window.setInterval(() => {
      const { analyser, norm } = this.nodes;
      if (!analyser || !norm || !this.ctx) return;
      if (!this.settings.normalize || !this.isPlaying()) {
        if (Math.abs(norm.gain.value - 1) > 0.01) norm.gain.setTargetAtTime(1, this.ctx.currentTime, 0.3);
        return;
      }
      analyser.getFloatTimeDomainData(buffer);
      let sum = 0;
      for (let i = 0; i < buffer.length; i++) sum += buffer[i] * buffer[i];
      const rms = Math.sqrt(sum / buffer.length);
      if (!Number.isFinite(rms) || rms < 1e-5) return;
      const targetRms = 0.115;
      const desired = Math.min(2.4, Math.max(0.45, targetRms / rms));
      const current = norm.gain.value;
      const next = current + (desired - current) * 0.25;
      norm.gain.setTargetAtTime(next, this.ctx.currentTime, 0.25);
    }, 250);
  }

  // --- playback ------------------------------------------------------------
  private fadeTo(deckKey: 'a' | 'b', value: number, seconds: number) {
    const deck = this.decks[deckKey];
    if (!deck.gain || !this.ctx) return;
    const now = this.ctx.currentTime;
    const gain = deck.gain.gain;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(Math.max(0.0001, gain.value), now);
    if (seconds <= 0.02) {
      gain.linearRampToValueAtTime(value, now + 0.02);
      return;
    }
    if (this.settings.fadeCurve === 'linear') gain.linearRampToValueAtTime(value, now + seconds);
    else if (this.settings.fadeCurve === 'exponential') gain.exponentialRampToValueAtTime(Math.max(0.0001, value), now + seconds);
    else {
      // equal-power: approximate with a smooth setValueCurveAtTime
      const steps = 33;
      const from = Math.max(0.0001, gain.value);
      const curve = new Float32Array(steps);
      for (let i = 0; i < steps; i++) {
        const t = i / (steps - 1);
        const eased = Math.cos(((1 - t) * Math.PI) / 2) ** 2;
        curve[i] = Math.max(0.0001, from + (value - from) * (1 - eased));
      }
      gain.setValueCurveAtTime(curve, now, seconds);
    }
  }

  async load(url: string, opts: { autoplay?: boolean; crossfade?: number } = {}) {
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') await ctx.resume();
    const nextKey: 'a' | 'b' = this.active === 'a' ? 'b' : 'a';
    const useCrossfade = (opts.crossfade ?? this.settings.crossfade) > 0.15 && this.isPlaying();
    const targetKey = useCrossfade ? nextKey : this.active;
    const deck = this.decks[targetKey];

    deck.el.src = url;
    deck.url = url;
    deck.el.load();
    if (targetKey === this.active) this.fadeTo(targetKey, 1, 0.08);
    if (opts.autoplay !== false) {
      try {
        await deck.el.play();
      } catch (error: any) {
        this.emit('error', error?.message ?? 'Playback was blocked');
        throw error;
      }
    }
    if (useCrossfade) {
      const seconds = Math.max(0.3, opts.crossfade ?? this.settings.crossfade);
      this.fadeTo(targetKey, 1, seconds);
      this.fadeTo(this.active, 0, seconds);
      const oldKey = this.active;
      this.active = targetKey;
      window.setTimeout(() => {
        const old = this.decks[oldKey];
        old.el.pause();
        old.el.removeAttribute('src');
      }, seconds * 1000 + 120);
    } else {
      this.active = targetKey;
      this.fadeTo(targetKey, 1, 0.1);
    }
    this.preloadedUrl = null;
    return deck.el.duration || 0;
  }

  /** Buffer the next track on the idle deck so transitions are gapless. */
  preload(url: string | null) {
    if (!url) {
      this.preloadedUrl = null;
      return;
    }
    if (this.preloadedUrl === url) return;
    this.preloadedUrl = url;
    const key: 'a' | 'b' = this.active === 'a' ? 'b' : 'a';
    const deck = this.decks[key];
    if (deck.gain) deck.gain.gain.value = 0;
    deck.el.src = url;
    deck.url = url;
    deck.el.preload = 'auto';
    deck.el.load();
  }

  /** Immediately start the preloaded track (used for gapless hand-off). */
  async playPreloaded() {
    const key: 'a' | 'b' = this.active === 'a' ? 'b' : 'a';
    const deck = this.decks[key];
    if (!deck.url || !this.preloadedUrl) return false;
    this.ensureContext();
    this.active = key;
    this.fadeTo(key, 1, 0.12);
    this.fadeTo(key === 'a' ? 'b' : 'a', 0, 0.12);
    await deck.el.play().catch(() => {});
    this.preloadedUrl = null;
    return true;
  }

  async play() {
    const deck = this.decks[this.active];
    if (!this.ctx) this.ensureContext();
    if (!deck.url) return;
    await this.ctx!.resume();
    this.fadeTo(this.active, 1, 0.1);
    await deck.el.play().catch((e) => this.emit('error', e?.message ?? 'Playback blocked'));
  }

  pause() {
    const deck = this.decks[this.active];
    deck.el.pause();
  }

  stop() {
    for (const key of ['a', 'b'] as const) {
      const deck = this.decks[key];
      deck.el.pause();
      deck.el.removeAttribute('src');
      deck.url = null;
      if (deck.gain) deck.gain.gain.value = 0;
    }
    this.preloadedUrl = null;
  }

  seek(seconds: number) {
    const deck = this.decks[this.active];
    if (!Number.isFinite(seconds)) return;
    try {
      deck.el.currentTime = Math.max(0, seconds);
    } catch {
      /* not seekable yet */
    }
  }

  isPlaying() {
    const deck = this.decks[this.active];
    return !deck.el.paused && !deck.el.ended && deck.el.readyState > 2;
  }

  getPosition() {
    return this.decks[this.active].el.currentTime || 0;
  }

  getDuration() {
    const deck = this.decks[this.active];
    return Number.isFinite(deck.el.duration) ? deck.el.duration : 0;
  }

  get currentUrl() {
    return this.decks[this.active].url;
  }

  getFrequencyData(): Uint8Array {
    const analyser = this.nodes.analyser;
    if (!analyser) return new Uint8Array(0);
    const data = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteFrequencyData(data);
    return data;
  }

  getWaveformData(): Uint8Array {
    const analyser = this.nodes.analyser;
    if (!analyser) return new Uint8Array(0);
    const data = new Uint8Array(analyser.fftSize);
    analyser.getByteTimeDomainData(data);
    return data;
  }
}

/** One engine per document; survives route changes. */
export const engine = new AudioEngine();
export default engine;
