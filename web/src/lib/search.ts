import type { City, CityMatch } from '../types';
import { normalizeQuery } from './data';

/**
 * Fast client-side auto-filtering across ~33,000 cities + English & multilingual aliases.
 * Matches only city names, regional qualifiers (e.g. "Portland Oregon"), and alternate city
 * names—never country names, so players cannot peek/browse cities by country.
 */
export function filterCities(
  cities: City[],
  rawQuery: string,
  excludedIds: Set<string>,
  limit = 10
): CityMatch[] {
  const q = normalizeQuery(rawQuery);
  if (!q) return [];

  const tokens = q.split(' ');
  const singleToken = tokens.length === 1;

  const exactName: CityMatch[] = [];
  const exactAlias: CityMatch[] = [];
  const prefixName: CityMatch[] = [];
  const prefixAlias: CityMatch[] = [];
  const wordPrefixName: CityMatch[] = [];
  const prefixFull: CityMatch[] = [];
  const substringMatch: CityMatch[] = [];

  const cap = limit * 2;

  for (let i = 0; i < cities.length; i++) {
    const c = cities[i];
    if (excludedIds.has(c.id)) continue;

    const sn = c.searchName;
    if (sn === q) {
      exactName.push({ city: c });
      continue;
    }

    // Check exact alias match right after exact primary name
    let aliasExactHit: string | undefined;
    let aliasPrefixHit: string | undefined;
    let aliasSubHit: string | undefined;
    const sa = c.searchAliases;
    for (let a = 0; a < sa.length; a++) {
      const normA = sa[a];
      if (normA === q) {
        aliasExactHit = c.aliases[a];
        break;
      }
      if (!aliasPrefixHit && normA.startsWith(q)) {
        aliasPrefixHit = c.aliases[a];
      } else if (!aliasSubHit && normA.includes(q)) {
        aliasSubHit = c.aliases[a];
      }
    }

    if (aliasExactHit) {
      exactAlias.push({ city: c, matchedAlias: aliasExactHit });
      continue;
    }

    if (sn.startsWith(q)) {
      if (prefixName.length < cap) prefixName.push({ city: c });
      continue;
    }

    if (aliasPrefixHit) {
      if (prefixAlias.length < cap) prefixAlias.push({ city: c, matchedAlias: aliasPrefixHit });
      continue;
    }

    if (singleToken) {
      if (sn.includes(' ' + q)) {
        if (wordPrefixName.length < cap) wordPrefixName.push({ city: c });
        continue;
      }
      if (c.searchFull.includes(q)) {
        if (substringMatch.length < cap) substringMatch.push({ city: c });
        continue;
      }
      if (aliasSubHit) {
        if (substringMatch.length < cap) {
          substringMatch.push({ city: c, matchedAlias: aliasSubHit });
        }
      }
    } else {
      const sf = c.searchFull;
      if (sf.startsWith(q)) {
        if (prefixFull.length < cap) prefixFull.push({ city: c });
        continue;
      }
      let allInFull = true;
      for (let t = 0; t < tokens.length; t++) {
        if (!sf.includes(tokens[t])) {
          allInFull = false;
          break;
        }
      }
      if (allInFull) {
        if (substringMatch.length < cap) substringMatch.push({ city: c });
        continue;
      }
      if (aliasSubHit && substringMatch.length < cap) {
        substringMatch.push({ city: c, matchedAlias: aliasSubHit });
      }
    }
  }

  return [
    ...exactName,
    ...exactAlias,
    ...prefixName,
    ...prefixAlias,
    ...wordPrefixName,
    ...prefixFull,
    ...substringMatch,
  ].slice(0, limit);
}

export interface MobileSearchResult {
  matches: CityMatch[];
  totalMatches: number;
  /** Exact set of next characters ('a'..'z' and ' ') that still yield at least one valid city */
  validNextChars: Set<string>;
}

/**
 * Scan a normalized ASCII [a-z ] haystack for prefix or word-start matches against `needle`
 * (which may end with a single space like "new "). Collects every valid next character into `out`.
 * Returns match rank: 3 = exact, 2 = startsWith, 1 = word-start match, 0 = none.
 */
function scanAlphaHaystack(haystack: string, needle: string, out: Set<string>): number {
  if (!haystack) return 0;
  const nLen = needle.length;
  let best = 0;

  if (haystack.startsWith(needle)) {
    if (haystack.length === nLen) {
      best = 3;
    } else {
      out.add(haystack[nLen]);
      best = 2;
    }
  }

  // Also allow word-boundary prefix matching (e.g. "york" -> "new york city")
  const spacedNeedle = ' ' + needle;
  let idx = haystack.indexOf(spacedNeedle);
  while (idx !== -1) {
    const nextPos = idx + 1 + nLen;
    if (nextPos < haystack.length) {
      out.add(haystack[nextPos]);
    }
    if (best === 0) best = 1;
    idx = haystack.indexOf(spacedNeedle, idx + 1);
  }

  return best;
}

/**
 * Instant letters-and-space mobile search + exact impossible-letter elimination:
 * - Preserves a single trailing space (e.g. "new ") so the next letter narrows cleanly to the next word.
 * - Guarantees 1-to-1 consistency: every enabled key in `validNextChars` leads to >= 1 matching city.
 * - Never matches country names (consistent with desktop anti-peeking rule).
 */
export function searchCitiesMobile(
  cities: City[],
  rawInput: string,
  excludedIds: Set<string>,
  limit = 10
): MobileSearchResult {
  // Keep only [a-z ], strip leading spaces, collapse internal spaces, preserve at most one trailing space
  const cleaned = rawInput
    .toLowerCase()
    .replace(/[^a-z ]/g, '')
    .replace(/^ +/, '')
    .replace(/ {2,}/g, ' ');

  const validNextChars = new Set<string>();

  if (!cleaned) {
    for (let i = 0; i < cities.length; i++) {
      const c = cities[i];
      if (excludedIds.has(c.id)) continue;
      if (c.alphaName) validNextChars.add(c.alphaName[0]);
      if (c.alphaFull) {
        const sp = c.alphaFull.indexOf(' ');
        if (sp !== -1 && sp + 1 < c.alphaFull.length) {
          validNextChars.add(c.alphaFull[sp + 1]);
        }
      }
      const aa = c.alphaAliases;
      for (let a = 0; a < aa.length; a++) {
        if (aa[a]) validNextChars.add(aa[a][0]);
      }
      if (validNextChars.size >= 26) break;
    }
    validNextChars.delete(' ');
    return { matches: [], totalMatches: 0, validNextChars };
  }

  const exactName: CityMatch[] = [];
  const exactAlias: CityMatch[] = [];
  const prefixName: CityMatch[] = [];
  const prefixAlias: CityMatch[] = [];
  const wordPrefixName: CityMatch[] = [];
  const prefixFull: CityMatch[] = [];
  const wordPrefixAlias: CityMatch[] = [];

  const cap = limit * 2;
  let totalMatches = 0;

  for (let i = 0; i < cities.length; i++) {
    const c = cities[i];
    if (excludedIds.has(c.id)) continue;

    const nameRank = scanAlphaHaystack(c.alphaName, cleaned, validNextChars);
    const fullRank =
      c.alphaFull !== c.alphaName ? scanAlphaHaystack(c.alphaFull, cleaned, validNextChars) : 0;

    let aliasBestRank = 0;
    let aliasBestLabel: string | undefined;
    const aa = c.alphaAliases;
    for (let a = 0; a < aa.length; a++) {
      if (!aa[a]) continue;
      const r = scanAlphaHaystack(aa[a], cleaned, validNextChars);
      if (r > aliasBestRank) {
        aliasBestRank = r;
        aliasBestLabel = c.aliases[a];
      }
    }

    if (nameRank === 0 && fullRank === 0 && aliasBestRank === 0) continue;
    totalMatches++;

    if (nameRank === 3) {
      exactName.push({ city: c });
    } else if (aliasBestRank === 3) {
      exactAlias.push({ city: c, matchedAlias: aliasBestLabel });
    } else if (nameRank === 2) {
      if (prefixName.length < cap) prefixName.push({ city: c });
    } else if (aliasBestRank === 2) {
      if (prefixAlias.length < cap) prefixAlias.push({ city: c, matchedAlias: aliasBestLabel });
    } else if (nameRank === 1) {
      if (wordPrefixName.length < cap) wordPrefixName.push({ city: c });
    } else if (fullRank >= 2) {
      if (prefixFull.length < cap) prefixFull.push({ city: c });
    } else if (fullRank === 1) {
      if (wordPrefixName.length < cap) wordPrefixName.push({ city: c });
    } else if (aliasBestRank === 1) {
      if (wordPrefixAlias.length < cap) {
        wordPrefixAlias.push({ city: c, matchedAlias: aliasBestLabel });
      }
    }
  }

  // Never allow consecutive spaces
  if (cleaned.endsWith(' ')) {
    validNextChars.delete(' ');
  }

  const matches = [
    ...exactName,
    ...exactAlias,
    ...prefixName,
    ...prefixAlias,
    ...wordPrefixName,
    ...prefixFull,
    ...wordPrefixAlias,
  ].slice(0, limit);

  return { matches, totalMatches, validNextChars };
}
