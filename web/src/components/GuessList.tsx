import React from 'react';
import type { DistanceUnit, GuessRecord } from '../types';
import { MAX_EARTH_DISTANCE_KM, formatDistance, proximityColor } from '../lib/geo';
import { MAX_GUESSES } from '../lib/game';

interface GuessListProps {
  guesses: GuessRecord[];
  unit: DistanceUnit;
  revealed: boolean;
  hoveredGuessId: string | null;
  onHoverGuess: (id: string | null) => void;
}

export const GuessList: React.FC<GuessListProps> = ({
  guesses,
  unit,
  revealed,
  hoveredGuessId,
  onHoverGuess,
}) => {
  const slots = Array.from({ length: MAX_GUESSES }, (_, i) => guesses[i] ?? null);

  return (
    <div className="guess-list" role="list" aria-label="Guess history">
      {slots.map((g, idx) => {
        if (!g) {
          return (
            <div key={`empty-${idx}`} className="guess-row is-empty" role="listitem">
              <span className="guess-idx">{idx + 1}</span>
              <span className="guess-placeholder">
                {!revealed && idx === guesses.length ? 'Awaiting next triangulation...' : '—'}
              </span>
            </div>
          );
        }

        const color = proximityColor(g.distanceKm, g.isWin);
        const closenessPct = g.isWin
          ? 100
          : Math.max(4, Math.round((1 - Math.min(1, g.distanceKm / MAX_EARTH_DISTANCE_KM)) * 100));
        const isHovered = hoveredGuessId === g.city.id;

        return (
          <div
            key={g.city.id}
            role="listitem"
            className={`guess-row is-filled ${g.isWin ? 'is-win' : ''} ${isHovered ? 'is-hovered' : ''}`}
            onMouseEnter={() => onHoverGuess(g.city.id)}
            onMouseLeave={() => onHoverGuess(null)}
            style={{ ['--accent' as string]: color }}
          >
            <span className="guess-idx">{idx + 1}</span>

            <div className="guess-meta">
              <div className="guess-name-line">
                <a
                  className="guess-city-link"
                  href={g.city.wikiUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={`Open ${g.city.name} on Wikipedia`}
                >
                  {g.city.name}
                </a>
                {g.city.qualifier && <span className="guess-qual">({g.city.qualifier})</span>}
              </div>
              <div className="guess-country">{g.city.country}</div>
              <div className="guess-bar-track" aria-hidden="true">
                <div className="guess-bar-fill" style={{ width: `${closenessPct}%` }} />
              </div>
            </div>

            {g.isWin ? (
              <div className="guess-vector is-bullseye">
                <span className="vector-dist">EXACT</span>
                <span className="vector-dir">★ Bullseye</span>
              </div>
            ) : (
              <div className="guess-vector">
                <span className="vector-dist">{formatDistance(g.distanceKm, unit)}</span>
                <span
                  className="vector-dir"
                  title={`From hidden city (?) toward ${g.city.name}: ${Math.round(g.bearingFromTargetDeg)}° ${g.compassLabel}`}
                >
                  <svg
                    className="dir-arrow"
                    viewBox="0 0 16 16"
                    style={{ transform: `rotate(${g.bearingFromTargetDeg}deg)` }}
                    aria-hidden="true"
                  >
                    <path
                      d="M8 2.2L12.2 12.6L8 10.1L3.8 12.6L8 2.2Z"
                      fill="currentColor"
                    />
                  </svg>
                  {g.compassLabel} {Math.round(g.bearingFromTargetDeg)}°
                </span>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};
