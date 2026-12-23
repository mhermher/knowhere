import type { City, LoadedGameData, RawGameDataBundle } from '../types';

const SPECIAL_LATIN_MAP: Record<string, string> = {
  ø: 'o',
  ł: 'l',
  đ: 'd',
  ß: 'ss',
  æ: 'ae',
  œ: 'oe',
  ð: 'd',
  þ: 'th',
  ı: 'i',
};

/**
 * Unicode-aware normalization: strips Latin combining diacritics & transliterates
 * special Latin letters (ø, ł, đ, ß, æ, œ) while preserving non-Latin scripts
 * (Chinese, Japanese, Korean, Cyrillic, Arabic, Devanagari, etc.).
 */
export function normalizeQuery(input: string): string {
  return input
    .normalize('NFD')
    .replace(/\p{Mn}+/gu, '')
    .toLowerCase()
    .replace(/[øłđßæœðþı]/g, (ch) => SPECIAL_LATIN_MAP[ch] ?? ch)
    .replace(/['’ʻ`]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * ASCII letters-and-space normalization for the mobile custom keyboard:
 * strips diacritics, apostrophes, and punctuation, leaving strictly [a-z ] tokens.
 */
export function normalizeAlphaSpace(input: string): string {
  return input
    .normalize('NFD')
    .replace(/\p{Mn}+/gu, '')
    .toLowerCase()
    .replace(/[øłđßæœðþı]/g, (ch) => SPECIAL_LATIN_MAP[ch] ?? ch)
    .replace(/['’ʻ`]/g, '')
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatCityDisplay(name: string, qualifier: string, country: string): string {
  const parts = [name];
  if (qualifier) parts.push(qualifier);
  if (country && country !== name) parts.push(country);
  return parts.join(', ');
}

function buildWikiUrl(name: string, wikiSlug?: string): string {
  const slug = wikiSlug && wikiSlug.length > 0 ? wikiSlug : name.replace(/ /g, '_');
  return `https://en.wikipedia.org/wiki/${encodeURIComponent(slug)}`;
}

let cachedPromise: Promise<LoadedGameData> | null = null;

export function loadGameData(): Promise<LoadedGameData> {
  if (cachedPromise) return cachedPromise;

  cachedPromise = fetch(`${import.meta.env.BASE_URL}data/game_data.json`)
    .then(async (res) => {
      if (!res.ok) {
        throw new Error(`Failed to load city dataset (HTTP ${res.status})`);
      }
      const raw = (await res.json()) as RawGameDataBundle;
      const countries = raw.countries;
      const cities: City[] = new Array(raw.cities.length);
      const targets: City[] = [];
      const byId = new Map<string, City>();

      for (let i = 0; i < raw.cities.length; i++) {
        const [
          id,
          name,
          countryIdx,
          qualifier,
          lat,
          lon,
          targetRank,
          wikiSlug,
          rawAliases,
          rawRating,
        ] = raw.cities[i];
        const country = countries[countryIdx] ?? '';
        const displayLabel = formatCityDisplay(name, qualifier, country);
        const aliases = Array.isArray(rawAliases) ? rawAliases : [];
        const searchAliases = aliases.map(normalizeQuery);
        const alphaName = normalizeAlphaSpace(name);
        const alphaFull = normalizeAlphaSpace(`${name} ${qualifier}`);
        const alphaAliases = aliases.map(normalizeAlphaSpace);
        const rating =
          typeof rawRating === 'number' && Number.isFinite(rawRating)
            ? Math.max(0, Math.min(1, rawRating))
            : targetRank > 0
              ? Math.max(0.25, 1 - targetRank / 3500)
              : 0.1;
        const city: City = {
          id,
          name,
          country,
          qualifier,
          lat,
          lon,
          targetRank,
          rating,
          wikiUrl: buildWikiUrl(name, wikiSlug),
          aliases,
          searchName: normalizeQuery(name),
          // Intentionally excludes country name so players cannot browse/peek cities by country
          searchFull: normalizeQuery(`${name} ${qualifier}`),
          searchAliases,
          alphaName,
          alphaFull,
          alphaAliases,
          displayLabel,
        };
        cities[i] = city;
        byId.set(id, city);
        if (targetRank > 0) {
          targets.push(city);
        }
      }

      targets.sort((a, b) => a.targetRank - b.targetRank);
      return { meta: raw.meta, cities, targets, byId };
    })
    .catch((err) => {
      cachedPromise = null;
      throw err;
    });

  return cachedPromise;
}
