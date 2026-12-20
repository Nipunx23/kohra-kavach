// Runs on the phone. Turns a stream of GPS fixes into three kinds of event:
//   HARD_STOP - highway speed to a standstill in a few seconds (crash-like)
//   STOPPED   - standing still in a live lane for a while after moving at speed
//   CLEAR     - moving again at speed after one of the above
// The server decides what to do with them (fog gating, toll-plaza zones, merging).

import { DETECTOR_DEFAULTS } from './config.js';
import { haversine, bearing } from './geo.js';

export class StopDetector {
  constructor(options = {}) {
    this.cfg = { ...DETECTOR_DEFAULTS, ...options };
    this.buf = [];
    this.stoppedSince = null;
    this.movingSince = null;
    this.reported = false;
    this.lastHeading = null;
    this.lastImpactAt = -Infinity;
  }

  // Optional: feed accelerometer magnitude (m/s², gravity removed) to flag impacts.
  pushMotion(t, accelMagnitude) {
    if (accelMagnitude >= this.cfg.impactG * 9.81) this.lastImpactAt = t;
  }

  // fix: { t (ms), lat, lon, speed (m/s or null), heading (deg or null), accuracy (m or null) }
  push(fix) {
    const c = this.cfg;
    if (fix.accuracy != null && fix.accuracy > c.maxAccuracyM) return [];
    const prev = this.buf[this.buf.length - 1];
    let v = fix.speed;
    if (!(Number.isFinite(v) && v >= 0)) {
      v = 0;
      if (prev) {
        const dt = (fix.t - prev.t) / 1000;
        if (dt > 0.2) v = haversine(prev.lat, prev.lon, fix.lat, fix.lon) / dt;
      }
    }
    let heading = Number.isFinite(fix.heading) ? fix.heading : null;
    if (heading === null && prev && haversine(prev.lat, prev.lon, fix.lat, fix.lon) > 5) {
      heading = bearing(prev.lat, prev.lon, fix.lat, fix.lon);
    }
    if (heading !== null && v > 3) this.lastHeading = heading;

    const rec = { t: fix.t, v, lat: fix.lat, lon: fix.lon };
    this.buf.push(rec);
    while (this.buf.length && fix.t - this.buf[0].t > Math.max(c.wasMovingWindowMs, 130000)) this.buf.shift();

    const base = {
      t: fix.t,
      lat: fix.lat,
      lon: fix.lon,
      heading: this.lastHeading,
      speed: v,
      impact: fix.t - this.lastImpactAt < 5000,
    };
    const events = [];

    // HARD_STOP: peak speed in the last few seconds vs now.
    if (!this.reported && v <= c.hardStopToMs) {
      let peak = null;
      for (const r of this.buf) {
        if (fix.t - r.t <= c.hardStopWindowMs && (!peak || r.v >= peak.v)) peak = r; // latest peak
      }
      if (peak && peak.v >= c.hardStopFromMs) {
        const dt = (fix.t - peak.t) / 1000;
        const decel = dt > 0 ? (peak.v - v) / dt : Infinity;
        if (decel >= c.hardStopMinDecel) {
          events.push({ ...base, type: 'HARD_STOP', vBefore: peak.v, decel: Number(decel.toFixed(2)) });
          this.reported = true;
        }
      }
    }

    // STOPPED: standing still for a while after highway speed.
    if (v <= c.stoppedMs) {
      if (this.stoppedSince === null) this.stoppedSince = fix.t;
      const wasMoving = this.buf.some((r) => r.v >= c.wasMovingMs && fix.t - r.t <= c.wasMovingWindowMs);
      if (!this.reported && wasMoving && fix.t - this.stoppedSince >= c.stoppedDurationMs) {
        events.push({ ...base, type: 'STOPPED' });
        this.reported = true;
      }
    } else {
      this.stoppedSince = null;
    }

    // CLEAR: moving again.
    if (v >= c.clearMs) {
      if (this.movingSince === null) this.movingSince = fix.t;
      if (this.reported && fix.t - this.movingSince >= c.clearDurationMs) {
        events.push({ ...base, type: 'CLEAR' });
        this.reported = false;
      }
    } else {
      this.movingSince = null;
    }
    return events;
  }

  reset() {
    this.buf = [];
    this.stoppedSince = null;
    this.movingSince = null;
    this.reported = false;
  }
}
