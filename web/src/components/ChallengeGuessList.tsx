import React from 'react';
import type { CircleGuessRecord, DistanceUnit, LineGuessRecord } from '../types';
import { CHALLENGE_MAX_GUESS_POINTS, formatDistance } from '../lib/geo';
import { CIRCLE_MAX_GUESSES, LINE_MAX_GUESSES } from '../lib/puzzles';

interface ChallengeGuessListProps {
  mode: 'circle' | 'corridor';
  circleGuesses: CircleGuessRecord[];
  circleRadiusKm: number;
  lineGuesses: LineGuessRecord[];
  unit: DistanceUnit;
  revealed: boolean;
  hoveredGuessId: string | null;
  onHoverGuess: (id: string | null) => void;
}

function ptsColor(pts: number): string {
  if (pts <= 0) return '#fb7185';
  if (pts >= 16) return '#10b981';
  if (pts >= 11) return '#fbbf24';
  return '#38bdf8';
}

export const ChallengeGuessList: React.FC<ChallengeGuessListProps> = ({
  mode,
  circleGuesses,
  circleRadiusKm,
  lineGuesses,
  unit,
  revealed,
  hoveredGuessId,
  onHoverGuess,
}) => {
  const maxSlots = mode === 'circle' ? CIRCLE_MAX_GUESSES : LINE_MAX_GUESSES;

  if (mode === 'circle') {
    const slots = Array.from({ length: maxSlots }, (_, i) => circleGuesses[i] ?? null);
    return (
      <div className="guess-list" role="list" aria-label="Circle guess history">
        {slots.map((g, idx) => {
          if (!g) {
            return (
              <div key={`c-empty-${idx}`} className="guess-row is-empty" role="listitem">
                <span className="guess-idx">{idx + 1}</span>
                <span className="guess-placeholder">
                  {!revealed && idx === circleGuesses.length
                    ? 'Name a city inside (avoid top 3)...'
                    : '—'}
                </span>
              </div>
            );
          }

          const color = ptsColor(g.points);
          const isHovered = hoveredGuessId === g.city.id;
          return (
            <div
              key={g.city.id}
              role="listitem"
              className={`guess-row is-filled ${!g.inside ? 'is-miss' : ''} ${isHovered ? 'is-hovered' : ''}`}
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
                <div className="guess-country">
                  {g.city.country}
                  {' · '}
                  {g.inside
                    ? `${formatDistance(g.distanceFromCenterKm, unit)} from center`
                    : `${formatDistance(g.distanceFromCenterKm - circleRadiusKm, unit)} outside`}
                </div>
                <div className="guess-bar-track" aria-hidden="true">
                  <div
                    className="guess-bar-fill"
                    style={{ width: `${Math.min(100, Math.round((g.points / CHALLENGE_MAX_GUESS_POINTS) * 100))}%` }}
                  />
                </div>
              </div>

              <div className="guess-vector">
                <span className="vector-dist">{g.inside ? `+${g.points}` : '0'} pts</span>
                <span
                  className="vector-dir"
                  title={
                    g.inside
                      ? g.circleRank <= 3
                        ? `#${g.circleRank} highest-rated city in this circle`
                        : `#${g.circleRank} in this circle (outside top 3 — full 20 pts!)`
                      : 'Outside circle boundary'
                  }
                >
                  {g.inside ? `#${g.circleRank} in circle` : 'Outside'}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  // Mode 3: Great Circle Line
  const slots = Array.from({ length: maxSlots }, (_, i) => lineGuesses[i] ?? null);
  return (
    <div className="guess-list" role="list" aria-label="Great circle guess history">
      {slots.map((g, idx) => {
        if (!g) {
          return (
            <div key={`l-empty-${idx}`} className="guess-row is-empty" role="listitem">
              <span className="guess-idx">{idx + 1}</span>
              <span className="guess-placeholder">
                {!revealed && idx === lineGuesses.length
                  ? 'Name a city close to the curved line...'
                  : '—'}
              </span>
            </div>
          );
        }

        const color = ptsColor(g.points);
        const isHovered = hoveredGuessId === g.city.id;
        return (
          <div
            key={g.city.id}
            role="listitem"
            className={`guess-row is-filled ${!g.onSegment ? 'is-miss' : ''} ${isHovered ? 'is-hovered' : ''}`}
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
              <div className="guess-country">
                {g.city.country}
                {' · '}
                {g.onSegment
                  ? `${formatDistance(g.perpDistanceKm, unit)} off line`
                  : 'Past segment endpoints'}
              </div>
              <div className="guess-bar-track" aria-hidden="true">
                <div
                  className="guess-bar-fill"
                  style={{ width: `${Math.min(100, Math.round((g.points / CHALLENGE_MAX_GUESS_POINTS) * 100))}%` }}
                />
              </div>
            </div>

            <div className="guess-vector">
              <span className="vector-dist">{g.onSegment ? `+${g.points}` : '0'} pts</span>
              <span className="vector-dir">
                {g.onSegment ? formatDistance(g.perpDistanceKm, unit) : 'Off-segment'}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
};
