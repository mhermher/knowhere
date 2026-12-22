import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  geoAzimuthalEquidistant,
  geoCircle,
  geoInterpolate,
  geoOrthographic,
  geoPath,
  type GeoProjection,
} from 'd3-geo';
import type { City, DistanceUnit, GuessRecord, ProjectionMode } from '../types';
import {
  EARTH_RADIUS_KM,
  MAX_EARTH_DISTANCE_KM,
  clamp,
  formatDistance,
  proximityColor,
} from '../lib/geo';
import { getCountryBordersGeo, getLakesGeo, getLandGeo } from '../lib/land';

interface GlobeCanvasProps {
  target: City;
  guesses: GuessRecord[];
  revealed: boolean;
  unit: DistanceUnit;
  projection: ProjectionMode;
  hoveredGuessId: string | null;
  onProjectionChange: (p: ProjectionMode) => void;
}

interface LabelBox {
  anchorX: number;
  anchorY: number;
  x: number;
  y: number;
  text: string;
  subtext: string;
  color: string;
  dimmed: boolean;
  farSide: boolean;
  priority: number;
}

const MAX_ZOOM = 40.0;
const MIN_ZOOM = 0.85;

function chooseRangeRingsKm(zoom: number, projection: ProjectionMode): number[] {
  if (projection === 'azimuthal') {
    if (zoom >= 14) return [100, 250, 500, 1000, 1500];
    if (zoom >= 6) return [250, 500, 1000, 2000, 3000];
    if (zoom >= 2.8) return [1000, 2500, 5000, 7500];
    if (zoom >= 1.6) return [2500, 5000, 7500, 10000];
    return [5000, 10000, 15000, 20000];
  }
  if (zoom >= 22) return [25, 50, 100, 200, 350];
  if (zoom >= 11) return [50, 100, 250, 500, 750];
  if (zoom >= 5.5) return [150, 300, 600, 1000, 1500];
  if (zoom >= 2.8) return [500, 1000, 2000, 3000];
  if (zoom >= 1.5) return [1000, 2500, 5000, 7500];
  return [2500, 5000, 7500, 10000];
}

/**
 * Compute target zoom that fits up to the 3 closest guesses inside ~80% of the view radius.
 */
function computeAutoZoom(guesses: GuessRecord[], projection: ProjectionMode): number {
  const nonWin = guesses.filter((g) => !g.isWin);
  if (nonWin.length === 0) return 1.0;

  const closest = [...nonWin]
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, 3);
  const fitDistKm = Math.max(70, closest[closest.length - 1].distanceKm);
  const theta = fitDistKm / EARTH_RADIUS_KM;

  if (projection === 'azimuthal') {
    const rNorm = theta / Math.PI;
    return clamp(0.78 / Math.max(0.015, rNorm), 1.0, MAX_ZOOM);
  }
  if (theta >= Math.PI * 0.47) return 1.0;
  return clamp(0.78 / Math.max(0.015, Math.sin(theta)), 1.0, MAX_ZOOM);
}

/** Destination [lon, lat] starting from [lon0, lat0] along initial bearing (deg) and angular dist (rad). */
function destinationPoint(
  lonDeg: number,
  latDeg: number,
  bearingDeg: number,
  angularDistRad: number
): [number, number] {
  const d2r = Math.PI / 180;
  const r2d = 180 / Math.PI;
  const phi1 = latDeg * d2r;
  const lam1 = lonDeg * d2r;
  const brng = bearingDeg * d2r;
  const sinD = Math.sin(angularDistRad);
  const cosD = Math.cos(angularDistRad);

  const sinPhi2 = Math.sin(phi1) * cosD + Math.cos(phi1) * sinD * Math.cos(brng);
  const phi2 = Math.asin(clamp(sinPhi2, -1, 1));
  const y = Math.sin(brng) * sinD * Math.cos(phi1);
  const x = cosD - Math.sin(phi1) * Math.sin(phi2);
  const lam2 = lam1 + Math.atan2(y, x);
  return [((lam2 * r2d + 540) % 360) - 180, phi2 * r2d];
}

export const GlobeCanvas: React.FC<GlobeCanvasProps> = ({
  target,
  guesses,
  revealed,
  unit,
  projection,
  hoveredGuessId,
  onProjectionChange,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const viewRef = useRef({
    rotLon: -target.lon,
    rotLat: -target.lat,
    targetRotLon: -target.lon,
    targetRotLat: -target.lat,
    zoom: 1,
    targetZoom: 1,
    dragging: false,
    lastX: 0,
    lastY: 0,
  });

  const [isOffCenter, setIsOffCenter] = useState(false);
  const [zoomDisplay, setZoomDisplay] = useState(1);

  const revealAlphaRef = useRef(revealed ? 1 : 0);
  const animStartMapRef = useRef<Map<string, number>>(new Map());
  const landGeo = useMemo(() => (revealed ? getLandGeo() : null), [revealed]);
  const lakesGeo = useMemo(() => (revealed ? getLakesGeo() : null), [revealed]);
  const bordersGeo = useMemo(() => (revealed ? getCountryBordersGeo() : null), [revealed]);

  // Reset camera & animations cleanly when target changes
  useEffect(() => {
    const v = viewRef.current;
    v.rotLon = -target.lon;
    v.rotLat = -target.lat;
    v.targetRotLon = -target.lon;
    v.targetRotLat = -target.lat;
    v.zoom = 1;
    v.targetZoom = 1;
    revealAlphaRef.current = revealed ? 1 : 0;
    animStartMapRef.current.clear();
    setIsOffCenter(false);
    setZoomDisplay(1);
  }, [target.id, target.lon, target.lat]);

  // Animated auto-zoom whenever guesses change (fits up to 3 closest guesses within ~80% of view!)
  useEffect(() => {
    if (guesses.length === 0) return;
    const v = viewRef.current;
    v.targetRotLon = -target.lon;
    v.targetRotLat = -target.lat;
    const autoZ = computeAutoZoom(guesses, projection);
    // On post-game reveal, pull back slightly if ultra-zoomed so surrounding coastlines are readable
    const finalZ = revealed ? Math.min(autoZ, 3.6) : autoZ;
    v.targetZoom = finalZ;
    setIsOffCenter(false);
    setZoomDisplay(Number(finalZ.toFixed(1)));
  }, [guesses.length, revealed, projection, target.lon, target.lat]);

  // Precompute sampled great-circle [lon, lat] points for every guess
  const guessArcs = useMemo(() => {
    const now = performance.now();
    return guesses.map((g, idx) => {
      if (!animStartMapRef.current.has(g.city.id)) {
        animStartMapRef.current.set(g.city.id, now);
      }
      const interp = geoInterpolate([target.lon, target.lat], [g.city.lon, g.city.lat]);
      const segments = 64;
      const coords: [number, number][] = [];
      for (let i = 0; i <= segments; i++) {
        coords.push(interp(i / segments));
      }
      return {
        guess: g,
        index: idx,
        coords,
        color: proximityColor(g.distanceKm, g.isWin),
      };
    });
  }, [guesses, target.lon, target.lat]);

  const recenterAndFit = () => {
    const v = viewRef.current;
    v.targetRotLon = -target.lon;
    v.targetRotLat = -target.lat;
    const z = guesses.length > 0 ? computeAutoZoom(guesses, projection) : 1.0;
    v.targetZoom = revealed ? Math.min(z, 3.6) : z;
    setIsOffCenter(false);
    setZoomDisplay(Number(v.targetZoom.toFixed(1)));
  };

  const resetFullGlobe = () => {
    const v = viewRef.current;
    v.targetRotLon = -target.lon;
    v.targetRotLat = -target.lat;
    v.targetZoom = 1.0;
    setIsOffCenter(false);
    setZoomDisplay(1);
  };

  const adjustZoom = (factor: number) => {
    const next = clamp(viewRef.current.targetZoom * factor, MIN_ZOOM, MAX_ZOOM);
    viewRef.current.targetZoom = next;
    setZoomDisplay(Number(next.toFixed(1)));
  };

  // Drag-to-rotate, 2-finger pinch-to-zoom & wheel zoom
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
        viewRef.current.dragging = projection === 'globe';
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
          const next = clamp(v.targetZoom * ratio, MIN_ZOOM, MAX_ZOOM);
          v.targetZoom = next;
          setZoomDisplay(Number(next.toFixed(1)));
        }
        lastPinchDist = dist;
        return;
      }

      if (!v.dragging || projection !== 'globe') return;
      const dx = e.clientX - v.lastX;
      const dy = e.clientY - v.lastY;
      v.lastX = e.clientX;
      v.lastY = e.clientY;

      const degPerPx = 0.28 / Math.sqrt(Math.max(0.8, v.zoom));
      v.targetRotLon += dx * degPerPx;
      v.targetRotLat = clamp(v.targetRotLat - dy * degPerPx, -85, 85);

      if (
        Math.abs(v.targetRotLon - -target.lon) > 2 ||
        Math.abs(v.targetRotLat - -target.lat) > 2
      ) {
        setIsOffCenter(true);
      }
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
        viewRef.current.dragging = projection === 'globe';
      } else {
        viewRef.current.dragging = false;
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
      const next = clamp(viewRef.current.targetZoom * factor, MIN_ZOOM, MAX_ZOOM);
      viewRef.current.targetZoom = next;
      setZoomDisplay(Number(next.toFixed(1)));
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
  }, [projection, target.lon, target.lat]);

  // 60fps Canvas render loop powered by d3-geo exact spherical projection & horizon clipping
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    let rafId = 0;

    const render = (now: number) => {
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

      // Smooth animated rotation & zoom
      const v = viewRef.current;
      v.rotLon += (v.targetRotLon - v.rotLon) * 0.12;
      v.rotLat += (v.targetRotLat - v.rotLat) * 0.12;
      v.zoom += (v.targetZoom - v.zoom) * 0.095;

      const targetReveal = revealed ? 1 : 0;
      revealAlphaRef.current += (targetReveal - revealAlphaRef.current) * 0.065;
      const revealAlpha = revealAlphaRef.current;

      const cx = width * 0.5;
      const cy = height * 0.5;
      const baseRadius = Math.min(width, height) * 0.425;
      const R = baseRadius * v.zoom;

      // Exact d3-geo projections (front clipped + unclipped for dashed far-side wrap arcs)
      const projFront: GeoProjection =
        projection === 'globe'
          ? geoOrthographic()
              .clipAngle(90)
              .rotate([v.rotLon, v.rotLat, 0])
              .scale(R)
              .translate([cx, cy])
          : geoAzimuthalEquidistant()
              .clipAngle(179.5)
              .rotate([-target.lon, -target.lat, 0])
              .scale(R / Math.PI)
              .translate([cx, cy]);

      const projUnclipped: GeoProjection =
        projection === 'globe'
          ? geoOrthographic()
              .clipAngle(null as unknown as number)
              .rotate([v.rotLon, v.rotLat, 0])
              .scale(R)
              .translate([cx, cy])
          : projFront;

      const path = geoPath(projFront, ctx);

      // 1. Atmospheric halo
      if (R < Math.max(width, height) * 1.4) {
        const halo = ctx.createRadialGradient(cx, cy, R * 0.85, cx, cy, R * 1.18);
        halo.addColorStop(0, 'rgba(56, 189, 248, 0.10)');
        halo.addColorStop(0.55, 'rgba(30, 64, 175, 0.05)');
        halo.addColorStop(1, 'rgba(8, 13, 22, 0)');
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(cx, cy, R * 1.18, 0, Math.PI * 2);
        ctx.fill();
      }

      // 2. Sphere disc body
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.clip();

      const sphereGrad = ctx.createRadialGradient(
        cx - R * 0.25,
        cy - R * 0.25,
        R * 0.05,
        cx,
        cy,
        Math.max(R * 1.05, Math.max(width, height))
      );
      sphereGrad.addColorStop(0, '#132138');
      sphereGrad.addColorStop(0.55, '#0b1526');
      sphereGrad.addColorStop(1, '#060c17');
      ctx.fillStyle = sphereGrad;
      ctx.fillRect(0, 0, width, height);

      // 3. Post-game revealed Earth landmasses via d3-geo exact spherical horizon clipping!
      if (landGeo && revealAlpha > 0.01) {
        ctx.save();
        ctx.beginPath();
        path(landGeo);
        ctx.fillStyle = `rgba(56, 189, 248, ${(0.13 * revealAlpha).toFixed(3)})`;
        ctx.fill();
        ctx.strokeStyle = `rgba(125, 211, 252, ${(0.38 * revealAlpha).toFixed(3)})`;
        ctx.lineWidth = Math.max(0.75, Math.min(1.2, 1.0));
        ctx.stroke();
        if (lakesGeo) {
          ctx.save();
          ctx.beginPath();
          path(lakesGeo);
          ctx.globalAlpha = revealAlpha;
          ctx.fillStyle = sphereGrad;
          ctx.fill();
          ctx.globalAlpha = 1;
          ctx.strokeStyle = `rgba(125, 211, 252, ${(0.34 * revealAlpha).toFixed(3)})`;
          ctx.lineWidth = 0.75;
          ctx.stroke();
          ctx.restore();
        }
        if (bordersGeo) {
          ctx.beginPath();
          path(bordersGeo);
          ctx.strokeStyle = `rgba(148, 163, 184, ${(0.28 * revealAlpha).toFixed(3)})`;
          ctx.lineWidth = 0.7;
          ctx.stroke();
        }
        ctx.restore();
      }

      // 4. Radial bearing spokes (every 30°) centered on the hidden point ?
      const spokeMaxAngle =
        projection === 'azimuthal' ? Math.PI * 0.99 : Math.min(Math.PI * 0.5, 1.35 / Math.max(0.8, v.zoom) + 0.15);
      for (let deg = 0; deg < 360; deg += 30) {
        const isCardinal = deg % 90 === 0;
        const steps = 20;
        ctx.beginPath();
        let started = false;
        for (let s = 0; s <= steps; s++) {
          const pt = destinationPoint(target.lon, target.lat, deg, (spokeMaxAngle * s) / steps);
          const p = projFront(pt);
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
        ctx.strokeStyle = isCardinal
          ? 'rgba(148, 163, 184, 0.18)'
          : 'rgba(148, 163, 184, 0.065)';
        ctx.lineWidth = isCardinal ? 1 : 0.75;
        ctx.stroke();
      }

      // 5. Geodesic range rings centered on ? using d3 geoCircle
      const ringDists = chooseRangeRingsKm(v.zoom, projection);
      ctx.font = '500 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      for (const distKm of ringDists) {
        const radiusDeg = (distKm / EARTH_RADIUS_KM) * (180 / Math.PI);
        if (radiusDeg >= 179) continue;
        const circleGeo = geoCircle().center([target.lon, target.lat]).radius(radiusDeg).precision(3)();
        ctx.save();
        ctx.beginPath();
        path(circleGeo);
        ctx.strokeStyle =
          Math.abs(distKm - 10000) < 100
            ? 'rgba(148, 163, 184, 0.24)'
            : 'rgba(148, 163, 184, 0.14)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 4]);
        ctx.stroke();
        ctx.restore();

        // Label ring cleanly on the SE diagonal (skip if too close to outer sphere rim)
        const labelCoord = destinationPoint(target.lon, target.lat, 135, distKm / EARTH_RADIUS_KM);
        const lp = projFront(labelCoord);
        if (
          lp &&
          Math.hypot(lp[0] - cx, lp[1] - cy) < R - 26 &&
          lp[0] > 32 &&
          lp[0] < width - 32 &&
          lp[1] > 32 &&
          lp[1] < height - 32
        ) {
          ctx.fillStyle = 'rgba(148, 163, 184, 0.62)';
          ctx.fillText(formatDistance(distKm, unit), lp[0], lp[1]);
        }
      }

      // 6. Inverted Great-Circle Guess Vectors emanating outward from ? -> guess
      const labels: LabelBox[] = [];

      for (const item of guessArcs) {
        const { guess, coords, color, index } = item;
        const isHovered = hoveredGuessId === guess.city.id;
        const dimmed = hoveredGuessId !== null && !isHovered;

        const startT = animStartMapRef.current.get(guess.city.id) ?? 0;
        const rawProg = clamp((now - startT) / 560, 0, 1);
        const eased = 1 - Math.pow(1 - rawProg, 3);

        const maxIdx = Math.max(1, Math.floor(eased * (coords.length - 1)));
        const projected: Array<{ x: number; y: number; front: boolean }> = [];
        for (let i = 0; i <= maxIdx; i++) {
          const c = coords[i];
          const pf = projFront(c);
          if (pf) {
            projected.push({ x: pf[0], y: pf[1], front: true });
          } else {
            const pu = projUnclipped(c);
            if (pu) projected.push({ x: pu[0], y: pu[1], front: false });
          }
        }
        if (projected.length < 2) continue;

        // Back-hemisphere dashed wrap-around segments
        if (projection === 'globe') {
          ctx.save();
          ctx.beginPath();
          let inBack = false;
          for (let i = 0; i < projected.length; i++) {
            const p = projected[i];
            if (!p.front) {
              if (!inBack) {
                if (i > 0) ctx.moveTo(projected[i - 1].x, projected[i - 1].y);
                else ctx.moveTo(p.x, p.y);
                inBack = true;
              }
              ctx.lineTo(p.x, p.y);
            } else {
              inBack = false;
            }
          }
          ctx.strokeStyle = color;
          ctx.globalAlpha = dimmed ? 0.14 : 0.36;
          ctx.lineWidth = isHovered ? 2.4 : 1.75;
          ctx.setLineDash([5, 5]);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.restore();
        }

        // Front-hemisphere solid glowing arc
        ctx.save();
        ctx.beginPath();
        let inFront = false;
        for (let i = 0; i < projected.length; i++) {
          const p = projected[i];
          if (p.front) {
            if (!inFront) {
              ctx.moveTo(p.x, p.y);
              inFront = true;
            } else {
              ctx.lineTo(p.x, p.y);
            }
          } else {
            inFront = false;
          }
        }
        ctx.strokeStyle = color;
        ctx.globalAlpha = dimmed ? 0.24 : 0.94;
        ctx.lineWidth = isHovered ? 3.2 : 2.3;
        ctx.lineCap = 'round';
        ctx.shadowColor = color;
        ctx.shadowBlur = isHovered ? 12 : 6;
        ctx.stroke();
        ctx.restore();

        const tip = projected[projected.length - 1];
        const prev = projected[Math.max(0, projected.length - 2)];
        const dx = tip.x - prev.x;
        const dy = tip.y - prev.y;
        const segLen = Math.hypot(dx, dy);

        // Arrowhead pointing outward along the arc tangent
        if (!guess.isWin && segLen > 0.4) {
          const angle = Math.atan2(dy, dx);
          const headLen = isHovered ? 11 : 9;
          ctx.save();
          ctx.translate(tip.x, tip.y);
          ctx.rotate(angle);
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(-headLen, -headLen * 0.48);
          ctx.lineTo(-headLen * 0.72, 0);
          ctx.lineTo(-headLen, headLen * 0.48);
          ctx.closePath();
          ctx.fillStyle = color;
          ctx.globalAlpha = dimmed ? 0.24 : tip.front ? 0.98 : 0.52;
          ctx.fill();
          ctx.restore();
        }

        // Endpoint dot
        ctx.save();
        ctx.beginPath();
        ctx.arc(tip.x, tip.y, isHovered ? 5.2 : 4.0, 0, Math.PI * 2);
        ctx.fillStyle = tip.front ? color : '#0b1526';
        ctx.globalAlpha = dimmed ? 0.28 : 1;
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = tip.front ? '#f8fafc' : color;
        ctx.stroke();
        ctx.restore();

        // Only place floating badges for endpoints inside the visible canvas (avoids edge pileups when zoomed in!)
        const inViewport =
          tip.x >= -12 && tip.x <= width + 12 && tip.y >= -12 && tip.y <= height + 12;

        if (rawProg > 0.72 && !guess.isWin && (inViewport || isHovered)) {
          const farSide = projection === 'globe' && !tip.front;
          // Push label OUTWARD past the arrowhead along the vector's own direction so it never covers the line!
          let dirX = segLen > 0.4 ? dx / segLen : 0;
          let dirY = segLen > 0.4 ? dy / segLen : -1;
          const distFromCenter = Math.hypot(tip.x - cx, tip.y - cy);
          if (distFromCenter > 4) {
            dirX = (tip.x - cx) / distFromCenter;
            dirY = (tip.y - cy) / distFromCenter;
          }
          const pushX = dirX * 36;
          const pushY = dirY * 24;

          labels.push({
            anchorX: tip.x,
            anchorY: tip.y,
            x: tip.x + pushX,
            y: tip.y + pushY,
            text: `${index + 1}. ${guess.city.name}`,
            subtext: `${formatDistance(guess.distanceKm, unit)} ${guess.compassLabel}${farSide ? ' · far' : ''}`,
            color,
            dimmed,
            farSide,
            // Prioritize hovered > closest guesses
            priority: isHovered ? 1000 : 500 - guess.distanceKm * 0.01,
          });
        }
      }

      // 7. Central Mystery Beacon (?) or Revealed City Star
      const centerP = projFront([target.lon, target.lat]);
      if (centerP) {
        const pulse = 0.5 + 0.5 * Math.sin(now * 0.0038);
        const beaconColor = revealed ? '#10b981' : '#f59e0b';

        ctx.save();
        ctx.beginPath();
        ctx.arc(centerP[0], centerP[1], 10 + pulse * 13, 0, Math.PI * 2);
        ctx.strokeStyle = beaconColor;
        ctx.globalAlpha = 0.35 * (1 - pulse * 0.75);
        ctx.lineWidth = 1.6;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(centerP[0], centerP[1], 8, 0, Math.PI * 2);
        ctx.fillStyle = beaconColor;
        ctx.shadowColor = beaconColor;
        ctx.shadowBlur = 14;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#080d16';
        ctx.stroke();

        ctx.shadowBlur = 0;
        ctx.fillStyle = '#080d16';
        ctx.font = '700 11px "Space Grotesk", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(revealed ? '★' : '?', centerP[0], centerP[1] + 0.5);
        ctx.restore();

        if (revealed) {
          labels.push({
            anchorX: centerP[0],
            anchorY: centerP[1],
            x: centerP[0],
            y: centerP[1] + 28,
            text: target.name,
            subtext: target.country,
            color: '#10b981',
            dimmed: false,
            farSide: false,
            priority: 2000,
          });
        }
      }

      ctx.restore(); // end sphere clip

      // 8. Crisp outer sphere rim (only visible when not zoomed past canvas edges)
      if (R < Math.hypot(width, height) * 0.65) {
        ctx.beginPath();
        ctx.arc(cx, cy, R, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.32)';
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }

      // 9. Compass Cardinal Markers (N, E, S, W) pinned neatly to sphere rim or viewport edges when zoomed in
      const rotDelta = Math.hypot(v.rotLon - -target.lon, v.rotLat - -target.lat);
      const compassAlpha = projection === 'azimuthal' ? 0.9 : clamp(1 - rotDelta / 25, 0, 0.9);
      if (compassAlpha > 0.05) {
        ctx.save();
        ctx.globalAlpha = compassAlpha;
        ctx.font = '600 11px "Space Grotesk", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const rimPad = Math.min(R + 13, Math.min(width, height) * 0.475);
        const cardinals: Array<[string, number, number, string]> = [
          ['N', cx, Math.max(52, cy - rimPad), '#f59e0b'],
          ['S', cx, Math.min(height - 42, cy + rimPad), '#94a3b8'],
          ['E', Math.min(width - 18, cx + rimPad), cy, '#94a3b8'],
          ['W', Math.max(18, cx - rimPad), cy, '#94a3b8'],
        ];
        for (const [ltr, lx, ly, col] of cardinals) {
          ctx.fillStyle = col;
          ctx.fillText(ltr, lx, ly);
        }
        ctx.restore();
      }

      // 10. Non-overlapping floating labels with subtle leader ticks when nudged
      labels.sort((a, b) => b.priority - a.priority);
      const placed: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
      // Reserve central beacon zone so guess labels never cover the '?' center dot
      if (centerP) {
        placed.push({
          x1: centerP[0] - 18,
          y1: centerP[1] - 18,
          x2: centerP[0] + 18,
          y2: centerP[1] + 18,
        });
      }

      for (const lb of labels) {
        ctx.font = '600 10.5px "Inter", sans-serif';
        const w1 = ctx.measureText(lb.text).width;
        ctx.font = '500 9.5px "JetBrains Mono", monospace';
        const w2 = ctx.measureText(lb.subtext).width;
        const boxW = Math.max(w1, w2) + 14;
        const boxH = 28;

        let bx = clamp(lb.x, boxW * 0.5 + 10, width - boxW * 0.5 - 10);
        let by = clamp(lb.y, boxH * 0.5 + 54, height - boxH * 0.5 - 42);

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
          // Try radial/tangential candidate offsets around anchor to stay off the incoming vector line
          const offsets: Array<[number, number]> = [
            [0, -(boxH + 6)],
            [0, boxH + 6],
            [boxW * 0.65, 0],
            [-boxW * 0.65, 0],
            [boxW * 0.55, -(boxH + 4)],
            [-boxW * 0.55, -(boxH + 4)],
            [boxW * 0.55, boxH + 4],
            [-boxW * 0.55, boxH + 4],
            [0, -(boxH * 2 + 10)],
            [0, boxH * 2 + 10],
          ];
          for (const [ox, oy] of offsets) {
            const cxTry = clamp(bx + ox, boxW * 0.5 + 10, width - boxW * 0.5 - 10);
            const cyTry = clamp(by + oy, boxH * 0.5 + 54, height - boxH * 0.5 - 42);
            if (!collides(cxTry, cyTry)) {
              bx = cxTry;
              by = cyTry;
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
        ctx.globalAlpha = lb.dimmed ? 0.22 : lb.farSide ? 0.78 : 0.95;

        // Subtle connector tick from endpoint dot to label pill
        if (Math.hypot(bx - lb.anchorX, by - lb.anchorY) > 16) {
          ctx.beginPath();
          ctx.moveTo(lb.anchorX, lb.anchorY);
          ctx.lineTo(bx, by);
          ctx.strokeStyle = lb.color;
          ctx.globalAlpha = lb.dimmed ? 0.12 : 0.35;
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.globalAlpha = lb.dimmed ? 0.22 : lb.farSide ? 0.78 : 0.95;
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
    guessArcs,
    landGeo,
    lakesGeo,
    bordersGeo,
    revealed,
    unit,
    projection,
    hoveredGuessId,
    target.lon,
    target.lat,
    target.name,
    target.country,
  ]);

  const hasFarSideGuess = guesses.some((g) => g.distanceKm > MAX_EARTH_DISTANCE_KM * 0.5);

  return (
    <div className="globe-stage" ref={containerRef}>
      <canvas
        ref={canvasRef}
        className={`globe-canvas ${projection === 'globe' ? 'is-grabbable' : ''}`}
        onDoubleClick={recenterAndFit}
        aria-label="Interactive curved globe showing great-circle vectors from the mystery location to each guessed city"
      />

      {/* Top-left projection switcher */}
      <div className="canvas-hud canvas-hud-tl">
        <div className="segmented">
          <button
            type="button"
            className={projection === 'globe' ? 'active' : ''}
            onClick={() => onProjectionChange('globe')}
            title="3D curved globe centered on mystery city"
          >
            3D Globe
          </button>
          <button
            type="button"
            className={projection === 'azimuthal' ? 'active' : ''}
            onClick={() => onProjectionChange('azimuthal')}
            title="Full-Earth azimuthal equidistant radar (0 to 20,015 km)"
          >
            Full Radar
          </button>
        </div>
      </div>

      {/* Top-right zoom & recenter controls */}
      <div className="canvas-hud canvas-hud-tr">
        <button type="button" className="hud-btn" onClick={() => adjustZoom(1.45)} title="Zoom in">
          +
        </button>
        <button type="button" className="hud-btn" onClick={() => adjustZoom(1 / 1.45)} title="Zoom out">
          −
        </button>
        {guesses.length > 0 && (
          <button
            type="button"
            className="hud-btn hud-btn-wide"
            onClick={recenterAndFit}
            title="Auto-zoom to fit closest 3 guesses"
          >
            Fit
          </button>
        )}
        {(isOffCenter || zoomDisplay !== 1) && (
          <button
            type="button"
            className="hud-btn hud-btn-wide"
            onClick={resetFullGlobe}
            title="Reset to 1x full hemisphere view"
          >
            1×
          </button>
        )}
      </div>

      {/* Bottom caption */}
      <div className="canvas-hud canvas-hud-bottom">
        <span>
          {revealed
            ? 'Earth coastlines revealed · Drag globe to inspect · Scroll to zoom'
            : projection === 'globe'
              ? hasFarSideGuess
                ? 'Auto-zoom fits closest 3 guesses · Dashed arcs wrap the far side (drag to spin)'
                : 'Arrows point from ? → guess · Auto-zooms to closest 3 · Scroll for close zoom'
              : 'Full-Earth azimuthal radar centered on ? (antipode at outer rim)'}
        </span>
      </div>
    </div>
  );
};
