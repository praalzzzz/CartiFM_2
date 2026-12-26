import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, type Song } from '../lib/api';
import { TrackList, Cover } from '../components/tracks';
import { Empty, SkeletonRows } from '../components/ui';

type SearchResult = {
  songs: Song[];
  eras: { slug: string; name: string; year: string; coverUrl: string }[];
  albums: { slug: string; title: string; year: string; coverUrl: string; eraSlug: string }[];
};

export function SearchPage() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const [input, setInput] = useState(q);
  const [data, setData] = useState<SearchResult | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setInput(q);
    if (q.trim().length < 2) {
      setData(null);
      return;
    }
    setLoading(true);
    const timer = window.setTimeout(() => {
      api
        .get<SearchResult>(`/api/search?q=${encodeURIComponent(q)}`)
        .then(setData)
        .finally(() => setLoading(false));
    }, 160);
    return () => window.clearTimeout(timer);
  }, [q]);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">Search</div>
          <h1 className="page-title">{q ? `“${q}”` : 'Find anything'}</h1>
          <p className="page-sub">Titles, alternate titles, producers, features and eras.</p>
        </div>
      </div>

      <form
        className="toolbar"
        onSubmit={(e) => {
          e.preventDefault();
          setParams({ q: input });
        }}
      >
        <input className="input" style={{ minWidth: 280 }} placeholder="WLR V1, Pvris, Pi'erre Bourne…" value={input} onChange={(e) => setInput(e.target.value)} autoFocus />
        <button className="btn btn-primary" type="submit">
          Search
        </button>
      </form>

      {loading ? <SkeletonRows count={4} /> : null}

      {!loading && data ? (
        <>
          {data.songs.length > 0 ? (
            <section className="section">
              <div className="section-head">
                <h2>Songs · {data.songs.length}</h2>
                <Link to={`/browse?q=${encodeURIComponent(q)}`}>Open in browser →</Link>
              </div>
              <TrackList songs={data.songs} showHeader={false} />
            </section>
          ) : null}

          {data.eras.length ? (
            <section className="section">
              <div className="section-head"><h2>Eras</h2></div>
              <div className="card-grid">
                {data.eras.map((era) => (
                  <Link key={era.slug} to={`/era/${era.slug}`} className="panel tight" style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                    <Cover src={era.coverUrl} alt={era.name} size={48} />
                    <span>
                      <strong style={{ fontSize: 13 }}>{era.name}</strong>
                      <p style={{ marginTop: 2 }}>{era.year}</p>
                    </span>
                  </Link>
                ))}
              </div>
            </section>
          ) : null}

          {data.albums.length ? (
            <section className="section">
              <div className="section-head"><h2>Projects</h2></div>
              <div className="card-grid">
                {data.albums.map((album) => (
                  <Link key={album.slug} to={`/album/${album.slug}`} className="panel tight" style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                    <Cover src={album.coverUrl} alt={album.title} size={48} />
                    <span>
                      <strong style={{ fontSize: 13 }}>{album.title}</strong>
                      <p style={{ marginTop: 2 }}>{album.year}</p>
                    </span>
                  </Link>
                ))}
              </div>
            </section>
          ) : null}

          {!data.songs.length && !data.eras.length && !data.albums.length ? (
            <Empty title="Nothing matched">Try a shorter query, an alternate title, or a producer name.</Empty>
          ) : null}
        </>
      ) : null}

      {!q ? (
        <div className="card-grid" style={{ marginTop: 8 }}>
          {['Pvris', 'Red Ice', 'Baby Boi', 'Pissy Pamper', 'Ken Carson', 'Metro Boomin', 'Whole Lotta Red'].map((term) => (
            <Link key={term} to={`/search?q=${encodeURIComponent(term)}`} className="panel tight">
              <strong style={{ fontSize: 13 }}>{term}</strong>
              <p style={{ marginTop: 3 }}>Popular search</p>
            </Link>
          ))}
        </div>
      ) : null}
    </div>
  );
}
