// Virtual fleet: N vehicles drive the real Yamuna Expressway geometry and talk to the
// backend exactly like phones do. One of them (a bus) brakes hard near 127 km; the rest
// get warned and slow down. Prints who was warned, how far ahead, and how fast.
//
//   node tools/fleet.mjs                                   (local server, defaults)
//   node tools/fleet.mjs --ws wss://...amazonaws.com/prod --api https://...amazonaws.com --key <demo key> --fog 50
//
// Options: --vehicles 24  --stop-km 127  --dir S|N  --stop-after 20  --duration 240
//          --compliant 0.85  --fog <visibility m, sets the manual fog override first>
//          --spread-km 12  --seed 7

import { readFileSync } from 'node:fs';
import { createCorridor } from '../web/shared/corridor.js';
import { VirtualVehicle } from '../web/shared/virtual-vehicle.js';
import { StopDetector } from '../web/shared/detector.js';
import { mulberry32 } from '../web/shared/sim-core.js';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, arr) => {
    if (a.startsWith('--')) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : 'true']);
    return acc;
  }, [])
);
const WS = args.ws || 'ws://localhost:8080/ws';
const API = args.api || (WS.startsWith('ws://localhost') ? 'http://localhost:8080/api' : null);
const KEY = args.key || process.env.DEMO_KEY || '';
const N = Number(args.vehicles || 24);
const STOP_KM = Number(args['stop-km'] || 127);
const DIR = (args.dir || 'S').toUpperCase();
const STOP_AFTER = Number(args['stop-after'] || 20);
const DURATION = Number(args.duration || 240);
const COMPLIANT = Number(args.compliant ?? 0.85);
const SPREAD_KM = Number(args['spread-km'] || 12);
const FOG = args.fog ? Number(args.fog) : null;
const rng = mulberry32(Number(args.seed || 7));

const corridor = createCorridor(JSON.parse(readFileSync(new URL('../web/data/corridor-yex.json', import.meta.url), 'utf8')));
const segKey = `YEX#${DIR}`;
const stopC = corridor.chainageAtKm(segKey, STOP_KM);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function setFog() {
  if (FOG === null) return;
  if (!API) return console.log('(no --api given, cannot set fog)');
  const r = await fetch(`${API}/fog/override`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-demo-key': KEY },
    body: JSON.stringify({ visibility: FOG, minutes: 60 }),
  });
  console.log(`fog override ${FOG} m -> HTTP ${r.status}`);
}

function makeVehicle(name, startC, speedKmh, compliant, stopper = false) {
  const vv = new VirtualVehicle({ corridor, segKey, startChainage: startC, speedKmh, compliant, visibilityM: FOG ?? 60, rng });
  const v = { name, vv, stopper, startKm: corridor.kmAt(segKey, startC), firstAlert: null, ws: null, open: false, det: stopper ? new StopDetector() : null };
  if (stopper) vv.scheduleHardStop(stopC);
  return v;
}

const stopperSpeed = 75;
const fleet = [makeVehicle('BUS-1 (stops)', stopC - (stopperSpeed / 3.6) * STOP_AFTER, stopperSpeed, true, true)];
for (let i = 0; i < N - 1; i++) {
  const back = 900 + (i / Math.max(1, N - 2)) * (SPREAD_KM * 1000 - 900) + rng() * 150;
  fleet.push(makeVehicle(`CAR-${String(i + 2).padStart(2, '0')}`, stopC - back, 62 + rng() * 28, rng() < COMPLIANT));
}

let reportSentAt = null;

function connect(v) {
  return new Promise((resolve) => {
    const url = `${WS}${WS.includes('?') ? '&' : '?'}role=sim&lang=en&vid=${encodeURIComponent(v.name)}&label=${encodeURIComponent(v.name)}`;
    const ws = new WebSocket(url);
    v.ws = ws;
    ws.onopen = () => {
      v.open = true;
      ws.send(JSON.stringify({ action: 'hello', role: 'sim', lang: 'en', vid: v.name, label: v.name }));
      resolve();
    };
    ws.onerror = () => resolve();
    ws.onclose = () => (v.open = false);
    ws.onmessage = (ev) => {
      let msg;
      try {
        msg = JSON.parse(typeof ev.data === 'string' ? ev.data : ev.data.toString());
      } catch {
        return;
      }
      if (msg.type === 'hazards') {
        v.vv.setHazards(msg.hazards);
        const ahead = msg.hazards.filter((h) => h.tail > v.vv.c);
        if (!v.firstAlert && ahead.length) {
          const d = Math.min(...ahead.map((h) => h.tail - v.vv.c));
          v.firstAlert = { at: Date.now(), dist: Math.round(d), km: v.vv.km };
          console.log(`  ⚠ ${v.name.padEnd(14)} warned at ${v.vv.km.toFixed(2)} km: stopped traffic ${Math.round(d)} m ahead` + (reportSentAt ? `  (+${Date.now() - reportSentAt} ms)` : ''));
        }
      } else if (msg.type === 'report-ack') {
        console.log(`  ✓ server: hazard ${msg.ok ? 'created' : 'ignored'}${msg.reason ? ` (${msg.reason})` : ''}, ${msg.warned ?? 0} vehicles warned`);
      }
    };
  });
}

async function main() {
  console.log(`Fleet of ${N} on ${corridor.labelOf(segKey)}, hard stop near ${STOP_KM} km after ~${STOP_AFTER}s -> ${WS}`);
  await setFog();
  for (const v of fleet) await connect(v);
  console.log(`${fleet.filter((v) => v.open).length}/${N} connected`);

  const t0 = Date.now();
  let last = t0;
  const timer = setInterval(() => {
    const now = Date.now();
    const dt = (now - last) / 1000;
    last = now;
    for (const v of fleet) {
      if (!v.open) continue;
      const fix = v.vv.tick(dt);
      v.ws.send(JSON.stringify({ action: 'pos', ...fix }));
      if (v.det) {
        for (const ev of v.det.push(fix)) {
          if (ev.type === 'HARD_STOP' || ev.type === 'STOPPED') {
            reportSentAt = Date.now();
            console.log(`\n  ■ ${v.name} ${ev.type} at ${v.vv.km.toFixed(2)} km (from ${Math.round(ev.vBefore * 3.6 || 0)} km/h)`);
            v.ws.send(JSON.stringify({ action: 'report', ...ev, segKey }));
          }
        }
      }
    }
  }, 1000);

  while ((Date.now() - t0) / 1000 < DURATION) await sleep(500);
  clearInterval(timer);

  console.log('\nVehicle         start km  warned at   distance  latency   final km/h  outcome');
  const lat = [];
  for (const v of fleet) {
    const fa = v.firstAlert;
    const latency = fa && reportSentAt && fa.at - reportSentAt < 5000 ? fa.at - reportSentAt : null;
    if (latency !== null) lat.push(latency);
    const outcome = v.stopper ? 'stopped (hazard)' : v.vv.wouldHaveCrashed ? 'could not stop in time' : v.vv.queued ? 'stopped safely behind queue' : 'still approaching';
    console.log(
      `${v.name.padEnd(15)} ${v.startKm.toFixed(1).padStart(8)}  ${fa ? `${fa.km.toFixed(1)} km` : '-'.padEnd(8)}  ${fa ? `${fa.dist} m`.padStart(8) : '       -'}  ${latency !== null ? `${latency} ms`.padStart(7) : '      -'}  ${(v.vv.v * 3.6).toFixed(0).padStart(10)}  ${outcome}`
    );
  }
  if (lat.length) {
    lat.sort((a, b) => a - b);
    console.log(`\nMedian alert latency (report -> phone) for vehicles already in range: ${lat[Math.floor(lat.length / 2)]} ms (n=${lat.length})`);
  }
  for (const v of fleet) v.ws && v.ws.close();
  setTimeout(() => process.exit(0), 300);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
