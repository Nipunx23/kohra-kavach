// Builds web/data/corridor-yex.json from the OSM extract in tools/raw/yex-osm.json.
// Usage: node tools/build-corridor.mjs
// To use another expressway, export its carriageways from Overpass the same way
// (see docs/README section "Another expressway") and point this script at it.

import { readFileSync, writeFileSync } from 'node:fs';
import { decodePolyline, haversine } from '../web/shared/geo.js';

const raw = JSON.parse(readFileSync(new URL('./raw/yex-osm.json', import.meta.url), 'utf8'));

function decode(chunks) {
  const pts = decodePolyline(chunks.join(''));
  return pts.map(([lat, lon]) => [Number(lon.toFixed(5)), Number(lat.toFixed(5))]);
}
function lengthOf(coords) {
  let L = 0;
  for (let i = 1; i < coords.length; i++) {
    L += haversine(coords[i - 1][1], coords[i - 1][0], coords[i][1], coords[i][0]);
  }
  return L;
}

const S = decode(raw.S);
const N = decode(raw.N);
const lenS = lengthOf(S);
const lenN = lengthOf(N);

const corridor = {
  id: 'YEX',
  name: 'Yamuna Expressway',
  nameHi: 'यमुना एक्सप्रेसवे',
  attribution: 'Road geometry © OpenStreetMap contributors (ODbL)',
  dirs: {
    S: {
      segKey: 'YEX#S',
      label: 'Agra-bound',
      labelHi: 'आगरा की ओर',
      from: 'Greater Noida',
      to: 'Agra',
      kmAtStart: 0,
      kmDirection: 1,
      coords: S,
    },
    N: {
      segKey: 'YEX#N',
      label: 'Noida-bound',
      labelHi: 'नोएडा की ओर',
      from: 'Agra',
      to: 'Greater Noida',
      kmAtStart: Number((lenN / 1000).toFixed(3)),
      kmDirection: -1,
      coords: N,
    },
  },
  exclusions: [
    ...raw.tolls.map(([lat, lon, d, name]) => ({ segKey: `YEX#${d}`, kind: 'toll', name, lat, lon, padM: 500 })),
    ...raw.services.map(([lat, lon, d, name]) => ({ segKey: `YEX#${d}`, kind: 'services', name, lat, lon, padM: 300 })),
  ],
};

const out = new URL('../web/data/corridor-yex.json', import.meta.url);
writeFileSync(out, JSON.stringify(corridor));
console.log(`Agra-bound: ${S.length} points, ${(lenS / 1000).toFixed(2)} km`);
console.log(`Noida-bound: ${N.length} points, ${(lenN / 1000).toFixed(2)} km`);
console.log(`Wrote ${out.pathname}`);
