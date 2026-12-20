// Small geodesy helpers shared by the phone app, the dashboard, Lambda and the tools.
// An equirectangular projection around the corridor's mean latitude is accurate to well
// under 1% across the 165 km Yamuna Expressway, and distances that matter for alerts
// (a few km) come out within a few metres.

export const EARTH_R = 6371008.8;
export const toRad = (d) => (d * Math.PI) / 180;
export const toDeg = (r) => (r * 180) / Math.PI;

export function haversine(lat1, lon1, lat2, lon2) {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(a)));
}

// Initial bearing from point 1 to point 2, degrees clockwise from north (0..360).
export function bearing(lat1, lon1, lat2, lon2) {
  const p1 = toRad(lat1);
  const p2 = toRad(lat2);
  const dl = toRad(lon2 - lon1);
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

// Smallest absolute difference between two bearings, 0..180.
export function angleDiff(a, b) {
  return Math.abs((((a - b) % 360) + 540) % 360 - 180);
}

export function makeProjection(lat0) {
  const k = Math.cos(toRad(lat0));
  return {
    // returns [x, y] in metres
    fwd: (lat, lon) => [EARTH_R * toRad(lon) * k, EARTH_R * toRad(lat)],
    // returns [lat, lon]
    inv: (x, y) => [toDeg(y / EARTH_R), toDeg(x / (EARTH_R * k))],
  };
}

// Google encoded-polyline decoder. Returns [[lat, lon], ...].
export function decodePolyline(str, precision = 5) {
  const factor = 10 ** precision;
  const out = [];
  let index = 0;
  let lat = 0;
  let lon = 0;
  const next = () => {
    let result = 0;
    let shift = 0;
    let b;
    do {
      b = str.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < str.length) {
    lat += next();
    lon += next();
    out.push([lat / factor, lon / factor]);
  }
  return out;
}

export const kmh = (ms) => ms * 3.6;
export const ms = (kmhValue) => kmhValue / 3.6;
export const round = (v, n = 0) => {
  const f = 10 ** n;
  return Math.round(v * f) / f;
};
