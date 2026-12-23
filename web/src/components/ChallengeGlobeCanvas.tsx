import React, { useEffect, useMemo, useRef, useState } from 'react';
import { geoCircle, geoInterpolate, geoOrthographic, geoPath } from 'd3-geo';
import type {
  BeelineDifficulty,
  CircleDifficulty,
  CircleGuessRecord,
  CirclePuzzle,
  DistanceUnit,
  LineGuessRecord,
  LinePuzzle,
} from '../types';
import {
  CIRCLE_TRAP_POINTS,
  EARTH_RADIUS_KM,
  clamp,
  formatDistance,
  initialBearingDeg,
  midpointLatLon,
  offsetLatLon,
} from '../lib/geo';
import { getCountryBordersGeo, getLakesGeo, getLandGeo } from '../lib/land';

interface ChallengeGlobeProps {
  mode: 'circle' | 'corridor';
  circlePuzzle: CirclePuzzle | null;
  circleGuesses: CircleGuessRecord[];
  circleDifficulty: CircleDifficulty;
  linePuzzle: LinePuzzle | null;
  lineGuesses: LineGuessRecord[];
  beelineDifficulty: BeelineDifficulty;
  revealed: boolean;
  unit: DistanceUnit;
  hoveredGuessId: string | null;
}

interface FloatingPill {
  anchorX: number;
  anchorY: number;
  x: number;
  y: number;
  text: string;
  subtext: string;
  color: string;
  dimmed: boolean;
  priority: number;
}

const MIN_ZOOM = 0.9;
const MAX_ZOOM = 48.0;

function pointsColor(pts: number): string {
  if (pts <= 0) return '#fb7185'; // rose miss
  if (pts >= 16) return '#10b981'; // emerald
  if (pts >= 11) return '#fbbf24'; // amber
  return '#38bdf8'; // sky cyan
}

export const ChallengeGlobeCanvas: React.FC<ChallengeGlobeProps> = ({
  mode,
  circlePuzzle,
  circleGuesses,
  circleDifficulty,
  linePuzzle,
  lineGuesses,
  beelineDifficulty,
  revealed,
  unit,
  hoveredGuessId,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const landGeo = useMemo(() => getLandGeo(), []);
  const lakesGeo = useMemo(() => getLakesGeo(), []);
  const bordersGeo = useMemo(() => getCountryBordersGeo(), []);
  const mapFadeRef = useRef(1);

  // Compute natural focus center & initial zoom for the active puzzle
  const homeView = useMemo(() => {
    if (mode === 'circle' && circlePuzzle) {
      // Scale circle comfortably (~32-38% of view radius) while keeping surrounding coastlines visible
      const theta = circlePuzzle.radiusKm / EARTH_RADIUS_KM;
      const targetFrac = circlePuzzle.radiusKm >= 300 ? 0.42 : 0.28;
      const z = clamp(targetFrac / Math.max(0.004, Math.sin(theta)), 1.2, 22.0);
      return {
        rotLon: -circlePuzzle.centerLon,
        rotLat: -circlePuzzle.centerLat,
        zoom: z,
        key: circlePuzzle.id,
      };
    }
    if (mode === 'corridor' && linePuzzle) {
      const [mLat, mLon] = midpointLatLon(
        linePuzzle.cityA.lat,
        linePuzzle.cityA.lon,
        linePuzzle.cityB.lat,
        linePuzzle.cityB.lon
      );
      const halfTheta = (linePuzzle.segmentLengthKm * 0.5) / EARTH_RADIUS_KM;
      const z = halfTheta >= Math.PI * 0.45 ? 1.05 : clamp(0.70 / Math.max(0.05, Math.sin(halfTheta)), 1.0, 10.0);
      return {
        rotLon: -mLon,
        rotLat: -mLat,
        zoom: z,
        key: linePuzzle.id,
      };
    }
    return { rotLon: 0, rotLat: -20, zoom: 1.0, key: 'none' };
  }, [mode, circlePuzzle, linePuzzle]);

  const viewRef = useRef({
    rotLon: homeView.rotLon,
    rotLat: homeView.rotLat,
    targetRotLon: homeView.rotLon,
    targetRotLat: homeView.rotLat,
    zoom: homeView.zoom,
    targetZoom: homeView.zoom,
    dragging: false,
    lastX: 0,
    lastY: 0,
  });

  const [isMoved, setIsMoved] = useState(false);

  // Snap smoothly to new puzzle home view whenever puzzle changes
  useEffect(() => {
    const v = viewRef.current;
    v.targetRotLon = homeView.rotLon;
    v.targetRotLat = homeView.rotLat;
    v.targetZoom = homeView.zoom;
    setIsMoved(false);
  }, [homeView.key, homeView.rotLon, homeView.rotLat, homeView.zoom]);

  const recenterHome = () => {
    const v = viewRef.current;
    v.targetRotLon = homeView.rotLon;
    v.targetRotLat = homeView.rotLat;
    v.targetZoom = homeView.zoom;
    setIsMoved(false);
  };

  const adjustZoom = (factor: number) => {
    viewRef.current.targetZoom = clamp(viewRef.current.targetZoom * factor, MIN_ZOOM, MAX_ZOOM);
    setIsMoved(true);
  };

  // Precompute Circle GeoJSON for Mode 2
  const circleGeo = useMemo(() => {
    if (mode !== 'circle' || !circlePuzzle) return null;
    const radiusDeg = (circlePuzzle.radiusKm / EARTH_RADIUS_KM) * (180 / Math.PI);
    return geoCircle()
      .center([circlePuzzle.centerLon, circlePuzzle.centerLat])
      .radius(radiusDeg)
      .precision(2)();
  }, [mode, circlePuzzle]);

  // Precompute Line segment & end-cap perpendicular guides for Mode 3
  const lineGeometry = useMemo(() => {
    if (mode !== 'corridor' || !linePuzzle) return null;
    const { cityA, cityB } = linePuzzle;
    const interp = geoInterpolate([cityA.lon, cityA.lat], [cityB.lon, cityB.lat]);
    const segmentCoords: [number, number][] = [];
    for (let i = 0; i <= 72; i++) {
      segmentCoords.push(interp(i / 72));
    }
    // Subtle perpendicular cap stubs at A and B to show the on-segment boundary
    const bearingAB = initialBearingDeg(cityA.lat, cityA.lon, cityB.lat, cityB.lon);
    const bearingBA = initialBearingDeg(cityB.lat, cityB.lon, cityA.lat, cityA.lon);
    const capLenKm = Math.min(700, linePuzzle.segmentLengthKm * 0.14);

    const makeCap = (lat: number, lon: number, brng: number): [number, number][] => {
      const [p1Lat, p1Lon] = offsetLatLon(lat, lon, (brng + 90) % 360, capLenKm);
      const [p2Lat, p2Lon] = offsetLatLon(lat, lon, (brng + 270) % 360, capLenKm);
      const capInterp = geoInterpolate([p1Lon, p1Lat], [p2Lon, p2Lat]);
      const pts: [number, number][] = [];
      for (let i = 0; i <= 16; i++) pts.push(capInterp(i / 16));
      return pts;
    };

    const cushionDeg = (linePuzzle.cushionKm / EARTH_RADIUS_KM) * (180 / Math.PI);
    const cushionA = geoCircle().center([cityA.lon, cityA.lat]).radius(cushionDeg).precision(3)();
    const cushionB = geoCircle().center([cityB.lon, cityB.lat]).radius(cushionDeg).precision(3)();

    return {
      segmentCoords,
      capA: makeCap(cityA.lat, cityA.lon, bearingAB),
      capB: makeCap(cityB.lat, cityB.lon, bearingBA),
      cushionA,
      cushionB,
    };
  }, [mode, linePuzzle]);

  // Drag, 2-finger pinch-to-zoom & wheel zoom
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const pointers = new Map<number, { x: number; y: number }>();
    let lastPinchDist: number | null = null;

    const getPinchDist = (): number | null => {
      if (pointers.size < 2) return null;
      const pts = Array.from(pointers.values());
      return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    };

    const onPointerDown = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) {
        viewRef.current.dragging = true;
        viewRef.current.lastX = e.clientX;
        viewRef.current.lastY = e.clientY;
        lastPinchDist = null;
      } else if (pointers.size === 2) {
        viewRef.current.dragging = false;
        lastPinchDist = getPinchDist();
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const v = viewRef.current;

      if (pointers.size >= 2) {
        const dist = getPinchDist();
        if (dist !== null && lastPinchDist !== null && lastPinchDist > 8) {
          const ratio = dist / lastPinchDist;
          v.targetZoom = clamp(v.targetZoom * ratio, MIN_ZOOM, MAX_ZOOM);
          setIsMoved(true);
        }
        lastPinchDist = dist;
        return;
      }

      if (!v.dragging) return;
      const dx = e.clientX - v.lastX;
      const dy = e.clientY - v.lastY;
      v.lastX = e.clientX;
      v.lastY = e.clientY;
      const degPerPx = 0.28 / Math.max(0.9, v.zoom * 0.72);
      v.targetRotLon += dx * degPerPx;
      v.targetRotLat = clamp(v.targetRotLat - dy * degPerPx, -85, 85);
      setIsMoved(true);
    };

    const onPointerUp = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      try {
        canvas.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      if (pointers.size < 2) {
        lastPinchDist = null;
      }
      if (pointers.size === 1) {
        const remaining = Array.from(pointers.values())[0];
        viewRef.current.lastX = remaining.x;
        viewRef.current.lastY = remaining.y;
        viewRef.current.dragging = true;
      } else {
        viewRef.current.dragging = false;
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
      viewRef.current.targetZoom = clamp(viewRef.current.targetZoom * factor, MIN_ZOOM, MAX_ZOOM);
      setIsMoved(true);
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('wheel', onWheel);
    };
  }, []);

  // Main render loop
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    let rafId = 0;

    const render = () => {
      const rect = container.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(280, Math.floor(rect.width));
      const height = Math.max(280, Math.floor(rect.height));

      if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
        canvas.width = Math.floor(width * dpr);
        canvas.height = Math.floor(height * dpr);
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      const v = viewRef.current;
      v.rotLon += (v.targetRotLon - v.rotLon) * 0.13;
      v.rotLat += (v.targetRotLat - v.rotLat) * 0.13;
      v.zoom += (v.targetZoom - v.zoom) * 0.10;

      const cx = width * 0.5;
      const cy = height * 0.5;
      const baseRadius = Math.min(width, height) * 0.43;
      const R = baseRadius * v.zoom;

      const proj = geoOrthographic()
        .clipAngle(90)
        .rotate([v.rotLon, v.rotLat, 0])
        .scale(R)
        .translate([cx, cy]);
      const path = geoPath(proj, ctx);

      // Sphere clip & ocean background
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.clip();

      const oceanGrad = ctx.createRadialGradient(
        cx - R * 0.2,
        cy - R * 0.2,
        R * 0.05,
        cx,
        cy,
        Math.max(R * 1.05, Math.max(width, height))
      );
      oceanGrad.addColorStop(0, '#0f1d34');
      oceanGrad.addColorStop(0.6, '#0a1425');
      oceanGrad.addColorStop(1, '#060c17');
      ctx.fillStyle = oceanGrad;
      ctx.fillRect(0, 0, width, height);

      // Landmasses & country borders visibility by mode & difficulty
      // Circle: always shows land + country borders.
      // Beeline: Easy = land + borders, Medium = land/coastlines only, Hard = blank until revealed!
      const showLand =
        mode === 'circle' || revealed || beelineDifficulty === 'easy' || beelineDifficulty === 'medium';
      const showBorders =
        mode === 'circle' || revealed || beelineDifficulty === 'easy';

      const targetLandAlpha = showLand ? 1 : 0;
      mapFadeRef.current += (targetLandAlpha - mapFadeRef.current) * 0.08;
      const landAlpha = mapFadeRef.current;

      if (landAlpha > 0.01) {
        ctx.beginPath();
        path(landGeo);
        ctx.fillStyle = `rgba(51, 88, 128, ${(0.34 * landAlpha).toFixed(3)})`;
        ctx.fill();
        ctx.strokeStyle = `rgba(125, 211, 252, ${(0.52 * landAlpha).toFixed(3)})`;
        ctx.lineWidth = 1.05;
        ctx.stroke();

        // Major world lakes carved back to ocean gradient with crisp cyan shorelines
        ctx.save();
        ctx.beginPath();
        path(lakesGeo);
        ctx.globalAlpha = landAlpha;
        ctx.fillStyle = oceanGrad;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = `rgba(125, 211, 252, ${(0.46 * landAlpha).toFixed(3)})`;
        ctx.lineWidth = 0.85;
        ctx.stroke();
        ctx.restore();
      }

      if (showBorders) {
        ctx.beginPath();
        path(bordersGeo);
        ctx.strokeStyle = `rgba(148, 163, 184, ${(0.34 * Math.max(0.15, landAlpha)).toFixed(3)})`;
        ctx.lineWidth = 0.85;
        ctx.stroke();
      } else if (mode === 'corridor' && beelineDifficulty === 'hard' && !revealed) {
        // Subtle graticule crosshair so Hard (No Map) still feels grounded on a 3D sphere
        ctx.save();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(cx, cy - R);
        ctx.lineTo(cx, cy + R);
        ctx.moveTo(cx - R, cy);
        ctx.lineTo(cx + R, cy);
        ctx.stroke();
        ctx.restore();
      }

      const pills: FloatingPill[] = [];

      // ================== MODE 2: CIRCLE RARITY ==================
      if (mode === 'circle' && circlePuzzle && circleGeo) {
        // Target 100 km geodesic circle
        ctx.save();
        ctx.beginPath();
        path(circleGeo);
        ctx.fillStyle = 'rgba(245, 158, 11, 0.16)';
        ctx.fill();
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 2.4;
        ctx.shadowColor = '#f59e0b';
        ctx.shadowBlur = 10;
        ctx.stroke();
        ctx.restore();

        // Subtle crosshair at circle center
        const ctr = proj([circlePuzzle.centerLon, circlePuzzle.centerLat]);
        if (ctr) {
          ctx.save();
          ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(ctr[0] - 5, ctr[1]);
          ctx.lineTo(ctr[0] + 5, ctr[1]);
          ctx.moveTo(ctr[0], ctr[1] - 5);
          ctx.lineTo(ctr[0], ctr[1] + 5);
          ctx.stroke();
          ctx.restore();
        }

        // On reveal, highlight the top 5 highest-rated cities inside the circle (traps in amber, 20-pt answers in emerald)
        if (revealed) {
          const traps = CIRCLE_TRAP_POINTS[circleDifficulty];
          const top5 = circlePuzzle.insideCities.slice(0, 5);
          top5.forEach((topCity, i) => {
            const p = proj([topCity.lon, topCity.lat]);
            if (!p) return;
            const isTrap = i < traps.length;
            const pts = isTrap ? traps[i] : 20;
            const accent = isTrap ? '#fbbf24' : '#10b981';
            ctx.save();
            ctx.translate(p[0], p[1]);
            ctx.rotate(Math.PI / 4);
            ctx.fillStyle = isTrap ? 'rgba(251, 191, 36, 0.92)' : 'rgba(16, 185, 129, 0.92)';
            ctx.fillRect(-3.5, -3.5, 7, 7);
            ctx.strokeStyle = '#070c16';
            ctx.lineWidth = 1.2;
            ctx.strokeRect(-3.5, -3.5, 7, 7);
            ctx.restore();
            if (!circleGuesses.some((g) => g.city.id === topCity.id)) {
              pills.push({
                anchorX: p[0],
                anchorY: p[1],
                x: p[0],
                y: p[1] - 20,
                text: `#${i + 1} ${topCity.name}`,
                subtext: `+${pts} pts`,
                color: accent,
                dimmed: hoveredGuessId !== null,
                priority: 95 - i,
              });
            }
          });
        }

        // Guesses
        circleGuesses.forEach((g, idx) => {
          const p = proj([g.city.lon, g.city.lat]);
          if (!p) return;
          const color = pointsColor(g.points);
          const isHovered = hoveredGuessId === g.city.id;
          const dimmed = hoveredGuessId !== null && !isHovered;

          // If outside, draw dashed miss connector back to circle center
          if (!g.inside && ctr) {
            ctx.save();
            ctx.beginPath();
            ctx.moveTo(ctr[0], ctr[1]);
            ctx.lineTo(p[0], p[1]);
            ctx.strokeStyle = color;
            ctx.globalAlpha = dimmed ? 0.15 : 0.48;
            ctx.lineWidth = 1.4;
            ctx.setLineDash([4, 4]);
            ctx.stroke();
            ctx.restore();
          }

          ctx.save();
          ctx.beginPath();
          ctx.arc(p[0], p[1], isHovered ? 6 : 4.5, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.globalAlpha = dimmed ? 0.25 : 1;
          ctx.shadowColor = color;
          ctx.shadowBlur = isHovered ? 12 : 6;
          ctx.fill();
          ctx.lineWidth = 1.8;
          ctx.strokeStyle = '#070c16';
          ctx.stroke();
          ctx.restore();

          if (p[0] >= -10 && p[0] <= width + 10 && p[1] >= -10 && p[1] <= height + 10) {
            pills.push({
              anchorX: p[0],
              anchorY: p[1],
              x: p[0],
              y: p[1] - 24,
              text: `${idx + 1}. ${g.city.name}`,
              subtext: g.inside
                ? `+${g.points} pts`
                : `Out (+${formatDistance(g.distanceFromCenterKm - circlePuzzle.radiusKm, unit)})`,
              color,
              dimmed,
              priority: isHovered ? 1000 : 200 + idx,
            });
          }
        });
      }

      // ================== MODE 3: GREAT CIRCLE LINE ==================
      if (mode === 'corridor' && linePuzzle && lineGeometry) {
        const drawPolyline = (
          coords: [number, number][],
          strokeStyle: string,
          lineWidth: number,
          dash: number[] = [],
          glow = false
        ) => {
          ctx.save();
          ctx.beginPath();
          let started = false;
          for (const c of coords) {
            const p = proj(c);
            if (!p) {
              started = false;
              continue;
            }
            if (!started) {
              ctx.moveTo(p[0], p[1]);
              started = true;
            } else {
              ctx.lineTo(p[0], p[1]);
            }
          }
          ctx.strokeStyle = strokeStyle;
          ctx.lineWidth = lineWidth;
          ctx.lineCap = 'round';
          if (dash.length) ctx.setLineDash(dash);
          if (glow) {
            ctx.shadowColor = strokeStyle;
            ctx.shadowBlur = 10;
          }
          ctx.stroke();
          ctx.restore();
        };

        // Endpoint exclusion cushions around A and B (guesses inside bounce without penalty!)
        for (const cushionGeo of [lineGeometry.cushionA, lineGeometry.cushionB]) {
          ctx.save();
          ctx.beginPath();
          path(cushionGeo);
          ctx.fillStyle = 'rgba(251, 113, 133, 0.08)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(251, 113, 133, 0.45)';
          ctx.lineWidth = 1.25;
          ctx.setLineDash([4, 4]);
          ctx.stroke();
          ctx.restore();
        }

        // Subtle perpendicular end-cap boundaries at A and B
        drawPolyline(lineGeometry.capA, 'rgba(148, 163, 184, 0.34)', 1.2, [4, 4]);
        drawPolyline(lineGeometry.capB, 'rgba(148, 163, 184, 0.34)', 1.2, [4, 4]);

        // Main glowing great-circle segment A <-> B
        drawPolyline(lineGeometry.segmentCoords, '#f59e0b', 3.0, [], true);

        // Endpoint pins A and B
        for (const [tag, endpoint] of [
          ['A', linePuzzle.cityA],
          ['B', linePuzzle.cityB],
        ] as const) {
          const p = proj([endpoint.lon, endpoint.lat]);
          if (!p) continue;
          ctx.save();
          ctx.beginPath();
          ctx.arc(p[0], p[1], 7, 0, Math.PI * 2);
          ctx.fillStyle = '#f59e0b';
          ctx.shadowColor = '#f59e0b';
          ctx.shadowBlur = 12;
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = '#070c16';
          ctx.stroke();
          ctx.shadowBlur = 0;
          ctx.fillStyle = '#070c16';
          ctx.font = '700 10px "Space Grotesk", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(tag, p[0], p[1] + 0.5);
          ctx.restore();

          pills.push({
            anchorX: p[0],
            anchorY: p[1],
            x: p[0],
            y: p[1] + 24,
            text: endpoint.name,
            subtext: endpoint.country,
            color: '#f59e0b',
            dimmed: false,
            priority: 900,
          });
        }

        // On reveal, show small emerald diamonds for the closest unguessed cities on the line
        if (revealed) {
          const guessedSet = new Set(lineGuesses.map((g) => g.city.id));
          for (const best of linePuzzle.bestCorridorCities) {
            if (guessedSet.has(best.city.id)) continue;
            const p = proj([best.city.lon, best.city.lat]);
            if (!p) continue;
            ctx.save();
            ctx.translate(p[0], p[1]);
            ctx.rotate(Math.PI / 4);
            ctx.fillStyle = 'rgba(52, 211, 153, 0.85)';
            ctx.fillRect(-3.2, -3.2, 6.4, 6.4);
            ctx.restore();
          }
        }

        // Guesses + 90-degree spherical perpendicular drop-lines to the segment!
        lineGuesses.forEach((g, idx) => {
          const p = proj([g.city.lon, g.city.lat]);
          if (!p) return;
          const color = pointsColor(g.points);
          const isHovered = hoveredGuessId === g.city.id;
          const dimmed = hoveredGuessId !== null && !isHovered;

          if (g.onSegment) {
            const perpInterp = geoInterpolate([g.city.lon, g.city.lat], [g.footLon, g.footLat]);
            const perpPts: [number, number][] = [];
            for (let s = 0; s <= 18; s++) perpPts.push(perpInterp(s / 18));
            drawPolyline(perpPts, color, isHovered ? 2.6 : 1.9, [4, 3]);

            const footP = proj([g.footLon, g.footLat]);
            if (footP) {
              ctx.save();
              ctx.beginPath();
              ctx.arc(footP[0], footP[1], 3, 0, Math.PI * 2);
              ctx.fillStyle = color;
              ctx.globalAlpha = dimmed ? 0.25 : 0.95;
              ctx.fill();
              ctx.restore();
            }
          }

          ctx.save();
          ctx.beginPath();
          ctx.arc(p[0], p[1], isHovered ? 6 : 4.5, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.globalAlpha = dimmed ? 0.25 : 1;
          ctx.shadowColor = color;
          ctx.shadowBlur = isHovered ? 12 : 6;
          ctx.fill();
          ctx.lineWidth = 1.8;
          ctx.strokeStyle = '#070c16';
          ctx.stroke();
          ctx.restore();

          if (p[0] >= -10 && p[0] <= width + 10 && p[1] >= -10 && p[1] <= height + 10) {
            pills.push({
              anchorX: p[0],
              anchorY: p[1],
              x: p[0],
              y: p[1] - 24,
              text: `${idx + 1}. ${g.city.name}`,
              subtext: g.onSegment
                ? `${formatDistance(g.perpDistanceKm, unit)} · +${g.points}`
                : 'Off-segment · 0',
              color,
              dimmed,
              priority: isHovered ? 1000 : 300 + idx,
            });
          }
        });
      }

      ctx.restore(); // end sphere clip

      // Outer globe rim (when visible)
      if (R < Math.hypot(width, height) * 0.65) {
        ctx.beginPath();
        ctx.arc(cx, cy, R, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.32)';
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }

      // Render non-overlapping floating pills
      pills.sort((a, b) => b.priority - a.priority);
      const placed: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];

      for (const lb of pills) {
        ctx.font = '600 10.5px "Inter", sans-serif';
        const w1 = ctx.measureText(lb.text).width;
        ctx.font = '500 9.5px "JetBrains Mono", monospace';
        const w2 = ctx.measureText(lb.subtext).width;
        const boxW = Math.max(w1, w2) + 14;
        const boxH = 28;

        let bx = clamp(lb.x, boxW * 0.5 + 10, width - boxW * 0.5 - 10);
        let by = clamp(lb.y, boxH * 0.5 + 52, height - boxH * 0.5 - 40);

        const collides = (x: number, y: number) =>
          placed.some(
            (p) =>
              !(
                x + boxW * 0.5 + 4 < p.x1 ||
                x - boxW * 0.5 - 4 > p.x2 ||
                y + boxH * 0.5 + 4 < p.y1 ||
                y - boxH * 0.5 - 4 > p.y2
              )
          );

        if (collides(bx, by)) {
          const offsets: Array<[number, number]> = [
            [0, -(boxH + 6)],
            [0, boxH + 6],
            [boxW * 0.65, 0],
            [-boxW * 0.65, 0],
            [boxW * 0.55, -(boxH + 4)],
            [-boxW * 0.55, -(boxH + 4)],
            [boxW * 0.55, boxH + 4],
            [-boxW * 0.55, boxH + 4],
          ];
          for (const [ox, oy] of offsets) {
            const tx = clamp(bx + ox, boxW * 0.5 + 10, width - boxW * 0.5 - 10);
            const ty = clamp(by + oy, boxH * 0.5 + 52, height - boxH * 0.5 - 40);
            if (!collides(tx, ty)) {
              bx = tx;
              by = ty;
              break;
            }
          }
        }

        placed.push({
          x1: bx - boxW * 0.5,
          y1: by - boxH * 0.5,
          x2: bx + boxW * 0.5,
          y2: by + boxH * 0.5,
        });

        ctx.save();
        ctx.globalAlpha = lb.dimmed ? 0.22 : 0.95;

        if (Math.hypot(bx - lb.anchorX, by - lb.anchorY) > 15) {
          ctx.beginPath();
          ctx.moveTo(lb.anchorX, lb.anchorY);
          ctx.lineTo(bx, by);
          ctx.strokeStyle = lb.color;
          ctx.globalAlpha = lb.dimmed ? 0.12 : 0.4;
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.globalAlpha = lb.dimmed ? 0.22 : 0.95;
        }

        ctx.fillStyle = 'rgba(9, 16, 29, 0.90)';
        ctx.strokeStyle = lb.color;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(bx - boxW * 0.5, by - boxH * 0.5, boxW, boxH, 6);
        ctx.fill();
        ctx.stroke();

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#f8fafc';
        ctx.font = '600 10.5px "Inter", sans-serif';
        ctx.fillText(lb.text, bx, by - 5.5);

        ctx.fillStyle = lb.color;
        ctx.font = '500 9.5px "JetBrains Mono", monospace';
        ctx.fillText(lb.subtext, bx, by + 6);
        ctx.restore();
      }

      ctx.restore();
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [
    mode,
    circlePuzzle,
    circleGeo,
    circleGuesses,
    circleDifficulty,
    linePuzzle,
    lineGeometry,
    lineGuesses,
    beelineDifficulty,
    revealed,
    unit,
    hoveredGuessId,
    landGeo,
    lakesGeo,
    bordersGeo,
  ]);

  return (
    <div className="globe-stage" ref={containerRef}>
      <canvas
        ref={canvasRef}
        className="globe-canvas is-grabbable"
        onDoubleClick={recenterHome}
        aria-label={
          mode === 'circle'
            ? `3D globe showing target ${circlePuzzle?.radiusKm ?? 300} km radius circle for Circle Rarity mode`
            : '3D globe showing curved beeline segment between two cities for Beeline mode'
        }
      />

      <div className="canvas-hud canvas-hud-tl">
        <span className="mode-pill">
          {mode === 'circle' && circlePuzzle
            ? `Circle · ${formatDistance(circlePuzzle.radiusKm, unit)} radius (${circlePuzzle.insideCities.length} cities)`
            : mode === 'corridor' && linePuzzle
              ? `Beeline · ${linePuzzle.cityA.name} ↔ ${linePuzzle.cityB.name} · ${formatDistance(linePuzzle.segmentLengthKm, unit)}`
              : ''}
        </span>
      </div>

      <div className="canvas-hud canvas-hud-tr">
        <button type="button" className="hud-btn" onClick={() => adjustZoom(1.45)} title="Zoom in">
          +
        </button>
        <button type="button" className="hud-btn" onClick={() => adjustZoom(1 / 1.45)} title="Zoom out">
          −
        </button>
        {isMoved && (
          <button
            type="button"
            className="hud-btn hud-btn-wide"
            onClick={recenterHome}
            title="Re-center on puzzle"
          >
            Fit
          </button>
        )}
      </div>

      <div className="canvas-hud canvas-hud-bottom">
        <span>
          {mode === 'circle'
            ? (() => {
                const traps = CIRCLE_TRAP_POINTS[circleDifficulty];
                return revealed
                  ? `Diamonds show top 5 inside the circle (amber = top ${traps.length} traps, green = 20 pts)`
                  : `Name 5 cities inside the circle · Avoid top ${traps.length} (${traps.join('/')} pts) for 20 pts each`;
              })()
            : revealed
              ? 'Green diamonds show the closest valid cities along this beeline · Drag to inspect'
              : `Name 5 cities close to the beeline (outside ${linePuzzle ? formatDistance(linePuzzle.cushionKm, unit) : ''} endpoint cushions)`}
        </span>
      </div>
    </div>
  );
};
