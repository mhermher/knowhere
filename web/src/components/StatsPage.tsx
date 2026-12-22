import React, { useMemo, useState } from 'react';
import type {
  BeelineDifficulty,
  CircleDifficulty,
  Difficulty,
  DistanceUnit,
  PlayMode,
} from '../types';
import { DIFFICULTY_LABELS, MAX_GUESSES } from '../lib/game';
import { formatDistance } from '../lib/geo';
import { BEELINE_DIFFICULTY_LABELS, CIRCLE_DIFFICULTY_LABELS } from '../lib/puzzles';
import {
  WORLD_REGIONS,
  getRegionSkillBadge,
  type FullPlayerStats,
  type WorldRegion,
} from '../lib/stats';

interface StatsPageProps {
  fullStats: FullPlayerStats;
  unit: DistanceUnit;
  onResetStats: () => void;
  onClose: () => void;
}

const TRI_TIERS: Difficulty[] = ['top100', 'easy', 'classic', 'hard', 'extreme'];
const CIR_TIERS: CircleDifficulty[] = ['easy', 'medium', 'hard'];
const BEE_TIERS: BeelineDifficulty[] = ['easy', 'medium', 'hard'];

function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return new Date(ts).toLocaleDateString();
}

function scoreTone(score: number): string {
  if (score >= 90) return 'is-perfect';
  if (score >= 75) return 'is-high';
  if (score >= 50) return 'is-mid';
  return 'is-low';
}

function modeLabel(mode: PlayMode): string {
  if (mode === 'triangulate') return 'Triangulate';
  if (mode === 'circle') return 'Circle';
  return 'Beeline';
}

function difficultyLabel(mode: PlayMode, diff: string): string {
  if (mode === 'triangulate') return DIFFICULTY_LABELS[diff as Difficulty] ?? diff;
  if (mode === 'circle') return CIRCLE_DIFFICULTY_LABELS[diff as CircleDifficulty] ?? diff;
  return BEELINE_DIFFICULTY_LABELS[diff as BeelineDifficulty] ?? diff;
}

export const StatsPage: React.FC<StatsPageProps> = ({
  fullStats,
  unit,
  onResetStats,
  onClose,
}) => {
  const [activeModeTab, setActiveModeTab] = useState<PlayMode>('triangulate');
  const [regionFilter, setRegionFilter] = useState<'all' | PlayMode>('all');
  const [triDistTier, setTriDistTier] = useState<'all' | Difficulty>('all');
  const [confirmReset, setConfirmReset] = useState(false);

  // Aggregate top-level KPIs across all 3 modes
  const summary = useMemo(() => {
    let triPlayed = 0;
    let triScore = 0;
    let triPerfect = 0;
    let triWon = 0;
    let triBestStreak = 0;
    for (const k of TRI_TIERS) {
      const t = fullStats.triangulate[k];
      triPlayed += t.played;
      triScore += t.totalScore;
      triPerfect += t.perfectCount;
      triWon += t.won;
      triBestStreak = Math.max(triBestStreak, t.bestStreak);
    }

    let cirPlayed = 0;
    let cirScore = 0;
    let cirPerfect = 0;
    for (const k of CIR_TIERS) {
      const c = fullStats.circle[k];
      cirPlayed += c.played;
      cirScore += c.totalScore;
      cirPerfect += c.perfectCount;
    }

    let beePlayed = 0;
    let beeScore = 0;
    let beePerfect = 0;
    let bestShotKm: number | null = null;
    let bestShotCity: string | null = null;
    for (const k of BEE_TIERS) {
      const b = fullStats.beeline[k];
      beePlayed += b.played;
      beeScore += b.totalScore;
      beePerfect += b.perfectCount;
      if (b.closestEverKm !== null && (bestShotKm === null || b.closestEverKm < bestShotKm)) {
        bestShotKm = b.closestEverKm;
        bestShotCity = b.closestEverCity;
      }
    }

    const totalPlayed = triPlayed + cirPlayed + beePlayed;
    const totalScore = triScore + cirScore + beeScore;
    const totalPerfect = triPerfect + cirPerfect + beePerfect;
    const avgScore = totalPlayed > 0 ? Math.round((totalScore / totalPlayed) * 10) / 10 : 0;

    return {
      totalPlayed,
      avgScore,
      totalPerfect,
      triPlayed,
      triWon,
      triBestStreak,
      cirPlayed,
      beePlayed,
      bestShotKm,
      bestShotCity,
    };
  }, [fullStats]);

  // Compute Geographic Rating rows (filtered by All Modes or a single mode)
  const regionRows = useMemo(() => {
    const list = WORLD_REGIONS.map((region: WorldRegion) => {
      const rs = fullStats.regions[region];
      const played = regionFilter === 'all' ? rs.played : rs.byMode[regionFilter].played;
      const totalScore =
        regionFilter === 'all' ? rs.totalScore : rs.byMode[regionFilter].totalScore;
      const avg = played > 0 ? totalScore / played : 0;
      const strongPct =
        regionFilter === 'all' && rs.played > 0
          ? Math.round((rs.strongCount / rs.played) * 100)
          : null;
      const badge = getRegionSkillBadge(avg, played);
      return {
        region,
        played,
        avg,
        best: regionFilter === 'all' ? rs.bestScore : null,
        strongPct,
        badge,
      };
    });

    list.sort((a, b) => {
      if (a.played === 0 && b.played === 0) return a.region.localeCompare(b.region);
      if (a.played === 0) return 1;
      if (b.played === 0) return -1;
      if (b.avg !== a.avg) return b.avg - a.avg;
      return b.played - a.played;
    });
    return list;
  }, [fullStats, regionFilter]);

  const playedOverallRegions = useMemo(() => {
    return WORLD_REGIONS.map((region) => {
      const rs = fullStats.regions[region];
      return {
        region,
        played: rs.played,
        avg: rs.played > 0 ? rs.totalScore / rs.played : 0,
      };
    })
      .filter((r) => r.played > 0)
      .sort((a, b) => (b.avg !== a.avg ? b.avg - a.avg : b.played - a.played));
  }, [fullStats]);

  const strongestRegion = playedOverallRegions[0] ?? null;
  const weakestRegion =
    playedOverallRegions.length >= 2
      ? playedOverallRegions[playedOverallRegions.length - 1]
      : null;

  // Triangulate guess distribution for selected tier or all tiers
  const triDist = useMemo(() => {
    const counts = Array(MAX_GUESSES).fill(0) as number[];
    const tiersToSum = triDistTier === 'all' ? TRI_TIERS : [triDistTier];
    for (const k of tiersToSum) {
      const d = fullStats.triangulate[k].distribution;
      for (let i = 0; i < MAX_GUESSES; i++) counts[i] += d[i] ?? 0;
    }
    const maxCount = Math.max(1, ...counts);
    const totalWins = counts.reduce((a, b) => a + b, 0);
    return { counts, maxCount, totalWins };
  }, [fullStats, triDistTier]);

  const handleResetClick = () => {
    if (!confirmReset) {
      setConfirmReset(true);
      window.setTimeout(() => setConfirmReset(false), 4000);
      return;
    }
    onResetStats();
    setConfirmReset(false);
  };

  return (
    <main className="stats-workspace">
      {/* Header */}
      <section className="directory-header-card">
        <div className="directory-title-row">
          <div>
            <h1 className="directory-title">Statistics &amp; Geographic Rating</h1>
            <p className="directory-subtitle">
              Saved locally in your browser · Tracks every game mode, difficulty tier, and world
              region
            </p>
          </div>
          <div className="directory-summary-pills">
            {summary.totalPlayed > 0 && (
              <button
                type="button"
                className={`btn-ghost dir-reset-btn ${confirmReset ? 'is-danger-confirm' : ''}`}
                onClick={handleResetClick}
              >
                {confirmReset ? 'Click again to clear all stats' : 'Reset Stats'}
              </button>
            )}
            <button type="button" className="btn-secondary dir-back-btn" onClick={onClose}>
              ← Back to Game
            </button>
          </div>
        </div>

        {/* Hero KPI strip */}
        <div className="stats-kpi-grid">
          <div className="kpi-card">
            <span className="kpi-label">Rounds Played</span>
            <span className="kpi-value">{summary.totalPlayed.toLocaleString()}</span>
            <span className="kpi-sub">
              {summary.triPlayed} Tri · {summary.cirPlayed} Cir · {summary.beePlayed} Bee
            </span>
          </div>

          <div className="kpi-card">
            <span className="kpi-label">Average Score</span>
            <span className="kpi-value">
              {summary.totalPlayed > 0 ? summary.avgScore.toFixed(1) : '—'}
              {summary.totalPlayed > 0 && <small> / 100</small>}
            </span>
            <span className="kpi-sub">Unified 0–100 scale across all modes</span>
          </div>

          <div className="kpi-card">
            <span className="kpi-label">Perfect 100s</span>
            <span className="kpi-value is-amber">{summary.totalPerfect.toLocaleString()}</span>
            <span className="kpi-sub">
              {summary.totalPlayed > 0
                ? `${Math.round((summary.totalPerfect / summary.totalPlayed) * 100)}% of all rounds`
                : 'No rounds yet'}
            </span>
          </div>

          <div className="kpi-card">
            <span className="kpi-label">Best Hot Streak</span>
            <span className="kpi-value is-emerald">
              🔥 {fullStats.bestOverallStreak}
            </span>
            <span className="kpi-sub">
              Current: {fullStats.overallStreak} (80+ / solved)
            </span>
          </div>

          <div className="kpi-card">
            <span className="kpi-label">Strongest Region</span>
            <span className="kpi-value kpi-value-sm is-cyan">
              {strongestRegion ? strongestRegion.region : '—'}
            </span>
            <span className="kpi-sub">
              {strongestRegion
                ? `${strongestRegion.avg.toFixed(1)} avg across ${strongestRegion.played} ${strongestRegion.played === 1 ? 'round' : 'rounds'}`
                : 'Play rounds to chart regions'}
            </span>
          </div>

          <div className="kpi-card">
            <span className="kpi-label">Needs Practice</span>
            <span className="kpi-value kpi-value-sm is-rose">
              {weakestRegion ? weakestRegion.region : '—'}
            </span>
            <span className="kpi-sub">
              {weakestRegion
                ? `${weakestRegion.avg.toFixed(1)} avg across ${weakestRegion.played} ${weakestRegion.played === 1 ? 'round' : 'rounds'}`
                : 'Play 2+ regions to compare'}
            </span>
          </div>
        </div>
      </section>

      {/* Geographic Rating Matrix */}
      <section className="stats-card">
        <div className="stats-card-head">
          <div>
            <h2 className="stats-section-title">Geographic Rating by World Region</h2>
            <p className="stats-section-sub">
              Your performance across 10 world regions — Triangulate targets, Circle centers, and
              Beeline corridors
            </p>
          </div>
          <div className="segmented">
            <button
              type="button"
              className={regionFilter === 'all' ? 'active' : ''}
              onClick={() => setRegionFilter('all')}
            >
              All Modes
            </button>
            <button
              type="button"
              className={regionFilter === 'triangulate' ? 'active' : ''}
              onClick={() => setRegionFilter('triangulate')}
            >
              Triangulate
            </button>
            <button
              type="button"
              className={regionFilter === 'circle' ? 'active' : ''}
              onClick={() => setRegionFilter('circle')}
            >
              Circle
            </button>
            <button
              type="button"
              className={regionFilter === 'corridor' ? 'active' : ''}
              onClick={() => setRegionFilter('corridor')}
            >
              Beeline
            </button>
          </div>
        </div>

        <div className="region-grid">
          {regionRows.map((r) => (
            <div
              key={r.region}
              className={`region-row ${r.played === 0 ? 'is-uncharted' : ''}`}
            >
              <div className="region-row-top">
                <div className="region-name-wrap">
                  <span className="region-name">{r.region}</span>
                  <span className={`region-badge is-${r.badge.tier}`}>{r.badge.label}</span>
                </div>
                <div className="region-metrics">
                  <span className="region-score">
                    {r.played > 0 ? `${r.avg.toFixed(1)}` : '—'}
                    {r.played > 0 && <small>/100</small>}
                  </span>
                  <span className="region-played">
                    {r.played} {r.played === 1 ? 'game' : 'games'}
                    {r.strongPct !== null ? ` · ${r.strongPct}% (80+)` : ''}
                  </span>
                </div>
              </div>
              <div className="region-bar-track" aria-hidden="true">
                <div
                  className={`region-bar-fill is-${r.badge.tier}`}
                  style={{ width: `${r.played > 0 ? Math.max(3, Math.round(r.avg)) : 0}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Per-Mode & Per-Difficulty Breakdown */}
      <section className="stats-card">
        <div className="stats-card-head">
          <div>
            <h2 className="stats-section-title">Mode &amp; Difficulty Breakdown</h2>
            <p className="stats-section-sub">
              Detailed stats tracked independently for each difficulty tier
            </p>
          </div>
          <div className="segmented mode-nav">
            <button
              type="button"
              className={activeModeTab === 'triangulate' ? 'active' : ''}
              onClick={() => setActiveModeTab('triangulate')}
            >
              Triangulate
            </button>
            <button
              type="button"
              className={activeModeTab === 'circle' ? 'active' : ''}
              onClick={() => setActiveModeTab('circle')}
            >
              Circle
            </button>
            <button
              type="button"
              className={activeModeTab === 'corridor' ? 'active' : ''}
              onClick={() => setActiveModeTab('corridor')}
            >
              Beeline
            </button>
          </div>
        </div>

        {activeModeTab === 'triangulate' && (
          <div className="stats-mode-body">
            <div className="directory-table-scroll">
              <table className="directory-table stats-table">
                <thead>
                  <tr>
                    <th>Difficulty</th>
                    <th>Played</th>
                    <th>Win Rate</th>
                    <th>Avg Score</th>
                    <th>Best</th>
                    <th>100s</th>
                    <th>Avg Guesses</th>
                    <th>Streak / Best</th>
                    <th>Avg Miss Dist</th>
                  </tr>
                </thead>
                <tbody>
                  {TRI_TIERS.map((tierKey) => {
                    const t = fullStats.triangulate[tierKey];
                    const winPct = t.played > 0 ? Math.round((t.won / t.played) * 100) : null;
                    const avgScore = t.played > 0 ? (t.totalScore / t.played).toFixed(1) : '—';
                    const avgGuesses = t.won > 0 ? (t.totalWinGuesses / t.won).toFixed(2) : '—';
                    const avgMiss =
                      t.missWithDistanceCount > 0
                        ? formatDistance(t.totalMissClosestKm / t.missWithDistanceCount, unit)
                        : '—';
                    return (
                      <tr key={tierKey} className={t.played === 0 ? 'is-muted-row' : ''}>
                        <td>
                          <strong>{DIFFICULTY_LABELS[tierKey]}</strong>
                        </td>
                        <td className="mono-cell">{t.played}</td>
                        <td className="mono-cell">{winPct !== null ? `${winPct}%` : '—'}</td>
                        <td className="mono-cell">{avgScore}</td>
                        <td className="mono-cell">{t.played > 0 ? t.bestScore : '—'}</td>
                        <td className="mono-cell">{t.perfectCount}</td>
                        <td className="mono-cell">{avgGuesses}</td>
                        <td className="mono-cell">
                          {t.currentStreak} / {t.bestStreak}
                        </td>
                        <td className="mono-cell">{avgMiss}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="dist-box">
              <div className="dist-head">
                <span className="dist-title">
                  Solve Guess Distribution ({triDist.totalWins} total{' '}
                  {triDist.totalWins === 1 ? 'win' : 'wins'})
                </span>
                <select
                  className="tier-select"
                  value={triDistTier}
                  onChange={(e) => setTriDistTier(e.target.value as 'all' | Difficulty)}
                  aria-label="Guess distribution tier filter"
                >
                  <option value="all">All Triangulate Tiers</option>
                  {TRI_TIERS.map((k) => (
                    <option key={k} value={k}>
                      {DIFFICULTY_LABELS[k]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="dist-bars">
                {triDist.counts.map((ct, idx) => {
                  const pct = ct > 0 ? Math.max(6, Math.round((ct / triDist.maxCount) * 100)) : 0;
                  const ptsForGuess = Math.max(80, 100 - Math.max(0, idx + 1 - 4) * 5);
                  return (
                    <div key={idx} className="dist-row">
                      <span className="dist-idx">
                        #{idx + 1} <small>({ptsForGuess})</small>
                      </span>
                      <div className="dist-track">
                        <div
                          className={`dist-fill ${idx < 4 ? 'is-perfect' : ''}`}
                          style={{ width: `${pct}%` }}
                        >
                          {ct > 0 && <span>{ct}</span>}
                        </div>
                        {ct === 0 && <span className="dist-zero">0</span>}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {activeModeTab === 'circle' && (
          <div className="directory-table-scroll">
            <table className="directory-table stats-table">
              <thead>
                <tr>
                  <th>Difficulty</th>
                  <th>Played</th>
                  <th>Avg Score</th>
                  <th>Best</th>
                  <th>Perfect 100s</th>
                  <th>Inside Hit %</th>
                  <th>Clean 20-pt %</th>
                  <th>Top-3 Trap %</th>
                </tr>
              </thead>
              <tbody>
                {CIR_TIERS.map((tierKey) => {
                  const c = fullStats.circle[tierKey];
                  const avgScore = c.played > 0 ? (c.totalScore / c.played).toFixed(1) : '—';
                  const insidePct =
                    c.totalGuesses > 0
                      ? `${Math.round((c.insideGuesses / c.totalGuesses) * 100)}%`
                      : '—';
                  const cleanPct =
                    c.totalGuesses > 0
                      ? `${Math.round((c.clean20Guesses / c.totalGuesses) * 100)}%`
                      : '—';
                  const trapPct =
                    c.insideGuesses > 0
                      ? `${Math.round((c.top3TrapGuesses / c.insideGuesses) * 100)}%`
                      : '—';
                  return (
                    <tr key={tierKey} className={c.played === 0 ? 'is-muted-row' : ''}>
                      <td>
                        <strong>{CIRCLE_DIFFICULTY_LABELS[tierKey]}</strong>
                      </td>
                      <td className="mono-cell">{c.played}</td>
                      <td className="mono-cell">{avgScore}</td>
                      <td className="mono-cell">{c.played > 0 ? c.bestScore : '—'}</td>
                      <td className="mono-cell">{c.perfectCount}</td>
                      <td className="mono-cell">{insidePct}</td>
                      <td className="mono-cell">{cleanPct}</td>
                      <td className="mono-cell">{trapPct}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {activeModeTab === 'corridor' && (
          <div className="stats-mode-body">
            <div className="directory-table-scroll">
              <table className="directory-table stats-table">
                <thead>
                  <tr>
                    <th>Difficulty</th>
                    <th>Played</th>
                    <th>Avg Score</th>
                    <th>Best</th>
                    <th>Perfect 100s</th>
                    <th>On-Segment %</th>
                    <th>Avg Off-Line</th>
                    <th>Bounces</th>
                    <th>Closest Shot</th>
                  </tr>
                </thead>
                <tbody>
                  {BEE_TIERS.map((tierKey) => {
                    const b = fullStats.beeline[tierKey];
                    const avgScore = b.played > 0 ? (b.totalScore / b.played).toFixed(1) : '—';
                    const onSegPct =
                      b.totalGuesses > 0
                        ? `${Math.round((b.onSegmentGuesses / b.totalGuesses) * 100)}%`
                        : '—';
                    const avgPerp =
                      b.onSegmentGuesses > 0
                        ? formatDistance(b.totalOnSegmentPerpKm / b.onSegmentGuesses, unit)
                        : '—';
                    const closest =
                      b.closestEverKm !== null
                        ? `${formatDistance(b.closestEverKm, unit)}${b.closestEverCity ? ` (${b.closestEverCity})` : ''}`
                        : '—';
                    return (
                      <tr key={tierKey} className={b.played === 0 ? 'is-muted-row' : ''}>
                        <td>
                          <strong>{BEELINE_DIFFICULTY_LABELS[tierKey]}</strong>
                        </td>
                        <td className="mono-cell">{b.played}</td>
                        <td className="mono-cell">{avgScore}</td>
                        <td className="mono-cell">{b.played > 0 ? b.bestScore : '—'}</td>
                        <td className="mono-cell">{b.perfectCount}</td>
                        <td className="mono-cell">{onSegPct}</td>
                        <td className="mono-cell">{avgPerp}</td>
                        <td className="mono-cell">{b.totalBounces}</td>
                        <td className="mono-cell">{closest}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {summary.bestShotKm !== null && (
              <div className="sharpshooter-pill">
                🎯 All-time Beeline Sharpshooter:{' '}
                <strong>{summary.bestShotCity ?? 'Unknown'}</strong> — only{' '}
                <strong>{formatDistance(summary.bestShotKm, unit)}</strong> off the great circle!
              </div>
            )}
          </div>
        )}
      </section>

      {/* Recent Rounds Log */}
      <section className="stats-card">
        <div className="stats-card-head">
          <div>
            <h2 className="stats-section-title">Recent Rounds</h2>
            <p className="stats-section-sub">
              Last {fullStats.history.length} completed{' '}
              {fullStats.history.length === 1 ? 'round' : 'rounds'}
            </p>
          </div>
        </div>

        {fullStats.history.length === 0 ? (
          <div className="stats-empty">
            No completed rounds recorded yet — play a round of Triangulate, Circle, or Beeline to
            start building your geographic rating!
          </div>
        ) : (
          <div className="history-list">
            {fullStats.history.slice(0, 25).map((item) => (
              <div key={item.id} className="history-row">
                <span className={`history-mode-pill is-${item.mode}`}>
                  {modeLabel(item.mode)}
                </span>
                <div className="history-main">
                  <div className="history-summary">{item.summary}</div>
                  <div className="history-meta">
                    {difficultyLabel(item.mode, item.difficulty)} · {item.detail} ·{' '}
                    <span className="history-region">{item.region}</span>
                  </div>
                </div>
                <div className="history-right">
                  <span className={`history-score ${scoreTone(item.score)}`}>
                    {item.score}
                    <small>/100</small>
                  </span>
                  <span className="history-time">{formatRelativeTime(item.timestamp)}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </main>
  );
};
