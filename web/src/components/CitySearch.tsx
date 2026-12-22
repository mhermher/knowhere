import React, { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import type { City } from '../types';
import { filterCities } from '../lib/search';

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

export const CitySearch = React.forwardRef<CitySearchHandle, CitySearchProps>(
  ({ cities, excludedIds, disabled, remainingGuesses, onSelectCity }, ref) => {
    const [query, setQuery] = useState('');
    const [debouncedQuery, setDebouncedQuery] = useState('');
    const [open, setOpen] = useState(false);
    const [activeIndex, setActiveIndex] = useState(0);
    const inputRef = useRef<HTMLInputElement | null>(null);
    const wrapperRef = useRef<HTMLDivElement | null>(null);

    useImperativeHandle(ref, () => ({
      focus: () => {
        window.requestAnimationFrame(() => {
          inputRef.current?.focus();
        });
      },
    }));

    // Smart debounce: instant clear when empty, 95ms debounce while typing
    useEffect(() => {
      const trimmed = query.trim();
      if (!trimmed) {
        setDebouncedQuery('');
        return;
      }
      const timer = window.setTimeout(() => {
        setDebouncedQuery(trimmed);
      }, 95);
      return () => window.clearTimeout(timer);
    }, [query]);

    const matches = useMemo(() => {
      if (!debouncedQuery) return [];
      return filterCities(cities, debouncedQuery, excludedIds, 9);
    }, [cities, debouncedQuery, excludedIds]);

    useEffect(() => {
      setActiveIndex(0);
    }, [debouncedQuery, matches.length]);

    // Close dropdown on outside click
    useEffect(() => {
      const onDocClick = (e: MouseEvent) => {
        if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
          setOpen(false);
        }
      };
      document.addEventListener('mousedown', onDocClick);
      return () => document.removeEventListener('mousedown', onDocClick);
    }, []);

    const commitSelection = (city: City) => {
      onSelectCity(city);
      setQuery('');
      setDebouncedQuery('');
      setOpen(false);
      setActiveIndex(0);
      inputRef.current?.focus();
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (disabled) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (!open && matches.length > 0) setOpen(true);
        setActiveIndex((prev) => (matches.length ? (prev + 1) % matches.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) => (matches.length ? (prev - 1 + matches.length) % matches.length : 0));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const liveMatches =
          debouncedQuery === query.trim()
            ? matches
            : filterCities(cities, query.trim(), excludedIds, 9);
        const picked = liveMatches[activeIndex] ?? liveMatches[0];
        if (picked) {
          commitSelection(picked.city);
        }
      } else if (e.key === 'Escape') {
        setOpen(false);
      }
    };

    const showList = open && !disabled && debouncedQuery.length > 0;

    return (
      <div className="search-wrapper" ref={wrapperRef}>
        <div className={`search-box ${disabled ? 'is-disabled' : ''}`}>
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
            autoComplete="off"
            spellCheck={false}
            placeholder={
              disabled
                ? 'Round complete — press Enter for next city'
                : `Search ${cities.length.toLocaleString()} cities (${remainingGuesses} left)...`
            }
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
            }}
            onFocus={() => {
              if (query.trim()) setOpen(true);
            }}
            onKeyDown={handleKeyDown}
            aria-label="Search for a city to guess"
            aria-expanded={showList}
            aria-autocomplete="list"
          />
          {query && !disabled && (
            <button
              type="button"
              className="search-clear"
              onClick={() => {
                setQuery('');
                setDebouncedQuery('');
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
            >
              ×
            </button>
          )}
        </div>

        {showList && (
          <ul className="search-dropdown" role="listbox">
            {matches.length === 0 ? (
              <li className="search-empty">No matching city found</li>
            ) : (
              matches.map(({ city, matchedAlias }, idx) => (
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
      </div>
    );
  }
);

CitySearch.displayName = 'CitySearch';
