import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtDuration } from '../lib/api';
import { useAuth } from '../store/auth';
import { Empty } from '../components/ui';
import { IconDownload, IconSparkle } from '../components/icons';

type WrappedData = {
  period: { label: string; kind: string };
  totals: { plays: number; minutes: number; hours: number; completed: number; skipped: number; completionRate: number; uniqueSongs: number };
  comparison: { previousPlays: number; previousMinutes: number; deltaPercent: number | null };
  topSongs: { id: number; title: string; eraName: string; cover: string; plays: number; duration: string }[];
  topEras: { slug: string; name: string; cover: string; plays: number; ms: number }[];
  topAlbums: { slug: string; title: string; cover: string; plays: number }[];
  replays: { id: number; title: string; plays: number }[];
  byMonth: { bucket: string; plays: number; ms: number }[];
  personality: { title: string; description: string };
};

export default function WrappedPage() {
  const user = useAuth((s) => s.user);
  const [period, setPeriod] = useState<'month' | 'year'>('month');
  const [year, setYear] = useState(new Date().getFullYear());
  const [month, setMonth] = useState(new Date().getMonth() + 1);
  const [data, setData] = useState<WrappedData | null>(null);
  const [slide, setSlide] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    setError(null);
    const qs = period === 'month' ? `period=month&year=${year}&month=${month}` : `period=year&year=${year}`;
    api
      .get<WrappedData>(`/api/wrapped?${qs}`)
      .then((d) => {
        setData(d);
        setSlide(0);
      })
      .catch((e) => setError(e.message));
  }, [user?.id, period, year, month]);

  if (!user) {
    return (
      <div className="page">
        <div className="page-head"><div><div className="eyebrow">Wrapped</div><h1 className="page-title">Your listening, summarised</h1></div></div>
        <Empty title="Sign in to see your Wrapped">Wrapped is computed from your real play history — <Link to="/login">sign in</Link> and start listening.</Empty>
      </div>
    );
  }

  const slides = data
    ? [
        {
          key: 'intro',
          accent: '#ff2d2d',
          render: () => (
            <>
              <span className="eyebrow">CartiFM Wrapped · {data.period.label}</span>
              <h2>
                {data.totals.minutes > 0 ? `${data.totals.hours} hours` : 'A fresh start'}
                <br />
                {data.totals.minutes > 0 ? 'in the archive' : 'nothing played yet'}
              </h2>
              <p>
                {data.totals.plays} plays across {data.totals.uniqueSongs || 'a handful of'} tracks.
                {data.comparison.deltaPercent !== null
                  ? ` That is ${data.comparison.deltaPercent > 0 ? '+' : ''}${data.comparison.deltaPercent}% versus the previous period.`
                  : ' This is your first period with data.'}
              </p>
            </>
          ),
        },
        {
          key: 'songs',
          accent: '#e2564a',
          render: () => (
            <>
              <span className="eyebrow">Most played</span>
              <h2>On repeat</h2>
              <div className="wrapped-rank">
                {data.topSongs.slice(0, 5).map((song, i) => (
                  <div className="wrapped-rank-row" key={song.id}>
                    <b>{i + 1}</b>
                    <span style={{ flex: 1 }}>{song.title}</span>
                    <span className="muted small">{song.eraName}</span>
                    <span className="mono small">{song.plays}×</span>
                  </div>
                ))}
                {!data.topSongs.length ? <p className="muted">No plays in this period yet.</p> : null}
              </div>
            </>
          ),
        },
        {
          key: 'eras',
          accent: data.topEras[0] ? '#8e1c2c' : '#333',
          render: () => (
            <>
              <span className="eyebrow">Era allegiance</span>
              <h2>{data.topEras[0]?.name ?? 'No era yet'}</h2>
              <p>
                {data.topEras[0]
                  ? `${data.topEras[0].plays} plays — ${Math.round((data.topEras[0].plays / Math.max(1, data.totals.plays)) * 100)}% of your listening.`
                  : 'Play something and the archive will start ranking your eras.'}
              </p>
              <div className="wrapped-rank">
                {data.topEras.map((era, i) => (
                  <div className="wrapped-rank-row" key={era.slug}>
                    <b>{i + 1}</b>
                    <span style={{ flex: 1 }}>{era.name}</span>
                    <span className="mono small">{era.plays}×</span>
                  </div>
                ))}
              </div>
            </>
          ),
        },
        {
          key: 'personality',
          accent: '#7a5cff',
          render: () => (
            <>
              <span className="eyebrow">Listening personality</span>
              <h2>{data.personality.title}</h2>
              <p>{data.personality.description}</p>
              <div className="stat-grid" style={{ marginTop: 12, maxWidth: 520 }}>
                <div className="stat"><b>{data.totals.completionRate}%</b><span>completion</span></div>
                <div className="stat"><b>{data.totals.skipped}</b><span>skips</span></div>
                <div className="stat"><b>{data.replays.length}</b><span>replayed tracks</span></div>
              </div>
            </>
          ),
        },
        {
          key: 'trend',
          accent: '#3fbf7f',
          render: () => (
            <>
              <span className="eyebrow">Trend</span>
              <h2>Month by month</h2>
              <div className="stack" style={{ gap: 6, maxWidth: 560 }}>
                {data.byMonth.slice(-12).map((bucket) => {
                  const max = Math.max(...data.byMonth.map((b) => b.plays), 1);
                  return (
                    <div key={bucket.bucket} className="inline" style={{ gap: 10 }}>
                      <span className="mono small muted" style={{ width: 64 }}>{bucket.bucket}</span>
                      <div style={{ flex: 1, height: 8, background: 'rgba(255,255,255,.08)', borderRadius: 99 }}>
                        <div style={{ width: `${(bucket.plays / max) * 100}%`, height: '100%', background: 'var(--accent)', borderRadius: 99 }} />
                      </div>
                      <span className="mono small" style={{ width: 36, textAlign: 'right' }}>{bucket.plays}</span>
                    </div>
                  );
                })}
                {!data.byMonth.length ? <p className="muted">No trend data yet.</p> : null}
              </div>
            </>
          ),
        },
      ]
    : [];

  const stageRef = useRef<HTMLDivElement>(null);

  const downloadCard = async () => {
    if (!data || !stageRef.current) return;
    const canvas = document.createElement('canvas');
    canvas.width = 1080;
    canvas.height = 1350;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const gradient = ctx.createLinearGradient(0, 0, 1080, 1350);
    gradient.addColorStop(0, '#140406');
    gradient.addColorStop(1, '#08080a');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 1080, 1350);
    ctx.fillStyle = '#ff2d2d';
    ctx.fillRect(0, 0, 1080, 8);
    ctx.fillStyle = '#f4f4f6';
    ctx.font = '800 34px Helvetica, Arial, sans-serif';
    ctx.fillText('CARTIFM WRAPPED', 72, 130);
    ctx.fillStyle = '#8b8b96';
    ctx.font = '600 26px Helvetica, Arial, sans-serif';
    ctx.fillText(data.period.label, 72, 176);
    ctx.fillStyle = '#fff';
    ctx.font = '800 92px Helvetica, Arial, sans-serif';
    ctx.fillText(`${data.totals.hours} hrs`, 72, 300);
    ctx.font = '600 30px Helvetica, Arial, sans-serif';
    ctx.fillStyle = '#c9c9d1';
    ctx.fillText(`${data.totals.plays} plays · ${data.personality.title}`, 72, 350);
    ctx.font = '700 34px Helvetica, Arial, sans-serif';
    ctx.fillStyle = '#ff6b6b';
    ctx.fillText('TOP TRACKS', 72, 440);
    ctx.fillStyle = '#f4f4f6';
    ctx.font = '600 34px Helvetica, Arial, sans-serif';
    data.topSongs.slice(0, 5).forEach((song, i) => {
      ctx.fillStyle = 'rgba(255,255,255,.28)';
      ctx.font = '800 40px Helvetica, Arial, sans-serif';
      ctx.fillText(String(i + 1), 72, 520 + i * 74);
      ctx.fillStyle = '#f4f4f6';
      ctx.font = '600 32px Helvetica, Arial, sans-serif';
      ctx.fillText(song.title.slice(0, 34), 128, 520 + i * 74);
      ctx.fillStyle = '#8b8b96';
      ctx.font = '600 24px Helvetica, Arial, sans-serif';
      ctx.fillText(`${song.plays}× · ${song.eraName ?? ''}`.slice(0, 40), 640, 520 + i * 74);
    });
    ctx.fillStyle = '#8b8b96';
    ctx.font = '600 24px Helvetica, Arial, sans-serif';
    ctx.fillText('cartifm — the archive of a generation', 72, 1260);
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `cartifm-wrapped-${data.period.label.replace(/\s+/g, '-').toLowerCase()}.png`;
    a.click();
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">Wrapped</div>
          <h1 className="page-title">Your listening, summarised</h1>
          <p className="page-sub">Real statistics from your play history. No invented numbers.</p>
        </div>
        <div className="inline" style={{ gap: 8 }}>
          <select className="select" value={period} onChange={(e) => setPeriod(e.target.value as any)}>
            <option value="month">Monthly</option>
            <option value="year">Yearly</option>
          </select>
          <select className="select" value={year} onChange={(e) => setYear(Number(e.target.value))}>
            {[0, 1, 2].map((offset) => (
              <option key={offset} value={new Date().getFullYear() - offset}>{new Date().getFullYear() - offset}</option>
            ))}
          </select>
          {period === 'month' ? (
            <select className="select" value={month} onChange={(e) => setMonth(Number(e.target.value))}>
              {Array.from({ length: 12 }).map((_, i) => (
                <option key={i} value={i + 1}>{new Date(Date.UTC(2024, i, 1)).toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })}</option>
              ))}
            </select>
          ) : null}
          <button className="btn btn-sm" onClick={downloadCard} disabled={!data}>
            <IconDownload size={13} /> Share card
          </button>
        </div>
      </div>

      {error ? <div className="banner-error">{error}</div> : null}

      {data ? (
        <div ref={stageRef} className="wrapped-stage" style={{ ['--w-accent' as any]: `${slides[slide]?.accent ?? '#ff2d2d'}44` }}>
          <div className="wrapped-slide">{slides[slide]?.render()}</div>
          <div className="wrapped-nav">
            <button className="btn btn-sm" onClick={() => setSlide(Math.max(0, slide - 1))} disabled={slide === 0}>←</button>
            <div className="wrapped-dots">
              {slides.map((s, i) => (
                <i key={s.key} className={i === slide ? 'on' : ''} />
              ))}
            </div>
            <button className="btn btn-sm" onClick={() => setSlide(Math.min(slides.length - 1, slide + 1))} disabled={slide >= slides.length - 1}>→</button>
            <span className="small muted" style={{ marginLeft: 10 }}>{fmtDuration(data.totals.minutes * 60)} this period</span>
          </div>
        </div>
      ) : (
        <div className="skeleton" style={{ height: 460 }} />
      )}

      {data && !data.totals.plays ? (
        <div className="banner-info" style={{ marginTop: 16 }}>
          <IconSparkle size={15} /> This period has no plays yet. Start an era and your Wrapped will fill in automatically.
        </div>
      ) : null}
    </div>
  );
}
