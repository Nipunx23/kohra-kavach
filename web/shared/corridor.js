// A corridor is one expressway with one polyline per carriageway, each ordered in the
// direction of travel. Every position is reduced to (segKey, chainage): which carriageway,
// and how many metres along it. "Ahead of me" is then simply "larger chainage".

import { makeProjection, haversine, angleDiff, toDeg } from './geo.js';

export const ON_ROAD_M = 40; // max lateral distance from the carriageway centreline

export function createCorridor(data) {
  const allCoords = Object.values(data.dirs).flatMap((d) => d.coords);
  const lat0 = allCoords.reduce((s, c) => s + c[1], 0) / allCoords.length;
  const proj = makeProjection(lat0);

  const dirs = {};
  for (const [code, d] of Object.entries(data.dirs)) {
    const pts = d.coords.map(([lon, lat]) => proj.fwd(lat, lon));
    const cum = [0];
    const segLen = [];
    const brg = [];
    for (let i = 1; i < d.coords.length; i++) {
      const [lon1, lat1] = d.coords[i - 1];
      const [lon2, lat2] = d.coords[i];
      const L = haversine(lat1, lon1, lat2, lon2);
      segLen.push(L);
      cum.push(cum[i - 1] + L);
      const dx = pts[i][0] - pts[i - 1][0];
      const dy = pts[i][1] - pts[i - 1][1];
      brg.push((toDeg(Math.atan2(dx, dy)) + 360) % 360);
    }
    dirs[d.segKey] = {
      code,
      segKey: d.segKey,
      label: d.label,
      labelHi: d.labelHi,
      from: d.from,
      to: d.to,
      kmAtStart: d.kmAtStart,
      kmDirection: d.kmDirection,
      coords: d.coords,
      pts,
      cum,
      segLen,
      brg,
      length: cum[cum.length - 1],
    };
  }

  // Project a point (x, y in metres) onto one carriageway.
  function projectOn(dir, x, y) {
    let best = null;
    const { pts, cum, segLen } = dir;
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[i + 1];
      const dx = x2 - x1;
      const dy = y2 - y1;
      const L2 = dx * dx + dy * dy;
      let t = L2 > 0 ? ((x - x1) * dx + (y - y1) * dy) / L2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const px = x1 + t * dx;
      const py = y1 + t * dy;
      const d = Math.hypot(x - px, y - py);
      if (!best || d < best.d) best = { i, t, d, chainage: cum[i] + t * segLen[i] };
    }
    return best;
  }

  // Map-match a GPS fix. Heading disambiguates the two carriageways (they are ~20-30 m
  // apart, inside GPS error); without a heading we stick to the previous carriageway.
  function match(lat, lon, heading = null, speed = null, prevSegKey = null) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return { onRoad: false };
    const [x, y] = proj.fwd(lat, lon);
    const headingValid =
      heading !== null && heading !== undefined && Number.isFinite(heading) && (speed == null || speed > 2);
    let best = null;
    for (const dir of Object.values(dirs)) {
      const p = projectOn(dir, x, y);
      if (!p) continue;
      let cost = p.d;
      if (headingValid) {
        const diff = angleDiff(heading, dir.brg[p.i]);
        cost += diff > 100 ? 1000 : diff * 0.3;
      } else if (prevSegKey && prevSegKey === dir.segKey) {
        cost -= 15;
      }
      if (!best || cost < best.cost) {
        best = { segKey: dir.segKey, chainage: p.chainage, lateral: p.d, cost, segIndex: p.i };
      }
    }
    if (!best) return { onRoad: false };
    best.onRoad = best.lateral <= ON_ROAD_M && best.cost < 500;
    best.km = kmAt(best.segKey, best.chainage);
    return best;
  }

  function locate(segKey, chainage) {
    const dir = dirs[segKey];
    if (!dir) throw new Error(`unknown carriageway ${segKey}`);
    const c = Math.max(0, Math.min(dir.length, chainage));
    let lo = 0;
    let hi = dir.cum.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (dir.cum[mid] <= c) lo = mid;
      else hi = mid;
    }
    const L = dir.segLen[lo] || 1;
    const t = Math.min(1, Math.max(0, (c - dir.cum[lo]) / L));
    return { dir, i: lo, t };
  }

  // [lat, lon] at a chainage.
  function pointAt(segKey, chainage) {
    const { dir, i, t } = locate(segKey, chainage);
    const [x1, y1] = dir.pts[i];
    const [x2, y2] = dir.pts[Math.min(i + 1, dir.pts.length - 1)];
    return proj.inv(x1 + t * (x2 - x1), y1 + t * (y2 - y1));
  }

  function bearingAt(segKey, chainage) {
    const { dir, i } = locate(segKey, chainage);
    return dir.brg[Math.min(i, dir.brg.length - 1)];
  }

  // Expressway milestone (km from Greater Noida) for a chainage.
  function kmAt(segKey, chainage) {
    const d = dirs[segKey];
    return d.kmAtStart + (d.kmDirection * chainage) / 1000;
  }

  function chainageAtKm(segKey, km) {
    const d = dirs[segKey];
    return ((km - d.kmAtStart) * 1000) / d.kmDirection;
  }

  // Coordinates [[lon, lat], ...] between two chainages, for drawing on a map.
  function slice(segKey, fromC, toC) {
    const dir = dirs[segKey];
    const a = Math.max(0, Math.min(fromC, toC));
    const b = Math.min(dir.length, Math.max(fromC, toC));
    if (b <= a) return [];
    const out = [];
    const [lat1, lon1] = pointAt(segKey, a);
    out.push([lon1, lat1]);
    for (let i = 0; i < dir.cum.length; i++) {
      if (dir.cum[i] > a && dir.cum[i] < b) out.push(dir.coords[i]);
    }
    const [lat2, lon2] = pointAt(segKey, b);
    out.push([lon2, lat2]);
    return out;
  }

  // Toll plazas and service areas: vehicles stop there routinely, so stops inside these
  // zones are not broadcast as hazards (unless an impact was detected).
  const exclusions = [];
  for (const ex of data.exclusions || []) {
    const keys = ex.segKey ? [ex.segKey] : Object.keys(dirs);
    for (const segKey of keys) {
      const [x, y] = proj.fwd(ex.lat, ex.lon);
      const p = projectOn(dirs[segKey], x, y);
      if (!p || p.d > 150) continue;
      const pad = ex.padM || 400;
      exclusions.push({ ...ex, segKey, chainage: p.chainage, from: p.chainage - pad, to: p.chainage + pad });
    }
  }

  function exclusionAt(segKey, chainage) {
    return exclusions.find((e) => e.segKey === segKey && chainage >= e.from && chainage <= e.to) || null;
  }

  return {
    id: data.id,
    name: data.name,
    attribution: data.attribution,
    lat0,
    segKeys: Object.keys(dirs),
    dirs,
    exclusions,
    match,
    pointAt,
    bearingAt,
    kmAt,
    chainageAtKm,
    slice,
    exclusionAt,
    lengthOf: (segKey) => dirs[segKey].length,
    labelOf: (segKey, lang = 'en') => (lang === 'hi' ? dirs[segKey]?.labelHi : dirs[segKey]?.label) || segKey,
  };
}
