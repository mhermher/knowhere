import { feature, mesh } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import type { GeoPermissibleObjects } from 'd3-geo';
import landAtlas from 'world-atlas/land-110m.json';
import countriesAtlas from 'world-atlas/countries-110m.json';
import lakesFeatureCollection from '../assets/lakes.json';

let cachedLandGeo: GeoPermissibleObjects | null = null;
let cachedBordersGeo: GeoPermissibleObjects | null = null;
let cachedLakesGeo: GeoPermissibleObjects | null = null;

/**
 * Returns the world land GeoJSON object from `world-atlas/land-110m.json` in
 * d3-geo's native spherical winding convention so `geoOrthographic().clipAngle(90)`
 * and `geoAzimuthalEquidistant()` clip horizon-crossing continents cleanly with
 * zero inverted fill triangles.
 */
export function getLandGeo(): GeoPermissibleObjects {
  if (cachedLandGeo) return cachedLandGeo;
  const topo = landAtlas as unknown as Topology<{ land: GeometryCollection }>;
  cachedLandGeo = feature(topo, topo.objects.land) as unknown as GeoPermissibleObjects;
  return cachedLandGeo;
}

/**
 * Returns interior country boundary MultiLineString from `world-atlas/countries-110m.json`
 * for crisp geographic orientation in Circle mode, Great Circle mode, and post-game reveals.
 */
export function getCountryBordersGeo(): GeoPermissibleObjects {
  if (cachedBordersGeo) return cachedBordersGeo;
  const topo = countriesAtlas as unknown as Topology<{ countries: GeometryCollection }>;
  cachedBordersGeo = mesh(
    topo,
    topo.objects.countries,
    (a, b) => a !== b
  ) as unknown as GeoPermissibleObjects;
  return cachedBordersGeo;
}

/**
 * Returns 86 major world lakes (North American Great Lakes+, African Great Lakes,
 * Lake Baikal, Aral Sea, Balkhash, Titicaca, Ladoga, Onega, Issyk-Kul, Chad, etc.)
 * from Natural Earth 1:50m in d3-geo's spherical winding convention.
 */
export function getLakesGeo(): GeoPermissibleObjects {
  if (cachedLakesGeo) return cachedLakesGeo;
  cachedLakesGeo = lakesFeatureCollection as unknown as GeoPermissibleObjects;
  return cachedLakesGeo;
}
