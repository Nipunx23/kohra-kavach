// A virtual vehicle driving along the corridor. Used by the fleet script (tools/fleet.mjs)
// and by the phone's replay mode, so demos run without anyone braking on a real road.

export class VirtualVehicle {
  constructor({
    corridor,
    segKey,
    startChainage,
    speedKmh = 80,
    compliant = true, // slows down when warned
    visibilityM = 60, // how far the (virtual) driver can see in fog
    alertTargetKmh = 30,
    noiseM = 1.5, // GPS jitter
    rng = Math.random,
  }) {
    this.corridor = corridor;
    this.segKey = segKey;
    this.c = startChainage;
    this.cruise = speedKmh / 3.6;
    this.v = this.cruise;
    this.compliant = compliant;
    this.visibilityM = visibilityM;
    this.target = alertTargetKmh / 3.6;
    this.noiseM = noiseM;
    this.rng = rng;
    this.hazards = [];
    this.stopAt = null;
    this.hardBraking = false;
    this.queued = false; // stopped behind a queue; stays put until released
    this.wouldHaveCrashed = false;
  }

  setHazards(list) {
    this.hazards = (list || []).filter((h) => !h.segKey || h.segKey === this.segKey);
  }

  scheduleHardStop(atChainage) {
    this.stopAt = atChainage;
  }

  hardStopNow() {
    this.stopAt = this.c;
  }

  release() {
    this.queued = false;
    this.hardBraking = false;
    this.stopAt = null;
  }

  // Nearest end-of-queue ahead, or "inside a queue".
  obstacle() {
    let d = null;
    let inQueue = false;
    for (const h of this.hazards) {
      if (this.c >= h.tail - 15 && this.c <= h.head + 5) inQueue = true;
      else if (h.tail > this.c) {
        const dd = h.tail - this.c;
        if (d === null || dd < d) d = dd;
      }
    }
    return { d, inQueue };
  }

  get warned() {
    const { d, inQueue } = this.obstacle();
    return inQueue || (d !== null && d <= 2600);
  }

  tick(dt) {
    let a = 0;
    const { d, inQueue } = this.obstacle();
    if (this.stopAt !== null && this.c >= this.stopAt) this.hardBraking = true;
    if (this.hardBraking) {
      a = -8.0; // emergency stop (this vehicle becomes the hazard)
    } else if (this.queued || inQueue) {
      a = -7.5; // standing in (or reaching) the queue
    } else {
      let vDes = this.cruise;
      if (d !== null && d <= 2600 && this.compliant) vDes = Math.min(vDes, this.target);
      if (this.v > vDes + 0.3) a = -2.0;
      else if (this.v < vDes - 0.3) a = 1.0;
      if (d !== null && d <= this.visibilityM) {
        // the queue is visible: brake to stop ~12 m behind it
        const room = d - 12;
        const need = room > 0.5 ? (this.v * this.v) / (2 * room) : 99;
        if (need > 0.2) a = -Math.min(need, 7.5);
        if (need > 7.5 && this.v > 3) this.wouldHaveCrashed = true;
      }
    }
    const vNew = Math.max(0, this.v + a * dt);
    let dc = ((this.v + vNew) / 2) * dt;
    if (!this.hardBraking && d !== null && dc > d - 2) {
      dc = Math.max(0, d - 2);
      this.v = 0;
    } else {
      this.v = vNew;
    }
    if (!this.hardBraking && this.v === 0 && (inQueue || (d !== null && d < 40))) this.queued = true;
    this.c = Math.min(this.c + dc, this.corridor.lengthOf(this.segKey) - 1);
    return this.fix();
  }

  fix(now = Date.now()) {
    const [lat, lon] = this.corridor.pointAt(this.segKey, this.c);
    const n = this.noiseM;
    const dLat = ((this.rng() - 0.5) * 2 * n) / 111320;
    const dLon = ((this.rng() - 0.5) * 2 * n) / (111320 * Math.cos((lat * Math.PI) / 180));
    return {
      t: now,
      lat: lat + dLat,
      lon: lon + dLon,
      speed: this.v,
      heading: this.v > 0.5 ? this.corridor.bearingAt(this.segKey, this.c) : null,
      accuracy: Math.round(4 + n),
      segKey: this.segKey,
    };
  }

  get km() {
    return this.corridor.kmAt(this.segKey, this.c);
  }
}
