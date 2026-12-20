// In-memory implementation of the store interface the engine uses. The local dev server
// and the tests use this; Lambda uses the DynamoDB implementation with the same methods.

const clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));

export class MemoryStore {
  constructor() {
    this.conns = new Map();
    this.hazards = new Map();
    this.fog = new Map();
    this.events = [];
  }

  // connections / vehicles
  async getConn(id) {
    return clone(this.conns.get(id) || null);
  }
  async putConn(item) {
    this.conns.set(item.connectionId, clone(item));
  }
  async updateConn(id, fields) {
    const cur = this.conns.get(id) || { connectionId: id };
    for (const [k, v] of Object.entries(fields)) {
      if (v === null || v === undefined) delete cur[k];
      else cur[k] = clone(v);
    }
    this.conns.set(id, cur);
  }
  async deleteConn(id) {
    this.conns.delete(id);
  }
  async listConns() {
    return [...this.conns.values()].map(clone);
  }
  async queryConnsBySeg(segKey, minC, maxC, since) {
    return [...this.conns.values()]
      .filter((c) => c.segKey === segKey && c.chainage >= minC && c.chainage <= maxC && (c.lastSeen || 0) >= since)
      .map(clone);
  }

  // hazards
  async getHazard(segKey, hazardId) {
    return clone(this.hazards.get(`${segKey}|${hazardId}`) || null);
  }
  async putHazard(h) {
    this.hazards.set(`${h.segKey}|${h.hazardId}`, clone(h));
  }
  async listHazards(segKey) {
    return [...this.hazards.values()].filter((h) => h.segKey === segKey).map(clone);
  }
  async deleteAllHazards() {
    this.hazards.clear();
  }

  // event log for the dashboard
  async putEvent(e) {
    this.events.push(clone(e));
    if (this.events.length > 300) this.events.shift();
  }
  async listEvents(limit = 25) {
    return this.events.slice(-limit).reverse().map(clone);
  }
  async deleteAllEvents() {
    this.events = [];
  }

  // fog (one row per 10 km bucket, bucket -1 = manual override, 1000+b = crowd signal)
  async listFog(corridorId) {
    return [...this.fog.values()].filter((f) => f.corridorId === corridorId).map(clone);
  }
  async putFog(item) {
    this.fog.set(`${item.corridorId}|${item.bucket}`, clone(item));
  }
  async deleteFog(corridorId, bucket) {
    this.fog.delete(`${corridorId}|${bucket}`);
  }
}
