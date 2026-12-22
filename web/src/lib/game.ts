import type { City, DailyProgress, Difficulty, PlayerStats } from '../types';

export const MAX_GUESSES = 8;

export function getTodayDateKey(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Deterministic 32-bit hash (Mulberry32 seed) for daily puzzle selection. */
function hashString(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export const DIFFICULTY_LIMITS: Record<Difficulty, number> = {
  top100: 100,
  easy: 250,
  classic: 500,
  hard: 1000,
  extreme: 2500,
};

export const DIFFICULTY_LABELS: Record<Difficulty, string> = {
  top100: 'Top 100',
  easy: 'Easy (250)',
  classic: 'Classic (500)',
  hard: 'Hard (1,000)',
  extreme: 'Extreme (2,500)',
};

export function getTargetPool(targets: City[], difficulty: Difficulty): City[] {
  return targets.slice(0, Math.min(DIFFICULTY_LIMITS[difficulty], targets.length));
}

export function pickDailyTarget(targets: City[], difficulty: Difficulty, dateKey: string): City {
  const pool = getTargetPool(targets, difficulty);
  const seed = hashString(`pointwhere:${dateKey}:${difficulty}`);
  return pool[seed % pool.length];
}

export function pickRandomTarget(
  targets: City[],
  difficulty: Difficulty,
  recentIds: Set<string>
): City {
  const pool = getTargetPool(targets, difficulty);
  const available = pool.filter((c) => !recentIds.has(c.id));
  const source = available.length > 0 ? available : pool;
  return source[Math.floor(Math.random() * source.length)];
}

const STATS_KEY = 'pointwhere_stats_v1';
const DAILY_KEY_PREFIX = 'pointwhere_daily_v1_';

export function loadStats(): PlayerStats {
  try {
    const raw = localStorage.getItem(STATS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PlayerStats;
      if (typeof parsed.played === 'number' && Array.isArray(parsed.distribution)) {
        return parsed;
      }
    }
  } catch {
    // ignore storage errors
  }
  return {
    played: 0,
    won: 0,
    currentStreak: 0,
    maxStreak: 0,
    distribution: Array(MAX_GUESSES).fill(0),
  };
}

export function saveStats(stats: PlayerStats): void {
  try {
    localStorage.setItem(STATS_KEY, JSON.stringify(stats));
  } catch {
    // ignore
  }
}

export function recordGameOutcome(won: boolean, guessCount: number): PlayerStats {
  const s = loadStats();
  while (s.distribution.length < MAX_GUESSES) {
    s.distribution.push(0);
  }
  s.played += 1;
  if (won) {
    s.won += 1;
    s.currentStreak += 1;
    s.maxStreak = Math.max(s.maxStreak, s.currentStreak);
    const idx = Math.max(0, Math.min(MAX_GUESSES - 1, guessCount - 1));
    s.distribution[idx] += 1;
  } else {
    s.currentStreak = 0;
  }
  saveStats(s);
  return s;
}

export function loadDailyProgress(dateKey: string, difficulty: Difficulty): DailyProgress | null {
  try {
    const raw = localStorage.getItem(`${DAILY_KEY_PREFIX}${dateKey}_${difficulty}`);
    if (!raw) return null;
    return JSON.parse(raw) as DailyProgress;
  } catch {
    return null;
  }
}

export function saveDailyProgress(progress: DailyProgress): void {
  try {
    localStorage.setItem(
      `${DAILY_KEY_PREFIX}${progress.dateKey}_${progress.difficulty}`,
      JSON.stringify(progress)
    );
  } catch {
    // ignore
  }
}
