// WebSocket client with auto-reconnect and server clock sync (for latency display).

export class KKSocket {
  constructor(url, params, { onMessage = () => {}, onStatus = () => {}, hello = {} } = {}) {
    this.url = url;
    this.params = params;
    this.onMessage = onMessage;
    this.onStatus = onStatus;
    this.hello = hello;
    this.ws = null;
    this.closed = false;
    this.backoff = 1000;
    this.offsets = [];
    this.pending = []; // reports are kept until they can be sent
    this.pingTimer = null;
  }

  connect() {
    this.closed = false;
    const u = new URL(this.url);
    for (const [k, v] of Object.entries(this.params)) u.searchParams.set(k, v);
    this.onStatus('connecting');
    let ws;
    try {
      ws = new WebSocket(u.toString());
    } catch (e) {
      this.onStatus('offline', e.message);
      return this.retry();
    }
    this.ws = ws;
    ws.onopen = () => {
      this.backoff = 1000;
      this.onStatus('online');
      this.send({ action: 'hello', ...this.hello });
      this.ping();
      clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => this.ping(), 20000);
      while (this.pending.length) this.send(this.pending.shift());
    };
    ws.onmessage = (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (msg.type === 'pong' && msg.echo) {
        const now = Date.now();
        const rtt = now - msg.echo;
        this.addOffset(msg.serverTime + rtt / 2 - now);
        this.rtt = rtt;
      }
      this.onMessage(msg);
    };
    ws.onclose = () => {
      clearInterval(this.pingTimer);
      this.onStatus('offline');
      if (!this.closed) this.retry();
    };
    ws.onerror = () => {};
  }

  retry() {
    if (this.closed) return;
    setTimeout(() => this.connect(), this.backoff);
    this.backoff = Math.min(10000, this.backoff * 2);
  }

  ping() {
    this.send({ action: 'ping', t: Date.now() });
  }

  addOffset(o) {
    this.offsets.push(o);
    if (this.offsets.length > 7) this.offsets.shift();
  }

  // Estimated server clock.
  serverNow() {
    if (!this.offsets.length) return Date.now();
    const s = [...this.offsets].sort((a, b) => a - b);
    return Date.now() + s[Math.floor(s.length / 2)];
  }

  get isOpen() {
    return this.ws && this.ws.readyState === 1;
  }

  send(obj, { keep = false } = {}) {
    if (this.isOpen) {
      this.ws.send(JSON.stringify(obj));
      return true;
    }
    if (keep) this.pending.push(obj);
    return false;
  }

  close() {
    this.closed = true;
    clearInterval(this.pingTimer);
    try {
      this.ws && this.ws.close();
    } catch {
      /* already closed */
    }
  }
}
