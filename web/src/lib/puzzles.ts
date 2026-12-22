import type {
  BeelineDifficulty,
  CircleDifficulty,
  CirclePuzzle,
  City,
  LinePuzzle,
} from '../types';
import {
  haversineKm,
  offsetLatLon,
  projectPointToGreatCircleSegment,
} from './geo';

export const CIRCLE_MAX_GUESSES = 5;
export const LINE_MAX_GUESSES = 5;
export const BEELINE_CUSHION_KM = 50;

export const CIRCLE_DIFFICULTY_RADII: Record<CircleDifficulty, number> = {
  easy: 500,
  medium: 300,
  hard: 175,
};

export const CIRCLE_DIFFICULTY_LABELS: Record<CircleDifficulty, string> = {
  easy: 'Easy (500 km)',
  medium: 'Medium (300 km)',
  hard: 'Hard (175 km)',
};

export const BEELINE_DIFFICULTY_LABELS: Record<BeelineDifficulty, string> = {
  easy: 'Easy (Borders)',
  medium: 'Medium (Coastlines)',
  hard: 'Hard (No Map)',
};

/** Endpoint exclusion cushion in km (prevents guessing immediate suburbs right on top of A or B). */
export function computeBeelineCushionKm(_segmentLengthKm?: number): number {
  return BEELINE_CUSHION_KM;
}

/** Deterministic prominence ordering inside a circle: highest rated (#1) first. */
function compareByProminenceDesc(a: City, b: City): number {
  if (b.rating !== a.rating) return b.rating - a.rating;
  const ra = a.targetRank > 0 ? a.targetRank : 999999;
  const rb = b.targetRank > 0 ? b.targetRank : 999999;
  if (ra !== rb) return ra - rb;
  return a.name.localeCompare(b.name);
}

/**
 * Generate a Mode 2 (Circle) puzzle at the selected difficulty radius:
 * Picks a populated region around a Top-600 city with a random offset (0..35% of radius)
 * and guarantees enough database cities fall inside the circle for interesting play.
 */
export function generateCirclePuzzle(
  cities: City[],
  targets: City[],
  difficulty: CircleDifficulty = 'medium'
): CirclePuzzle {
  const radiusKm = CIRCLE_DIFFICULTY_RADII[difficulty];
  const minInsideCities = radiusKm >= 300 ? 35 : radiusKm >= 175 ? 24 : 18;
  const seedPool = targets.slice(0, Math.min(600, targets.length));
  const latDegPad = radiusKm / 110 + 0.25;

  for (let attempt = 0; attempt < 70; attempt++) {
    const seed = seedPool[Math.floor(Math.random() * seedPool.length)];
    const offsetKm = Math.random() * Math.min(140, radiusKm * 0.35);
    const bearing = Math.random() * 360;
    const [centerLat, centerLon] = offsetLatLon(seed.lat, seed.lon, bearing, offsetKm);

    const inside: City[] = [];
    for (let i = 0; i < cities.length; i++) {
      const c = cities[i];
      if (Math.abs(c.lat - centerLat) > latDegPad) continue;
      if (haversineKm(centerLat, centerLon, c.lat, c.lon) <= radiusKm) {
        inside.push(c);
      }
    }

    if (inside.length >= minInsideCities) {
      inside.sort(compareByProminenceDesc);
      return {
        id: `circle-${difficulty}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
        centerLat,
        centerLon,
        radiusKm,
        regionHint: seed.country || seed.name,
        insideCities: inside,
      };
    }
  }

  // Fallback around London
  const fallback = targets[1] ?? targets[0];
  const inside = cities
    .filter((c) => haversineKm(fallback.lat, fallback.lon, c.lat, c.lon) <= radiusKm)
    .sort(compareByProminenceDesc);

  return {
    id: `circle-${difficulty}-${Date.now()}`,
    centerLat: fallback.lat,
    centerLon: fallback.lon,
    radiusKm,
    regionHint: fallback.country || fallback.name,
    insideCities: inside,
  };
}

/**
 * Generate a Mode 3 (Beeline) puzzle:
 * Picks two prominent cities 2,600..8,800 km apart whose connecting great-circle arc
 * passes over populated terrain outside both endpoint exclusion cushions.
 */
export function generateLinePuzzle(cities: City[], targets: City[]): LinePuzzle {
  const endpointPool = targets.slice(0, Math.min(300, targets.length));

  for (let attempt = 0; attempt < 80; attempt++) {
    const a = endpointPool[Math.floor(Math.random() * endpointPool.length)];
    const b = endpointPool[Math.floor(Math.random() * endpointPool.length)];
    if (a.id === b.id) continue;

    const segKm = haversineKm(a.lat, a.lon, b.lat, b.lon);
    if (segKm < 2600 || segKm > 8800) continue;
    const cushionKm = computeBeelineCushionKm(segKm);

    const corridorHits: Array<{ city: City; perpDistKm: number; footLat: number; footLon: number }> = [];
    for (let i = 0; i < cities.length; i++) {
      const c = cities[i];
      if (c.id === a.id || c.id === b.id) continue;
      if (
        haversineKm(a.lat, a.lon, c.lat, c.lon) < cushionKm ||
        haversineKm(b.lat, b.lon, c.lat, c.lon) < cushionKm
      ) {
        continue;
      }
      const proj = projectPointToGreatCircleSegment(a.lat, a.lon, b.lat, b.lon, c.lat, c.lon);
      if (proj.onSegment && proj.perpDistanceKm <= 120) {
        corridorHits.push({
          city: c,
          perpDistKm: proj.perpDistanceKm,
          footLat: proj.footLat,
          footLon: proj.footLon,
        });
      }
    }

    if (corridorHits.length >= 25) {
      corridorHits.sort((x, y) => x.perpDistKm - y.perpDistKm);
      const closeNotable = corridorHits
        .filter((h) => h.perpDistKm <= 40 && h.city.targetRank > 0)
        .sort((x, y) => x.perpDistKm - y.perpDistKm);
      const bestCorridorCities =
        closeNotable.length >= 6 ? closeNotable.slice(0, 8) : corridorHits.slice(0, 8);

      return {
        id: `beeline-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
        cityA: a,
        cityB: b,
        segmentLengthKm: segKm,
        cushionKm,
        bestCorridorCities,
      };
    }
  }

  // Fallback: Paris <-> Beijing
  const a = targets[6] ?? targets[0];
  const b = targets[3] ?? targets[1];
  const segKm = haversineKm(a.lat, a.lon, b.lat, b.lon);
  const cushionKm = computeBeelineCushionKm(segKm);
  const bestCorridorCities = cities
    .filter(
      (c) =>
        c.id !== a.id &&
        c.id !== b.id &&
        haversineKm(a.lat, a.lon, c.lat, c.lon) >= cushionKm &&
        haversineKm(b.lat, b.lon, c.lat, c.lon) >= cushionKm
    )
    .map((c) => ({
      city: c,
      ...projectPointToGreatCircleSegment(a.lat, a.lon, b.lat, b.lon, c.lat, c.lon),
    }))
    .filter((p) => p.onSegment)
    .sort((x, y) => x.perpDistanceKm - y.perpDistanceKm)
    .slice(0, 8)
    .map((p) => ({
      city: p.city,
      perpDistKm: p.perpDistanceKm,
      footLat: p.footLat,
      footLon: p.footLon,
    }));

  return {
    id: `beeline-${Date.now()}`,
    cityA: a,
    cityB: b,
    segmentLengthKm: segKm,
    cushionKm,
    bestCorridorCities,
  };
}
