import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { City, CityMatch } from '../types';

const KEY_ROWS = [
  ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
  ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l'],
  ['z', 'x', 'c', 'v', 'b', 'n', 'm'],
] as const;

interface MobileKeyboardOverlayProps {
  query: string;
  matches: CityMatch[];
  totalMatches: number;
  validNextChars: Set<string>;
  remainingGuesses: number;
  onChar: (ch: string) => void;
  onBackspace: () => void;
  onClear: () => void;
  onSelectCity: (city: City) => void;
  onDismiss: () => void;
}

export const MobileKeyboardOverlay: React.FC<MobileKeyboardOverlayProps> = ({
  query,
  matches,
  totalMatches,
  validNextChars,
  remainingGuesses,
  onChar,
  onBackspace,
  onClear,
  onSelectCity,
  onDismiss,
}) => {
  // Also allow physical keyboard typing if a tablet/narrow window has one attached
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onDismiss();
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        onBackspace();
      } else if (e.key === ' ') {
        e.preventDefault();
        if (validNextChars.has(' ')) onChar(' ');
      } else if (e.key.length === 1 && /^[a-zA-Z]$/.test(e.key)) {
        e.preventDefault();
        const lower = e.key.toLowerCase();
        if (validNextChars.has(lower)) onChar(lower);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [validNextChars, onChar, onBackspace, onDismiss]);

  const spaceAllowed = validNextChars.has(' ');
  const hasQuery = query.length > 0;

  return createPortal(
    <div className="mkb-overlay" role="dialog" aria-label="City keyboard">
      {/* Transparent backdrop above suggestions: globe remains visible; tap dismisses & blurs */}
      <div
        className="mkb-backdrop"
        onPointerDown={(e) => {
          e.preventDefault();
          onDismiss();
        }}
        aria-label="Dismiss keyboard"
      />

      {/* Lightly transparent suggestion drawer floating above opaque keys */}
      {hasQuery && (
        <div className="mkb-suggestions-shell">
          <div className="mkb-suggestions" role="listbox" aria-label="Matching cities">
            {matches.length === 0 ? (
              <div className="mkb-empty">No matching city</div>
            ) : (
              matches.map(({ city, matchedAlias }) => (
                <button
                  key={city.id}
                  type="button"
                  role="option"
                  className="mkb-suggestion-row"
                  onClick={() => onSelectCity(city)}
                >
                  <span className="mkb-sugg-name">
                    {city.name}
                    {city.qualifier && <span className="mkb-sugg-qual"> · {city.qualifier}</span>}
                    {matchedAlias && <span className="option-alias">aka {matchedAlias}</span>}
                  </span>
                  <span className="mkb-sugg-country">{city.country}</span>
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {/* Solid opaque keyboard dock anchored flush to bottom of screen */}
      <div
        className="mkb-dock"
        onPointerDown={(e) => {
          // Prevent taps inside the dock from bubbling or shifting focus
          e.stopPropagation();
        }}
      >
        <div className="mkb-bar">
          <div className="mkb-preview" aria-live="polite">
            {hasQuery ? (
              <>
                <span className="mkb-preview-text">{query}</span>
                <span className="mkb-caret" aria-hidden="true" />
              </>
            ) : (
              <span className="mkb-preview-placeholder">
                Type a city ({remainingGuesses} left) — tap a match to submit
              </span>
            )}
          </div>
          <div className="mkb-bar-actions">
            {hasQuery && (
              <span className="mkb-count-pill">
                {totalMatches.toLocaleString()} {totalMatches === 1 ? 'hit' : 'hits'}
              </span>
            )}
            <button
              type="button"
              className="mkb-dismiss-btn"
              onPointerDown={(e) => {
                e.preventDefault();
                onDismiss();
              }}
              aria-label="Hide keyboard"
              title="Hide keyboard"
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
        </div>

        <div className="mkb-rows">
          {/* Row 1: Q..P */}
          <div className="mkb-row mkb-row-10">
            {KEY_ROWS[0].map((ch) => {
              const enabled = validNextChars.has(ch);
              return (
                <button
                  key={ch}
                  type="button"
                  disabled={!enabled}
                  className={`mkb-key ${enabled ? '' : 'is-impossible'}`}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    if (enabled) onChar(ch);
                  }}
                >
                  {ch.toUpperCase()}
                </button>
              );
            })}
          </div>

          {/* Row 2: A..L */}
          <div className="mkb-row mkb-row-9">
            {KEY_ROWS[1].map((ch) => {
              const enabled = validNextChars.has(ch);
              return (
                <button
                  key={ch}
                  type="button"
                  disabled={!enabled}
                  className={`mkb-key ${enabled ? '' : 'is-impossible'}`}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    if (enabled) onChar(ch);
                  }}
                >
                  {ch.toUpperCase()}
                </button>
              );
            })}
          </div>

          {/* Row 3: Z..M + Backspace */}
          <div className="mkb-row mkb-row-bottom-alpha">
            <div className="mkb-row-spacer" aria-hidden="true" />
            {KEY_ROWS[2].map((ch) => {
              const enabled = validNextChars.has(ch);
              return (
                <button
                  key={ch}
                  type="button"
                  disabled={!enabled}
                  className={`mkb-key ${enabled ? '' : 'is-impossible'}`}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    if (enabled) onChar(ch);
                  }}
                >
                  {ch.toUpperCase()}
                </button>
              );
            })}
            <button
              type="button"
              disabled={!hasQuery}
              className={`mkb-key mkb-key-fn mkb-key-bksp ${hasQuery ? '' : 'is-impossible'}`}
              onPointerDown={(e) => {
                e.preventDefault();
                if (hasQuery) onBackspace();
              }}
              aria-label="Backspace"
            >
              ⌫
            </button>
          </div>

          {/* Row 4: Clear + SPACE + Hide */}
          <div className="mkb-row mkb-row-controls">
            <button
              type="button"
              disabled={!hasQuery}
              className={`mkb-key mkb-key-fn mkb-key-side ${hasQuery ? '' : 'is-impossible'}`}
              onPointerDown={(e) => {
                e.preventDefault();
                if (hasQuery) onClear();
              }}
            >
              Clear
            </button>
            <button
              type="button"
              disabled={!spaceAllowed}
              className={`mkb-key mkb-key-space ${spaceAllowed ? '' : 'is-impossible'}`}
              onPointerDown={(e) => {
                e.preventDefault();
                if (spaceAllowed) onChar(' ');
              }}
            >
              SPACE
            </button>
            <button
              type="button"
              className="mkb-key mkb-key-fn mkb-key-side mkb-key-done"
              onPointerDown={(e) => {
                e.preventDefault();
                onDismiss();
              }}
            >
              Done ⌄
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
