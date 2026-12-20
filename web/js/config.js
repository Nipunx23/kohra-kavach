// After `npm run deploy`, copy the two stack outputs here (see README → Deploy).
// You can also open any page once with ?ws=...&api=... and the browser remembers them.
export const DEPLOYED = {
  wsUrl: '', // e.g. wss://abc123.execute-api.ap-south-1.amazonaws.com/prod
  apiBase: '', // e.g. https://def456.execute-api.ap-south-1.amazonaws.com
  locationApiKey: '', // Amazon Location Service API key for the dashboard map (optional)
  region: 'ap-south-1',
};

function ls(k) {
  try {
    return localStorage.getItem(k) || '';
  } catch {
    return '';
  }
}
function lsSet(k, v) {
  try {
    if (v) localStorage.setItem(k, v);
    else localStorage.removeItem(k);
  } catch {
    /* storage unavailable: settings just won't persist */
  }
}

export function getConfig() {
  const qs = new URLSearchParams(location.search);
  for (const [q, k] of [
    ['ws', 'kk.ws'],
    ['api', 'kk.api'],
    ['mapkey', 'kk.mapkey'],
  ]) {
    if (qs.has(q)) lsSet(k, qs.get(q));
  }
  const local = /^(localhost|127\.0\.0\.1|\[::1\]|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname);
  const wsProto = location.protocol === 'https:' ? 'wss' : 'ws';
  return {
    wsUrl: ls('kk.ws') || DEPLOYED.wsUrl || (local ? `${wsProto}://${location.host}/ws` : ''),
    apiBase: ls('kk.api') || DEPLOYED.apiBase || (local ? `${location.origin}/api` : ''),
    locationApiKey: ls('kk.mapkey') || DEPLOYED.locationApiKey,
    region: DEPLOYED.region,
    demoKey: ls('kk.demokey'),
    local,
  };
}

export const saveDemoKey = (k) => lsSet('kk.demokey', k);
export const prefs = {
  get: (k, d = '') => ls(`kk.pref.${k}`) || d,
  set: (k, v) => lsSet(`kk.pref.${k}`, String(v)),
};

export function vehicleId() {
  let id = ls('kk.vid');
  if (!id) {
    id = `phone-${Math.random().toString(36).slice(2, 8)}`;
    lsSet('kk.vid', id);
  }
  return id;
}

export async function loadCorridor() {
  const { createCorridor } = await import('../shared/corridor.js');
  const res = await fetch('data/corridor-yex.json');
  return createCorridor(await res.json());
}
