// Demo traffic from the browser: the same virtual fleet as tools/fleet.mjs, for when no terminal
// is at hand (for example while recording the demo). Each vehicle drives the real Yamuna
// Expressway geometry and talks to the backend exactly like a phone does. One bus brakes hard
// near the chosen km; the others get warned and slow down. Sends are spread across each second
// so a new AWS account's small Lambda concurrency limit is never hit all at once.
import { getConfig, loadCorridor } from './config.js';
import { VirtualVehicle } from '../shared/virtual-vehicle.js';
import { StopDetector } from '../shared/detector.js';
import { mulberry32 } from '../shared/sim-core.js';

const $ = (id) => document.getElementById(id);
const out = $('log');
const log = (s = '') => {
  out.textContent += `${s}\n`;
  out.scrollTop = out.scrollHeight;
};
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

let run = null;

function connect(v, wsUrl) {
  return new Promise((resolve) => {
    const url = `${wsUrl}${wsUrl.includes('?') ? '&' : '?'}role=sim&lang=en&vid=${encodeURIComponent(v.name)}&label=${encodeURIComponent(v.name)}`;
    const ws = new WebSocket(url);
    v.ws = ws;
    // A cold backend can take a few seconds to accept the first connection.
    const timeout = setTimeout(() => {
      try {
        ws.close();
      } catch {
        /* ignore */
      }
      resolve();
    }, 12000);
    ws.onopen = () => {
      clearTimeout(timeout);
      v.open = true;
      ws.send(JSON.stringify({ action: 'hello', role: 'sim', lang: 'en', vid: v.name, label: v.name }));
      resolve();
    };
    ws.onerror = () => {
      clearTimeout(timeout);
      resolve();
    };
    ws.onclose = () => (v.open = false);
    ws.onmessage = (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (msg.type === 'hazards') {
        v.vv.setHazards(msg.hazards);
        const ahead = msg.hazards.filter((h) => h.tail > v.vv.c);
        if (!v.firstAlert && ahead.length) {
          const d = Math.min(...ahead.map((h) => h.tail - v.vv.c));
          v.firstAlert = { at: Date.now(), dist: Math.round(d), km: v.vv.km };
          const lat = run?.reportSentAt ? `  (+${Date.now() - run.reportSentAt} ms)` : '';
          log(`  ⚠ ${v.name.padEnd(14)} warned at ${v.vv.km.toFixed(2)} km: stopped traffic ${Math.round(d)} m ahead${lat}`);
        }
      } else if (msg.type === 'report-ack') {
        log(`  ✓ server: hazard ${msg.ok ? 'created' : 'ignored'}${msg.reason ? ` (${msg.reason})` : ''}, ${msg.warned ?? 0} vehicles warned`);
      }
    };
  });
}

function summary(r) {
  log('\nVehicle         start km  warned at   distance  latency  final km/h  outcome');
  const lat = [];
  for (const v of r.fleet) {
    const fa = v.firstAlert;
    const latency = fa && r.reportSentAt && fa.at - r.reportSentAt < 5000 ? fa.at - r.reportSentAt : null;
    if (latency !== null) lat.push(latency);
    const outcome = v.stopper ? 'stopped (hazard)' : v.vv.wouldHaveCrashed ? 'could not stop in time' : v.vv.queued ? 'stopped safely behind queue' : 'still approaching';
    log(
      `${v.name.padEnd(15)} ${v.startKm.toFixed(1).padStart(8)}  ${fa ? `${fa.km.toFixed(1)} km` : '-'.padEnd(8)}  ${fa ? `${fa.dist} m`.padStart(8) : '       -'}  ${latency !== null ? `${latency} ms`.padStart(7) : '      -'}  ${(v.vv.v * 3.6).toFixed(0).padStart(10)}  ${outcome}`
    );
  }
  if (lat.length) {
    lat.sort((a, b) => a - b);
    log(`\nMedian alert latency (report -> phone) for vehicles already in range: ${lat[Math.floor(lat.length / 2)]} ms (n=${lat.length})`);
  }
}

function stop() {
  if (!run) return;
  const r = run;
  run = null;
  r.stopped = true;
  clearTimeout(r.endTimer);
  for (const v of r.fleet) {
    clearTimeout(v.startTimer);
    clearInterval(v.timer);
  }
  summary(r);
  for (const v of r.fleet) v.ws && v.ws.close();
  $('start').disabled = false;
  $('stop').disabled = true;
}

async function start() {
  if (run) return;
  const cfg = getConfig();
  if (!cfg.wsUrl) {
    log('No backend configured: deploy first, or open this page once with ?ws=...&api=...');
    return;
  }
  out.textContent = '';
  const N = clamp(Number($('n').value) || 20, 2, 40);
  const STOP_KM = Number($('km').value) || 127;
  const DIR = $('dir').value;
  const STOP_AFTER = Number($('after').value) || 20;
  const DURATION = Number($('dur').value) || 240;
  const VIS = Number($('vis').value) || 50;
  const COMPLIANT = 0.85;
  const SPREAD_KM = 12;
  const rng = mulberry32(Number($('seed').value) || 7);

  $('start').disabled = true;
  $('stop').disabled = false;
  const corridor = await loadCorridor();
  const segKey = `YEX#${DIR}`;
  const stopC = corridor.chainageAtKm(segKey, STOP_KM);

  const makeVehicle = (name, startC, speedKmh, compliant, stopper = false) => {
    const vv = new VirtualVehicle({ corridor, segKey, startChainage: startC, speedKmh, compliant, visibilityM: VIS, rng });
    if (stopper) vv.scheduleHardStop(stopC);
    return { name, vv, stopper, startKm: corridor.kmAt(segKey, startC), firstAlert: null, ws: null, open: false, det: stopper ? new StopDetector() : null };
  };
  const stopperSpeed = 75;
  const fleet = [makeVehicle('BUS-1 (stops)', stopC - (stopperSpeed / 3.6) * STOP_AFTER, stopperSpeed, true, true)];
  for (let i = 0; i < N - 1; i++) {
    const back = 900 + (i / Math.max(1, N - 2)) * (SPREAD_KM * 1000 - 900) + rng() * 150;
    fleet.push(makeVehicle(`CAR-${String(i + 2).padStart(2, '0')}`, stopC - back, 62 + rng() * 28, rng() < COMPLIANT));
  }

  const r = { fleet, reportSentAt: null, stopped: false, endTimer: null };
  run = r;
  log(`Fleet of ${N} on ${corridor.labelOf(segKey)}, hard stop near ${STOP_KM} km after ~${STOP_AFTER} s`);
  log(`Backend: ${cfg.wsUrl}`);
  for (const v of fleet) {
    for (let attempt = 0; attempt < 3 && !v.open; attempt++) {
      if (r.stopped) return;
      if (attempt) await new Promise((res) => setTimeout(res, 800));
      await connect(v, cfg.wsUrl);
    }
  }
  log(`${fleet.filter((v) => v.open).length}/${N} connected${fleet[0].open ? '' : ' (the bus could not connect, so nothing will stop: press Stop and try again)'}\n`);

  const step = (v) => {
    if (!v.open) return;
    const now = performance.now();
    const dt = (now - v.last) / 1000;
    v.last = now;
    const fix = v.vv.tick(dt);
    v.ws.send(JSON.stringify({ action: 'pos', ...fix }));
    if (v.det) {
      for (const ev of v.det.push(fix)) {
        if (ev.type === 'HARD_STOP' || ev.type === 'STOPPED') {
          r.reportSentAt = Date.now();
          log(`\n  ■ ${v.name} ${ev.type} at ${v.vv.km.toFixed(2)} km (from ${Math.round(ev.vBefore * 3.6 || 0)} km/h)`);
          v.ws.send(JSON.stringify({ action: 'report', ...ev, segKey }));
        }
      }
    }
  };
  fleet.forEach((v, i) => {
    v.startTimer = setTimeout(() => {
      v.last = performance.now();
      v.timer = setInterval(() => step(v), 1000);
    }, (i * 1000) / fleet.length);
  });
  r.endTimer = setTimeout(() => run === r && stop(), DURATION * 1000);
}

$('start').addEventListener('click', () => start().catch((e) => log(`Error: ${e.message}`)));
$('stop').addEventListener('click', stop);
const cfg = getConfig();
$('backend').textContent = cfg.wsUrl ? `Backend: ${cfg.wsUrl}` : 'No backend configured yet.';
