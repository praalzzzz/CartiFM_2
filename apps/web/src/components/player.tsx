import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtTime, streamUrl, type Song } from '../lib/api';
import engine, { EQ_PRESETS } from '../lib/audio';
import { usePlayer } from '../store/player';
import { useAuth } from '../store/auth';
import { Cover } from './tracks';
import {
  IconCollapse,
  IconEqualizer,
  IconExpand,
  IconHeart,
  IconNext,
  IconPause,
  IconPlay,
  IconPrev,
  IconQueue,
  IconRepeat,
  IconShuffle,
  IconVolume,
  IconClose,
  IconDownload,
} from './icons';
import { Drawer, Modal, Scrubber, useToast } from './ui';

export function PlayerBar() {
  const { song, isPlaying, position, duration, toggle, next, prev, seek, settings, setSetting, setFullOpen, fullOpen, queueOpen, setQueueOpen, eqOpen, setEqOpen, repeat, cycleRepeat, shuffle, toggleShuffle, likedIds, toggleLike, error, loading, retry } =
    usePlayer();
  const user = useAuth((s) => s.user);
  const toast = useToast();
  if (!song) return null;
  const liked = likedIds.includes(song.id);

  return (
    <footer className="player-bar">
      <div className="pb-track">
        <Cover src={song.era?.coverUrl} alt="" className="cover" accent={song.era?.accent} />
        <div className="pb-info">
          <div className="pb-title" onClick={() => setFullOpen(true)}>
            {song.title}
            {song.versionLabel ? <span className="muted small"> · {song.versionLabel}</span> : null}
          </div>
          <div className="pb-sub">
            {song.era ? <Link to={`/era/${song.era.slug}`}>{song.era.name}</Link> : 'Playboi Carti'}
            {song.audio?.host ? ` · ${song.audio.host}` : ''}
          </div>
        </div>
        <button
          onClick={() => (user ? toggleLike(song) : toast('Sign in to like songs', 'error'))}
          aria-label="Like"
          className={`btn-icon ${liked ? 'active' : ''}`}
        >
          <IconHeart filled={liked} size={16} />
        </button>
      </div>

      <div className="pb-center">
        <div className="pb-controls">
          <button className={`btn-icon ${shuffle ? 'active' : ''}`} onClick={toggleShuffle} aria-label="Shuffle" title="Shuffle">
            <IconShuffle size={15} />
          </button>
          <button className="btn-icon" onClick={prev} aria-label="Previous" title="Previous">
            <IconPrev size={16} />
          </button>
          <button className="play-circle sm" onClick={toggle} aria-label={isPlaying ? 'Pause' : 'Play'}>
            {loading ? <span className="spinner" /> : isPlaying ? <IconPause size={14} /> : <IconPlay size={14} />}
          </button>
          <button className="btn-icon" onClick={() => next()} aria-label="Next" title="Next">
            <IconNext size={16} />
          </button>
          <button className={`btn-icon ${repeat !== 'off' ? 'active' : ''}`} onClick={cycleRepeat} aria-label="Repeat" title={`Repeat: ${repeat}`}>
            <IconRepeat size={15} />
            {repeat === 'one' ? <span style={{ fontSize: 8, position: 'absolute', marginTop: 14 }}>1</span> : null}
          </button>
        </div>
        <Scrubber value={position} max={duration || song.lengthSeconds || 0} onSeek={seek} showTimes />
        {error ? (
          <button className="small" style={{ color: '#ff9b9b', background: 'none', border: 0, cursor: 'pointer' }} onClick={retry}>
            {error} — retry
          </button>
        ) : null}
      </div>

      <div className="pb-right">
        <button className={`btn-icon ${queueOpen ? 'active' : ''}`} onClick={() => setQueueOpen(!queueOpen)} aria-label="Queue" title="Queue">
          <IconQueue size={17} />
        </button>
        <button className={`btn-icon ${eqOpen ? 'active' : ''}`} onClick={() => setEqOpen(!eqOpen)} aria-label="Equalizer" title="Audio settings & EQ">
          <IconEqualizer size={17} />
        </button>
        <div className="volume">
          <button
            className="btn-icon"
            onClick={() => setSetting('muted', !settings.muted)}
            aria-label={settings.muted ? 'Unmute' : 'Mute'}
            title="Volume"
          >
            <IconVolume size={17} muted={settings.muted || settings.volume === 0} />
          </button>
          <Scrubber
            value={settings.muted ? 0 : settings.volume * 100}
            max={100}
            onSeek={(v) => {
              setSetting('volume', v / 100);
              if (settings.muted && v > 0) setSetting('muted', false);
            }}
            ariaLabel="Volume"
          />
        </div>
        <button className={`btn-icon ${fullOpen ? 'active' : ''}`} onClick={() => setFullOpen(!fullOpen)} aria-label="Expand player" title="Full player">
          <IconExpand size={17} />
        </button>
      </div>
    </footer>
  );
}

export function FullPlayer() {
  const {
    song,
    isPlaying,
    position,
    duration,
    toggle,
    next,
    prev,
    seek,
    setFullOpen,
    settings,
    setSetting,
    repeat,
    cycleRepeat,
    shuffle,
    toggleShuffle,
    eqPresetName,
    queue,
    index,
    jumpTo,
    setQueueOpen,
    queueOpen,
    setEqOpen,
    eqOpen,
    likedIds,
    toggleLike,
  } = usePlayer();
  const [versions, setVersions] = useState<Song[]>([]);
  const [lyricsMode, setLyricsMode] = useState<'off' | 'plain' | 'synced'>('off');
  const lyricsRef = useRef<HTMLDivElement>(null);
  const user = useAuth((s) => s.user);

  useEffect(() => {
    if (!song) return;
    api
      .get<{ versions: Song[] }>(`/api/songs/${song.id}`)
      .then((data) => setVersions(data.versions))
      .catch(() => setVersions([]));
  }, [song?.id]);

  const synced = song?.syncedLyrics ?? [];
  const activeLine = useMemo(() => {
    if (!synced.length) return -1;
    let idx = -1;
    for (let i = 0; i < synced.length; i++) {
      if (position >= synced[i].time) idx = i;
      else break;
    }
    return idx;
  }, [position, synced]);

  useEffect(() => {
    if (lyricsMode !== 'synced' || activeLine < 0 || !lyricsRef.current) return;
    const el = lyricsRef.current.querySelector<HTMLElement>(`[data-line="${activeLine}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [activeLine, lyricsMode]);

  if (!song) return null;
  const liked = likedIds.includes(song.id);
  const hasLyrics = Boolean(song.lyrics) || synced.length > 0;

  return (
    <div className="full-player" style={{ ['--accent' as any]: song.era?.accent ?? '#ff2d2d' }}>
      <div className="fp-bg">
        <Cover src={song.era?.coverUrl} alt="" />
      </div>
      <header className="fp-head">
        <span className="eyebrow" style={{ margin: 0 }}>
          Now playing · {song.era?.name ?? 'CartiFM'}
        </span>
        <div className="inline" style={{ gap: 6 }}>
          <button className={`btn btn-sm ${hasLyrics ? '' : 'btn-ghost'}`} onClick={() => setLyricsMode(lyricsMode === 'off' ? (synced.length ? 'synced' : 'plain') : 'off')} disabled={!hasLyrics}>
            Lyrics
          </button>
          <button className="btn-icon" onClick={() => setQueueOpen(!queueOpen)} aria-label="Queue">
            <IconQueue size={18} />
          </button>
          <button className="btn-icon" onClick={() => setEqOpen(!eqOpen)} aria-label="Audio settings">
            <IconEqualizer size={18} />
          </button>
          <button className="btn-icon" onClick={() => setFullOpen(false)} aria-label="Close player">
            <IconCollapse size={18} />
          </button>
        </div>
      </header>

      <div className="fp-body">
        <div className="fp-art">
          <Cover src={song.era?.coverUrl} alt={song.title} accent={song.era?.accent} />
          <div className="fp-meta">
            <h2>
              {song.title}
              {song.versionLabel ? <span className="muted"> [{song.versionLabel}]</span> : null}
            </h2>
            <p>
              Playboi Carti · {song.producers.length ? song.producers.join(', ') : 'unknown producer'} · {song.quality ?? 'quality unknown'}
            </p>
          </div>
        </div>

        {lyricsMode !== 'off' ? (
          <div className="fp-lyrics" ref={lyricsRef}>
            {lyricsMode === 'synced' && synced.length ? (
              synced.map((line, i) => (
                <button
                  key={i}
                  data-line={i}
                  className={`lyric-line ${i === activeLine ? 'active' : ''}`}
                  onClick={() => seek(line.time)}
                >
                  {line.text || '·'}
                </button>
              ))
            ) : (
              <div className="lyrics-plain">
                <pre>{song.lyrics ?? 'No lyrics for this track yet.'}</pre>
              </div>
            )}
          </div>
        ) : (
          <div className="stack" style={{ gap: 14, maxHeight: '58vh', overflowY: 'auto' }}>
            {versions.length > 1 ? (
              <div className="panel">
                <h3 style={{ fontSize: 12, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--muted)' }}>Versions</h3>
                <div className="stack" style={{ gap: 4, marginTop: 8 }}>
                  {versions.map((version) => (
                    <button
                      key={version.id}
                      className="inline"
                      style={{ justifyContent: 'space-between', background: version.id === song.id ? 'rgba(255,255,255,.06)' : 'transparent', border: 0, padding: '7px 9px', borderRadius: 7, cursor: 'pointer', color: 'inherit', textAlign: 'left' }}
                      onClick={() => usePlayer.getState().play([version], 0)}
                    >
                      <span style={{ fontSize: 12.5 }}>
                        {version.title} {version.versionLabel ? <span className="muted">[{version.versionLabel}]</span> : null}
                      </span>
                      <span className="inline" style={{ gap: 6 }}>
                        <span className="tag muted">{version.type ?? '—'}</span>
                        <span className="tag">{version.quality ?? '—'}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            <div className="panel">
              <h3 style={{ fontSize: 12, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--muted)' }}>Details</h3>
              <div className="stack small" style={{ gap: 5, marginTop: 8, color: 'var(--text-soft)' }}>
                <span>Type: {song.type ?? '—'}</span>
                <span>Availability: {song.availability ?? '—'}</span>
                <span>Version: {song.versionLabel ?? 'primary'}</span>
                <span>Sources: {song.sourceCount}</span>
                <span>Era: {song.era?.name ?? '—'}</span>
                <span>Recording: {song.recordingDate ?? 'unknown'}</span>
              </div>
            </div>
            {song.notes ? (
              <div className="panel">
                <h3 style={{ fontSize: 12, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--muted)' }}>About</h3>
                <p style={{ marginTop: 8, lineHeight: 1.65 }}>{song.notes}</p>
              </div>
            ) : null}
          </div>
        )}
      </div>

      <div className="fp-ctrls">
        <Scrubber value={position} max={duration || song.lengthSeconds || 0} onSeek={seek} showTimes />
        <div className="inline" style={{ justifyContent: 'center', gap: 10 }}>
          <button className={`btn-icon ${shuffle ? 'active' : ''}`} onClick={toggleShuffle} aria-label="Shuffle">
            <IconShuffle size={18} />
          </button>
          <button className="btn-icon" onClick={prev} aria-label="Previous">
            <IconPrev size={22} />
          </button>
          <button className="play-circle" onClick={toggle} aria-label={isPlaying ? 'Pause' : 'Play'}>
            {isPlaying ? <IconPause size={20} /> : <IconPlay size={20} />}
          </button>
          <button className="btn-icon" onClick={() => next()} aria-label="Next">
            <IconNext size={22} />
          </button>
          <button className={`btn-icon ${repeat !== 'off' ? 'active' : ''}`} onClick={cycleRepeat} aria-label="Repeat">
            <IconRepeat size={18} />
          </button>
          <button
            className={`btn-icon ${liked ? 'active' : ''}`}
            onClick={() => user && toggleLike(song)}
            aria-label="Like"
          >
            <IconHeart size={18} filled={liked} />
          </button>
        </div>
        <div className="inline" style={{ justifyContent: 'center', gap: 12 }}>
          <span className="small muted">{settings.crossfade > 0 ? `crossfade ${settings.crossfade}s` : 'gapless'}</span>
          <span className="small muted">·</span>
          <span className="small muted">{settings.rate.toFixed(2)}×</span>
          {settings.normalize ? <span className="tag muted">normalised</span> : null}
          {settings.mono ? <span className="tag muted">mono</span> : null}
          <a className="btn btn-sm btn-ghost" href={streamUrl(song, 'direct') ?? '#'} target="_blank" rel="noreferrer" download>
            <IconDownload size={13} /> source
          </a>
        </div>
      </div>

      {queueOpen ? <QueueDrawer inline /> : null}
      {eqOpen ? <EqDrawer inline /> : null}
    </div>
  );
}

export function QueueDrawer({ inline = false }: { inline?: boolean }) {
  const { queue, index, jumpTo, removeFromQueue, clearQueue, song, isPlaying, toggle } = usePlayer();
  const setQueueOpen = usePlayer((s) => s.setQueueOpen);
  return (
    <Drawer
      title={`Queue · ${queue.length}`}
      onClose={() => setQueueOpen(false)}
      actions={
        queue.length ? (
          <button className="btn-icon" onClick={clearQueue} aria-label="Clear queue" title="Clear queue">
            <IconClose size={15} />
          </button>
        ) : null
      }
    >
      {!queue.length ? (
        <p className="muted small">The queue is empty. Add tracks from any list with the queue button.</p>
      ) : (
        <div className="stack" style={{ gap: 2 }}>
          {queue.map((item, i) => (
            <div key={`${item.id}-${i}`} className={`track-row compact ${song?.id === item.id ? 'playing' : ''}`} style={{ padding: '6px 6px' }}>
              <span className="idx">
                <span className="row-num">{i === index ? '▸' : i + 1}</span>
              </span>
              <div className="track-main" onClick={() => jumpTo(i)} style={{ cursor: 'pointer' }}>
                <div className="track-text">
                  <div className="track-title">{item.title}</div>
                  <div className="track-sub">{item.era?.name}</div>
                </div>
              </div>
              <div className="track-actions" style={{ opacity: 1 }}>
                {i === index ? (
                  <button className="btn-icon" onClick={toggle} aria-label="Play/pause">
                    {isPlaying ? <IconPause size={13} /> : <IconPlay size={13} />}
                  </button>
                ) : null}
                <button className="btn-icon" onClick={() => removeFromQueue(i)} aria-label="Remove from queue">
                  <IconClose size={13} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </Drawer>
  );
}

export function EqDrawer({ inline = false }: { inline?: boolean }) {
  const { settings, setSetting, applyEqPreset, saveEqPreset, resetAudio, eqPresetName, deleteEqPreset } = usePlayer();
  const setEqOpen = usePlayer((s) => s.setEqOpen);
  const [presetName, setPresetName] = useState('');
  const custom = Object.keys(settings.customPresets);

  return (
    <Drawer title="Audio" onClose={() => setEqOpen(false)}>
      <div className="stack" style={{ gap: 18 }}>
        <div>
          <div className="eyebrow">Equalizer</div>
          <div className="preset-row" style={{ marginBottom: 12 }}>
            {Object.keys(EQ_PRESETS).map((name) => (
              <button key={name} className={`preset-chip ${eqPresetName === name ? 'active' : ''}`} onClick={() => applyEqPreset(name)}>
                {name}
              </button>
            ))}
            {custom.map((name) => (
              <button key={name} className={`preset-chip ${eqPresetName === name ? 'active' : ''}`} onClick={() => applyEqPreset(name)} onDoubleClick={() => deleteEqPreset(name)} title="Double click to delete">
                {name}
              </button>
            ))}
          </div>
          <div className="eq-bands">
            {settings.bands.map((gain, i) => (
              <div className="eq-band" key={i}>
                <output>{gain > 0 ? `+${gain.toFixed(0)}` : gain.toFixed(0)}</output>
                <input
                  type="range"
                  min={-12}
                  max={12}
                  step={0.5}
                  value={gain}
                  aria-label={`Band ${i + 1}`}
                  onChange={(e) => {
                    const bands = [...settings.bands];
                    bands[i] = Number(e.target.value);
                    setSetting('bands', bands);
                  }}
                />
                <span>{[32, 64, 125, 250, 500, 1, 2, 4, 8, 16][i]}{i >= 5 ? 'k' : ''}</span>
              </div>
            ))}
          </div>
          <div className="inline" style={{ gap: 8, marginTop: 10 }}>
            <input className="input" placeholder="Save preset as…" value={presetName} onChange={(e) => setPresetName(e.target.value)} />
            <button
              className="btn btn-sm"
              onClick={() => {
                if (presetName.trim()) {
                  saveEqPreset(presetName.trim());
                  setPresetName('');
                }
              }}
            >
              Save
            </button>
          </div>
        </div>

        <div className="stack" style={{ gap: 12 }}>
          <div>
            <div className="inline" style={{ justifyContent: 'space-between' }}>
              <span className="small">Preamp</span>
              <span className="mono small muted">{settings.preamp.toFixed(1)} dB</span>
            </div>
            <input type="range" min={-12} max={12} step={0.5} value={settings.preamp} onChange={(e) => setSetting('preamp', Number(e.target.value))} />
          </div>
          <div>
            <div className="inline" style={{ justifyContent: 'space-between' }}>
              <span className="small">Bass boost</span>
              <span className="mono small muted">{settings.bassBoost.toFixed(1)} dB</span>
            </div>
            <input type="range" min={0} max={12} step={0.5} value={settings.bassBoost} onChange={(e) => setSetting('bassBoost', Number(e.target.value))} />
          </div>
          <div>
            <div className="inline" style={{ justifyContent: 'space-between' }}>
              <span className="small">Balance</span>
              <span className="mono small muted">{settings.balance === 0 ? 'centre' : settings.balance < 0 ? `L ${Math.abs(settings.balance).toFixed(2)}` : `R ${settings.balance.toFixed(2)}`}</span>
            </div>
            <input type="range" min={-1} max={1} step={0.05} value={settings.balance} onChange={(e) => setSetting('balance', Number(e.target.value))} />
          </div>
          <div>
            <div className="inline" style={{ justifyContent: 'space-between' }}>
              <span className="small">Playback speed</span>
              <span className="mono small muted">{settings.rate.toFixed(2)}×</span>
            </div>
            <input type="range" min={0.5} max={2} step={0.05} value={settings.rate} onChange={(e) => setSetting('rate', Number(e.target.value))} />
          </div>
          <div>
            <div className="inline" style={{ justifyContent: 'space-between' }}>
              <span className="small">Crossfade</span>
              <span className="mono small muted">{settings.crossfade.toFixed(1)}s</span>
            </div>
            <input type="range" min={0} max={12} step={0.5} value={settings.crossfade} onChange={(e) => setSetting('crossfade', Number(e.target.value))} />
          </div>
          <div className="field">
            <label>Fade curve</label>
            <select className="select" value={settings.fadeCurve} onChange={(e) => setSetting('fadeCurve', e.target.value as any)}>
              <option value="equalPower">Equal power</option>
              <option value="linear">Linear</option>
              <option value="exponential">Exponential</option>
            </select>
          </div>
          <div className="stack" style={{ gap: 8 }}>
            <SwitchRow label="Pitch lock (keep pitch when changing speed)" checked={settings.preservePitch} onChange={(v) => setSetting('preservePitch', v)} />
            <SwitchRow label="Volume normalisation" checked={settings.normalize} onChange={(v) => setSetting('normalize', v)} />
            <SwitchRow label="Mono audio" checked={settings.mono} onChange={(v) => setSetting('mono', v)} />
            <SwitchRow label="Equalizer enabled" checked={settings.eqEnabled} onChange={(v) => setSetting('eqEnabled', v)} />
          </div>
          <button className="btn btn-sm" onClick={resetAudio}>
            Reset audio settings
          </button>
          <p className="form-hint">
            Speed changes tempo; with pitch lock on, the key is preserved. Independent pitch/key shifting would need a phase-vocoder AudioWorklet — not
            implemented in this build.
          </p>
        </div>
      </div>
    </Drawer>
  );
}

function SwitchRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="switch">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

export function Visualizer() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const isPlaying = usePlayer((s) => s.isPlaying);
  useEffect(() => {
    let raf = 0;
    const draw = () => {
      const el = canvas.current;
      if (el) {
        const ctx = el.getContext('2d');
        const data = engine.getFrequencyData();
        if (ctx) {
          const { width, height } = el;
          ctx.clearRect(0, 0, width, height);
          const bars = 56;
          const step = Math.floor(data.length / bars) || 1;
          for (let i = 0; i < bars; i++) {
            const value = data[i * step] / 255;
            const barHeight = Math.max(2, value * height);
            ctx.fillStyle = `rgba(255,255,255,${0.18 + value * 0.7})`;
            ctx.fillRect((i * width) / bars, height - barHeight, width / bars - 2, barHeight);
          }
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying]);
  return (
    <div className="waveform" style={{ height: 54 }}>
      <canvas ref={canvas} width={640} height={54} />
    </div>
  );
}
