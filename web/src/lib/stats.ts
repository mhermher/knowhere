import type {
  BeelineDifficulty,
  CircleDifficulty,
  Difficulty,
  PlayMode,
  PlayerStats,
} from '../types';
import { MAX_GUESSES } from './game';

export const WORLD_REGIONS = [
  'North America',
  'Latin America & Caribbean',
  'Europe',
  'MENA / West Asia',
  'Sub-Saharan Africa',
  'South Asia',
  'East Asia',
  'Southeast Asia',
  'North & Central Asia',
  'Oceania',
] as const;

export type WorldRegion = (typeof WORLD_REGIONS)[number];

const COUNTRY_REGION_MAP: Record<string, WorldRegion> = {
  // North America
  'United States': 'North America',
  Canada: 'North America',
  Greenland: 'North America',
  Bermuda: 'North America',
  // Latin America & Caribbean
  Mexico: 'Latin America & Caribbean',
  Guatemala: 'Latin America & Caribbean',
  Belize: 'Latin America & Caribbean',
  Honduras: 'Latin America & Caribbean',
  'El Salvador': 'Latin America & Caribbean',
  Nicaragua: 'Latin America & Caribbean',
  'Costa Rica': 'Latin America & Caribbean',
  Panama: 'Latin America & Caribbean',
  Cuba: 'Latin America & Caribbean',
  Jamaica: 'Latin America & Caribbean',
  Haiti: 'Latin America & Caribbean',
  'Dominican Republic': 'Latin America & Caribbean',
  'Puerto Rico': 'Latin America & Caribbean',
  'The Bahamas': 'Latin America & Caribbean',
  Bahamas: 'Latin America & Caribbean',
  'Trinidad and Tobago': 'Latin America & Caribbean',
  Barbados: 'Latin America & Caribbean',
  'Cayman Islands': 'Latin America & Caribbean',
  'United States Virgin Islands': 'Latin America & Caribbean',
  Anguilla: 'Latin America & Caribbean',
  Colombia: 'Latin America & Caribbean',
  Venezuela: 'Latin America & Caribbean',
  Ecuador: 'Latin America & Caribbean',
  Peru: 'Latin America & Caribbean',
  Bolivia: 'Latin America & Caribbean',
  Brazil: 'Latin America & Caribbean',
  Paraguay: 'Latin America & Caribbean',
  Uruguay: 'Latin America & Caribbean',
  Argentina: 'Latin America & Caribbean',
  Chile: 'Latin America & Caribbean',
  Guyana: 'Latin America & Caribbean',
  Suriname: 'Latin America & Caribbean',
  'Falkland Islands': 'Latin America & Caribbean',
  // MENA / West Asia
  Morocco: 'MENA / West Asia',
  Algeria: 'MENA / West Asia',
  Tunisia: 'MENA / West Asia',
  Libya: 'MENA / West Asia',
  Egypt: 'MENA / West Asia',
  Turkey: 'MENA / West Asia',
  Syria: 'MENA / West Asia',
  Lebanon: 'MENA / West Asia',
  Israel: 'MENA / West Asia',
  Palestine: 'MENA / West Asia',
  Jordan: 'MENA / West Asia',
  Iraq: 'MENA / West Asia',
  Iran: 'MENA / West Asia',
  Kuwait: 'MENA / West Asia',
  'Saudi Arabia': 'MENA / West Asia',
  Bahrain: 'MENA / West Asia',
  Qatar: 'MENA / West Asia',
  'United Arab Emirates': 'MENA / West Asia',
  Oman: 'MENA / West Asia',
  Yemen: 'MENA / West Asia',
  Cyprus: 'MENA / West Asia',
  Armenia: 'MENA / West Asia',
  Azerbaijan: 'MENA / West Asia',
  Georgia: 'MENA / West Asia',
  // South Asia
  India: 'South Asia',
  Pakistan: 'South Asia',
  Bangladesh: 'South Asia',
  'Sri Lanka': 'South Asia',
  Nepal: 'South Asia',
  Bhutan: 'South Asia',
  Maldives: 'South Asia',
  Afghanistan: 'South Asia',
  // East Asia
  "People's Republic of China": 'East Asia',
  China: 'East Asia',
  Taiwan: 'East Asia',
  Japan: 'East Asia',
  'South Korea': 'East Asia',
  'North Korea': 'East Asia',
  Mongolia: 'East Asia',
  // Southeast Asia
  Myanmar: 'Southeast Asia',
  Thailand: 'Southeast Asia',
  Laos: 'Southeast Asia',
  Cambodia: 'Southeast Asia',
  Vietnam: 'Southeast Asia',
  Malaysia: 'Southeast Asia',
  Singapore: 'Southeast Asia',
  Indonesia: 'Southeast Asia',
  Brunei: 'Southeast Asia',
  Philippines: 'Southeast Asia',
  'East Timor': 'Southeast Asia',
  'Timor-Leste': 'Southeast Asia',
  // North & Central Asia
  Kazakhstan: 'North & Central Asia',
  Uzbekistan: 'North & Central Asia',
  Turkmenistan: 'North & Central Asia',
  Kyrgyzstan: 'North & Central Asia',
  Tajikistan: 'North & Central Asia',
  // Oceania
  Australia: 'Oceania',
  'New Zealand': 'Oceania',
  'Papua New Guinea': 'Oceania',
  Fiji: 'Oceania',
  'Solomon Islands': 'Oceania',
  Vanuatu: 'Oceania',
  Samoa: 'Oceania',
  Tonga: 'Oceania',
};

/** Classify any city or geographic coordinate into one of 10 world regions. */
export function classifyWorldRegion(lat: number, lon: number, country?: string): WorldRegion {
  if (country) {
    if (country === 'Russia') {
      return lon < 60 ? 'Europe' : 'North & Central Asia';
    }
    const direct = COUNTRY_REGION_MAP[country];
    if (direct) return direct;
  }

  // Coordinate fallback for countries not explicitly mapped above (Europe, Sub-Saharan Africa, islands)
  if (lon < -30) {
    if (lat >= 32.5 || (lat >= 24.5 && lon <= -75 && lon >= -170)) return 'North America';
    return 'Latin America & Caribbean';
  }
  if (lon >= -30 && lon < 60) {
    if (lat >= 35.5) return 'Europe';
    if (lat >= 15 && lon >= -18) return 'MENA / West Asia';
    return 'Sub-Saharan Africa';
  }
  // Eastern hemisphere (lon >= 60)
  if (lat < -10 && lon >= 110) return 'Oceania';
  if (lat >= 41 && lon <= 105) return 'North & Central Asia';
  if (lat >= 50) return 'North & Central Asia';
  if (lon < 93 && lat >= 5) return 'South Asia';
  if (lat < 23 && lon >= 93 && lon <= 141) return 'Southeast Asia';
  if (lon >= 141 && lat < 20) return 'Oceania';
  return 'East Asia';
}

export interface TriangulateTierStats {
  played: number;
  won: number;
  totalScore: number;
  bestScore: number;
  perfectCount: number;
  totalWinGuesses: number;
  totalMissClosestKm: number;
  missWithDistanceCount: number;
  currentStreak: number;
  bestStreak: number;
  distribution: number[]; // length MAX_GUESSES (0..7 -> guesses 1..8)
}

export interface CircleTierStats {
  played: number;
  totalScore: number;
  bestScore: number;
  perfectCount: number;
  totalGuesses: number;
  insideGuesses: number;
  clean20Guesses: number;
  top3TrapGuesses: number;
}

export interface BeelineTierStats {
  played: number;
  totalScore: number;
  bestScore: number;
  perfectCount: number;
  totalGuesses: number;
  onSegmentGuesses: number;
  totalOnSegmentPerpKm: number;
  totalBounces: number;
  closestEverKm: number | null;
  closestEverCity: string | null;
}

export interface RegionStats {
  played: number;
  totalScore: number;
  bestScore: number;
  strongCount: number; // score >= 80
  perfectCount: number; // score === 100
  byMode: Record<PlayMode, { played: number; totalScore: number }>;
}

export interface RoundHistoryEntry {
  id: string;
  mode: PlayMode;
  difficulty: string;
  score: number;
  summary: string;
  detail: string;
  region: WorldRegion;
  timestamp: number;
}

export interface FullPlayerStats {
  version: 2;
  overallStreak: number; // consecutive rounds with score >= 80
  bestOverallStreak: number;
  triangulate: Record<Difficulty, TriangulateTierStats>;
  circle: Record<CircleDifficulty, CircleTierStats>;
  beeline: Record<BeelineDifficulty, BeelineTierStats>;
  regions: Record<WorldRegion, RegionStats>;
  history: RoundHistoryEntry[];
}

const STATS_V2_KEY = 'knowhere_stats_v2';
const LEGACY_PW_V2_KEY = 'pointwhere_stats_v2';
const LEGACY_V1_KEY = 'pointwhere_stats_v1';
const MAX_HISTORY = 40;

function emptyTriangulateTier(): TriangulateTierStats {
  return {
    played: 0,
    won: 0,
    totalScore: 0,
    bestScore: 0,
    perfectCount: 0,
    totalWinGuesses: 0,
    totalMissClosestKm: 0,
    missWithDistanceCount: 0,
    currentStreak: 0,
    bestStreak: 0,
    distribution: Array(MAX_GUESSES).fill(0),
  };
}

function emptyCircleTier(): CircleTierStats {
  return {
    played: 0,
    totalScore: 0,
    bestScore: 0,
    perfectCount: 0,
    totalGuesses: 0,
    insideGuesses: 0,
    clean20Guesses: 0,
    top3TrapGuesses: 0,
  };
}

function emptyBeelineTier(): BeelineTierStats {
  return {
    played: 0,
    totalScore: 0,
    bestScore: 0,
    perfectCount: 0,
    totalGuesses: 0,
    onSegmentGuesses: 0,
    totalOnSegmentPerpKm: 0,
    totalBounces: 0,
    closestEverKm: null,
    closestEverCity: null,
  };
}

function emptyRegionStats(): RegionStats {
  return {
    played: 0,
    totalScore: 0,
    bestScore: 0,
    strongCount: 0,
    perfectCount: 0,
    byMode: {
      triangulate: { played: 0, totalScore: 0 },
      circle: { played: 0, totalScore: 0 },
      corridor: { played: 0, totalScore: 0 },
    },
  };
}

export function createEmptyFullStats(): FullPlayerStats {
  const regions = {} as Record<WorldRegion, RegionStats>;
  for (const r of WORLD_REGIONS) {
    regions[r] = emptyRegionStats();
  }
  return {
    version: 2,
    overallStreak: 0,
    bestOverallStreak: 0,
    triangulate: {
      top100: emptyTriangulateTier(),
      easy: emptyTriangulateTier(),
      classic: emptyTriangulateTier(),
      hard: emptyTriangulateTier(),
      extreme: emptyTriangulateTier(),
    },
    circle: {
      easy: emptyCircleTier(),
      medium: emptyCircleTier(),
      hard: emptyCircleTier(),
    },
    beeline: {
      easy: emptyBeelineTier(),
      medium: emptyBeelineTier(),
      hard: emptyBeelineTier(),
    },
    regions,
    history: [],
  };
}

/** Merge loaded JSON defensively onto defaults so new tiers/regions never crash older storage. */
function hydrateFullStats(raw: Partial<FullPlayerStats>): FullPlayerStats {
  const base = createEmptyFullStats();
  base.overallStreak = typeof raw.overallStreak === 'number' ? raw.overallStreak : 0;
  base.bestOverallStreak = typeof raw.bestOverallStreak === 'number' ? raw.bestOverallStreak : 0;

  if (raw.triangulate) {
    for (const k of Object.keys(base.triangulate) as Difficulty[]) {
      if (raw.triangulate[k]) {
        const merged = { ...emptyTriangulateTier(), ...raw.triangulate[k] };
        merged.distribution = Array.from(
          { length: MAX_GUESSES },
          (_, i) => merged.distribution[i] ?? 0
        );
        base.triangulate[k] = merged;
      }
    }
  }
  if (raw.circle) {
    for (const k of Object.keys(base.circle) as CircleDifficulty[]) {
      if (raw.circle[k]) {
        base.circle[k] = { ...emptyCircleTier(), ...raw.circle[k] };
      }
    }
  }
  if (raw.beeline) {
    for (const k of Object.keys(base.beeline) as BeelineDifficulty[]) {
      if (raw.beeline[k]) {
        base.beeline[k] = { ...emptyBeelineTier(), ...raw.beeline[k] };
      }
    }
  }
  if (raw.regions) {
    for (const r of WORLD_REGIONS) {
      if (raw.regions[r]) {
        const src = raw.regions[r];
        base.regions[r] = {
          ...emptyRegionStats(),
          ...src,
          byMode: {
            triangulate: src.byMode?.triangulate ?? { played: 0, totalScore: 0 },
            circle: src.byMode?.circle ?? { played: 0, totalScore: 0 },
            corridor: src.byMode?.corridor ?? { played: 0, totalScore: 0 },
          },
        };
      }
    }
  }
  if (Array.isArray(raw.history)) {
    base.history = raw.history.slice(0, MAX_HISTORY);
  }
  return base;
}

export function loadFullStats(): FullPlayerStats {
  try {
    const raw = localStorage.getItem(STATS_V2_KEY);
    if (raw) {
      return hydrateFullStats(JSON.parse(raw) as Partial<FullPlayerStats>);
    }
    // Seamlessly migrate prior PointWhere v2 stats into knowhere_stats_v2
    const legacyV2Raw = localStorage.getItem(LEGACY_PW_V2_KEY);
    if (legacyV2Raw) {
      const migratedV2 = hydrateFullStats(JSON.parse(legacyV2Raw) as Partial<FullPlayerStats>);
      saveFullStats(migratedV2);
      return migratedV2;
    }
    // Migrate legacy v1 Triangulate counts into Classic so prior players keep their progress
    const legacyRaw = localStorage.getItem(LEGACY_V1_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw) as PlayerStats;
      if (typeof legacy.played === 'number' && legacy.played > 0) {
        const migrated = createEmptyFullStats();
        const t = migrated.triangulate.classic;
        t.played = legacy.played;
        t.won = legacy.won ?? 0;
        t.currentStreak = legacy.currentStreak ?? 0;
        t.bestStreak = legacy.maxStreak ?? 0;
        t.distribution = Array.from(
          { length: MAX_GUESSES },
          (_, i) => legacy.distribution?.[i] ?? 0
        );
        let estWinGuesses = 0;
        let estScore = 0;
        for (let i = 0; i < MAX_GUESSES; i++) {
          const ct = t.distribution[i];
          estWinGuesses += ct * (i + 1);
          const pts = Math.max(80, 100 - Math.max(0, i + 1 - 4) * 5);
          estScore += ct * pts;
          if (i < 4) t.perfectCount += ct;
        }
        t.totalWinGuesses = estWinGuesses;
        t.totalScore = estScore;
        t.bestScore = t.won > 0 ? 100 : 0;
        saveFullStats(migrated);
        return migrated;
      }
    }
  } catch {
    // ignore storage failures
  }
  return createEmptyFullStats();
}

export function saveFullStats(stats: FullPlayerStats): void {
  try {
    localStorage.setItem(STATS_V2_KEY, JSON.stringify(stats));
  } catch {
    // ignore quota/private-mode errors
  }
}

export function resetFullStats(): FullPlayerStats {
  const fresh = createEmptyFullStats();
  saveFullStats(fresh);
  return fresh;
}

function updateRegion(
  stats: FullPlayerStats,
  region: WorldRegion,
  mode: PlayMode,
  score: number
): void {
  const rs = stats.regions[region];
  rs.played += 1;
  rs.totalScore += score;
  rs.bestScore = Math.max(rs.bestScore, score);
  if (score >= 80) rs.strongCount += 1;
  if (score === 100) rs.perfectCount += 1;
  rs.byMode[mode].played += 1;
  rs.byMode[mode].totalScore += score;
}

function updateOverallStreak(stats: FullPlayerStats, isStrong: boolean): void {
  if (isStrong) {
    stats.overallStreak += 1;
    stats.bestOverallStreak = Math.max(stats.bestOverallStreak, stats.overallStreak);
  } else {
    stats.overallStreak = 0;
  }
}

function pushHistory(stats: FullPlayerStats, entry: RoundHistoryEntry): void {
  stats.history = [entry, ...stats.history].slice(0, MAX_HISTORY);
}

export function recordTriangulateRound(params: {
  difficulty: Difficulty;
  won: boolean;
  guessCount: number;
  score: number;
  closestMissKm: number | null;
  targetName: string;
  targetCountry: string;
  targetLat: number;
  targetLon: number;
}): FullPlayerStats {
  const stats = loadFullStats();
  const tier = stats.triangulate[params.difficulty];
  tier.played += 1;
  tier.totalScore += params.score;
  tier.bestScore = Math.max(tier.bestScore, params.score);
  if (params.score === 100) tier.perfectCount += 1;

  if (params.won) {
    tier.won += 1;
    tier.totalWinGuesses += params.guessCount;
    tier.currentStreak += 1;
    tier.bestStreak = Math.max(tier.bestStreak, tier.currentStreak);
    const idx = Math.max(0, Math.min(MAX_GUESSES - 1, params.guessCount - 1));
    tier.distribution[idx] += 1;
  } else {
    tier.currentStreak = 0;
    if (params.closestMissKm !== null) {
      tier.totalMissClosestKm += params.closestMissKm;
      tier.missWithDistanceCount += 1;
    }
  }

  const region = classifyWorldRegion(params.targetLat, params.targetLon, params.targetCountry);
  updateRegion(stats, region, 'triangulate', params.score);
  updateOverallStreak(stats, params.won);
  pushHistory(stats, {
    id: `tri-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    mode: 'triangulate',
    difficulty: params.difficulty,
    score: params.score,
    summary: params.targetCountry
      ? `${params.targetName}, ${params.targetCountry}`
      : params.targetName,
    detail: params.won ? `Solved in ${params.guessCount}/${MAX_GUESSES}` : 'Missed',
    region,
    timestamp: Date.now(),
  });

  saveFullStats(stats);
  return stats;
}

export function recordCircleRound(params: {
  difficulty: CircleDifficulty;
  score: number;
  radiusKm: number;
  regionHint: string;
  centerLat: number;
  centerLon: number;
  topCityCountry?: string;
  guesses: ReadonlyArray<{ inside: boolean; circleRank: number; points: number }>;
}): FullPlayerStats {
  const stats = loadFullStats();
  const tier = stats.circle[params.difficulty];
  tier.played += 1;
  tier.totalScore += params.score;
  tier.bestScore = Math.max(tier.bestScore, params.score);
  if (params.score === 100) tier.perfectCount += 1;

  let insideCt = 0;
  let clean20Ct = 0;
  let trapCt = 0;
  for (const g of params.guesses) {
    if (g.inside) {
      insideCt += 1;
      if (g.circleRank >= 4) clean20Ct += 1;
      else if (g.circleRank >= 1 && g.circleRank <= 3) trapCt += 1;
    }
  }
  tier.totalGuesses += params.guesses.length;
  tier.insideGuesses += insideCt;
  tier.clean20Guesses += clean20Ct;
  tier.top3TrapGuesses += trapCt;

  const region = classifyWorldRegion(params.centerLat, params.centerLon, params.topCityCountry);
  updateRegion(stats, region, 'circle', params.score);
  updateOverallStreak(stats, params.score >= 80);
  pushHistory(stats, {
    id: `cir-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    mode: 'circle',
    difficulty: params.difficulty,
    score: params.score,
    summary: `${params.radiusKm} km Circle · ${params.regionHint}`,
    detail: `${insideCt}/${params.guesses.length} inside · ${clean20Ct} clean 20s`,
    region,
    timestamp: Date.now(),
  });

  saveFullStats(stats);
  return stats;
}

export function recordBeelineRound(params: {
  difficulty: BeelineDifficulty;
  score: number;
  cityAName: string;
  cityBName: string;
  midLat: number;
  midLon: number;
  bounces: number;
  guesses: ReadonlyArray<{ onSegment: boolean; perpDistanceKm: number; cityName: string }>;
}): FullPlayerStats {
  const stats = loadFullStats();
  const tier = stats.beeline[params.difficulty];
  tier.played += 1;
  tier.totalScore += params.score;
  tier.bestScore = Math.max(tier.bestScore, params.score);
  if (params.score === 100) tier.perfectCount += 1;
  tier.totalGuesses += params.guesses.length;
  tier.totalBounces += params.bounces;

  let onSegCt = 0;
  for (const g of params.guesses) {
    if (g.onSegment) {
      onSegCt += 1;
      tier.onSegmentGuesses += 1;
      tier.totalOnSegmentPerpKm += g.perpDistanceKm;
      if (tier.closestEverKm === null || g.perpDistanceKm < tier.closestEverKm) {
        tier.closestEverKm = g.perpDistanceKm;
        tier.closestEverCity = g.cityName;
      }
    }
  }

  const region = classifyWorldRegion(params.midLat, params.midLon);
  updateRegion(stats, region, 'corridor', params.score);
  updateOverallStreak(stats, params.score >= 80);
  pushHistory(stats, {
    id: `bee-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    mode: 'corridor',
    difficulty: params.difficulty,
    score: params.score,
    summary: `${params.cityAName} ↔ ${params.cityBName}`,
    detail: `${onSegCt}/${params.guesses.length} on-segment`,
    region,
    timestamp: Date.now(),
  });

  saveFullStats(stats);
  return stats;
}

export function getRegionSkillBadge(avgScore: number, played: number): {
  label: string;
  tier: 'uncharted' | 'scout' | 'traveler' | 'explorer' | 'navigator' | 'cartographer';
} {
  if (played === 0) return { label: 'Uncharted', tier: 'uncharted' };
  if (avgScore >= 90) return { label: 'Cartographer', tier: 'cartographer' };
  if (avgScore >= 78) return { label: 'Navigator', tier: 'navigator' };
  if (avgScore >= 65) return { label: 'Explorer', tier: 'explorer' };
  if (avgScore >= 50) return { label: 'Traveler', tier: 'traveler' };
  return { label: 'Scout', tier: 'scout' };
}
