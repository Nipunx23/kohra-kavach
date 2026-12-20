import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createCorridor } from '../web/shared/corridor.js';
import { StopDetector } from '../web/shared/detector.js';
import { Engine } from '../web/shared/engine.js';
import { MemoryStore } from '../web/shared/store-memory.js';
import { makeScenario, FogSim } from '../web/shared/sim-core.js';
import { VirtualVehicle } from '../web/shared/virtual-vehicle.js';

const data = JSON.parse(readFileSync(new URL('../web/data/corridor-yex.json', import.meta.url), 'utf8'));
const corridor = createCorridor(data);
const S = 'YEX#S';
const N = 'YEX#N';

function setup(nowRef = { t: 1_700_000_000_000 }) {
  const store = new MemoryStore();
  const inbox = new Map();
  const push = async (id, msg) => {
    if (!inbox.has(id)) inbox.set(id, []);
    inbox.get(id).push(msg);
    return true;
  };
  const engine = new Engine({ store, push, corridor, now: () => nowRef.t });
  return { store, inbox, engine, nowRef };
}

const at = (segKey, km) => {
  const c = corridor.chainageAtKm(segKey, km);
  const [lat, lon] = corridor.pointAt(segKey, c);
  return { lat, lon, heading: corridor.bearingAt(segKey, c) };
};
const lastHazards = (inbox, id) => (inbox.get(id) || []).filter((m) => m.type === 'hazards').at(-1);

test('corridor: both carriageways ~165 km and heading picks the right one', () => {
  assert.ok(Math.abs(corridor.lengthOf(S) / 1000 - 165.2) < 1);
  assert.ok(Math.abs(corridor.lengthOf(N) / 1000 - 165.2) < 1);
  const p = at(S, 127);
  const m1 = corridor.match(p.lat, p.lon, p.heading, 20);
  assert.equal(m1.segKey, S);
  assert.ok(Math.abs(m1.km - 127) < 0.05);
  const m2 = corridor.match(p.lat, p.lon, (p.heading + 180) % 360, 20);
  assert.equal(m2.segKey, N);
  assert.equal(corridor.match(28.6, 77.2, 0, 20).onRoad, false);
  assert.ok(corridor.exclusionAt(S, corridor.chainageAtKm(S, 94.9)));
});

test('detector: hard stop, prolonged stop and clear', () => {
  const d = new StopDetector();
  const p = at(S, 120);
  let t = 0;
  const ev = [];
  for (let i = 0; i < 10; i++) ev.push(...d.push({ t: (t += 1000), lat: p.lat, lon: p.lon, speed: 22, heading: p.heading, accuracy: 5 }));
  // 22 m/s to 0 in 3 s (7.3 m/s²)
  for (const v of [15, 8, 0.5]) ev.push(...d.push({ t: (t += 1000), lat: p.lat, lon: p.lon, speed: v, heading: null, accuracy: 5 }));
  assert.equal(ev.filter((e) => e.type === 'HARD_STOP').length, 1);
  assert.ok(Math.abs(ev[0].heading - p.heading) < 1, 'keeps the heading from before the stop');
  for (let i = 0; i < 12; i++) ev.push(...d.push({ t: (t += 1000), lat: p.lat, lon: p.lon, speed: 12, heading: p.heading, accuracy: 5 }));
  assert.equal(ev.filter((e) => e.type === 'CLEAR').length, 1);

  // gentle stop: no HARD_STOP, but STOPPED after 15 s
  const g = new StopDetector();
  const ev2 = [];
  t = 0;
  for (let v = 22; v >= 0; v -= 1.5) ev2.push(...g.push({ t: (t += 1000), lat: p.lat, lon: p.lon, speed: Math.max(0, v), heading: p.heading, accuracy: 5 }));
  for (let i = 0; i < 20; i++) ev2.push(...g.push({ t: (t += 1000), lat: p.lat, lon: p.lon, speed: 0, heading: null, accuracy: 5 }));
  assert.equal(ev2.filter((e) => e.type === 'HARD_STOP').length, 0);
  assert.equal(ev2.filter((e) => e.type === 'STOPPED').length, 1);
});

test('engine: a hard stop warns vehicles behind, not ahead or on the other side', async () => {
  const { engine, inbox } = setup();
  const cars = { stopper: 127, behind: 125.6, far: 120, ahead: 128 };
  for (const [id, km] of Object.entries(cars)) {
    await engine.connect(id, { role: 'sim' });
    await engine.position(id, { ...at(S, km), speed: 20 });
  }
  await engine.connect('opposite', { role: 'sim' });
  await engine.position('opposite', { ...at(N, 126), speed: 20 });

  const res = await engine.report('stopper', { type: 'HARD_STOP', ...at(S, 127) });
  assert.ok(res.hazard, 'hazard created');
  const h = lastHazards(inbox, 'behind');
  assert.ok(h && h.hazards.length === 1, 'vehicle 1.4 km behind is warned');
  const dist = h.hazards[0].tail - corridor.chainageAtKm(S, 125.6);
  assert.ok(Math.abs(dist - 1400) < 30, `distance ${dist}`);
  assert.equal(lastHazards(inbox, 'ahead'), undefined, 'vehicle ahead is not warned');
  assert.equal(lastHazards(inbox, 'far'), undefined, 'vehicle 7 km back is not warned yet');
  assert.equal(lastHazards(inbox, 'opposite'), undefined, 'other carriageway is not warned');
  const ack = (inbox.get('stopper') || []).find((m) => m.type === 'report-ack');
  assert.equal(ack.ok, true);
  assert.equal(ack.warned, 1);

  // the far vehicle drives into range and is warned on its next position
  await engine.position('far', { ...at(S, 125.2), speed: 20 });
  assert.equal(lastHazards(inbox, 'far').hazards.length, 1);
});

test('engine: fog gating and toll plaza zones', async () => {
  const { engine, inbox, nowRef } = setup();
  await engine.connect('a', { role: 'sim' });
  await engine.connect('b', { role: 'sim' });
  await engine.position('b', { ...at(S, 109), speed: 20 });

  // clear weather: a STOPPED report is not broadcast
  let r = await engine.report('a', { type: 'STOPPED', ...at(S, 110) });
  assert.equal(r.ignored, 'clear weather');
  // fog: it is
  await engine.setFogOverride(40, 30);
  r = await engine.report('a', { type: 'STOPPED', ...at(S, 110) });
  assert.ok(r.hazard);
  assert.equal(lastHazards(inbox, 'b').fog.visibility, 40);
  // toll plaza: ignored even in fog
  r = await engine.report('a', { type: 'HARD_STOP', ...at(S, 94.9) });
  assert.match(r.ignored, /toll/);
  nowRef.t += 1000;
});

test('engine: queue grows backwards, then clears when traffic moves', async () => {
  const { engine, inbox, nowRef } = setup();
  await engine.setFogOverride(50, 30);
  for (const id of ['x', 'q1', 'q2', 'w']) await engine.connect(id, { role: 'sim' });
  await engine.position('w', { ...at(S, 125), speed: 20 });
  await engine.report('x', { type: 'HARD_STOP', ...at(S, 127) });
  const tail0 = lastHazards(inbox, 'w').hazards[0].tail;
  nowRef.t += 2000;
  await engine.position('q1', { ...at(S, 126.95), speed: 0 });
  await engine.position('q2', { ...at(S, 126.9), speed: 0 });
  const tail1 = lastHazards(inbox, 'w').hazards[0].tail;
  assert.ok(tail0 - tail1 > 80, `tail moved back ${tail0 - tail1} m`);
  // q2 is inside the queue: it keeps getting the hazard (not "all clear")
  assert.equal(lastHazards(inbox, 'q2').hazards.length, 1);
  // two vehicles move through at speed -> cleared -> w gets an empty list
  nowRef.t += 60000;
  await engine.position('q1', { ...at(S, 126.95), speed: 15 });
  await engine.position('q2', { ...at(S, 126.92), speed: 15 });
  await engine.position('w', { ...at(S, 125.3), speed: 20 }); // w reports in every second
  assert.equal(lastHazards(inbox, 'w').hazards.length, 0);
});

test('engine: hazards expire without confirmation', async () => {
  const { engine, inbox, nowRef } = setup();
  await engine.connect('x', { role: 'sim' });
  await engine.connect('w', { role: 'sim' });
  await engine.position('w', { ...at(S, 126), speed: 20 });
  await engine.report('x', { type: 'HARD_STOP', ...at(S, 127) });
  nowRef.t += 11 * 60000;
  await engine.position('w', { ...at(S, 126), speed: 20 });
  await engine.sweep();
  assert.equal(lastHazards(inbox, 'w').hazards.length, 0);
  const state = await engine.getState();
  assert.ok(state.events.some((e) => e.kind === 'cleared'));
});

test('virtual vehicle: warned vehicle slows and stops behind the queue', () => {
  const vv = new VirtualVehicle({ corridor, segKey: S, startChainage: corridor.chainageAtKm(S, 125), speedKmh: 80, rng: () => 0.5 });
  const tail = corridor.chainageAtKm(S, 127);
  vv.setHazards([{ segKey: S, tail, head: tail }]);
  for (let i = 0; i < 600; i++) vv.tick(0.5);
  assert.equal(vv.v, 0);
  assert.ok(tail - vv.c > 0 && tail - vv.c < 20, `stopped ${tail - vv.c} m behind the queue`);
  assert.equal(vv.wouldHaveCrashed, false);
});

test('sim: deterministic, and the app does not make things worse', () => {
  const sc = makeScenario({ visibilityM: 30 }, 3);
  const a = new FogSim(sc, 0).run();
  const b = new FogSim(sc, 0).run();
  assert.deepEqual(a, b);
  let base = 0;
  let withApp = 0;
  for (let s = 1; s <= 25; s++) {
    const scn = makeScenario({ visibilityM: 30 }, s);
    base += new FogSim(scn, 0).run().crashed;
    withApp += new FogSim(scn, 0.5).run().crashed;
  }
  assert.ok(withApp < base, `with app ${withApp} vs without ${base}`);
  const clear = makeScenario({ visibilityM: 300, meanSpeedKmh: 60 }, 1);
  assert.equal(new FogSim(clear, 0).run().crashed, 0);
});
