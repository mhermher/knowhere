import React, { useEffect, useMemo, useState } from 'react';
import type { City, GameDataMeta } from '../types';

interface CityDirectoryProps {
  cities: City[];
  meta: GameDataMeta;
  onClose: () => void;
}

type TierFilter = 'all' | 'top100' | 'top250' | 'top500' | 'top1000' | 'top2500' | 'pool';
type SortKey = 'overallRank' | 'targetRank' | 'name' | 'country' | 'rating' | 'lat';
type SortDir = 'asc' | 'desc';

interface IndexedCity {
  city: City;
  overallRank: number;
  countryNorm: string;
  tierLabel: string;
  tierKey: string;
}

const PAGE_SIZE = 100;

function normalizeQuery(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function formatCoords(lat: number, lon: number): string {
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(2)}°${ns}, ${Math.abs(lon).toFixed(2)}°${ew}`;
}

function getTierInfo(targetRank: number): { label: string; key: string } {
  if (targetRank <= 0) return { label: 'Pool', key: 'pool' };
  if (targetRank <= 100) return { label: 'Top 100', key: 'top100' };
  if (targetRank <= 250) return { label: 'Easy', key: 'easy' };
  if (targetRank <= 500) return { label: 'Classic', key: 'classic' };
  if (targetRank <= 1000) return { label: 'Hard', key: 'hard' };
  return { label: 'Extreme', key: 'extreme' };
}

function matchesTier(city: City, tier: TierFilter): boolean {
  const r = city.targetRank;
  switch (tier) {
    case 'all':
      return true;
    case 'top100':
      return r > 0 && r <= 100;
    case 'top250':
      return r > 0 && r <= 250;
    case 'top500':
      return r > 0 && r <= 500;
    case 'top1000':
      return r > 0 && r <= 1000;
    case 'top2500':
      return r > 0 && r <= 2500;
    case 'pool':
      return r === 0;
  }
}

export const CityDirectory: React.FC<CityDirectoryProps> = ({ cities, meta, onClose }) => {
  const [rawQuery, setRawQuery] = useState('');
  const [query, setQuery] = useState('');
  const [tier, setTier] = useState<TierFilter>('all');
  const [country, setCountry] = useState<string>('all');
  const [sortKey, setSortKey] = useState<SortKey>('overallRank');
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  const [page, setPage] = useState(1);

  // Debounce search typing slightly so filtering 32k rows feels silky smooth
  useEffect(() => {
    const id = window.setTimeout(() => {
      setQuery(rawQuery);
      setPage(1);
    }, 100);
    return () => window.clearTimeout(id);
  }, [rawQuery]);

  // Pre-rank all cities once by continuous prominence rating descending
  const indexed = useMemo<IndexedCity[]>(() => {
    const sorted = [...cities].sort((a, b) => {
      if (b.rating !== a.rating) return b.rating - a.rating;
      const ra = a.targetRank > 0 ? a.targetRank : 999999;
      const rb = b.targetRank > 0 ? b.targetRank : 999999;
      if (ra !== rb) return ra - rb;
      return a.name.localeCompare(b.name);
    });
    return sorted.map((city, i) => {
      const t = getTierInfo(city.targetRank);
      return {
        city,
        overallRank: i + 1,
        countryNorm: normalizeQuery(city.country),
        tierLabel: t.label,
        tierKey: t.key,
      };
    });
  }, [cities]);

  // Country dropdown options with counts
  const countries = useMemo(() => {
    const counts = new Map<string, number>();
    for (let i = 0; i < cities.length; i++) {
      const c = cities[i].country || '(No country)';
      counts.set(c, (counts.get(c) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [cities]);

  const normQ = useMemo(() => normalizeQuery(query), [query]);

  // Filter + sort rows
  const filtered = useMemo(() => {
    const out: Array<{ row: IndexedCity; matchedAlias?: string }> = [];

    for (let i = 0; i < indexed.length; i++) {
      const row = indexed[i];
      const c = row.city;

      if (!matchesTier(c, tier)) continue;
      if (country !== 'all') {
        const cLabel = c.country || '(No country)';
        if (cLabel !== country) continue;
      }

      let matchedAlias: string | undefined;
      if (normQ) {
        const directHit =
          c.searchName.includes(normQ) ||
          c.searchFull.includes(normQ) ||
          row.countryNorm.includes(normQ) ||
          c.id.toLowerCase() === normQ;

        if (!directHit) {
          let aliasHit = -1;
          for (let j = 0; j < c.searchAliases.length; j++) {
            if (c.searchAliases[j].includes(normQ)) {
              aliasHit = j;
              break;
            }
          }
          if (aliasHit === -1) continue;
          matchedAlias = c.aliases[aliasHit];
        }
      }

      out.push({ row, matchedAlias });
    }

    const dir = sortDir === 'asc' ? 1 : -1;
    out.sort((x, y) => {
      const a = x.row;
      const b = y.row;
      switch (sortKey) {
        case 'overallRank':
          return (a.overallRank - b.overallRank) * dir;
        case 'targetRank': {
          const ra = a.city.targetRank > 0 ? a.city.targetRank : 999999;
          const rb = b.city.targetRank > 0 ? b.city.targetRank : 999999;
          if (ra !== rb) return (ra - rb) * dir;
          return a.overallRank - b.overallRank;
        }
        case 'name':
          return a.city.name.localeCompare(b.city.name) * dir;
        case 'country': {
          const cmp = a.city.country.localeCompare(b.city.country) * dir;
          return cmp !== 0 ? cmp : a.overallRank - b.overallRank;
        }
        case 'rating': {
          if (a.city.rating !== b.city.rating) return (a.city.rating - b.city.rating) * dir;
          return a.overallRank - b.overallRank;
        }
        case 'lat':
          return (a.city.lat - b.city.lat) * dir;
      }
    });

    return out;
  }, [indexed, tier, country, normQ, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const startIdx = (safePage - 1) * PAGE_SIZE;
  const pageRows = filtered.slice(startIdx, startIdx + PAGE_SIZE);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'rating' ? 'desc' : 'asc');
    }
    setPage(1);
  };

  const hasActiveFilters = rawQuery.trim() !== '' || tier !== 'all' || country !== 'all';

  const handleReset = () => {
    setRawQuery('');
    setQuery('');
    setTier('all');
    setCountry('all');
    setSortKey('overallRank');
    setSortDir('asc');
    setPage(1);
  };

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) return <span className="dir-sort-icon is-idle">⇅</span>;
    return <span className="dir-sort-icon">{sortDir === 'asc' ? '▲' : '▼'}</span>;
  };

  return (
    <main className="directory-workspace">
      <section className="directory-header-card">
        <div className="directory-title-row">
          <div>
            <h1 className="directory-title">City Index &amp; Rankings</h1>
            <p className="directory-subtitle">
              All <strong>{cities.length.toLocaleString()}</strong> searchable locations ranked by{' '}
              <strong>L1-article-depth</strong> across {meta.l1LanguageCount} Wikipedia languages ·{' '}
              <strong>{meta.targetCount.toLocaleString()}</strong> non-overlapping secret clue
              targets
            </p>
          </div>
          <div className="directory-summary-pills">
            <span className="stat-pill">
              Showing <strong>{filtered.length.toLocaleString()}</strong> /{' '}
              {cities.length.toLocaleString()}
            </span>
            <span className="stat-pill">{countries.length} countries</span>
            <button type="button" className="btn-secondary dir-back-btn" onClick={onClose}>
              ← Back to Game
            </button>
          </div>
        </div>

        <div className="directory-controls">
          <div className="dir-search-wrap">
            <span className="dir-search-icon" aria-hidden="true">
              ⌕
            </span>
            <input
              type="search"
              className="dir-search-input"
              value={rawQuery}
              onChange={(e) => setRawQuery(e.target.value)}
              placeholder="Search city, country, alias (e.g. Port Blair, München, 東京), or QID..."
              aria-label="Filter cities"
            />
          </div>

          <select
            className="tier-select dir-select"
            value={tier}
            onChange={(e) => {
              setTier(e.target.value as TierFilter);
              setPage(1);
            }}
            aria-label="Filter by clue tier"
          >
            <option value="all">All Cities ({cities.length.toLocaleString()})</option>
            <option value="top100">Top 100 Clues</option>
            <option value="top250">Easy (Top 250)</option>
            <option value="top500">Classic (Top 500)</option>
            <option value="top1000">Hard (Top 1,000)</option>
            <option value="top2500">Extreme (All 2,500 Clues)</option>
            <option value="pool">
              Guess-Pool Only ({(cities.length - meta.targetCount).toLocaleString()})
            </option>
          </select>

          <select
            className="tier-select dir-select"
            value={country}
            onChange={(e) => {
              setCountry(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by country"
          >
            <option value="all">All Countries ({countries.length})</option>
            {countries.map(([name, count]) => (
              <option key={name} value={name}>
                {name} ({count.toLocaleString()})
              </option>
            ))}
          </select>

          {hasActiveFilters && (
            <button type="button" className="btn-ghost dir-reset-btn" onClick={handleReset}>
              Reset
            </button>
          )}
        </div>
      </section>

      <section className="directory-table-card">
        <div className="directory-table-scroll">
          <table className="directory-table">
            <thead>
              <tr>
                <th className="col-rank">
                  <button type="button" className="th-btn" onClick={() => handleSort('overallRank')}>
                    Rank {renderSortIcon('overallRank')}
                  </button>
                </th>
                <th className="col-tier">
                  <button type="button" className="th-btn" onClick={() => handleSort('targetRank')}>
                    Clue Tier {renderSortIcon('targetRank')}
                  </button>
                </th>
                <th className="col-city">
                  <button type="button" className="th-btn" onClick={() => handleSort('name')}>
                    City {renderSortIcon('name')}
                  </button>
                </th>
                <th className="col-country">
                  <button type="button" className="th-btn" onClick={() => handleSort('country')}>
                    Country {renderSortIcon('country')}
                  </button>
                </th>
                <th className="col-rating">
                  <button type="button" className="th-btn" onClick={() => handleSort('rating')}>
                    Rating {renderSortIcon('rating')}
                  </button>
                </th>
                <th className="col-coords">
                  <button type="button" className="th-btn" onClick={() => handleSort('lat')}>
                    Coordinates {renderSortIcon('lat')}
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="dir-empty-cell">
                    No cities match your current filters.
                  </td>
                </tr>
              ) : (
                pageRows.map(({ row, matchedAlias }) => {
                  const c = row.city;
                  const ratingPct = Math.round(c.rating * 1000) / 10;
                  const previewAliases = matchedAlias
                    ? [matchedAlias, ...c.aliases.filter((a) => a !== matchedAlias)].slice(0, 3)
                    : c.aliases.slice(0, 3);
                  return (
                    <tr key={c.id}>
                      <td className="col-rank mono-cell">#{row.overallRank.toLocaleString()}</td>
                      <td className="col-tier">
                        <span className={`dir-tier-badge is-${row.tierKey}`}>
                          {c.targetRank > 0
                            ? `#${c.targetRank.toLocaleString()} · ${row.tierLabel}`
                            : 'Pool'}
                        </span>
                      </td>
                      <td className="col-city">
                        <div className="dir-city-main">
                          <a
                            className="guess-city-link dir-city-name"
                            href={c.wikiUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={`Open ${c.name} on Wikipedia (${c.id})`}
                          >
                            {c.name}
                          </a>
                          {c.qualifier && <span className="guess-qual">({c.qualifier})</span>}
                        </div>
                        {previewAliases.length > 0 && (
                          <div className="dir-alias-line" title={c.aliases.join(', ')}>
                            aka {previewAliases.join(', ')}
                            {c.aliases.length > previewAliases.length
                              ? ` +${c.aliases.length - previewAliases.length}`
                              : ''}
                          </div>
                        )}
                      </td>
                      <td className="col-country">
                        {c.country ? (
                          <button
                            type="button"
                            className="dir-country-btn"
                            title={`Filter to ${c.country}`}
                            onClick={() => {
                              setCountry(c.country);
                              setPage(1);
                            }}
                          >
                            {c.country}
                          </button>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td className="col-rating">
                        <div
                          className="dir-rating-cell"
                          title={`Continuous prominence rating: ${c.rating.toFixed(3)} (global rarity ${((1 - c.rating) * 100).toFixed(1)}%)`}
                        >
                          <span className="dir-rating-num">{c.rating.toFixed(3)}</span>
                          <div className="dir-rating-bar" aria-hidden="true">
                            <div
                              className="dir-rating-fill"
                              style={{ width: `${Math.max(2, ratingPct)}%` }}
                            />
                          </div>
                        </div>
                      </td>
                      <td className="col-coords mono-cell">{formatCoords(c.lat, c.lon)}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="directory-pagination">
          <span className="dir-page-info">
            {filtered.length === 0
              ? '0 results'
              : `Showing ${(startIdx + 1).toLocaleString()}–${Math.min(startIdx + PAGE_SIZE, filtered.length).toLocaleString()} of ${filtered.length.toLocaleString()}`}
          </span>

          <div className="dir-page-buttons">
            <button
              type="button"
              className="btn-ghost"
              disabled={safePage <= 1}
              onClick={() => setPage(1)}
            >
              « First
            </button>
            <button
              type="button"
              className="btn-ghost"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              ‹ Prev
            </button>
            <span className="dir-page-indicator">
              Page <strong>{safePage.toLocaleString()}</strong> of {totalPages.toLocaleString()}
            </span>
            <button
              type="button"
              className="btn-ghost"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              Next ›
            </button>
            <button
              type="button"
              className="btn-ghost"
              disabled={safePage >= totalPages}
              onClick={() => setPage(totalPages)}
            >
              Last »
            </button>
          </div>
        </div>
      </section>
    </main>
  );
};
