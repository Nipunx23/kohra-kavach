// The hazard engine. Pure logic over two interfaces:
//   store - persistence (MemoryStore locally, DynamoDB on AWS)
//   push  - send a JSON message to one connected phone (API Gateway WebSocket on AWS)
// Every position and report from a phone flows through here.

import { ENGINE_DEFAULTS, APP } from './config.js';

const sec = (ms) => Math.floor(ms / 1000);
const r1 = (v) => Math.round(v * 10) / 10;
const NO_SEG = new Set(['NONE', 'OFF', '', undefined, null]);
const TYPE_RANK = { STOPPED: 1, HARD_STOP: 2 };
const TYPE_LABEL = { HARD_STOP: 'Sudden stop', STOPPED: 'Stopped vehicle' };
const severityOf = (type, impact) => (impact ? 4 : type === 'HARD_STOP' ? 3 : 2);

// Merge hazards that overlap (or nearly) on one carriageway into one queue.
export function clusterHazards(list, mergeM) {
  const sorted = [...list].sort((a, b) => a.tail - b.tail);
  const out = [];
  for (const h of sorted) {
    const cur = out[out.length - 1];
    if (cur && h.tail <= cur.head + mergeM) {
      const keepId = (h.firstSeen || 0) < (cur.firstSeen || 0) ? h : cur;
      cur.hazardId = keepId.hazardId;
      cur.firstSeen = Math.min(cur.firstSeen || Infinity, h.firstSeen || Infinity);
      cur.reportedAt = Math.min(cur.reportedAt || Infinity, h.reportedAt || Infinity);
      cur.head = Math.max(cur.head, h.head);
      cur.version = Math.max(cur.version || 0, h.version || 0);
      cur.severity = Math.max(cur.severity || 1, h.severity || 1);
      if ((TYPE_RANK[h.type] || 0) > (TYPE_RANK[cur.type] || 0)) cur.type = h.type;
      cur.reporters = [...new Set([...(cur.reporters || []), ...(h.reporters || [])])];
    } else {
      out.push({ ...h, reporters: [...(h.reporters || [])] });
    }
  }
  return out;
}

export function publicHazard(h, corridor) {
  return {
    id: h.hazardId,
    segKey: h.segKey,
    tail: h.tail,
    head: h.head,
    type: h.type,
    severity: h.severity,
    reporters: (h.reporters || []).length,
    firstSeen: h.firstSeen,
    reportedAt: h.reportedAt,
    lastConfirmed: h.lastConfirmed,
    status: h.status,
    version: h.version,
    lat: h.tailLat,
    lon: h.tailLon,
    km: r1(corridor.kmAt(h.segKey, h.tail)),
  };
}

export class Engine {
  constructor({ store, push, corridor, config = {}, now = () => Date.now(), log = () => {} }) {
    this.store = store;
    this.pushFn = push;
    this.corridor = corridor;
    this.cfg = { ...ENGINE_DEFAULTS, ...config };
    this.now = now;
    this.log = log;
    this._fog = null;
  }

  async pushTo(connectionId, msg) {
    try {
      const ok = await this.pushFn(connectionId, msg);
      if (ok === false) {
        await this.store.deleteConn(connectionId); // connection is gone
        return false;
      }
      return true;
    } catch (e) {
      this.log('push failed', connectionId, e && e.message);
      return false;
    }
  }

  async event(e) {
    const t = e.t || this.now();
    await this.store.putEvent({
      ...e,
      t,
      eventId: `${t}-${Math.random().toString(36).slice(2, 7)}`,
      ttl: sec(t) + 3 * 3600,
    });
  }

  async activeHazards(segKey) {
    return (await this.store.listHazards(segKey)).filter((h) => h.status === 'ACTIVE');
  }

  // ---------------------------------------------------------------- connections

  async connect(connectionId, q = {}) {
    const t = this.now();
    const role = ['driver', 'sim'].includes(q.role) ? q.role : 'driver';
    await this.store.putConn({
      connectionId,
      role,
      lang: q.lang === 'en' ? 'en' : 'hi',
      vehicleId: String(q.vid || connectionId).slice(0, 40),
      label: q.label ? String(q.label).slice(0, 30) : undefined,
      segKey: 'NONE',
      chainage: 0,
      lastSeen: t,
      connectedAt: t,
      knownSig: '',
      ttl: sec(t) + 3 * 3600,
    });
  }

  async disconnect(connectionId) {
    await this.store.deleteConn(connectionId);
  }

  async hello(connectionId, msg = {}) {
    const fields = {};
    if (msg.lang) fields.lang = msg.lang === 'en' ? 'en' : 'hi';
    if (msg.role && ['driver', 'sim'].includes(msg.role)) fields.role = msg.role;
    if (msg.vid) fields.vehicleId = String(msg.vid).slice(0, 40);
    if (msg.label) fields.label = String(msg.label).slice(0, 30);
    fields.knownSig = ''; // force a fresh hazard sync on the next position
    await this.store.updateConn(connectionId, fields);
    await this.pushTo(connectionId, {
      type: 'hello',
      serverTime: this.now(),
      app: APP.name,
      corridor: this.corridor.id,
      fog: await this.fogSummary(),
    });
  }

  async ping(connectionId, msg = {}) {
    await this.pushTo(connectionId, { type: 'pong', serverTime: this.now(), echo: msg.t ?? null });
  }

  // ---------------------------------------------------------------- positions

  async position(connectionId, p) {
    const t = this.now();
    const cfg = this.cfg;
    let conn = await this.store.getConn(connectionId);
    if (!conn) {
      conn = { connectionId, role: 'driver', lang: 'hi', vehicleId: String(p.vid || connectionId).slice(0, 40), segKey: 'NONE', chainage: 0, connectedAt: t };
      await this.store.putConn({ ...conn, lastSeen: t, ttl: sec(t) + 3 * 3600 });
    }
    const lat = Number(p.lat);
    const lon = Number(p.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    const speed = Number.isFinite(Number(p.speed)) ? Math.max(0, Number(p.speed)) : 0;
    const heading = p.heading !== null && p.heading !== undefined && Number.isFinite(Number(p.heading)) ? Number(p.heading) : null;
    const prevSeg = NO_SEG.has(conn.segKey) ? null : conn.segKey;
    const hint = p.segKey && this.corridor.dirs[p.segKey] ? p.segKey : prevSeg;
    const mm = this.corridor.match(lat, lon, heading, speed, hint);

    const upd = {
      lat: Number(lat.toFixed(6)),
      lon: Number(lon.toFixed(6)),
      speed: Number(speed.toFixed(2)),
      lastSeen: t,
      ttl: sec(t) + 3 * 3600,
      segKey: mm.onRoad ? mm.segKey : 'OFF',
      chainage: mm.onRoad ? Math.round(mm.chainage) : 0,
      km: mm.onRoad ? r1(mm.km) : null,
    };
    if (speed >= (conn.maxRecent || 0) || t - (conn.maxRecentT || 0) > cfg.wasMovingWindowMs) {
      upd.maxRecent = Number(speed.toFixed(2));
      upd.maxRecentT = t;
    }
    const maxRecent = upd.maxRecent ?? conn.maxRecent ?? 0;
    const maxRecentT = upd.maxRecentT ?? conn.maxRecentT ?? 0;

    const changed = new Set();
    if (mm.onRoad) {
      const active = await this.activeHazards(mm.segKey);
      if (speed <= cfg.stopSpeedMs) {
        upd.stoppedSince = conn.stoppedSince || t;
        const near = active.find((h) => mm.chainage >= h.tail - cfg.mergeM && mm.chainage <= h.head + 150);
        if (near) {
          // Part of (or just behind) a known queue: confirm it, and move its tail back if needed.
          if (await this.confirmQueue(near, mm, conn.vehicleId, t)) changed.add(mm.segKey);
        } else if (!conn.reportedStop && t >= (conn.stopRetryAt || 0)) {
          // Server-side backup for phones that never sent a report.
          const wasMoving = maxRecent >= cfg.movingSpeedMs && t - maxRecentT <= cfg.wasMovingWindowMs;
          if (wasMoving && t - upd.stoppedSince >= cfg.prolongedStopMs) {
            const r = await this.raise(mm, 'STOPPED', conn.vehicleId, t, { source: 'server' });
            if (r.hazard) {
              upd.reportedStop = true;
              changed.add(mm.segKey);
            } else {
              upd.stopRetryAt = t + 30000;
            }
          }
        }
      } else {
        upd.stoppedSince = null;
        if (speed >= cfg.clearSpeedMs) {
          upd.reportedStop = null;
          upd.stopRetryAt = null;
          for (const h of active) {
            if (mm.chainage >= h.tail - 30 && mm.chainage <= h.head + 30) {
              if (await this.clearVote(h, conn.vehicleId, t)) changed.add(mm.segKey);
            }
          }
        }
      }
    } else {
      upd.stoppedSince = null;
    }

    await this.store.updateConn(connectionId, upd);
    if (changed.size) {
      for (const s of changed) await this.fanOut(s);
    } else {
      await this.syncVehicle({ ...conn, ...upd });
    }
  }

  // ---------------------------------------------------------------- reports from phones

  async report(connectionId, r) {
    const t = this.now();
    const conn = (await this.store.getConn(connectionId)) || { connectionId, vehicleId: connectionId, segKey: 'NONE' };
    const type = ['HARD_STOP', 'STOPPED', 'CLEAR'].includes(r.type) ? r.type : null;
    if (!type) {
      await this.pushTo(connectionId, { type: 'report-ack', ok: false, reason: 'unknown report type', serverTime: t });
      return { ignored: 'unknown type' };
    }
    const hint = r.segKey && this.corridor.dirs[r.segKey] ? r.segKey : NO_SEG.has(conn.segKey) ? null : conn.segKey;
    const heading = r.heading !== null && r.heading !== undefined && Number.isFinite(Number(r.heading)) ? Number(r.heading) : null;
    const mm = this.corridor.match(Number(r.lat), Number(r.lon), heading, 20, hint);
    if (!mm.onRoad) {
      await this.pushTo(connectionId, { type: 'report-ack', ok: false, reason: 'off-road', serverTime: t });
      return { ignored: 'off-road' };
    }

    if (type === 'CLEAR') {
      let any = false;
      for (const h of await this.activeHazards(mm.segKey)) {
        if (mm.chainage >= h.tail - 200 && mm.chainage <= h.head + 200) {
          if (await this.clearVote(h, conn.vehicleId, t)) any = true;
        }
      }
      await this.store.updateConn(connectionId, { reportedStop: null });
      if (any) await this.fanOut(mm.segKey);
      await this.pushTo(connectionId, { type: 'report-ack', ok: true, reason: 'clear noted', serverTime: this.now() });
      return { cleared: any };
    }

    const res = await this.raise(mm, type, conn.vehicleId, t, { impact: !!r.impact, source: 'phone' });
    let fan = null;
    if (res.hazard) {
      await this.store.updateConn(connectionId, { reportedStop: true });
      fan = await this.fanOut(mm.segKey, { t0: t });
    }
    await this.pushTo(connectionId, {
      type: 'report-ack',
      ok: !!res.hazard,
      reason: res.ignored || null,
      hazardId: res.hazard ? res.hazard.hazardId : null,
      warned: fan ? fan.sent : 0,
      serverTime: this.now(),
    });
    return { ...res, fan };
  }

  // Create or extend a hazard. Applies the two filters that keep alerts trustworthy:
  // toll plazas / service areas, and fog gating (in clear weather only crash-like stops count).
  async raise(mm, type, reporter, t, extra = {}) {
    const cfg = this.cfg;
    const dirLabel = this.corridor.labelOf(mm.segKey);
    const km = r1(this.corridor.kmAt(mm.segKey, mm.chainage));
    const ex = this.corridor.exclusionAt(mm.segKey, mm.chainage);
    if (ex && !extra.impact) {
      await this.event({ t, kind: 'ignored', segKey: mm.segKey, km, text: `${TYPE_LABEL[type]} at km ${km} ignored: inside ${ex.name || ex.kind} zone` });
      return { ignored: `inside ${ex.kind} zone` };
    }
    const fog = await this.fogAt(mm.segKey, mm.chainage);
    if (type !== 'HARD_STOP' && fog.visibility >= cfg.fogVisibilityM) {
      await this.event({ t, kind: 'ignored', segKey: mm.segKey, km, text: `${TYPE_LABEL[type]} at km ${km} not broadcast: no fog (visibility ${fog.visibility} m)` });
      return { ignored: 'clear weather', fog };
    }

    const active = await this.activeHazards(mm.segKey);
    let h = active.find((x) => mm.chainage >= x.tail - cfg.mergeM && mm.chainage <= x.head + cfg.mergeM) || null;
    const bucketId = `${mm.segKey}|${Math.floor(mm.chainage / cfg.bucketM)}`;
    let existingVersion = 0;
    if (!h) {
      const existing = await this.store.getHazard(mm.segKey, bucketId);
      if (existing && existing.status === 'ACTIVE') h = existing; // a parallel request created it first
      else if (existing) existingVersion = existing.version || 0; // re-using a cleared hazard's id
    }
    const isNew = !h;
    if (h) {
      h.tail = Math.min(h.tail, Math.round(mm.chainage));
      h.head = Math.max(h.head, Math.round(mm.chainage));
      h.reporters = [...new Set([...(h.reporters || []), reporter])].slice(-50);
      if ((TYPE_RANK[type] || 0) > (TYPE_RANK[h.type] || 0)) h.type = type;
      h.severity = Math.max(h.severity || 1, severityOf(type, extra.impact));
      h.lastConfirmed = t;
      h.version = Math.max(t, (h.version || 0) + 1);
      h.clearVotes = [];
    } else {
      h = {
        segKey: mm.segKey,
        hazardId: bucketId,
        tail: Math.round(mm.chainage),
        head: Math.round(mm.chainage),
        type,
        severity: severityOf(type, extra.impact),
        reporters: [reporter],
        firstSeen: t,
        reportedAt: t,
        lastConfirmed: t,
        status: 'ACTIVE',
        version: Math.max(t, (existingVersion || 0) + 1),
        clearVotes: [],
        source: extra.source || 'phone',
        ttl: sec(t) + 6 * 3600,
      };
    }
    const [la, lo] = this.corridor.pointAt(h.segKey, h.tail);
    h.tailLat = Number(la.toFixed(6));
    h.tailLon = Number(lo.toFixed(6));
    await this.store.putHazard(h);
    if (isNew) {
      await this.event({
        t,
        kind: 'hazard',
        segKey: h.segKey,
        km,
        hazardId: h.hazardId,
        text: `${TYPE_LABEL[type]} at km ${km} (${dirLabel})${extra.impact ? ', impact detected' : ''}, fog ${fog.visibility} m`,
      });
    }
    return { hazard: h, isNew, fog };
  }

  async confirmQueue(h, mm, vehicleId, t) {
    let changed = false;
    const reporters = new Set(h.reporters || []);
    reporters.add(vehicleId);
    h.reporters = [...reporters].slice(-50);
    if (mm.chainage < h.tail - 10) {
      h.tail = Math.round(mm.chainage);
      const [la, lo] = this.corridor.pointAt(h.segKey, h.tail);
      h.tailLat = Number(la.toFixed(6));
      h.tailLon = Number(lo.toFixed(6));
      h.version = Math.max(t, (h.version || 0) + 1);
      changed = true;
      await this.event({
        t,
        kind: 'queue',
        segKey: h.segKey,
        km: r1(this.corridor.kmAt(h.segKey, h.tail)),
        text: `Queue now ends at km ${r1(this.corridor.kmAt(h.segKey, h.tail))} (${reporters.size} stopped)`,
      });
    }
    if (changed || t - (h.lastConfirmed || 0) > 15000) {
      h.lastConfirmed = t;
      h.clearVotes = [];
      await this.store.putHazard(h);
    }
    return changed;
  }

  async clearVote(h, vehicleId, t) {
    const votes = new Set(h.clearVotes || []);
    votes.add(vehicleId);
    h.clearVotes = [...votes];
    if (votes.size >= this.cfg.clearVotes) {
      h.status = 'CLEARED';
      h.clearedAt = t;
      h.version = Math.max(t, (h.version || 0) + 1);
      await this.store.putHazard(h);
      await this.event({ t, kind: 'cleared', segKey: h.segKey, km: r1(this.corridor.kmAt(h.segKey, h.tail)), text: `Traffic moving again at km ${r1(this.corridor.kmAt(h.segKey, h.tail))}: hazard cleared` });
      return true;
    }
    await this.store.putHazard(h);
    return false;
  }

  // ---------------------------------------------------------------- alerts

  // Push the current hazard picture to every vehicle on a carriageway whose picture changed.
  async fanOut(segKey, info = {}) {
    const t0 = info.t0 || this.now();
    const clusters = clusterHazards(await this.activeHazards(segKey), this.cfg.mergeM);
    const conns = await this.store.queryConnsBySeg(segKey, -1e9, 1e12, this.now() - this.cfg.staleMs);
    const results = await Promise.all(conns.map((c) => this.syncVehicle(c, clusters)));
    const sent = results.filter(Boolean).length;
    const ms = this.now() - t0;
    if (sent > 0) {
      const text = info.t0
        ? `Warned ${sent} vehicle${sent > 1 ? 's' : ''} behind, ${ms} ms after the report`
        : `Queue update sent to ${sent} vehicle${sent > 1 ? 's' : ''} behind`;
      await this.event({ t: this.now(), kind: info.t0 ? 'alert' : 'update', segKey, sent, ms: info.t0 ? ms : undefined, text });
    }
    return { sent, ms };
  }

  // Send one vehicle the hazards ahead of it (within pushRangeM) if that list changed.
  // Returns true if a non-empty warning was sent.
  async syncVehicle(conn, clusters = null) {
    if (!conn || NO_SEG.has(conn.segKey) && conn.segKey !== 'OFF') return false;
    let list = [];
    if (conn.segKey !== 'OFF') {
      if (!clusters) clusters = clusterHazards(await this.activeHazards(conn.segKey), this.cfg.mergeM);
      // Hazards ahead within range, plus the one this vehicle is standing in (so the phone
      // keeps showing "you are in the queue" instead of "all clear").
      list = clusters.filter((h) => h.head + 50 >= conn.chainage && h.tail - conn.chainage <= this.cfg.pushRangeM);
    }
    const sig = list.map((h) => `${h.hazardId}:${h.version}`).sort().join('|');
    if (sig === (conn.knownSig || '')) return false;
    await this.store.updateConn(conn.connectionId, { knownSig: sig });
    const fog = await this.fogAt(conn.segKey, conn.chainage);
    const ok = await this.pushTo(conn.connectionId, {
      type: 'hazards',
      serverTime: this.now(),
      segKey: conn.segKey,
      fog,
      hazards: list.map((h) => publicHazard(h, this.corridor)),
    });
    return ok && list.some((h) => h.tail > conn.chainage); // count only vehicles still approaching
  }

  // ---------------------------------------------------------------- housekeeping

  async sweep() {
    const t = this.now();
    const cfg = this.cfg;
    const changed = new Set();
    for (const segKey of this.corridor.segKeys) {
      for (const h of await this.activeHazards(segKey)) {
        if (t - (h.lastConfirmed || h.firstSeen || 0) > cfg.hazardTtlMs) {
          h.status = 'CLEARED';
          h.clearedAt = t;
          h.version = Math.max(t, (h.version || 0) + 1);
          await this.store.putHazard(h);
          await this.event({ t, kind: 'cleared', segKey, km: r1(this.corridor.kmAt(segKey, h.tail)), text: `Hazard at km ${r1(this.corridor.kmAt(segKey, h.tail))} expired (no recent confirmation)` });
          changed.add(segKey);
        }
      }
    }
    const conns = await this.store.listConns();
    for (const c of conns) {
      if (t - (c.lastSeen || c.connectedAt || 0) > cfg.connStaleMs) await this.store.deleteConn(c.connectionId);
    }
    await this.inferCrowdFog(conns.filter((c) => t - (c.lastSeen || 0) < cfg.staleMs), t);
    for (const s of changed) await this.fanOut(s);
    return { expired: changed.size };
  }

  // Many vehicles crawling on an expressway is a strong local fog signal (IMD stations are sparse).
  async inferCrowdFog(conns, t = this.now()) {
    const byBucket = new Map();
    for (const c of conns) {
      if (NO_SEG.has(c.segKey) || c.segKey === 'OFF' || c.km == null) continue;
      if ((c.speed ?? 0) <= this.cfg.stopSpeedMs) continue; // stopped cars say "queue", not "fog"
      const b = Math.floor(c.km / 10);
      if (!byBucket.has(b)) byBucket.set(b, []);
      byBucket.get(b).push(c.speed);
    }
    for (const [b, speeds] of byBucket) {
      if (speeds.length < this.cfg.crowdFogMinVehicles) continue;
      speeds.sort((x, y) => x - y);
      const median = speeds[Math.floor(speeds.length / 2)];
      if (median < this.cfg.crowdFogSpeedMs) {
        await this.store.putFog({ corridorId: this.corridor.id, bucket: 1000 + b, visibility: 400, source: 'crowd', until: t + 15 * 60000, updatedAt: t, vehicles: speeds.length, medianKmh: Math.round(median * 3.6) });
        this._fog = null;
      }
    }
  }

  // ---------------------------------------------------------------- fog

  async fogItems() {
    const t = this.now();
    if (this._fog && t - this._fog.at < 3000) return this._fog.items;
    const items = await this.store.listFog(this.corridor.id);
    this._fog = { at: t, items };
    return items;
  }

  async fogAt(segKey, chainage) {
    const t = this.now();
    const items = await this.fogItems();
    const ov = items.find((i) => i.bucket === -1 && (i.until || 0) > t);
    if (ov) return { visibility: ov.visibility, source: 'override' };
    if (NO_SEG.has(segKey) || segKey === 'OFF' || !this.corridor.dirs[segKey]) return { visibility: 10000, source: 'none' };
    const km = this.corridor.kmAt(segKey, chainage);
    const b = Math.floor(km / 10);
    const fc = items.find((i) => i.bucket === b);
    const crowd = items.find((i) => i.bucket === 1000 + b && (i.until || 0) > t);
    let visibility = fc ? fc.visibility : 10000;
    let source = fc ? 'forecast' : 'none';
    if (crowd && crowd.visibility < visibility) {
      visibility = crowd.visibility;
      source = 'crowd';
    }
    return { visibility, source };
  }

  async fogSummary() {
    const t = this.now();
    const items = await this.fogItems();
    const ov = items.find((i) => i.bucket === -1 && (i.until || 0) > t);
    const buckets = items
      .filter((i) => i.bucket >= 0 && i.bucket < 1000)
      .map((i) => ({ bucket: i.bucket, kmFrom: i.bucket * 10, kmTo: i.bucket * 10 + 10, visibility: i.visibility, updatedAt: i.updatedAt }))
      .sort((a, b) => a.bucket - b.bucket);
    const crowd = items
      .filter((i) => i.bucket >= 1000 && (i.until || 0) > t)
      .map((i) => ({ kmFrom: (i.bucket - 1000) * 10, kmTo: (i.bucket - 1000) * 10 + 10, visibility: i.visibility, vehicles: i.vehicles, medianKmh: i.medianKmh }));
    return {
      override: ov ? { visibility: ov.visibility, until: ov.until } : null,
      buckets,
      crowd,
      minVisibility: ov ? ov.visibility : Math.min(10000, ...buckets.map((b) => b.visibility), ...crowd.map((c) => c.visibility)),
    };
  }

  async broadcastFog() {
    const conns = await this.store.listConns();
    await Promise.all(
      conns
        .filter((c) => !NO_SEG.has(c.segKey))
        .map(async (c) => this.pushTo(c.connectionId, { type: 'fog', serverTime: this.now(), fog: await this.fogAt(c.segKey, c.chainage) }))
    );
  }

  async setFogOverride(visibility, minutes = 120) {
    const t = this.now();
    const v = Math.max(5, Math.min(10000, Math.round(Number(visibility) || 50)));
    await this.store.putFog({ corridorId: this.corridor.id, bucket: -1, visibility: v, until: t + minutes * 60000, source: 'override', updatedAt: t });
    this._fog = null;
    await this.event({ t, kind: 'fog', text: `Fog set manually: visibility ${v} m for ${minutes} min` });
    await this.broadcastFog();
    return { visibility: v, until: t + minutes * 60000 };
  }

  async clearFogOverride() {
    await this.store.deleteFog(this.corridor.id, -1);
    this._fog = null;
    await this.event({ t: this.now(), kind: 'fog', text: 'Manual fog setting removed; using forecast and crowd signal' });
    await this.broadcastFog();
  }

  // Pull hourly visibility from Open-Meteo for one point per 10 km of the corridor.
  async refreshFogForecast(fetchImpl = globalThis.fetch) {
    const t = this.now();
    const segKey = this.corridor.segKeys[0];
    const maxKm = this.corridor.lengthOf(segKey) / 1000;
    const pts = [];
    for (let b = 0; b * 10 < maxKm; b++) {
      const km = Math.min(b * 10 + 5, maxKm - 0.5);
      const [lat, lon] = this.corridor.pointAt(segKey, this.corridor.chainageAtKm(segKey, km));
      pts.push({ b, lat: Number(lat.toFixed(4)), lon: Number(lon.toFixed(4)) });
    }
    const url =
      'https://api.open-meteo.com/v1/forecast' +
      `?latitude=${pts.map((p) => p.lat).join(',')}` +
      `&longitude=${pts.map((p) => p.lon).join(',')}` +
      '&hourly=visibility&forecast_days=2&timezone=GMT';
    const res = await fetchImpl(url);
    if (!res.ok) throw new Error(`Open-Meteo ${res.status}`);
    let data = await res.json();
    if (!Array.isArray(data)) data = [data];
    const hourKey = new Date(t).toISOString().slice(0, 13) + ':00';
    let min = { v: Infinity, b: null };
    for (let i = 0; i < pts.length && i < data.length; i++) {
      const h = data[i].hourly || {};
      const idx = (h.time || []).indexOf(hourKey);
      const vis = Math.round((h.visibility || [])[idx >= 0 ? idx : 0] ?? 10000);
      await this.store.putFog({ corridorId: this.corridor.id, bucket: pts[i].b, visibility: vis, source: 'forecast', updatedAt: t, lat: pts[i].lat, lon: pts[i].lon });
      if (vis < min.v) min = { v: vis, b: pts[i].b };
    }
    this._fog = null;
    await this.event({ t, kind: 'fog', text: `Fog forecast refreshed (Open-Meteo): lowest visibility ${min.v} m around km ${min.b * 10}-${min.b * 10 + 10}` });
    return { points: pts.length, minVisibility: min.v };
  }

  // ---------------------------------------------------------------- dashboard + demo

  async getState() {
    const t = this.now();
    const conns = await this.store.listConns();
    const vehicles = conns
      .filter((c) => c.lat != null && t - (c.lastSeen || 0) < 30000)
      .map((c) => ({
        id: c.vehicleId,
        role: c.role,
        label: c.label || null,
        lat: c.lat,
        lon: c.lon,
        speed: c.speed,
        segKey: c.segKey,
        chainage: c.chainage,
        km: c.km,
        warned: !!c.knownSig,
        stopped: (c.speed ?? 0) <= this.cfg.stopSpeedMs,
        lastSeen: c.lastSeen,
      }));
    const hazards = [];
    for (const segKey of this.corridor.segKeys) {
      for (const h of await this.store.listHazards(segKey)) {
        if (h.status === 'ACTIVE' || t - (h.clearedAt || 0) < 120000) hazards.push(publicHazard(h, this.corridor));
      }
    }
    return {
      serverTime: t,
      app: APP.name,
      corridor: this.corridor.id,
      vehicles,
      hazards,
      fog: await this.fogSummary(),
      events: await this.store.listEvents(30),
      config: { alertRangeM: this.cfg.alertRangeM, fogVisibilityM: this.cfg.fogVisibilityM },
    };
  }

  async reset() {
    const t = this.now();
    for (const segKey of this.corridor.segKeys) {
      for (const h of await this.store.listHazards(segKey)) {
        if (h.status === 'ACTIVE') {
          h.status = 'CLEARED';
          h.clearedAt = t - 200000; // hide from the dashboard straight away
          h.version = Math.max(t, (h.version || 0) + 1);
          await this.store.putHazard(h);
        }
      }
    }
    if (this.store.deleteAllEvents) await this.store.deleteAllEvents();
    for (const c of await this.store.listConns()) await this.store.updateConn(c.connectionId, { reportedStop: null, stopRetryAt: null });
    for (const segKey of this.corridor.segKeys) await this.fanOut(segKey);
    await this.event({ t, kind: 'info', text: 'Demo reset: all hazards cleared' });
  }
}
