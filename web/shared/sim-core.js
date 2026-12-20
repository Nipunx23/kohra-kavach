// Fog pile-up model. One lane of traffic approaches a vehicle that has stopped dead in fog.
// Drivers only react to what they can see (visibility V) after their reaction time, then
// brake as hard as their vehicle allows. Phones running the app hear about the stopped
// queue up to 2 km ahead (after a system latency), and most of those drivers slow to
// 30 km/h, which also shields the drivers following them.
//
// It is a deliberately simple, transparent model, used to compare the same traffic
// with and without the app. Every parameter is listed in SIM_DEFAULTS.

export const SIM_DEFAULTS = {
  visibilityM: 50, // how far a driver can see a vehicle ahead
  nVehicles: 40, // vehicles approaching the stopped one
  meanSpeedKmh: 72, // fog speeds on Indian expressways are often far above safe
  sdSpeedKmh: 10,
  busShare: 0.3, // buses/trucks brake less hard
  headwayMeanS: 2.2, // drivers bunch up behind tail-lights in fog
  headwayMinS: 0.8,
  reactionMeanS: 1.3,
  reactionSdS: 0.3,
  decelCar: 6.5, // m/s², damp road
  decelBus: 4.5,
  decelSd: 0.6,
  alertRangeM: 2000,
  latencyS: 3.0, // detect the stop + reach the server + reach the phone (conservative)
  compliance: 0.85, // share of warned drivers who actually slow down
  alertTargetKmh: 30,
  alertDecel: 2.0, // comfortable slow-down after a warning
  primedReactionS: 0.9, // a warned driver reacts faster when the queue appears
  overtakeProb: 0.5, // drivers who pull out to pass a slow vehicle (two-lane road)
  firstGapM: 120, // distance from the stopped vehicle to the first follower at t=0
  hazardX: 3000,
  dt: 0.05,
  maxTimeS: 400,
};

export const SIM_IDM = { a: 1.0, b: 2.0, T: 1.3, s0: 2.5, delta: 4 };

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gauss(rng, mu, sd) {
  const u = 1 - rng();
  const v = rng();
  return mu + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

// The same seed gives the same traffic; adoption only flips which phones run the app
// (vehicles equipped at 10% are also equipped at 30%), so comparisons are paired.
export function makeScenario(params = {}, seed = 1) {
  const p = { ...SIM_DEFAULTS, ...params };
  const rng = mulberry32((seed * 2654435761) >>> 0);
  const vehicles = [{ id: 0, type: 'bus', len: 12, x0: p.hazardX, v0: 0, bmax: 5, tau: 1, u: 2, uc: 2, uo: 2, hazard: true }];
  let prevRear = p.hazardX - 12;
  for (let i = 1; i <= p.nVehicles; i++) {
    const isBus = rng() < p.busShare;
    const len = isBus ? 12 : 4.5;
    const v0 = clamp(gauss(rng, p.meanSpeedKmh - (isBus ? 5 : 0), p.sdSpeedKmh), 35, 110) / 3.6;
    const bmax = clamp(gauss(rng, isBus ? p.decelBus : p.decelCar, p.decelSd), 3, 8.5);
    const tau = clamp(gauss(rng, p.reactionMeanS, p.reactionSdS), 0.7, 2.5);
    const u = rng();
    const uc = rng();
    const uo = rng();
    const h = p.headwayMinS + -Math.log(1 - rng()) * (p.headwayMeanS - p.headwayMinS);
    const gap = i === 1 ? p.firstGapM : h * v0;
    const x0 = prevRear - gap;
    prevRear = x0 - len;
    vehicles.push({ id: i, type: isBus ? 'bus' : 'car', len, x0, v0, bmax, tau, u, uc, uo });
  }
  return { params: p, vehicles, seed };
}

export class FogSim {
  constructor(scenario, adoption = 0, overrides = {}) {
    this.p = { ...scenario.params, ...overrides };
    this.adoption = adoption;
    this.t = 0;
    this.vs = scenario.vehicles.map((s) => ({
      ...s,
      x: s.x0,
      v: s.v0,
      acc: 0,
      crashed: false,
      struck: false,
      impact: 0,
      seenAt: null,
      alertedAt: null,
      overtook: false,
      passTarget: null,
      equipped: !s.hazard && s.u < adoption,
      compliant: s.uc < this.p.compliance,
      overtaker: s.uo < this.p.overtakeProb,
    }));
    this.order = this.vs.slice();
    for (let k = 1; k < this.order.length; k++) {
      const lead = this.order[k - 1];
      const me = this.order[k];
      if (lead.x - lead.len - me.x <= this.p.visibilityM) me.seenAt = -1e9; // already following
    }
    this.impacts = [];
    this.done = false;
  }

  // Rear of the last vehicle in the stopped block that starts at the hazard.
  queueTailX() {
    const o = this.order;
    let tail = o[0].x - o[0].len;
    for (let k = 1; k < o.length; k++) {
      const v = o[k];
      if ((v.crashed || v.v < 0.5) && tail - v.x < 40) tail = v.x - v.len;
      else break;
    }
    return tail;
  }

  step() {
    const p = this.p;
    const dt = p.dt;
    const t = this.t;
    const I = SIM_IDM;
    const o = this.order;
    const tail = this.queueTailX();

    for (let k = 1; k < o.length; k++) {
      const me = o[k];
      if (me.crashed) {
        me.acc = 0;
        continue;
      }
      const lead = o[k - 1];
      const gap = lead.x - lead.len - me.x;
      if (me.equipped && me.alertedAt === null && t >= p.latencyS && tail > me.x && tail - me.x <= p.alertRangeM) {
        me.alertedAt = t;
      }
      const primed = me.alertedAt !== null && me.compliant;
      const visible = gap <= p.visibilityM;
      if (visible) {
        if (me.seenAt === null) me.seenAt = t;
      } else {
        me.seenAt = null;
      }
      const tau = primed ? p.primedReactionS : me.tau;
      const responding = visible && t - me.seenAt >= tau;
      const vDes = primed ? Math.min(me.v0, p.alertTargetKmh / 3.6) : me.v0;
      let acc = I.a * (1 - Math.pow(me.v / Math.max(vDes, 0.5), I.delta));
      if (acc < 0) acc = Math.max(acc, primed ? -p.alertDecel : -I.b);
      if (responding) {
        const dv = me.v - lead.v;
        const sStar = I.s0 + Math.max(0, me.v * I.T + (me.v * dv) / (2 * Math.sqrt(I.a * I.b)));
        let accI = I.a * (1 - Math.pow(me.v / Math.max(vDes, 0.5), I.delta) - Math.pow(sStar / Math.max(gap, 0.1), 2));
        if (dv > 0) {
          const need = (dv * dv) / (2 * Math.max(gap - 1, 0.05));
          if (need > I.b) accI = Math.min(accI, -need);
        }
        acc = Math.max(-me.bmax, Math.min(acc, accI));
        if (me.overtaker && !primed && !me.overtook && k >= 2 && !lead.hazard && !lead.crashed && lead.v > 1 && lead.v < 0.6 * me.v && gap < 30) {
          me.passTarget = lead.id;
        }
      }
      me.acc = acc;
    }

    for (let k = 1; k < o.length; k++) {
      const me = o[k];
      if (me.crashed) continue;
      const vNew = Math.max(0, me.v + me.acc * dt);
      me.x += ((me.v + vNew) / 2) * dt;
      me.v = vNew;
    }

    // Overtaking: the passer pulls into the other lane and rejoins just ahead of the slow
    // vehicle. Teleporting it forward slightly favours the passer, i.e. works against the app.
    for (let k = o.length - 1; k >= 2; k--) {
      const me = o[k];
      if (me.passTarget === null) continue;
      const lead = o[k - 1];
      const ahead = o[k - 2];
      const newX = lead.x + me.len + 3;
      if (lead.id === me.passTarget && !lead.crashed && !me.crashed && ahead.x - ahead.len - newX > 8) {
        me.x = newX;
        o[k] = lead;
        o[k - 1] = me;
        me.overtook = true;
      }
      me.passTarget = null;
    }

    for (let k = 1; k < o.length; k++) {
      const me = o[k];
      const lead = o[k - 1];
      if (me.crashed) continue;
      if (lead.x - lead.len - me.x <= 0) {
        const impact = Math.max(0, me.v - lead.v);
        me.crashed = true;
        me.impact = impact;
        me.v = 0;
        me.x = lead.x - lead.len;
        this.impacts.push(impact);
        if (!lead.hazard && !lead.crashed) {
          lead.crashed = true;
          lead.struck = true;
          lead.v = 0;
        }
      }
    }

    this.t += dt;
    if (this.t > p.maxTimeS || o.every((v, k) => k === 0 || v.crashed || v.v < 0.05)) this.done = true;
  }

  run() {
    while (!this.done) this.step();
    return this.result();
  }

  result() {
    const vs = this.vs.filter((v) => !v.hazard);
    const users = vs.filter((v) => v.equipped);
    const non = vs.filter((v) => !v.equipped);
    const hard = this.impacts.filter((i) => i >= 25 / 3.6).length;
    const mean = this.impacts.length ? this.impacts.reduce((s, x) => s + x, 0) / this.impacts.length : 0;
    return {
      vehicles: vs.length,
      crashed: vs.filter((v) => v.crashed).length,
      impacts: this.impacts.length,
      hardImpacts: hard,
      maxImpactKmh: Math.round(Math.max(0, ...this.impacts) * 3.6),
      meanImpactKmh: Math.round(mean * 3.6),
      users: users.length,
      usersCrashed: users.filter((v) => v.crashed).length,
      nonUsers: non.length,
      nonUsersCrashed: non.filter((v) => v.crashed).length,
      timeS: Math.round(this.t),
    };
  }
}

export function runBatch({ params = {}, adoptions = [0, 0.1, 0.2, 0.3, 0.5], trials = 200, seed0 = 1 } = {}) {
  const rows = adoptions.map((a) => ({ adoption: a, crashed: [], hard: [], nonUserRate: [], maxImpact: [] }));
  for (let s = 0; s < trials; s++) {
    const sc = makeScenario(params, seed0 + s);
    for (const row of rows) {
      const r = new FogSim(sc, row.adoption).run();
      row.crashed.push(r.crashed);
      row.hard.push(r.hardImpacts);
      row.maxImpact.push(r.maxImpactKmh);
      if (r.nonUsers) row.nonUserRate.push(r.nonUsersCrashed / r.nonUsers);
    }
  }
  const stat = (arr) => {
    const s = [...arr].sort((x, y) => x - y);
    const q = (f) => s[Math.min(s.length - 1, Math.floor(f * s.length))];
    return { mean: Number((s.reduce((a, b) => a + b, 0) / s.length).toFixed(2)), p25: q(0.25), median: q(0.5), p75: q(0.75) };
  };
  return rows.map((r) => ({
    adoption: r.adoption,
    crashed: stat(r.crashed),
    hardImpacts: stat(r.hard),
    maxImpactKmh: stat(r.maxImpact),
    nonUserCrashRate: r.nonUserRate.length ? Number((r.nonUserRate.reduce((a, b) => a + b, 0) / r.nonUserRate.length).toFixed(3)) : null,
  }));
}
