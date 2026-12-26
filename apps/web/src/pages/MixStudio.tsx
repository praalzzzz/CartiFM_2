import { useEffect, useMemo, useRef, useState } from 'react';
import { api, fmtTime, streamUrl, type Song } from '../lib/api';
import { analyzeAudio, type TrackAnalysis } from '../lib/analysis';
import { useToast } from '../components/ui';
import { IconPlay, IconUndo, IconCheck } from '../components/icons';

type MixState = {
  fadeIn: number;
  fadeOut: number;
  transition: number;
  curve: 'equalPower' | 'linear' | 'exponential';
  masterGain: number;
};

const DEFAULTS: MixState = { fadeIn: 0, fadeOut: 3, transition: 6, curve: 'equalPower', masterGain: 0.9 };

/**
 * Mix Studio: pick two tracks, see their real waveforms, edit the transition and
 * preview it with an actual Web Audio crossfade. Saved mixes become playlists.
 */
export default function MixStudio() {
  const [songs, setSongs] = useState<Song[]>([]);
  const [a, setA] = useState<Song | null>(null);
  const [b, setB] = useState<Song | null>(null);
  const [analysisA, setAnalysisA] = useState<TrackAnalysis | null>(null);
  const [analysisB, setAnalysisB] = useState<TrackAnalysis | null>(null);
  const [mix, setMix] = useState<MixState>(DEFAULTS);
  const [history, setHistory] = useState<MixState[]>([]);
  const [future, setFuture] = useState<MixState[]>([]);
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [name, setName] = useState('Untitled mix');
  const ctxRef = useRef<AudioContext | null>(null);
  const nodesRef = useRef<AudioScheduledSourceNode[]>([]);
  const toast = useToast();

  useEffect(() => {
    api.get<{ items: Song[] }>('/api/songs?perPage=200&sort=era').then((d) => setSongs(d.items)).catch(() => {});
  }, []);

  useEffect(() => {
    if (!a?.audio) return setAnalysisA(null);
    setBusy(true);
    analyzeAudio(streamUrl(a)!, 180)
      .then(setAnalysisA)
      .catch(() => setAnalysisA(null))
      .finally(() => setBusy(false));
  }, [a?.id]);

  useEffect(() => {
    if (!b?.audio) return setAnalysisB(null);
    analyzeAudio(streamUrl(b)!, 180)
      .then(setAnalysisB)
      .catch(() => setAnalysisB(null));
  }, [b?.id]);

  const update = (patch: Partial<MixState>) => {
    setHistory((h) => [...h.slice(-40), mix]);
    setFuture([]);
    setMix((m) => ({ ...m, ...patch }));
  };
  const undo = () => {
    setHistory((h) => {
      if (!h.length) return h;
      setFuture((f) => [mix, ...f]);
      setMix(h[h.length - 1]);
      return h.slice(0, -1);
    });
  };
  const redo = () => {
    setFuture((f) => {
      if (!f.length) return f;
      setHistory((h) => [...h, mix]);
      setMix(f[0]);
      return f.slice(1);
    });
  };

  const stop = () => {
    nodesRef.current.forEach((node) => {
      try {
        node.stop();
      } catch {
        /* already stopped */
      }
    });
    nodesRef.current = [];
    setPlaying(false);
  };

  /** Play the outgoing tail + incoming head with a real crossfade. */
  const preview = async () => {
    if (!a?.audio || !b?.audio) return toast('Pick two tracks with playable sources', 'error');
    stop();
    const ctx = ctxRef.current ?? new (window.AudioContext ?? (window as any).webkitAudioContext)();
    ctxRef.current = ctx;
    if (ctx.state === 'suspended') await ctx.resume();
    try {
      const load = async (song: Song) => {
        const res = await fetch(streamUrl(song)!);
        if (!res.ok) throw new Error(`Could not load ${song.title}`);
        return ctx.decodeAudioData(await res.arrayBuffer());
      };
      const [bufA, bufB] = await Promise.all([load(a), load(b)]);
      const master = ctx.createGain();
      master.gain.value = mix.masterGain;
      master.connect(ctx.destination);

      const startA = Math.max(0, bufA.duration - mix.transition - mix.fadeOut);
      const srcA = ctx.createBufferSource();
      srcA.buffer = bufA;
      const gainA = ctx.createGain();
      const pre = ctx.currentTime + 0.08;
      const aStart = pre + mix.fadeIn;
      gainA.gain.setValueAtTime(mix.fadeIn > 0 ? 0.0001 : 1, pre);
      if (mix.fadeIn > 0) gainA.gain.linearRampToValueAtTime(1, pre + mix.fadeIn);
      const fadeStart = Math.max(pre, aStart + (bufA.duration - startA) - mix.transition - mix.fadeOut);
      gainA.gain.setValueAtTime(1, fadeStart);
      if (mix.curve === 'linear') gainA.gain.linearRampToValueAtTime(0.0001, fadeStart + mix.transition + mix.fadeOut);
      else gainA.gain.exponentialRampToValueAtTime(0.0001, fadeStart + mix.transition + mix.fadeOut);
      srcA.connect(gainA).connect(master);
      srcA.start(pre, startA);

      const srcB = ctx.createBufferSource();
      srcB.buffer = bufB;
      const gainB = ctx.createGain();
      const bStart = pre + (bufA.duration - startA) - mix.transition;
      gainB.gain.setValueAtTime(0.0001, pre);
      gainB.gain.setValueAtTime(0.0001, bStart);
      if (mix.curve === 'linear') gainB.gain.linearRampToValueAtTime(1, bStart + mix.transition);
      else gainB.gain.exponentialRampToValueAtTime(1, bStart + mix.transition);
      srcB.connect(gainB).connect(master);
      srcB.start(bStart, 0);

      nodesRef.current = [srcA, srcB];
      setPlaying(true);
      srcB.onended = () => setPlaying(false);
    } catch (error: any) {
      toast(error?.message ?? 'Preview failed', 'error');
      setPlaying(false);
    }
  };

  const saveMix = async () => {
    if (!a || !b) return toast('Pick both tracks first', 'error');
    const data = await api.post<{ playlist: { id: number } }>('/api/playlists', {
      name: name.trim() || 'Untitled mix',
      description: `Mix: ${a.title} → ${b.title} · transition ${mix.transition}s (${mix.curve}), fade-in ${mix.fadeIn}s, fade-out ${mix.fadeOut}s, gain ${mix.masterGain.toFixed(2)}`,
    });
    await api.post(`/api/playlists/${data.playlist.id}/items`, { songId: a.id });
    await api.post(`/api/playlists/${data.playlist.id}/items`, { songId: b.id });
    toast('Mix saved as a playlist', 'ok');
  };

  const picker = (label: string, value: Song | null, onPick: (s: Song) => void) => (
    <div className="mix-deck">
      <h4>{label}</h4>
      <p className="mix-meta">{value ? `${value.title} · ${fmtTime(value.lengthSeconds)} · ${value.quality}` : 'No track selected'}</p>
      <select
        className="select"
        value={value?.id ?? ''}
        onChange={(e) => {
          const song = songs.find((s) => s.id === Number(e.target.value));
          if (song) onPick(song);
        }}
      >
        <option value="">Select a track…</option>
        {songs.map((song) => (
          <option key={song.id} value={song.id}>
            {song.era ? `${song.era.name} — ` : ''}{song.title}
          </option>
        ))}
      </select>
    </div>
  );

  const totalDuration = (analysisA?.duration ?? a?.lengthSeconds ?? 0) + (analysisB?.duration ?? b?.lengthSeconds ?? 0);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">Mix Studio</div>
          <h1 className="page-title">Build the transition</h1>
          <p className="page-sub">Real waveforms, real BPM estimates, real crossfade preview through Web Audio.</p>
        </div>
        <div className="inline" style={{ gap: 8 }}>
          <button className="btn btn-sm" onClick={undo} disabled={!history.length}>
            <IconUndo size={13} /> Undo
          </button>
          <button className="btn btn-sm" onClick={redo} disabled={!future.length}>
            Redo
          </button>
          <button className="btn btn-primary btn-sm" onClick={preview} disabled={playing}>
            <IconPlay size={13} /> {playing ? 'Previewing…' : 'Preview transition'}
          </button>
          <button className="btn btn-sm" onClick={stop} disabled={!playing}>Stop</button>
        </div>
      </div>

      <div className="split-2" style={{ marginBottom: 16 }}>
        {picker('Deck A', a, setA)}
        {picker('Deck B', b, setB)}
      </div>

      <div className="stack" style={{ gap: 12, marginBottom: 18 }}>
        <Waveform title={`A — ${a?.title ?? 'empty'}`} analysis={analysisA} fadeOut={mix.fadeOut} transition={mix.transition} bpm={analysisA?.bpm} />
        <Waveform title={`B — ${b?.title ?? 'empty'}`} analysis={analysisB} fadeIn={mix.fadeIn} transition={mix.transition} bpm={analysisB?.bpm} align="right" />
      </div>

      <div className="split-2">
        <div className="panel stack" style={{ gap: 14 }}>
          <div>
            <div className="inline" style={{ justifyContent: 'space-between' }}>
              <span className="small">Transition</span>
              <span className="mono small muted">{mix.transition.toFixed(1)}s</span>
            </div>
            <input type="range" min={0.5} max={20} step={0.5} value={mix.transition} onChange={(e) => update({ transition: Number(e.target.value) })} />
          </div>
          <div>
            <div className="inline" style={{ justifyContent: 'space-between' }}>
              <span className="small">Fade in (B)</span>
              <span className="mono small muted">{mix.fadeIn.toFixed(1)}s</span>
            </div>
            <input type="range" min={0} max={12} step={0.5} value={mix.fadeIn} onChange={(e) => update({ fadeIn: Number(e.target.value) })} />
          </div>
          <div>
            <div className="inline" style={{ justifyContent: 'space-between' }}>
              <span className="small">Fade out (A)</span>
              <span className="mono small muted">{mix.fadeOut.toFixed(1)}s</span>
            </div>
            <input type="range" min={0} max={12} step={0.5} value={mix.fadeOut} onChange={(e) => update({ fadeOut: Number(e.target.value) })} />
          </div>
          <div>
            <div className="inline" style={{ justifyContent: 'space-between' }}>
              <span className="small">Master gain</span>
              <span className="mono small muted">{mix.masterGain.toFixed(2)}</span>
            </div>
            <input type="range" min={0.1} max={1.2} step={0.02} value={mix.masterGain} onChange={(e) => update({ masterGain: Number(e.target.value) })} />
          </div>
          <div className="field">
            <label>Fade curve</label>
            <select className="select" value={mix.curve} onChange={(e) => update({ curve: e.target.value as any })}>
              <option value="equalPower">Equal power</option>
              <option value="linear">Linear</option>
              <option value="exponential">Exponential</option>
            </select>
          </div>
        </div>

        <div className="panel stack" style={{ gap: 12 }}>
          <h3>Transition plan</h3>
          <p className="small muted">
            {a && b ? (
              <>
                {a.title} fades out over {mix.fadeOut}s while {b.title} enters with a {mix.transition}s {mix.curve === 'equalPower' ? 'equal-power' : mix.curve} crossfade.
                {analysisA?.bpm && analysisB?.bpm ? ` Tempo drift: ${(analysisB.bpm - analysisA.bpm).toFixed(1)} BPM.` : ''}
              </>
            ) : (
              'Select two tracks to plan the transition.'
            )}
          </p>
          <div className="stat-grid">
            <div className="stat"><b>{fmtTime(totalDuration)}</b><span>combined length</span></div>
            <div className="stat"><b>{analysisA?.bpm ?? '—'}</b><span>A bpm</span></div>
            <div className="stat"><b>{analysisB?.bpm ?? '—'}</b><span>B bpm</span></div>
          </div>
          <div className="field">
            <label>Mix name</label>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <button className="btn btn-primary" onClick={saveMix} disabled={!a || !b}>
            <IconCheck size={14} /> Save mix to library
          </button>
          {busy ? <p className="form-hint">Analysing audio…</p> : null}
        </div>
      </div>
    </div>
  );
}

function Waveform({
  title,
  analysis,
  transition,
  fadeIn,
  fadeOut,
  bpm,
  align = 'left',
}: {
  title: string;
  analysis: TrackAnalysis | null;
  transition: number;
  fadeIn?: number;
  fadeOut?: number;
  bpm?: number | null;
  align?: 'left' | 'right';
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { width, height } = canvas;
    ctx.clearRect(0, 0, width, height);
    const peaks = analysis?.peaks ?? Array.from({ length: 180 }, () => 0.06);
    const barWidth = width / peaks.length;
    peaks.forEach((peak, i) => {
      const h = Math.max(2, peak * height * 0.92);
      const x = i * barWidth;
      ctx.fillStyle = align === 'right' && i > peaks.length - 24 ? 'rgba(255,45,45,.85)' : 'rgba(255,255,255,.42)';
      ctx.fillRect(x, (height - h) / 2, Math.max(1, barWidth - 1), h);
    });
  }, [analysis, align]);

  const dur = analysis?.duration ?? 0;
  return (
    <div>
      <div className="inline" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
        <span className="small">{title}</span>
        <span className="small muted mono">
          {dur ? fmtTime(dur) : '—'} {bpm ? `· ${bpm} BPM` : ''} {fadeIn ? `· fade-in ${fadeIn}s` : ''} {fadeOut ? `· fade-out ${fadeOut}s` : ''}
        </span>
      </div>
      <div className="waveform">
        <canvas ref={ref} width={880} height={92} />
        {dur ? (
          <div
            className="fade-marker"
            style={{ [align === 'right' ? 'left' : 'right']: `${((transition + (fadeIn ?? fadeOut ?? 0)) / dur) * 100}%` } as any}
          />
        ) : null}
      </div>
    </div>
  );
}
