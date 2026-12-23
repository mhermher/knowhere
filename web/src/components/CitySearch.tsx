import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import type { City } from '../types';
import { filterCities, searchCitiesMobile } from '../lib/search';
import { MobileKeyboardOverlay } from './MobileKeyboardOverlay';

export interface CitySearchHandle {
  focus: () => void;
}

interface CitySearchProps {
  cities: City[];
  excludedIds: Set<string>;
  disabled: boolean;
  remainingGuesses: number;
  onSelectCity: (city: City) => void;
}

function useIsMobileKeyboard(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(max-width: 768px), (pointer: coarse)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(max-width: 768px), (pointer: coarse)');
    const onChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    setIsMobile(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return isMobile;
}

export const CitySearch = React.forwardRef<CitySearchHandle, CitySearchProps>(
  ({ cities, excludedIds, disabled, remainingGuesses, onSelectCity }, ref) => {
    const isMobile = useIsMobileKeyboard();
    const [query, setQuery] = useState('');
    const [debouncedQuery, setDebouncedQuery] = useState('');
    const [open, setOpen] = useState(false);
    const [mobileKbdOpen, setMobileKbdOpen] = useState(false);
    const [activeIndex, setActiveIndex] = useState(0);
    const inputRef = useRef<HTMLInputElement | null>(null);
    const wrapperRef = useRef<HTMLDivElement | null>(null);

    useImperativeHandle(
      ref,
      () => ({
        focus: () => {
          // On mobile, never auto-open the floating keyboard when a round starts
          if (isMobile) return;
          window.requestAnimationFrame(() => {
            inputRef.current?.focus();
          });
        },
      }),
      [isMobile]
    );

    // Automatically close mobile keyboard if the round ends or viewport switches to desktop
    useEffect(() => {
      if (disabled || !isMobile) {
        setMobileKbdOpen(false);
      }
    }, [disabled, isMobile]);

    // Desktop debounce: instant clear when empty, 95ms debounce while typing
    useEffect(() => {
      if (isMobile) return;
      const trimmed = query.trim();
      if (!trimmed) {
        setDebouncedQuery('');
        return;
      }
      const timer = window.setTimeout(() => {
        setDebouncedQuery(trimmed);
      }, 95);
      return () => window.clearTimeout(timer);
    }, [query, isMobile]);

    const desktopMatches = useMemo(() => {
      if (isMobile || !debouncedQuery) return [];
      return filterCities(cities, debouncedQuery, excludedIds, 9);
    }, [cities, debouncedQuery, excludedIds, isMobile]);

    // Instant mobile search + exact valid-next-character pruning
    const mobileResult = useMemo(() => {
      if (!isMobile || !mobileKbdOpen) return null;
      return searchCitiesMobile(cities, query, excludedIds, 8);
    }, [cities, query, excludedIds, isMobile, mobileKbdOpen]);

    useEffect(() => {
      setActiveIndex(0);
    }, [debouncedQuery, desktopMatches.length]);

    // Close desktop dropdown on outside click
    useEffect(() => {
      if (isMobile) return;
      const onDocClick = (e: MouseEvent) => {
        if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
          setOpen(false);
        }
      };
      document.addEventListener('mousedown', onDocClick);
      return () => document.removeEventListener('mousedown', onDocClick);
    }, [isMobile]);

    const dismissMobileKeyboard = useCallback(() => {
      setMobileKbdOpen(false);
      inputRef.current?.blur();
    }, []);

    const commitSelection = useCallback(
      (city: City) => {
        onSelectCity(city);
        setQuery('');
        setDebouncedQuery('');
        setOpen(false);
        setActiveIndex(0);
        if (isMobile) {
          setMobileKbdOpen(false);
          inputRef.current?.blur();
        } else {
          inputRef.current?.focus();
        }
      },
      [onSelectCity, isMobile]
    );

    const handleMobileChar = useCallback((ch: string) => {
      setQuery((prev) => {
        const next = prev + ch;
        return next.replace(/^ +/, '').replace(/ {2,}/g, ' ');
      });
    }, []);

    const handleMobileBackspace = useCallback(() => {
      setQuery((prev) => prev.slice(0, -1));
    }, []);

    const handleMobileClear = useCallback(() => {
      setQuery('');
    }, []);

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (disabled || isMobile) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (!open && desktopMatches.length > 0) setOpen(true);
        setActiveIndex((prev) => (desktopMatches.length ? (prev + 1) % desktopMatches.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) =>
          desktopMatches.length ? (prev - 1 + desktopMatches.length) % desktopMatches.length : 0
        );
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const liveMatches =
          debouncedQuery === query.trim()
            ? desktopMatches
            : filterCities(cities, query.trim(), excludedIds, 9);
        const picked = liveMatches[activeIndex] ?? liveMatches[0];
        if (picked) {
          commitSelection(picked.city);
        }
      } else if (e.key === 'Escape') {
        setOpen(false);
      }
    };

    const showDesktopList = !isMobile && open && !disabled && debouncedQuery.length > 0;
    const showMobileKeyboard = isMobile && mobileKbdOpen && !disabled && mobileResult !== null;

    return (
      <div className="search-wrapper" ref={wrapperRef}>
        <div
          className={`search-box ${disabled ? 'is-disabled' : ''} ${showMobileKeyboard ? 'is-mkb-active' : ''}`}
          onClick={() => {
            if (isMobile && !disabled) {
              setMobileKbdOpen(true);
              inputRef.current?.focus();
            }
          }}
        >
          <svg className="search-icon" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <circle cx="9" cy="9" r="6" stroke="currentColor" strokeWidth="1.8" />
            <path d="M13.8 13.8L17.5 17.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
          <input
            ref={inputRef}
            type="text"
            className="search-input"
            value={query}
            disabled={disabled}
            readOnly={isMobile}
            inputMode={isMobile ? 'none' : 'search'}
            autoComplete="off"
            spellCheck={false}
            placeholder={
              disabled
                ? isMobile
                  ? 'Round complete'
                  : 'Round complete — press Enter for next city'
                : isMobile
                  ? `Tap to search cities (${remainingGuesses} left)...`
                  : `Search ${cities.length.toLocaleString()} cities (${remainingGuesses} left)...`
            }
            onChange={(e) => {
              if (isMobile) return;
              setQuery(e.target.value);
              setOpen(true);
            }}
            onFocus={() => {
              if (disabled) return;
              if (isMobile) {
                setMobileKbdOpen(true);
              } else if (query.trim()) {
                setOpen(true);
              }
            }}
            onKeyDown={handleKeyDown}
            aria-label="Search for a city to guess"
            aria-expanded={showDesktopList || showMobileKeyboard}
            aria-autocomplete="list"
          />
          {query && !disabled && (
            <button
              type="button"
              className="search-clear"
              onClick={(e) => {
                e.stopPropagation();
                setQuery('');
                setDebouncedQuery('');
                if (!isMobile) inputRef.current?.focus();
              }}
              aria-label="Clear search"
            >
              ×
            </button>
          )}
        </div>

        {showDesktopList && (
          <ul className="search-dropdown" role="listbox">
            {desktopMatches.length === 0 ? (
              <li className="search-empty">No matching city found</li>
            ) : (
              desktopMatches.map(({ city, matchedAlias }, idx) => (
                <li key={city.id} role="option" aria-selected={idx === activeIndex}>
                  <button
                    type="button"
                    className={`search-option ${idx === activeIndex ? 'is-active' : ''}`}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      commitSelection(city);
                    }}
                  >
                    <span className="option-name">
                      {city.name}
                      {city.qualifier && <span className="option-qual"> · {city.qualifier}</span>}
                      {matchedAlias && <span className="option-alias">aka {matchedAlias}</span>}
                    </span>
                    <span className="option-country">{city.country}</span>
                  </button>
                </li>
              ))
            )}
          </ul>
        )}

        {showMobileKeyboard && (
          <MobileKeyboardOverlay
            query={query}
            matches={mobileResult.matches}
            totalMatches={mobileResult.totalMatches}
            validNextChars={mobileResult.validNextChars}
            remainingGuesses={remainingGuesses}
            onChar={handleMobileChar}
            onBackspace={handleMobileBackspace}
            onClear={handleMobileClear}
            onSelectCity={commitSelection}
            onDismiss={dismissMobileKeyboard}
          />
        )}
      </div>
    );
  }
);

CitySearch.displayName = 'CitySearch';
