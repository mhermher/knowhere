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
