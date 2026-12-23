export interface City {
  id: string;
  name: string;
  country: string;
  qualifier: string;
  lat: number;
  lon: number;
  /** 1..2500 for secret clue pool; 0 for guess-only cities */
  targetRank: number;
  /** Continuous prominence rating in [0.0, 1.0] (1.0 = highest prominence, 0.0 = rarest in DB) */
  rating: number;
  /** Direct English Wikipedia article URL */
  wikiUrl: string;
  /** Alternate names & multilingual variants (e.g. 'Port Blair', 'München', '東京') */
  aliases: string[];
  /** Precomputed normalized fields for fast multilingual auto-filtering */
  searchName: string;
  searchFull: string;
  searchAliases: string[];
  /** Precomputed ASCII letters-and-space fields for mobile keyboard & next-letter pruning */
  alphaName: string;
  alphaFull: string;
  alphaAliases: string[];
  displayLabel: string;
}

export interface CityMatch {
  city: City;
  /** Present when the user's search matched an alternate / localized name */
  matchedAlias?: string;
}

export interface GameDataMeta {
  version: number;
  generatedAt: string;
  scoringMethod: string;
  l1LanguageCount: number;
  targetCount: number;
  guessCount: number;
  targetMinDistanceKm: number;
  fields: string[];
}

export interface RawGameDataBundle {
  meta: GameDataMeta;
  countries: string[];
  /** [id, name, countryIndex, qualifier, lat, lon, targetRank, wikiSlug?, aliases?, rating?] */
  cities: [string, string, number, string, number, number, number, string?, string[]?, number?][];
}

export interface LoadedGameData {
  meta: GameDataMeta;
  cities: City[];
  targets: City[];
  byId: Map<string, City>;
}

/** Top-level game modes */
export type PlayMode = 'triangulate' | 'circle' | 'corridor';

/** Sub-mode for Mode 1 (Endless vs Daily) */
export type GameMode = 'endless' | 'daily';

/** Mode 1 target pool tiers */
export type Difficulty = 'top100' | 'easy' | 'classic' | 'hard' | 'extreme';

/** Mode 2 circle radius tiers */
export type CircleDifficulty = 'easy' | 'medium' | 'hard';

/** Mode 3 Beeline map visibility tiers */
export type BeelineDifficulty = 'easy' | 'medium' | 'hard';

export type DistanceUnit = 'km' | 'mi';
export type ProjectionMode = 'globe' | 'azimuthal';
export type GameStatus = 'playing' | 'won' | 'lost';

export interface GuessRecord {
  city: City;
  distanceKm: number;
  /** Initial great-circle bearing from hidden target -> guess (0=N, 90=E, 180=S, 270=W) */
  bearingFromTargetDeg: number;
  compassLabel: string;
  isWin: boolean;
  timestamp: number;
}

export interface CirclePuzzle {
  id: string;
  centerLat: number;
  centerLon: number;
  radiusKm: number;
  regionHint: string;
  insideCities: City[];
}

export interface CircleGuessRecord {
  city: City;
  distanceFromCenterKm: number;
  inside: boolean;
  /** 1-indexed prominence rank inside this circle (1 = highest rated, 0 when outside) */
  circleRank: number;
  points: number;
  timestamp: number;
}

export interface LinePuzzle {
  id: string;
  cityA: City;
  cityB: City;
  segmentLengthKm: number;
  /** Minimum distance required from endpoint A or B (guesses inside bounce without penalty) */
  cushionKm: number;
  bestCorridorCities: Array<{ city: City; perpDistKm: number; footLat: number; footLon: number }>;
}

export interface LineGuessRecord {
  city: City;
  onSegment: boolean;
  perpDistanceKm: number;
  footLat: number;
  footLon: number;
  points: number;
  timestamp: number;
}

export interface DailyProgress {
  dateKey: string;
  difficulty: Difficulty;
  targetId: string;
  guessIds: string[];
  status: GameStatus;
}

export interface PlayerStats {
  played: number;
  won: number;
  currentStreak: number;
  maxStreak: number;
  distribution: number[];
}
