// Control-room dashboard: polls /state once a second and draws vehicles, hazards, the
// 2 km warning zones and fog on a MapLibre map (Amazon Location Service style if a key is
// configured, OpenStreetMap tiles otherwise).
import { getConfig, saveDemoKey, loadCorridor } from './config.js';

const $ = (id) => document.getElementById(id);
const cfg = getConfig();
const EMPTY = { type: 'FeatureCollection', features: [] };
let corridor;
let map;
let state = null;
let usingAws = false;
const htmlMarkers = new Map();
let alertRange = 2000;

function osmStyle() {
  return {
    version: 8,
    sources: {
      osm: {
        type: 'raster',
        tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
        tileSize: 256,
        attribution: '© OpenStreetMap contributors',
        maxzoom: 19,
      },
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': '#0b1016' } },
      { id: 'osm', type: 'raster', source: 'osm', paint: { 'raster-saturation': -0.85, 'raster-brightness-max': 0.55, 'raster-contrast': 0.1 } },
    ],
  };
}

function awsStyle(withPoliticalView = true) {
  const pv = withPoliticalView ? '&political-view=IND' : '';
  return `https://maps.geo.${cfg.region}.amazonaws.com/v2/styles/Monochrome/descriptor?key=${encodeURIComponent(cfg.locationApiKey)}&color-scheme=Dark${pv}`;
}

function line(coords, props = {}) {
  return { type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: coords } };
}
function point(lon, lat, props = {}) {
  return { type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: [lon, lat] } };
}

function addLayers() {
  const src = (id, data) => {
    if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data });
  };
  const lyr = (def) => {
    if (!map.getLayer(def.id)) map.addLayer(def);
  };
  src('corridor', { type: 'FeatureCollection', features: corridor.segKeys.map((k) => line(corridor.dirs[k].coords, { segKey: k })) });
  src('fog', EMPTY);
  src('zones', EMPTY);
  src('vehicles', EMPTY);
  src('hazards', EMPTY);
  lyr({ id: 'fog-line', type: 'line', source: 'fog', layout: { 'line-cap': 'round' }, paint: { 'line-color': '#e2e8f0', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 10, 13, 40], 'line-opacity': ['get', 'opacity'], 'line-blur': 8 } });
  lyr({ id: 'corridor-line', type: 'line', source: 'corridor', paint: { 'line-color': '#60a5fa', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1.5, 13, 4], 'line-opacity': 0.6 } });
  lyr({ id: 'zone-line', type: 'line', source: 'zones', layout: { 'line-cap': 'round' }, paint: { 'line-color': '#f59e0b', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 4, 13, 12], 'line-opacity': 0.85 } });
  lyr({
    id: 'veh-circle',
    type: 'circle',
    source: 'vehicles',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, ['case', ['==', ['get', 'role'], 'driver'], 5, 3], 14, ['case', ['==', ['get', 'role'], 'driver'], 10, 7]],
      'circle-color': ['case', ['==', ['get', 'role'], 'driver'], '#ffffff', ['get', 'stopped'], '#ef4444', ['get', 'warned'], '#f59e0b', '#22c55e'],
      'circle-stroke-color': ['case', ['==', ['get', 'role'], 'driver'], '#3b82f6', '#0b1016'],
      'circle-stroke-width': ['case', ['==', ['get', 'role'], 'driver'], 3, 1],
    },
  });
  lyr({
    id: 'hz-circle',
    type: 'circle',
    source: 'hazards',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 6, 14, 13],
      'circle-color': ['case', ['==', ['get', 'status'], 'ACTIVE'], '#dc2626', '#64748b'],
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 2,
    },
  });
  if (state) render();
}

function fitKm(segKey, kmFrom, kmTo) {
  const coords = corridor.slice(segKey, corridor.chainageAtKm(segKey, kmFrom), corridor.chainageAtKm(segKey, kmTo));
  const b = new maplibregl.LngLatBounds();
  coords.forEach((c) => b.extend(c));
  map.fitBounds(b, { padding: 60, duration: 900 });
}

function initMap() {
  usingAws = !!cfg.locationApiKey;
  let attempt = usingAws ? 0 : 2;
  map = new maplibregl.Map({
    container: 'map',
    style: usingAws ? awsStyle(true) : osmStyle(),
    center: [77.8, 27.42],
    zoom: 10,
    attributionControl: { compact: true },
  });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-left');
  map.on('style.load', addLayers);
  map.on('error', (e) => {
    const msg = (e && e.error && e.error.message) || '';
    if (!map.isStyleLoaded() && attempt < 2 && /style|401|403|Failed to fetch|descriptor/i.test(msg)) {
      attempt += 1;
      usingAws = attempt === 1;
      map.setStyle(attempt === 1 ? awsStyle(false) : osmStyle());
    }
  });
  map.on('click', 'veh-circle', (e) => {
    const p = e.features[0].properties;
    new maplibregl.Popup({ closeButton: false })
      .setLngLat(e.lngLat)
      .setHTML(`<b>${p.label || p.id}</b><br>${p.speedKmh} km/h · at ${p.km} km<br>${p.stopped ? 'stopped' : p.warned ? 'warned' : 'moving'}`)
      .addTo(map);
  });
  map.on('mouseenter', 'veh-circle', () => (map.getCanvas().style.cursor = 'pointer'));
  map.on('mouseleave', 'veh-circle', () => (map.getCanvas().style.cursor = ''));
  $('attrib').textContent = `${usingAws ? 'Map: Amazon Location Service. ' : 'Map tiles: OpenStreetMap. '}${corridor.attribution}.`;
}

async function poll() {
  if (!cfg.apiBase) return;
  try {
    const r = await fetch(`${cfg.apiBase}/state`, { cache: 'no-store' });
    if (!r.ok) throw new Error(r.status);
    state = await r.json();
    setNet(true);
    render();
  } catch {
    setNet(false);
  }
}

function setNet(ok) {
  $('netDot').className = `dot ${ok ? 'on' : 'off'}`;
  $('netText').textContent = ok ? 'live' : 'no connection';
}

function fogOpacity(v) {
  if (v < 100) return 0.6;
  if (v < 300) return 0.45;
  if (v < 1000) return 0.28;
  return 0;
}

function render() {
  if (!state || !map || !map.getSource('vehicles')) return;
  alertRange = (state.config && state.config.alertRangeM) || 2000;

  const vehicles = state.vehicles.filter((v) => v.segKey && v.segKey !== 'OFF' && v.segKey !== 'NONE');
  map.getSource('vehicles').setData({
    type: 'FeatureCollection',
    features: vehicles.map((v) =>
      point(v.lon, v.lat, { id: v.id, label: v.label, role: v.role, stopped: v.stopped, warned: v.warned, speedKmh: Math.round((v.speed || 0) * 3.6), km: v.km })
    ),
  });

  const active = state.hazards.filter((h) => h.status === 'ACTIVE');
  map.getSource('hazards').setData({ type: 'FeatureCollection', features: state.hazards.map((h) => point(h.lon, h.lat, { status: h.status, km: h.km })) });
  map.getSource('zones').setData({
    type: 'FeatureCollection',
    features: active.map((h) => line(corridor.slice(h.segKey, h.tail - alertRange, h.tail), { id: h.id })),
  });

  const fogFeatures = [];
  const f = state.fog || {};
  if (f.override) {
    const op = fogOpacity(f.override.visibility);
    if (op) for (const k of corridor.segKeys) fogFeatures.push(line(corridor.dirs[k].coords, { opacity: op }));
  } else {
    const k = corridor.segKeys[0];
    for (const b of [...(f.buckets || []), ...(f.crowd || [])]) {
      const op = fogOpacity(b.visibility);
      if (op) fogFeatures.push(line(corridor.slice(k, corridor.chainageAtKm(k, b.kmFrom), corridor.chainageAtKm(k, b.kmTo)), { opacity: op }));
    }
  }
  map.getSource('fog').setData({ type: 'FeatureCollection', features: fogFeatures });

  // HTML labels: hazards and real phones
  const keep = new Set();
  for (const h of active) {
    const key = `hz:${h.id}`;
    keep.add(key);
    const text = `${h.type === 'HARD_STOP' ? 'Sudden stop' : 'Stopped traffic'} at ${h.km} km · ${h.reporters} vehicle${h.reporters === 1 ? '' : 's'}`;
    upsertMarker(key, [h.lon, h.lat], 'hz-marker', text, [0, -22]);
  }
  for (const v of vehicles.filter((x) => x.role === 'driver')) {
    const key = `ph:${v.id}`;
    keep.add(key);
    upsertMarker(key, [v.lon, v.lat], `phone-marker${v.warned ? ' warned' : ''}`, `📱 ${v.label || 'Phone'} · ${Math.round((v.speed || 0) * 3.6)} km/h`, [0, 20]);
  }
  for (const [key, m] of htmlMarkers) {
    if (!keep.has(key)) {
      m.remove();
      htmlMarkers.delete(key);
    }
  }

  $('kVehicles').textContent = vehicles.length;
  $('kHazards').textContent = active.length;
  $('kWarned').textContent = vehicles.filter((v) => v.warned && !v.stopped).length;
  const lastAlert = (state.events || []).find((e) => e.kind === 'alert' && Number.isFinite(e.ms));
  $('kLatency').textContent = lastAlert ? `${lastAlert.ms} ms` : '—';

  if (f.override) $('fogLine').innerHTML = `<b>${f.override.visibility} m</b> visibility · set manually`;
  else if (f.minVisibility !== undefined && f.minVisibility < 10000) {
    const worst = [...(f.buckets || []), ...(f.crowd || [])].sort((a, b) => a.visibility - b.visibility)[0];
    $('fogLine').innerHTML = `<b>${f.minVisibility} m</b> lowest visibility${worst ? ` · ${worst.kmFrom}–${worst.kmTo} km` : ''} · forecast${(f.crowd || []).length ? ' + crowd' : ''}`;
  } else $('fogLine').innerHTML = (f.buckets || []).length ? '<b>Clear</b> · forecast' : '<b>No data yet</b> · press “Pull forecast now”';

  const evs = state.events || [];
  $('events').innerHTML = evs.length
    ? evs
        .map((e) => `<li class="${e.kind}"><time>${new Date(e.t).toLocaleTimeString('en-IN', { hour12: false })}</time><span>${escapeHtml(e.text || '')}</span></li>`)
        .join('')
    : '<li><time></time><span class="muted">No events yet. Run the fleet: npm run fleet</span></li>';
}

function upsertMarker(key, lngLat, cls, text, offset) {
  let m = htmlMarkers.get(key);
  if (!m) {
    const el = document.createElement('div');
    el.appendChild(document.createElement('div'));
    m = new maplibregl.Marker({ element: el, offset }).setLngLat(lngLat).addTo(map);
    htmlMarkers.set(key, m);
  }
  const inner = m.getElement().firstChild;
  inner.className = cls;
  inner.textContent = text;
  m.setLngLat(lngLat);
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

async function post(path, body = {}) {
  if (!cfg.apiBase) return;
  const r = await fetch(`${cfg.apiBase}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-demo-key': $('demoKey').value.trim() },
    body: JSON.stringify(body),
  });
  if (r.status === 403) alert('The demo key is wrong or missing (Demo controls box).');
  else if (!r.ok) alert(`Request failed: ${r.status}`);
  poll();
}

function wire() {
  document.querySelectorAll('[data-fog]').forEach((b) => b.addEventListener('click', () => post('/fog/override', { visibility: Number(b.dataset.fog), minutes: 120 })));
  $('fogClear').addEventListener('click', () => post('/fog/clear'));
  $('fogPull').addEventListener('click', () => post('/fog/refresh'));
  $('reset').addEventListener('click', () => confirm('Clear all hazards and the event log?') && post('/reset'));
  $('focusMathura').addEventListener('click', () => fitKm('YEX#S', 115, 130));
  $('focusAll').addEventListener('click', () => fitKm('YEX#S', 0, 165));
  $('focusHazard').addEventListener('click', () => {
    const h = state && state.hazards.find((x) => x.status === 'ACTIVE');
    if (h) map.flyTo({ center: [h.lon, h.lat], zoom: 13.5, duration: 900 });
    else fitKm('YEX#S', 115, 130);
  });
  $('demoKey').value = cfg.demoKey;
  $('saveKey').addEventListener('click', () => saveDemoKey($('demoKey').value.trim()));
  setInterval(() => ($('clock').textContent = new Date().toLocaleTimeString('en-IN', { hour12: false })), 1000);
}

async function boot() {
  wire();
  corridor = await loadCorridor();
  if (!cfg.apiBase) {
    const b = $('cfgBanner');
    b.classList.remove('hidden');
    b.innerHTML = 'No backend configured. Run <code>npm run local</code> and open this page from it, or set <code>apiBase</code> in <code>js/config.js</code> (or open with <code>?api=https://…</code>).';
  }
  initMap();
  map.once('load', () => fitKm('YEX#S', 115, 130));
  poll();
  setInterval(poll, 1000);
}

boot();
