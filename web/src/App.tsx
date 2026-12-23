import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  BeelineDifficulty,
  CircleDifficulty,
  CircleGuessRecord,
  CirclePuzzle,
  City,
  Difficulty,
  DistanceUnit,
  GameMode,
  GameStatus,
  GuessRecord,
  LineGuessRecord,
  LinePuzzle,
  LoadedGameData,
  PlayMode,
  PlayerStats,
  ProjectionMode,
} from './types';
import { loadGameData } from './lib/data';
import {
  CIRCLE_TRAP_POINTS,
  MAX_ROUND_SCORE,
  bearingToCompass,
  computeCircleRankScore,
  computeLineClosenessPoints,
  computeRoundScore,
  formatDistance,
  haversineKm,
  initialBearingDeg,
  midpointLatLon,
  projectPointToGreatCircleSegment,
  proximityEmoji,
} from './lib/geo';
import {
  DIFFICULTY_LABELS,
  DIFFICULTY_LIMITS,
  MAX_GUESSES,
  getTodayDateKey,
  loadDailyProgress,
  loadStats,
  pickDailyTarget,
  pickRandomTarget,
  recordGameOutcome,
  saveDailyProgress,
} from './lib/game';
import {
  BEELINE_DIFFICULTY_LABELS,
  CIRCLE_DIFFICULTY_LABELS,
  CIRCLE_DIFFICULTY_RADII,
  CIRCLE_MAX_GUESSES,
  LINE_MAX_GUESSES,
  generateCirclePuzzle,
  generateLinePuzzle,
} from './lib/puzzles';
import { GlobeCanvas } from './components/GlobeCanvas';
import { ChallengeGlobeCanvas } from './components/ChallengeGlobeCanvas';
import { CitySearch, type CitySearchHandle } from './components/CitySearch';
import { GuessList } from './components/GuessList';
import { ChallengeGuessList } from './components/ChallengeGuessList';
import { CityDirectory } from './components/CityDirectory';
import { StatsPage } from './components/StatsPage';
import {
  loadFullStats,
  recordBeelineRound,
  recordCircleRound,
  recordTriangulateRound,
  resetFullStats,
  type FullPlayerStats,
} from './lib/stats';

function formatCoords(lat: number, lon: number): string {
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(2)}°${ns}, ${Math.abs(lon).toFixed(2)}°${ew}`;
}

const DIFFICULTY_ORDER: Difficulty[] = ['top100', 'easy', 'classic', 'hard', 'extreme'];
const CIRCLE_DIFF_ORDER: CircleDifficulty[] = ['easy', 'medium', 'hard'];
const BEELINE_DIFF_ORDER: BeelineDifficulty[] = ['easy', 'medium', 'hard'];

type ViewPage = 'game' | 'directory' | 'stats';

export const App: React.FC = () => {
  const [data, setData] = useState<LoadedGameData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [playMode, setPlayMode] = useState<PlayMode>('triangulate');
  const [mode, setMode] = useState<GameMode>('endless');
  const [difficulty, setDifficulty] = useState<Difficulty>('classic'); // Default: Classic (Top 500)
  const [circleDiff, setCircleDiff] = useState<CircleDifficulty>('medium'); // Default: Medium (300 km)
  const [beelineDiff, setBeelineDiff] = useState<BeelineDifficulty>('easy'); // Default: Easy (Borders)
  const [unit, setUnit] = useState<DistanceUnit>('km');
  const [projection, setProjection] = useState<ProjectionMode>('globe');

  // Mode 1 (Triangulate) state
  const [target, setTarget] = useState<City | null>(null);
  const [guesses, setGuesses] = useState<GuessRecord[]>([]);
  const [status, setStatus] = useState<GameStatus>('playing');

  // Mode 2 (Circle Rarity) state
  const [circlePuzzle, setCirclePuzzle] = useState<CirclePuzzle | null>(null);
  const [circleGuesses, setCircleGuesses] = useState<CircleGuessRecord[]>([]);
  const [circleDone, setCircleDone] = useState(false);

  // Mode 3 (Beeline) state
  const [linePuzzle, setLinePuzzle] = useState<LinePuzzle | null>(null);
  const [lineGuesses, setLineGuesses] = useState<LineGuessRecord[]>([]);
  const [lineDone, setLineDone] = useState(false);
  const [bounceMsg, setBounceMsg] = useState<{ text: string; key: number } | null>(null);

  const [hoveredGuessId, setHoveredGuessId] = useState<string | null>(null);
  const [stats, setStats] = useState<PlayerStats>(() => loadStats());
  const [fullStats, setFullStats] = useState<FullPlayerStats>(() => loadFullStats());
  const [copied, setCopied] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [viewPage, setViewPage] = useState<ViewPage>('game');
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [mobileGuessesOpen, setMobileGuessesOpen] = useState(false);

  const recentTargetIdsRef = useRef<Set<string>>(new Set());
  const lineBouncesRef = useRef<number>(0);
  const searchRef = useRef<CitySearchHandle | null>(null);
  const nextBtnRef = useRef<HTMLButtonElement | null>(null);
  const sidePanelRef = useRef<HTMLElement | null>(null);
  const prevCompleteRef = useRef<boolean>(false);

  const makeGuessRecord = useCallback((city: City, tgt: City): GuessRecord => {
    const isWin = city.id === tgt.id;
    const distanceKm = isWin ? 0 : haversineKm(tgt.lat, tgt.lon, city.lat, city.lon);
    const bearing = isWin ? 0 : initialBearingDeg(tgt.lat, tgt.lon, city.lat, city.lon);
    return {
      city,
      distanceKm,
      bearingFromTargetDeg: bearing,
      compassLabel: isWin ? '★' : bearingToCompass(bearing),
      isWin,
      timestamp: Date.now(),
    };
  }, []);

  const startTriangulateRound = useCallback(
    (loaded: LoadedGameData, nextMode: GameMode, nextDiff: Difficulty) => {
      setHoveredGuessId(null);
      setCopied(false);

      if (nextMode === 'daily') {
        const dateKey = getTodayDateKey();
        const dailyTarget = pickDailyTarget(loaded.targets, nextDiff, dateKey);
        const saved = loadDailyProgress(dateKey, nextDiff);
        setTarget(dailyTarget);

        if (saved && saved.targetId === dailyTarget.id) {
          const restored: GuessRecord[] = [];
          for (const gid of saved.guessIds) {
            const c = loaded.byId.get(gid);
            if (c) restored.push(makeGuessRecord(c, dailyTarget));
          }
          setGuesses(restored);
          setStatus(saved.status);
          if (saved.status === 'playing') searchRef.current?.focus();
        } else {
          setGuesses([]);
          setStatus('playing');
          searchRef.current?.focus();
        }
      } else {
        const picked = pickRandomTarget(loaded.targets, nextDiff, recentTargetIdsRef.current);
        recentTargetIdsRef.current.add(picked.id);
        if (recentTargetIdsRef.current.size > 200) {
          recentTargetIdsRef.current.clear();
          recentTargetIdsRef.current.add(picked.id);
        }
        setTarget(picked);
        setGuesses([]);
        setStatus('playing');
        searchRef.current?.focus();
      }
    },
    [makeGuessRecord]
  );

  const startCircleRound = useCallback(
    (loaded: LoadedGameData, nextDiff: CircleDifficulty) => {
      setHoveredGuessId(null);
      setCopied(false);
      setBounceMsg(null);
      const puzzle = generateCirclePuzzle(loaded.cities, loaded.targets, nextDiff);
      setCirclePuzzle(puzzle);
      setCircleGuesses([]);
      setCircleDone(false);
      searchRef.current?.focus();
    },
    []
  );

  const startLineRound = useCallback((loaded: LoadedGameData) => {
    setHoveredGuessId(null);
    setCopied(false);
    setBounceMsg(null);
    lineBouncesRef.current = 0;
    const puzzle = generateLinePuzzle(loaded.cities, loaded.targets);
    setLinePuzzle(puzzle);
    setLineGuesses([]);
    setLineDone(false);
    searchRef.current?.focus();
  }, []);

  useEffect(() => {
    let active = true;
    loadGameData()
      .then((loaded) => {
        if (!active) return;
        setData(loaded);
        startTriangulateRound(loaded, 'endless', 'classic');
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load game data');
      });
    return () => {
      active = false;
    };
  }, [startTriangulateRound]);

  // Active round completion flag across all 3 modes
  const isRoundComplete =
    playMode === 'triangulate'
      ? status !== 'playing'
      : playMode === 'circle'
        ? circleDone
        : lineDone;

  const activeRoundKey =
    playMode === 'triangulate'
      ? target?.id ?? ''
      : playMode === 'circle'
        ? circlePuzzle?.id ?? ''
        : linePuzzle?.id ?? '';

  // Keyboard focus flow across playable modes (skip while browsing City Index or Stats)
  useEffect(() => {
    if (viewPage !== 'game' || !activeRoundKey) return;
    if (isRoundComplete) {
      window.requestAnimationFrame(() => {
        nextBtnRef.current?.focus();
      });
    } else {
      searchRef.current?.focus();
    }
  }, [isRoundComplete, activeRoundKey, playMode, viewPage]);

  // Close mobile guesses drawer on mode switch, page switch, or round completion;
  // on mobile, smoothly scroll down to the result banner when a round completes.
  useEffect(() => {
    if (isRoundComplete || viewPage !== 'game') {
      setMobileGuessesOpen(false);
    }
    const wasComplete = prevCompleteRef.current;
    prevCompleteRef.current = isRoundComplete;

    if (
      !wasComplete &&
      isRoundComplete &&
      viewPage === 'game' &&
      typeof window !== 'undefined' &&
      window.matchMedia('(max-width: 768px)').matches
    ) {
      window.setTimeout(() => {
        sidePanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 90);
    }
  }, [isRoundComplete, viewPage, playMode]);

  const handlePlayModeChange = (next: PlayMode) => {
    setViewPage('game');
    setMobileDrawerOpen(false);
    setMobileGuessesOpen(false);
    if (next === playMode || !data) return;
    setPlayMode(next);
    setHoveredGuessId(null);
    setCopied(false);
    setBounceMsg(null);
    if (next === 'circle' && !circlePuzzle) {
      startCircleRound(data, circleDiff);
    } else if (next === 'corridor' && !linePuzzle) {
      startLineRound(data);
    }
  };

  const handleModeChange = (nextMode: GameMode) => {
    if (nextMode === mode || !data) return;
    setMode(nextMode);
    startTriangulateRound(data, nextMode, difficulty);
  };

  const handleDifficultyChange = (nextDiff: Difficulty) => {
    if (nextDiff === difficulty || !data) return;
    setDifficulty(nextDiff);
    startTriangulateRound(data, mode, nextDiff);
  };

  const handleCircleDiffChange = (nextDiff: CircleDifficulty) => {
    if (nextDiff === circleDiff || !data) return;
    setCircleDiff(nextDiff);
    startCircleRound(data, nextDiff);
  };

  const handleBeelineDiffChange = (nextDiff: BeelineDifficulty) => {
    if (nextDiff === beelineDiff) return;
    setBeelineDiff(nextDiff);
  };

  const handleNextRound = () => {
    if (!data) return;
    setMobileGuessesOpen(false);
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 768px)').matches) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    if (playMode === 'triangulate') {
      if (mode === 'daily') {
        setMode('endless');
        startTriangulateRound(data, 'endless', difficulty);
      } else {
        startTriangulateRound(data, 'endless', difficulty);
      }
    } else if (playMode === 'circle') {
      startCircleRound(data, circleDiff);
    } else {
      startLineRound(data);
    }
  };

  const handleCitySelect = (city: City) => {
    if (playMode === 'triangulate') {
      if (!target || status !== 'playing') return;
      if (guesses.some((g) => g.city.id === city.id)) return;
      const rec = makeGuessRecord(city, target);
      const nextGuesses = [...guesses, rec];
      const nextStatus: GameStatus = rec.isWin
        ? 'won'
        : nextGuesses.length >= MAX_GUESSES
          ? 'lost'
          : 'playing';
      setGuesses(nextGuesses);
      setStatus(nextStatus);
      if (nextStatus !== 'playing') {
        const won = nextStatus === 'won';
        const score = computeRoundScore(nextGuesses);
        const closestMissKm = won
          ? null
          : Math.min(...nextGuesses.map((g) => g.distanceKm));
        setStats(recordGameOutcome(won, nextGuesses.length));
        setFullStats(
          recordTriangulateRound({
            difficulty,
            won,
            guessCount: nextGuesses.length,
            score,
            closestMissKm,
            targetName: target.name,
            targetCountry: target.country,
            targetLat: target.lat,
            targetLon: target.lon,
          })
        );
      }
      if (mode === 'daily') {
        saveDailyProgress({
          dateKey: getTodayDateKey(),
          difficulty,
          targetId: target.id,
          guessIds: nextGuesses.map((g) => g.city.id),
          status: nextStatus,
        });
      }
    } else if (playMode === 'circle') {
      if (!circlePuzzle || circleDone) return;
      if (circleGuesses.some((g) => g.city.id === city.id)) return;
      const dist = haversineKm(circlePuzzle.centerLat, circlePuzzle.centerLon, city.lat, city.lon);
      const inside = dist <= circlePuzzle.radiusKm;
      const { circleRank, points } = inside
        ? computeCircleRankScore(city.id, circlePuzzle.insideCities, circleDiff)
        : { circleRank: 0, points: 0 };
      const next = [
        ...circleGuesses,
        { city, distanceFromCenterKm: dist, inside, circleRank, points, timestamp: Date.now() },
      ];
      setCircleGuesses(next);
      if (next.length >= CIRCLE_MAX_GUESSES) {
        setCircleDone(true);
        const total = next.reduce((acc, g) => acc + g.points, 0);
        setFullStats(
          recordCircleRound({
            difficulty: circleDiff,
            score: total,
            radiusKm: circlePuzzle.radiusKm,
            regionHint: circlePuzzle.regionHint,
            centerLat: circlePuzzle.centerLat,
            centerLon: circlePuzzle.centerLon,
            topCityCountry: circlePuzzle.insideCities[0]?.country,
            guesses: next,
          })
        );
      }
    } else {
      if (!linePuzzle || lineDone) return;
      if (
        city.id === linePuzzle.cityA.id ||
        city.id === linePuzzle.cityB.id ||
        lineGuesses.some((g) => g.city.id === city.id)
      ) {
        return;
      }

      // Endpoint exclusion cushion: bounce without consuming a guess or scoring 0!
      const distA = haversineKm(linePuzzle.cityA.lat, linePuzzle.cityA.lon, city.lat, city.lon);
      const distB = haversineKm(linePuzzle.cityB.lat, linePuzzle.cityB.lon, city.lat, city.lon);
      if (distA < linePuzzle.cushionKm || distB < linePuzzle.cushionKm) {
        lineBouncesRef.current += 1;
        const nearCity = distA <= distB ? linePuzzle.cityA : linePuzzle.cityB;
        const nearDist = Math.min(distA, distB);
        setBounceMsg({
          text: `${city.name} bounced — only ${formatDistance(nearDist, unit)} from ${nearCity.name} (must be outside ${formatDistance(linePuzzle.cushionKm, unit)} endpoint cushion).`,
          key: Date.now(),
        });
        searchRef.current?.focus();
        return;
      }

      setBounceMsg(null);
      const proj = projectPointToGreatCircleSegment(
        linePuzzle.cityA.lat,
        linePuzzle.cityA.lon,
        linePuzzle.cityB.lat,
        linePuzzle.cityB.lon,
        city.lat,
        city.lon
      );
      const points = computeLineClosenessPoints(proj.perpDistanceKm, proj.onSegment);
      const next = [
        ...lineGuesses,
        {
          city,
          onSegment: proj.onSegment,
          perpDistanceKm: proj.perpDistanceKm,
          footLat: proj.footLat,
          footLon: proj.footLon,
          points,
          timestamp: Date.now(),
        },
      ];
      setLineGuesses(next);
      if (next.length >= LINE_MAX_GUESSES) {
        setLineDone(true);
        const total = next.reduce((acc, g) => acc + g.points, 0);
        const [midLat, midLon] = midpointLatLon(
          linePuzzle.cityA.lat,
          linePuzzle.cityA.lon,
          linePuzzle.cityB.lat,
          linePuzzle.cityB.lon
        );
        setFullStats(
          recordBeelineRound({
            difficulty: beelineDiff,
            score: total,
            cityAName: linePuzzle.cityA.name,
            cityBName: linePuzzle.cityB.name,
            midLat,
            midLon,
            bounces: lineBouncesRef.current,
            guesses: next.map((g) => ({
              onSegment: g.onSegment,
              perpDistanceKm: g.perpDistanceKm,
              cityName: g.city.name,
            })),
          })
        );
      }
    }
  };

  const handleRevealEarly = () => {
    if (playMode === 'triangulate') {
      if (!target || status !== 'playing') return;
      setStatus('lost');
      setStats(recordGameOutcome(false, guesses.length));
      setFullStats(
        recordTriangulateRound({
          difficulty,
          won: false,
          guessCount: guesses.length,
          score: computeRoundScore(guesses),
          closestMissKm:
            guesses.length > 0 ? Math.min(...guesses.map((g) => g.distanceKm)) : null,
          targetName: target.name,
          targetCountry: target.country,
          targetLat: target.lat,
          targetLon: target.lon,
        })
      );
      if (mode === 'daily') {
        saveDailyProgress({
          dateKey: getTodayDateKey(),
          difficulty,
          targetId: target.id,
          guessIds: guesses.map((g) => g.city.id),
          status: 'lost',
        });
      }
    } else if (playMode === 'circle') {
      if (!circlePuzzle || circleDone) return;
      setCircleDone(true);
      if (circleGuesses.length > 0) {
        const total = circleGuesses.reduce((acc, g) => acc + g.points, 0);
        setFullStats(
          recordCircleRound({
            difficulty: circleDiff,
            score: total,
            radiusKm: circlePuzzle.radiusKm,
            regionHint: circlePuzzle.regionHint,
            centerLat: circlePuzzle.centerLat,
            centerLon: circlePuzzle.centerLon,
            topCityCountry: circlePuzzle.insideCities[0]?.country,
            guesses: circleGuesses,
          })
        );
      }
    } else {
      if (!linePuzzle || lineDone) return;
      setLineDone(true);
      if (lineGuesses.length > 0) {
        const total = lineGuesses.reduce((acc, g) => acc + g.points, 0);
        const [midLat, midLon] = midpointLatLon(
          linePuzzle.cityA.lat,
          linePuzzle.cityA.lon,
          linePuzzle.cityB.lat,
          linePuzzle.cityB.lon
        );
        setFullStats(
          recordBeelineRound({
            difficulty: beelineDiff,
            score: total,
            cityAName: linePuzzle.cityA.name,
            cityBName: linePuzzle.cityB.name,
            midLat,
            midLon,
            bounces: lineBouncesRef.current,
            guesses: lineGuesses.map((g) => ({
              onSegment: g.onSegment,
              perpDistanceKm: g.perpDistanceKm,
              cityName: g.city.name,
            })),
          })
        );
      }
    }
  };

  const roundScore = useMemo(() => computeRoundScore(guesses), [guesses]);
  const circleTotalPoints = useMemo(
    () => circleGuesses.reduce((acc, g) => acc + g.points, 0),
    [circleGuesses]
  );
  const lineTotalPoints = useMemo(
    () => lineGuesses.reduce((acc, g) => acc + g.points, 0),
    [lineGuesses]
  );

  const handleCopyShare = async () => {
    let text = '';
    if (playMode === 'triangulate' && target) {
      const tierLabel = DIFFICULTY_LABELS[difficulty];
      const header =
        mode === 'daily'
          ? `knowhere Daily (${getTodayDateKey()} · ${tierLabel}) — ${status === 'won' ? `${guesses.length}/${MAX_GUESSES}` : `X/${MAX_GUESSES}`} · Score ${roundScore}/${MAX_ROUND_SCORE}`
          : `knowhere (${tierLabel}) — ${status === 'won' ? `${guesses.length}/${MAX_GUESSES}` : `X/${MAX_GUESSES}`} · Score ${roundScore}/${MAX_ROUND_SCORE}`;
      const rows = guesses.map((g) =>
        g.isWin
          ? '🎯 EXACT MATCH'
          : `${proximityEmoji(g.distanceKm)} ${formatDistance(g.distanceKm, unit)} ${g.compassLabel}`
      );
      text = [header, ...rows].join('\n');
    } else if (playMode === 'circle' && circlePuzzle) {
      const header = `knowhere Circle (${formatDistance(circlePuzzle.radiusKm, unit)} radius) — ${circleTotalPoints}/${MAX_ROUND_SCORE}`;
      const rows = circleGuesses.map((g) =>
        g.inside
          ? `${g.points >= 20 ? '🟢' : g.points >= 15 ? '🟡' : '🔵'} +${g.points} pts (#${g.circleRank} in circle)`
          : '🔴 0 pts (outside)'
      );
      text = [header, ...rows].join('\n');
    } else if (playMode === 'corridor' && linePuzzle) {
      const header = `knowhere Beeline (${BEELINE_DIFFICULTY_LABELS[beelineDiff]} · ${linePuzzle.cityA.name} ↔ ${linePuzzle.cityB.name}) — ${lineTotalPoints}/${MAX_ROUND_SCORE}`;
      const rows = lineGuesses.map((g) =>
        g.onSegment
          ? `${g.points >= 16 ? '🟢' : g.points >= 11 ? '🟡' : '🔵'} +${g.points} pts (${formatDistance(g.perpDistanceKm, unit)} off line)`
          : '🔴 0 pts (off-segment)'
      );
      text = [header, ...rows].join('\n');
    }

    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard unavailable
    }
  };

  const excludedIds = useMemo(() => {
    if (playMode === 'triangulate') return new Set(guesses.map((g) => g.city.id));
    if (playMode === 'circle') return new Set(circleGuesses.map((g) => g.city.id));
    const s = new Set(lineGuesses.map((g) => g.city.id));
    if (linePuzzle) {
      s.add(linePuzzle.cityA.id);
      s.add(linePuzzle.cityB.id);
    }
    return s;
  }, [playMode, guesses, circleGuesses, lineGuesses, linePuzzle]);

  const remainingGuesses =
    playMode === 'triangulate'
      ? MAX_GUESSES - guesses.length
      : playMode === 'circle'
        ? CIRCLE_MAX_GUESSES - circleGuesses.length
        : LINE_MAX_GUESSES - lineGuesses.length;

  const closestSoFar = useMemo(() => {
    if (guesses.length === 0) return null;
    return guesses.reduce((best, g) => (g.distanceKm < best.distanceKm ? g : best), guesses[0]);
  }, [guesses]);

  if (error) {
    return (
      <div className="center-screen">
        <div className="error-card">
          <h1>knowhere</h1>
          <p>{error}</p>
          <p className="muted">
            Generate the dataset first with <code>python -m pipeline.run</code>, then restart the dev
            server.
          </p>
        </div>
      </div>
    );
  }

  if (!data || !target) {
    return (
      <div className="center-screen">
        <div className="loader">
          <div className="loader-ring" />
          <span>Loading geodesic city index...</span>
        </div>
      </div>
    );
  }

  const handleResetAllStats = () => {
    const fresh = resetFullStats();
    setFullStats(fresh);
    setStats({
      played: 0,
      won: 0,
      currentStreak: 0,
      maxStreak: 0,
      distribution: Array(MAX_GUESSES).fill(0),
    });
    try {
      localStorage.removeItem('knowhere_stats_v1');
      localStorage.removeItem('pointwhere_stats_v1');
      localStorage.removeItem('pointwhere_stats_v2');
    } catch {
      // ignore
    }
  };

  const activeTriStats = fullStats.triangulate[difficulty];
  const winRate =
    activeTriStats.played > 0
      ? Math.round((activeTriStats.won / activeTriStats.played) * 100)
      : stats.played > 0
        ? Math.round((stats.won / stats.played) * 100)
        : 0;
  const activeTriStreak =
    activeTriStats.played > 0 ? activeTriStats.currentStreak : stats.currentStreak;

  return (
    <div
      className={`app-shell ${viewPage !== 'game' ? 'is-directory' : ''} ${viewPage === 'game' && !isRoundComplete ? 'is-mobile-playing-shell' : ''}`}
    >
      {mobileDrawerOpen && (
        <div
          className="mobile-drawer-backdrop"
          onPointerDown={() => setMobileDrawerOpen(false)}
          aria-hidden="true"
        />
      )}

      <header className="topbar">
        <div className="brand-group">
          <div className="brand">
            <img className="brand-icon" src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" aria-hidden="true" />
            <span className="brand-title">knowhere</span>
          </div>

          <nav className="segmented mode-nav" aria-label="Game modes">
            <button
              type="button"
              className={viewPage === 'game' && playMode === 'triangulate' ? 'active' : ''}
              onClick={() => handlePlayModeChange('triangulate')}
            >
              Triangulate
            </button>
            <button
              type="button"
              className={viewPage === 'game' && playMode === 'circle' ? 'active' : ''}
              onClick={() => handlePlayModeChange('circle')}
            >
              Circle
            </button>
            <button
              type="button"
              className={viewPage === 'game' && playMode === 'corridor' ? 'active' : ''}
              onClick={() => handlePlayModeChange('corridor')}
            >
              Beeline
            </button>
          </nav>

          <button
            type="button"
            className={`mobile-drawer-toggle ${mobileDrawerOpen ? 'is-open' : ''}`}
            onClick={() => setMobileDrawerOpen((v) => !v)}
            aria-expanded={mobileDrawerOpen}
            aria-label="Toggle options and menu"
            title="Options & Menu"
          >
            <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
              <path
                d="M3.5 6L8 10.5L12.5 6"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>

        <div className={`topbar-controls ${mobileDrawerOpen ? 'is-drawer-open' : ''}`}>
          {viewPage === 'game' && playMode === 'triangulate' && (
            <>
              <div className="segmented">
                <button
                  type="button"
                  className={mode === 'endless' ? 'active' : ''}
                  onClick={() => handleModeChange('endless')}
                >
                  Endless
                </button>
                <button
                  type="button"
                  className={mode === 'daily' ? 'active' : ''}
                  onClick={() => handleModeChange('daily')}
                >
                  Daily
                </button>
              </div>

              <select
                className="tier-select"
                value={difficulty}
                onChange={(e) => handleDifficultyChange(e.target.value as Difficulty)}
                aria-label="Difficulty tier"
                title="Secret clue city pool size"
              >
                {DIFFICULTY_ORDER.map((d) => (
                  <option key={d} value={d}>
                    {DIFFICULTY_LABELS[d]}
                  </option>
                ))}
              </select>
            </>
          )}

          {viewPage === 'game' && playMode === 'circle' && (
            <select
              className="tier-select"
              value={circleDiff}
              onChange={(e) => handleCircleDiffChange(e.target.value as CircleDifficulty)}
              aria-label="Circle size difficulty"
              title="Circle radius difficulty"
            >
              {CIRCLE_DIFF_ORDER.map((d) => (
                <option key={d} value={d}>
                  {CIRCLE_DIFFICULTY_LABELS[d]}
                </option>
              ))}
            </select>
          )}

          {viewPage === 'game' && playMode === 'corridor' && (
            <select
              className="tier-select"
              value={beelineDiff}
              onChange={(e) => handleBeelineDiffChange(e.target.value as BeelineDifficulty)}
              aria-label="Beeline map difficulty"
              title="Map borders visibility"
            >
              {BEELINE_DIFF_ORDER.map((d) => (
                <option key={d} value={d}>
                  {BEELINE_DIFFICULTY_LABELS[d]}
                </option>
              ))}
            </select>
          )}

          {viewPage !== 'directory' && (
            <div className="segmented segmented-sm">
              <button
                type="button"
                className={unit === 'km' ? 'active' : ''}
                onClick={() => setUnit('km')}
              >
                km
              </button>
              <button
                type="button"
                className={unit === 'mi' ? 'active' : ''}
                onClick={() => setUnit('mi')}
              >
                mi
              </button>
            </div>
          )}

          <button
            type="button"
            className={`util-btn ${viewPage === 'stats' ? 'active' : ''}`}
            onClick={() => {
              setViewPage((v) => (v === 'stats' ? 'game' : 'stats'));
              setMobileDrawerOpen(false);
            }}
            title="View stats & geographic rating"
            aria-pressed={viewPage === 'stats'}
          >
            <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
              <path
                d="M3 13V8.5M8 13V3.5M13 13V6"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </svg>
            Stats
          </button>

          <button
            type="button"
            className={`util-btn ${viewPage === 'directory' ? 'active' : ''}`}
            onClick={() => {
              setViewPage((v) => (v === 'directory' ? 'game' : 'directory'));
              setMobileDrawerOpen(false);
            }}
            title="Browse all city ratings & rankings"
            aria-pressed={viewPage === 'directory'}
          >
            <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
              <path
                d="M2.5 4h11M2.5 8h11M2.5 12h7"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
            City Index
          </button>

          <button
            type="button"
            className="icon-btn"
            onClick={() => {
              setShowHelp((v) => !v);
              setMobileDrawerOpen(false);
            }}
            title="How to play"
            aria-label="How to play"
          >
            ?
          </button>
        </div>
      </header>

      {showHelp && (
        <div className="help-banner">
          <div className="help-content">
            {viewPage === 'stats' ? (
              <>
                <strong>Stats &amp; Geographic Rating:</strong> All completed rounds across{' '}
                <strong>Triangulate</strong>, <strong>Circle</strong>, and <strong>Beeline</strong>{' '}
                are saved in local browser storage by difficulty tier and mapped to 10 world regions
                so you can see which parts of the globe you know best.
              </>
            ) : viewPage === 'directory' ? (
              <>
                <strong>City Index:</strong> Browse, search, filter, and sort all{' '}
                <strong>{data.cities.length.toLocaleString()}</strong> locations in knowhere.
                Every city carries a continuous prominence rating (<code>0.000</code>–
                <code>1.000</code>) computed from L1-speaker-weighted Wikipedia article depth across{' '}
                {data.meta.l1LanguageCount} languages; the top{' '}
                <strong>{data.meta.targetCount.toLocaleString()}</strong> non-overlapping cities
                form the secret clue tiers.
              </>
            ) : playMode === 'triangulate' ? (
              <>
                <strong>Triangulate:</strong> The amber <code>?</code> is the hidden city (from{' '}
                <strong>Top {Math.min(DIFFICULTY_LIMITS[difficulty], data.targets.length).toLocaleString()}</strong>).
                Arrows shoot <strong>from ? → your guess</strong> along the shortest great-circle
                path. Solve in <strong>1–4 guesses</strong> for <strong>100 pts</strong>, with{' '}
                <strong>−5 pts</strong> per guess from the 5th onward (95, 90, 85, 80); misses
                scale steeply (4th power) up to 79 pts by distance closed from blind guess #1.
              </>
            ) : playMode === 'circle' ? (
              <>
                <strong>Circle:</strong> Name <strong>{CIRCLE_MAX_GUESSES} cities</strong> inside
                the glowing {formatDistance(CIRCLE_DIFFICULTY_RADII[circleDiff], unit)}-radius
                circle, avoiding the top{' '}
                <strong>{CIRCLE_TRAP_POINTS[circleDiff].length}</strong> highest-rated cities inside
                (<strong>{CIRCLE_TRAP_POINTS[circleDiff].join(' / ')} pts</strong>). Every other
                city inside earns a full <strong>20 pts</strong> (up to <strong>100 total</strong>
                ). Outside scores <strong>0</strong>!
              </>
            ) : (
              <>
                <strong>Beeline:</strong> Name <strong>{LINE_MAX_GUESSES} cities</strong> as close
                as possible (perpendicular distance) to the curved great-circle segment between{' '}
                <strong>A</strong> and <strong>B</strong>. Cities inside the dashed endpoint
                cushions <strong>bounce</strong> without costing a guess. On-segment guesses earn{' '}
                <strong>2–20 pts</strong> (up to <strong>100 total</strong>); off-segment guesses
                score <strong>0</strong>!
              </>
            )}
          </div>
          <button type="button" className="help-close" onClick={() => setShowHelp(false)}>
            Got it
          </button>
        </div>
      )}

      {viewPage === 'directory' ? (
        <CityDirectory
          cities={data.cities}
          meta={data.meta}
          onClose={() => setViewPage('game')}
        />
      ) : viewPage === 'stats' ? (
        <StatsPage
          fullStats={fullStats}
          unit={unit}
          onResetStats={handleResetAllStats}
          onClose={() => setViewPage('game')}
        />
      ) : (
      <main className={`workspace ${isRoundComplete ? 'is-mobile-complete' : 'is-mobile-playing'}`}>
        <section className="globe-panel">
          {playMode === 'triangulate' ? (
            <GlobeCanvas
              target={target}
              guesses={guesses}
              revealed={status !== 'playing'}
              unit={unit}
              projection={projection}
              hoveredGuessId={hoveredGuessId}
              onProjectionChange={setProjection}
            />
          ) : (
            <ChallengeGlobeCanvas
              mode={playMode}
              circlePuzzle={circlePuzzle}
              circleGuesses={circleGuesses}
              circleDifficulty={circleDiff}
              linePuzzle={linePuzzle}
              lineGuesses={lineGuesses}
              beelineDifficulty={beelineDiff}
              revealed={isRoundComplete}
              unit={unit}
              hoveredGuessId={hoveredGuessId}
            />
          )}
        </section>

        <aside className="side-panel" ref={sidePanelRef}>
          <div className="panel-card">
            {!isRoundComplete && (
              <div className="mobile-action-bar">
                <span className="mobile-status-text">
                  {playMode === 'triangulate'
                    ? closestSoFar
                      ? `Closest: ${closestSoFar.city.name} (${formatDistance(closestSoFar.distanceKm, unit)})`
                      : `Top ${Math.min(DIFFICULTY_LIMITS[difficulty], data.targets.length).toLocaleString()} · ${MAX_GUESSES} guesses`
                    : playMode === 'circle' && circlePuzzle
                      ? `${formatDistance(circlePuzzle.radiusKm, unit)} · ${circleTotalPoints}/${MAX_ROUND_SCORE} pts`
                      : linePuzzle
                        ? `${linePuzzle.cityA.name} ↔ ${linePuzzle.cityB.name} · ${lineTotalPoints}/${MAX_ROUND_SCORE}`
                        : ''}
                </span>
                <button
                  type="button"
                  className="mobile-guesses-trigger"
                  onClick={() => setMobileGuessesOpen(true)}
                  aria-expanded={mobileGuessesOpen}
                >
                  Guesses ({playMode === 'triangulate' ? guesses.length : playMode === 'circle' ? circleGuesses.length : lineGuesses.length}/{playMode === 'triangulate' ? MAX_GUESSES : playMode === 'circle' ? CIRCLE_MAX_GUESSES : LINE_MAX_GUESSES})
                </button>
              </div>
            )}

            {playMode === 'triangulate' && (
              <>
                <div className="panel-header">
                  <div>
                    <h2 className="panel-title">
                      {status === 'playing'
                        ? 'Triangulate the Mystery City'
                        : status === 'won'
                          ? 'Target Located'
                          : 'Round Complete'}
                    </h2>
                    <p className="panel-subtitle">
                      {status === 'playing'
                        ? closestSoFar
                          ? `Closest so far: ${closestSoFar.city.name} (${formatDistance(closestSoFar.distanceKm, unit)})`
                          : `Top ${Math.min(DIFFICULTY_LIMITS[difficulty], data.targets.length).toLocaleString()} clue · ${data.cities.length.toLocaleString()} searchable cities`
                        : `${target.displayLabel} · ${formatCoords(target.lat, target.lon)}`}
                    </p>
                  </div>
                  <div className="stat-pills">
                    <span className="stat-pill" title={`Current win streak (${DIFFICULTY_LABELS[difficulty]})`}>
                      🔥 {activeTriStreak}
                    </span>
                    <span className="stat-pill" title={`Win rate (${DIFFICULTY_LABELS[difficulty]})`}>
                      {winRate}%
                    </span>
                  </div>
                </div>

                <CitySearch
                  ref={searchRef}
                  cities={data.cities}
                  excludedIds={excludedIds}
                  disabled={status !== 'playing'}
                  remainingGuesses={remainingGuesses}
                  onSelectCity={handleCitySelect}
                />

                <GuessList
                  guesses={guesses}
                  unit={unit}
                  revealed={status !== 'playing'}
                  hoveredGuessId={hoveredGuessId}
                  onHoverGuess={setHoveredGuessId}
                />

                {status !== 'playing' ? (
                  <div className={`result-banner ${status === 'won' ? 'is-won' : 'is-lost'}`}>
                    <div className="result-top">
                      <div className="result-info">
                        <div className="result-label">
                          {status === 'won'
                            ? `Solved in ${guesses.length}/${MAX_GUESSES} ${guesses.length === 1 ? 'guess' : 'guesses'}`
                            : closestSoFar
                              ? `Closest: ${formatDistance(closestSoFar.distanceKm, unit)}`
                              : 'The hidden city was'}
                        </div>
                        <div className="result-city-row">
                          <span className="result-city">{target.name}</span>
                          <a
                            className="wiki-link"
                            href={target.wikiUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={`Read about ${target.name} on Wikipedia`}
                          >
                            Wikipedia ↗
                          </a>
                        </div>
                        {(() => {
                          const slugTitle = decodeURIComponent(target.wikiUrl.split('/wiki/')[1] ?? '')
                            .replace(/_/g, ' ')
                            .replace(/\s*\([^)]+\)\s*$/, '')
                            .split(', ')[0]
                            .trim();
                          return slugTitle && slugTitle.toLowerCase() !== target.name.toLowerCase() ? (
                            <div className="result-aka">Also known as {slugTitle}</div>
                          ) : null;
                        })()}
                        <div className="result-meta">
                          {target.country} · Rank #{target.targetRank} · {formatCoords(target.lat, target.lon)}
                        </div>
                      </div>
                      <div
                        className={`score-badge ${roundScore === MAX_ROUND_SCORE ? 'is-perfect' : roundScore >= 80 ? 'is-high' : ''}`}
                        title={
                          status === 'won'
                            ? guesses.length <= 4
                              ? `Perfect! Solved in ${guesses.length} (100 pts for 1–4 guesses)`
                              : `Solved in ${guesses.length} (−5 pts per guess from the 5th onward)`
                            : 'Misses scale 0–79 (4th power of distance closed from blind guess #1)'
                        }
                      >
                        <span className="score-num">{roundScore}</span>
                        <span className="score-denom">/ {MAX_ROUND_SCORE}</span>
                      </div>
                    </div>
                    <div className="result-actions">
                      <button type="button" className="btn-secondary" onClick={handleCopyShare}>
                        {copied ? 'Copied!' : 'Share'}
                      </button>
                      <button
                        ref={nextBtnRef}
                        type="button"
                        className="btn-primary"
                        onClick={handleNextRound}
                      >
                        {mode === 'daily' ? 'Play Endless' : 'Next City →'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="panel-footer">
                    <span className="footer-hint">
                      Arrows point <strong>from ? → guess</strong> (North is up)
                    </span>
                    <div className="footer-actions">
                      {guesses.length > 0 && (
                        <button type="button" className="btn-ghost" onClick={handleRevealEarly}>
                          Reveal
                        </button>
                      )}
                      {mode === 'endless' && (
                        <button type="button" className="btn-ghost" onClick={handleNextRound}>
                          Skip
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}

            {playMode === 'circle' && circlePuzzle && (
              <>
                <div className="panel-header">
                  <div>
                    <h2 className="panel-title">Circle</h2>
                    <p className="panel-subtitle">
                      {formatDistance(circlePuzzle.radiusKm, unit)} radius ·{' '}
                      {circlePuzzle.insideCities.length} valid cities inside
                    </p>
                  </div>
                  <div className="stat-pills">
                    <span className="stat-pill stat-pill-score">
                      {circleTotalPoints} / {MAX_ROUND_SCORE}
                    </span>
                  </div>
                </div>

                <CitySearch
                  ref={searchRef}
                  cities={data.cities}
                  excludedIds={excludedIds}
                  disabled={circleDone}
                  remainingGuesses={remainingGuesses}
                  onSelectCity={handleCitySelect}
                />

                <ChallengeGuessList
                  mode="circle"
                  circleGuesses={circleGuesses}
                  circleRadiusKm={circlePuzzle.radiusKm}
                  lineGuesses={lineGuesses}
                  unit={unit}
                  revealed={circleDone}
                  hoveredGuessId={hoveredGuessId}
                  onHoverGuess={setHoveredGuessId}
                />

                {circleDone ? (
                  <div className="result-banner is-won">
                    <div className="result-top">
                      <div className="result-info">
                        <div className="result-label">Circle Complete</div>
                        <div className="result-city">
                          {circleGuesses.filter((g) => g.inside).length}/{CIRCLE_MAX_GUESSES} Inside
                        </div>
                        <div className="result-meta">
                          {formatCoords(circlePuzzle.centerLat, circlePuzzle.centerLon)} ·{' '}
                          {circlePuzzle.insideCities.length} database cities
                        </div>
                      </div>
                      <div
                        className={`score-badge ${circleTotalPoints >= 80 ? 'is-perfect' : circleTotalPoints >= 50 ? 'is-high' : ''}`}
                      >
                        <span className="score-num">{circleTotalPoints}</span>
                        <span className="score-denom">/ {MAX_ROUND_SCORE}</span>
                      </div>
                    </div>

                    <div className="gems-box">
                      <div className="gems-title">
                        Top 5 cities in this circle (avoid #1–#{CIRCLE_TRAP_POINTS[circleDiff].length}):
                      </div>
                      <div className="gems-list">
                        {circlePuzzle.insideCities.slice(0, 5).map((c, idx) => {
                          const traps = CIRCLE_TRAP_POINTS[circleDiff];
                          const isTrap = idx < traps.length;
                          const pts = isTrap ? traps[idx] : 20;
                          return (
                            <a
                              key={c.id}
                              className={`gem-chip ${isTrap ? 'is-trap' : 'is-full'}`}
                              href={c.wikiUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={`${c.displayLabel} · #${idx + 1} in circle (+${pts} pts)`}
                            >
                              #{idx + 1} {c.name} <span>+{pts}</span>
                            </a>
                          );
                        })}
                      </div>
                    </div>

                    <div className="result-actions">
                      <button type="button" className="btn-secondary" onClick={handleCopyShare}>
                        {copied ? 'Copied!' : 'Share'}
                      </button>
                      <button
                        ref={nextBtnRef}
                        type="button"
                        className="btn-primary"
                        onClick={handleNextRound}
                      >
                        Next Circle →
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="panel-footer">
                    <span className="footer-hint">
                      Avoid top {CIRCLE_TRAP_POINTS[circleDiff].length} (
                      <strong>{CIRCLE_TRAP_POINTS[circleDiff].join(' / ')}</strong>) · All else{' '}
                      <strong>20 pts</strong>
                    </span>
                    <div className="footer-actions">
                      {circleGuesses.length > 0 && (
                        <button type="button" className="btn-ghost" onClick={handleRevealEarly}>
                          Finish
                        </button>
                      )}
                      <button type="button" className="btn-ghost" onClick={handleNextRound}>
                        New Circle
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}

            {playMode === 'corridor' && linePuzzle && (
              <>
                <div className="panel-header">
                  <div>
                    <h2 className="panel-title">Beeline</h2>
                    <p className="panel-subtitle">
                      <strong>{linePuzzle.cityA.name}</strong> ↔ <strong>{linePuzzle.cityB.name}</strong>{' '}
                      ({formatDistance(linePuzzle.segmentLengthKm, unit)} ·{' '}
                      {formatDistance(linePuzzle.cushionKm, unit)} cushion)
                    </p>
                  </div>
                  <div className="stat-pills">
                    <span className="stat-pill stat-pill-score">
                      {lineTotalPoints} / {MAX_ROUND_SCORE}
                    </span>
                  </div>
                </div>

                <CitySearch
                  ref={searchRef}
                  cities={data.cities}
                  excludedIds={excludedIds}
                  disabled={lineDone}
                  remainingGuesses={remainingGuesses}
                  onSelectCity={handleCitySelect}
                />

                {bounceMsg && (
                  <div key={bounceMsg.key} className="bounce-notice" role="status">
                    <span className="bounce-icon" aria-hidden="true">↩</span>
                    <span>{bounceMsg.text}</span>
                  </div>
                )}

                <ChallengeGuessList
                  mode="corridor"
                  circleGuesses={circleGuesses}
                  circleRadiusKm={CIRCLE_DIFFICULTY_RADII[circleDiff]}
                  lineGuesses={lineGuesses}
                  unit={unit}
                  revealed={lineDone}
                  hoveredGuessId={hoveredGuessId}
                  onHoverGuess={setHoveredGuessId}
                />

                {lineDone ? (
                  <div className="result-banner is-won">
                    <div className="result-top">
                      <div className="result-info">
                        <div className="result-label">Beeline Complete</div>
                        <div className="result-city">
                          {lineGuesses.filter((g) => g.onSegment).length}/{LINE_MAX_GUESSES} On-Segment
                        </div>
                        <div className="result-meta">
                          {linePuzzle.cityA.name} ↔ {linePuzzle.cityB.name}
                        </div>
                      </div>
                      <div
                        className={`score-badge ${lineTotalPoints >= 80 ? 'is-perfect' : lineTotalPoints >= 50 ? 'is-high' : ''}`}
                      >
                        <span className="score-num">{lineTotalPoints}</span>
                        <span className="score-denom">/ {MAX_ROUND_SCORE}</span>
                      </div>
                    </div>

                    <div className="gems-box">
                      <div className="gems-title">Closest valid cities along this beeline:</div>
                      <div className="gems-list">
                        {linePuzzle.bestCorridorCities.slice(0, 6).map((hit) => (
                          <a
                            key={hit.city.id}
                            className="gem-chip"
                            href={hit.city.wikiUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={`${hit.city.displayLabel} · ${formatDistance(hit.perpDistKm, unit)} off line`}
                          >
                            {hit.city.name} <span>{formatDistance(hit.perpDistKm, unit)}</span>
                          </a>
                        ))}
                      </div>
                    </div>

                    <div className="result-actions">
                      <button type="button" className="btn-secondary" onClick={handleCopyShare}>
                        {copied ? 'Copied!' : 'Share'}
                      </button>
                      <button
                        ref={nextBtnRef}
                        type="button"
                        className="btn-primary"
                        onClick={handleNextRound}
                      >
                        Next Beeline →
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="panel-footer">
                    <span className="footer-hint">
                      <strong>2–20 pts</strong> each · Cushion bounces · 0 off-segment
                    </span>
                    <div className="footer-actions">
                      {lineGuesses.length > 0 && (
                        <button type="button" className="btn-ghost" onClick={handleRevealEarly}>
                          Finish
                        </button>
                      )}
                      <button type="button" className="btn-ghost" onClick={handleNextRound}>
                        New Beeline
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </aside>
      </main>
      )}

      {/* Zero-shift mobile slide-over Guesses & round actions drawer */}
      {mobileGuessesOpen && viewPage === 'game' && (
        <div className="mobile-guesses-overlay" role="dialog" aria-label="Previous guesses">
          <div
            className="mobile-guesses-backdrop"
            onPointerDown={() => setMobileGuessesOpen(false)}
            aria-hidden="true"
          />
          <div className="mobile-guesses-sheet">
            <div className="mobile-guesses-head">
              <div>
                <h3 className="mobile-guesses-title">
                  {playMode === 'triangulate'
                    ? `Guesses (${guesses.length}/${MAX_GUESSES})`
                    : playMode === 'circle'
                      ? `Circle Guesses (${circleGuesses.length}/${CIRCLE_MAX_GUESSES}) · ${circleTotalPoints}/100`
                      : `Beeline Guesses (${lineGuesses.length}/${LINE_MAX_GUESSES}) · ${lineTotalPoints}/100`}
                </h3>
              </div>
              <div className="mobile-guesses-actions">
                {playMode === 'triangulate' && (
                  <>
                    {guesses.length > 0 && (
                      <button
                        type="button"
                        className="btn-ghost"
                        onClick={() => {
                          setMobileGuessesOpen(false);
                          handleRevealEarly();
                        }}
                      >
                        Reveal
                      </button>
                    )}
                    {mode === 'endless' && (
                      <button
                        type="button"
                        className="btn-ghost"
                        onClick={() => {
                          setMobileGuessesOpen(false);
                          handleNextRound();
                        }}
                      >
                        Skip
                      </button>
                    )}
                  </>
                )}
                {playMode === 'circle' && (
                  <>
                    {circleGuesses.length > 0 && (
                      <button
                        type="button"
                        className="btn-ghost"
                        onClick={() => {
                          setMobileGuessesOpen(false);
                          handleRevealEarly();
                        }}
                      >
                        Finish
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() => {
                        setMobileGuessesOpen(false);
                        handleNextRound();
                      }}
                    >
                      New
                    </button>
                  </>
                )}
                {playMode === 'corridor' && (
                  <>
                    {lineGuesses.length > 0 && (
                      <button
                        type="button"
                        className="btn-ghost"
                        onClick={() => {
                          setMobileGuessesOpen(false);
                          handleRevealEarly();
                        }}
                      >
                        Finish
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() => {
                        setMobileGuessesOpen(false);
                        handleNextRound();
                      }}
                    >
                      New
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="mobile-guesses-close"
                  onClick={() => setMobileGuessesOpen(false)}
                  aria-label="Close guesses drawer"
                >
                  ×
                </button>
              </div>
            </div>

            <div className="mobile-guesses-body">
              {playMode === 'triangulate' ? (
                <GuessList
                  guesses={guesses}
                  unit={unit}
                  revealed={status !== 'playing'}
                  hoveredGuessId={hoveredGuessId}
                  onHoverGuess={setHoveredGuessId}
                />
              ) : (
                <ChallengeGuessList
                  mode={playMode}
                  circleGuesses={circleGuesses}
                  circleRadiusKm={circlePuzzle?.radiusKm ?? CIRCLE_DIFFICULTY_RADII[circleDiff]}
                  lineGuesses={lineGuesses}
                  unit={unit}
                  revealed={isRoundComplete}
                  hoveredGuessId={hoveredGuessId}
                  onHoverGuess={setHoveredGuessId}
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
