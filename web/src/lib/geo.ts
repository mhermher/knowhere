export const EARTH_RADIUS_KM = 6371.0088;
export const MAX_EARTH_DISTANCE_KM = Math.PI * EARTH_RADIUS_KM; // ~20,015 km
export const KM_TO_MI = 0.6213711922;

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export type Vec3 = [number, number, number];

export interface LocalFrame {
  ux: Vec3; // Local East (+X)
  uy: Vec3; // Local North (+Y)
  uz: Vec3; // Target Normal (+Z, toward viewer at default view)
}

export function latLonToVec3(latDeg: number, lonDeg: number): Vec3 {
  const phi = latDeg * DEG2RAD;
  const lam = lonDeg * DEG2RAD;
  const c = Math.cos(phi);
  return [c * Math.cos(lam), c * Math.sin(lam), Math.sin(phi)];
}

export function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function norm3(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

export function normalize3(a: Vec3): Vec3 {
  const n = norm3(a);
  return n > 1e-12 ? [a[0] / n, a[1] / n, a[2] / n] : [0, 0, 1];
}

export function vec3ToLatLon(v: Vec3): [number, number] {
  const u = normalize3(v);
  const lat = Math.asin(clamp(u[2], -1, 1)) * RAD2DEG;
  const lon = Math.atan2(u[1], u[0]) * RAD2DEG;
  return [lat, lon];
}

export function midpointLatLon(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): [number, number] {
  const a = latLonToVec3(lat1, lon1);
  const b = latLonToVec3(lat2, lon2);
  return vec3ToLatLon([a[0] + b[0], a[1] + b[1], a[2] + b[2]]);
}

/** Destination [lat, lon] starting from (lat0, lon0) along bearingDeg for distKm. */
export function offsetLatLon(
  latDeg: number,
  lonDeg: number,
  bearingDeg: number,
  distKm: number
): [number, number] {
  const phi1 = latDeg * DEG2RAD;
  const lam1 = lonDeg * DEG2RAD;
  const brng = bearingDeg * DEG2RAD;
  const delta = distKm / EARTH_RADIUS_KM;
  const sinD = Math.sin(delta);
  const cosD = Math.cos(delta);
  const sinPhi2 = Math.sin(phi1) * cosD + Math.cos(phi1) * sinD * Math.cos(brng);
  const phi2 = Math.asin(clamp(sinPhi2, -1, 1));
  const y = Math.sin(brng) * sinD * Math.cos(phi1);
  const x = cosD - Math.sin(phi1) * Math.sin(phi2);
  const lam2 = lam1 + Math.atan2(y, x);
  return [phi2 * RAD2DEG, ((lam2 * RAD2DEG + 540) % 360) - 180];
}

export function clamp(val: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, val));
}

/**
 * Construct an orthonormal right-handed local frame centered at (lat0, lon0)
 * where +X = East, +Y = North, +Z = outward normal at target.
 */
export function buildLocalFrame(latDeg: number, lonDeg: number): LocalFrame {
  const phi = latDeg * DEG2RAD;
  const lam = lonDeg * DEG2RAD;
  const sp = Math.sin(phi);
  const cp = Math.cos(phi);
  const sl = Math.sin(lam);
  const cl = Math.cos(lam);

  const uz: Vec3 = [cp * cl, cp * sl, sp];
  const ux: Vec3 = [-sl, cl, 0];
  const uy: Vec3 = [-sp * cl, -sp * sl, cp];
  return { ux, uy, uz };
}

/** Convert any global unit vector p into target-centered local (x=East, y=North, z=Front). */
export function toLocalVec3(p: Vec3, frame: LocalFrame): Vec3 {
  return [dot3(p, frame.ux), dot3(p, frame.uy), dot3(p, frame.uz)];
}

export function latLonToLocal(latDeg: number, lonDeg: number, frame: LocalFrame): Vec3 {
  return toLocalVec3(latLonToVec3(latDeg, lonDeg), frame);
}

/**
 * Apply interactive view rotation (yaw around Y, pitch around X) to a local vector.
 * At (yaw=0, pitch=0), target sits at (0, 0, 1) with North strictly UP.
 */
export function rotateView(v: Vec3, yawRad: number, pitchRad: number): Vec3 {
  const cy = Math.cos(yawRad);
  const sy = Math.sin(yawRad);
  const x1 = v[0] * cy + v[2] * sy;
  const y1 = v[1];
  const z1 = -v[0] * sy + v[2] * cy;

  const cp = Math.cos(pitchRad);
  const sp = Math.sin(pitchRad);
  const x2 = x1;
  const y2 = y1 * cp - z1 * sp;
  const z2 = y1 * sp + z1 * cp;

  return [x2, y2, z2];
}

/** Great-circle surface distance in km (shortest path <= 180°). */
export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const p1 = lat1 * DEG2RAD;
  const p2 = lat2 * DEG2RAD;
  const dp = (lat2 - lat1) * DEG2RAD;
  const dl = (lon2 - lon1) * DEG2RAD;
  const a =
    Math.sin(dp * 0.5) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl * 0.5) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Initial great-circle bearing in degrees [0, 360) from (lat1, lon1) -> (lat2, lon2).
 * 0 = North, 90 = East, 180 = South, 270 = West.
 */
export function initialBearingDeg(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const p1 = lat1 * DEG2RAD;
  const p2 = lat2 * DEG2RAD;
  const dl = (lon2 - lon1) * DEG2RAD;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (Math.atan2(y, x) * RAD2DEG + 360) % 360;
}

const COMPASS_16 = [
  'N', 'NNE', 'NE', 'ENE',
  'E', 'ESE', 'SE', 'SSE',
  'S', 'SSW', 'SW', 'WSW',
  'W', 'WNW', 'NW', 'NNW',
] as const;

export function bearingToCompass(deg: number): string {
  const idx = Math.round(((deg % 360) / 22.5)) % 16;
  return COMPASS_16[idx];
}

/**
 * Sample N+1 points along the shortest great-circle arc from local center (0, 0, 1)
 * to local unit vector `targetLocal` using exact spherical linear interpolation.
 */
export function sampleGreatCircleFromCenter(targetLocal: Vec3, segments = 48): Vec3[] {
  const z = clamp(targetLocal[2], -1, 1);
  const omega = Math.acos(z);
  const pts: Vec3[] = [];

  if (omega < 1e-6) {
    return [[0, 0, 1], targetLocal];
  }

  // Handle near-antipode gracefully by picking a deterministic great-circle direction
  const sinO = Math.sin(omega);
  let tx = targetLocal[0];
  let ty = targetLocal[1];
  if (sinO < 1e-5) {
    tx = 1;
    ty = 0;
  } else {
    tx /= sinO;
    ty /= sinO;
  }

  for (let i = 0; i <= segments; i++) {
    const theta = (omega * i) / segments;
    const st = Math.sin(theta);
    const ct = Math.cos(theta);
    pts.push([tx * st, ty * st, ct]);
  }
  return pts;
}

export function formatDistance(km: number, unit: 'km' | 'mi'): string {
  const val = unit === 'mi' ? km * KM_TO_MI : km;
  if (val < 10) {
    return `${val.toFixed(1)} ${unit}`;
  }
  return `${Math.round(val).toLocaleString()} ${unit}`;
}

/**
 * Smooth heat color ramp from distant (cool indigo/cyan) to very close (warm amber/emerald).
 */
export function proximityColor(distanceKm: number, isWin = false): string {
  if (isWin || distanceKm < 1) return '#10b981'; // emerald
  if (distanceKm < 400) return '#34d399'; // bright mint-emerald
  if (distanceKm < 1200) return '#fbbf24'; // warm amber
  if (distanceKm < 3000) return '#fb923c'; // orange-amber
  if (distanceKm < 6500) return '#38bdf8'; // sky cyan
  if (distanceKm < 11000) return '#60a5fa'; // azure blue
  return '#a78bfa'; // violet (far hemisphere)
}

export function proximityEmoji(distanceKm: number, isWin = false): string {
  if (isWin || distanceKm < 1) return '🎯';
  if (distanceKm < 500) return '🟢';
  if (distanceKm < 1500) return '🟡';
  if (distanceKm < 4000) return '🟠';
  if (distanceKm < 9000) return '🔵';
  return '🟣';
}

export const MAX_ROUND_SCORE = 100;
export const CHALLENGE_MAX_GUESS_POINTS = 20;

/**
 * Circle trap point schedules by difficulty (larger circle = more top-rated traps to avoid):
 * - Easy (500 km):   top 4 are traps -> #1=4, #2=8, #3=12, #4=16, #5+=20
 * - Medium (300 km): top 3 are traps -> #1=5, #2=10, #3=15, #4+=20
 * - Hard (175 km):   top 2 are traps -> #1=7, #2=14, #3+=20
 */
export const CIRCLE_TRAP_POINTS: Record<'easy' | 'medium' | 'hard', readonly number[]> = {
  easy: [4, 8, 12, 16],
  medium: [5, 10, 15],
  hard: [7, 14],
};

/**
 * Score a Triangulate round on a 0..100 scale:
 * - Exact match on guesses 1–4 -> 100
 * - Exact match on guess 5..8 -> -5 pts per guess from the 5th onward (95, 90, 85, 80)
 * - Misses: fewer than 2 guesses or never closer than blind guess #1 -> 0;
 *   otherwise scales steeply (4th power of distance closed from blind guess #1) up to 79.
 */
export function computeRoundScore(
  guesses: ReadonlyArray<{ distanceKm: number; isWin: boolean }>
): number {
  if (guesses.length === 0) return 0;
  const winIdx = guesses.findIndex((g) => g.isWin);
  if (winIdx !== -1) {
    const guessNum = winIdx + 1;
    const penalty = Math.max(0, guessNum - 4) * 5;
    return clamp(100 - penalty, 0, 100);
  }
  if (guesses.length < 2) return 0;

  const firstKm = guesses[0].distanceKm;
  if (firstKm <= 0) return 0;
  const bestAfterFirstKm = Math.min(...guesses.slice(1).map((g) => g.distanceKm));
  if (bestAfterFirstKm >= firstKm) return 0;

  const progress = 1 - bestAfterFirstKm / firstKm;
  return clamp(Math.round(80 * Math.pow(progress, 4)), 0, 79);
}

/**
 * Mode 2 (Circle): difficulty-scaled "avoid the top N" scoring (5 guesses -> up to 100 pts):
 * - Easy (500 km):   #1=4, #2=8, #3=12, #4=16, #5+=20
 * - Medium (300 km): #1=5, #2=10, #3=15, #4+=20
 * - Hard (175 km):   #1=7, #2=14, #3+=20
 * Assumes `insideCities` is sorted descending by prominence (highest rated at index 0).
 */
export function computeCircleRankScore(
  cityId: string,
  insideCities: ReadonlyArray<{ id: string }>,
  difficulty: 'easy' | 'medium' | 'hard' = 'medium'
): { circleRank: number; points: number } {
  const idx = insideCities.findIndex((c) => c.id === cityId);
  if (idx === -1) {
    return { circleRank: 0, points: 0 };
  }
  const circleRank = idx + 1;
  const traps = CIRCLE_TRAP_POINTS[difficulty];
  if (idx < traps.length) {
    return { circleRank, points: traps[idx] };
  }
  return { circleRank, points: CHALLENGE_MAX_GUESS_POINTS };
}

export interface GreatCircleProjectionResult {
  onSegment: boolean;
  perpDistanceKm: number;
  footLat: number;
  footLon: number;
}

/**
 * Exact 3D spherical projection of point P onto the minor great-circle segment AB:
 * - Computes exact cross-track perpendicular distance to the great circle containing A and B.
 * - Finds the exact spherical foot Q where the orthogonal great circle from P hits AB.
 * - Returns `onSegment = true` iff Q lies strictly between A and B on the minor arc AB.
 */
export function projectPointToGreatCircleSegment(
  aLat: number,
  aLon: number,
  bLat: number,
  bLon: number,
  pLat: number,
  pLon: number
): GreatCircleProjectionResult {
  const a = latLonToVec3(aLat, aLon);
  const b = latLonToVec3(bLat, bLon);
  const p = latLonToVec3(pLat, pLon);

  const nRaw = cross3(a, b);
  const nLen = norm3(nRaw);
  if (nLen < 1e-10) {
    return {
      onSegment: false,
      perpDistanceKm: haversineKm(aLat, aLon, pLat, pLon),
      footLat: aLat,
      footLon: aLon,
    };
  }
  const n: Vec3 = [nRaw[0] / nLen, nRaw[1] / nLen, nRaw[2] / nLen];

  const pn = clamp(dot3(p, n), -1, 1);
  const perpRad = Math.abs(Math.asin(pn));
  const perpDistanceKm = perpRad * EARTH_RADIUS_KM;

  // Foot Q on great circle plane
  const qRaw: Vec3 = [p[0] - pn * n[0], p[1] - pn * n[1], p[2] - pn * n[2]];
  if (norm3(qRaw) < 1e-10) {
    // P is at the pole of the great circle AB (equidistant to every point on AB)
    const [mLat, mLon] = midpointLatLon(aLat, aLon, bLat, bLon);
    return { onSegment: true, perpDistanceKm, footLat: mLat, footLon: mLon };
  }
  const q = normalize3(qRaw);
  const [footLat, footLon] = vec3ToLatLon(q);

  const omegaAB = Math.acos(clamp(dot3(a, b), -1, 1));
  const omegaAQ = Math.acos(clamp(dot3(a, q), -1, 1));
  const omegaQB = Math.acos(clamp(dot3(q, b), -1, 1));
  const onSegment = omegaAQ + omegaQB <= omegaAB + 1e-4;

  return { onSegment, perpDistanceKm, footLat, footLon };
}

/**
 * Mode 3 (Beeline): 0 pts if off-segment; otherwise 2..20 pts per guess (0..100 total across 5 guesses)
 * using a forgiving ^2 power curve by perpendicular distance off the great circle
 * (0 km -> 20 pts, 100 km -> 17 pts, 200 km -> 14 pts, 500 km -> 7 pts, 1,000+ km -> 2 pts).
 */
export function computeLineClosenessPoints(perpDistanceKm: number, onSegment: boolean): number {
  if (!onSegment) return 0;
  const closeness = clamp(1 - perpDistanceKm / 1000, 0, 1);
  return clamp(Math.round(2 + 18 * Math.pow(closeness, 2)), 2, CHALLENGE_MAX_GUESS_POINTS);
}
