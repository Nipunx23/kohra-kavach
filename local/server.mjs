// Local dev server: serves the web app and runs the same engine in memory, speaking the
// same WebSocket protocol as the AWS deployment. No AWS account needed.
//
//   npm run local                 -> http://localhost:8080
//   npm run local -- --forecast   -> also pull the real fog forecast from Open-Meteo
//
// Endpoints mirror AWS: ws://host:8080/ws, http://host:8080/api/state, /api/fog/override, ...

import http from 'node:http';
import os from 'node:os';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { createCorridor } from '../web/shared/corridor.js';
import { Engine } from '../web/shared/engine.js';
import { MemoryStore } from '../web/shared/store-memory.js';

const PORT = Number(process.env.PORT || 8080);
const WEB = fileURLToPath(new URL('../web/', import.meta.url));
const corridor = createCorridor(JSON.parse(readFileSync(new URL('../web/data/corridor-yex.json', import.meta.url), 'utf8')));
const sockets = new Map();
const quiet = process.argv.includes('--quiet');

const engine = new Engine({
  store: new MemoryStore(),
  corridor,
  push: async (id, msg) => {
    const ws = sockets.get(id);
    if (!ws || ws.readyState !== 1) return false;
    ws.send(JSON.stringify(msg));
    return true;
  },
  log: (...a) => console.log('[engine]', ...a),
});

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.mp3': 'audio/mpeg',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    let p = decodeURIComponent(url.pathname);
    if (p.endsWith('/')) p += 'index.html';
    const file = normalize(join(WEB, p));
    if (!file.startsWith(WEB)) return res.writeHead(403).end();
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
  }
});

function readBody(req) {
  return new Promise((resolve) => {
    let s = '';
    req.on('data', (c) => (s += c));
    req.on('end', () => {
      try {
        resolve(s ? JSON.parse(s) : {});
      } catch {
        resolve({});
      }
    });
  });
}

async function api(req, res, url) {
  const send = (code, obj) => {
    res.writeHead(code, {
      'content-type': 'application/json',
      'cache-control': 'no-store',
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'content-type, x-demo-key',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
    });
    res.end(JSON.stringify(obj));
  };
  const path = url.pathname.replace(/^\/api/, '');
  if (req.method === 'OPTIONS') return send(204, {});
  if (req.method === 'GET' && path === '/state') return send(200, await engine.getState());
  if (req.method === 'GET' && path === '/health') return send(200, { ok: true, local: true });
  const body = await readBody(req);
  if (req.method === 'POST' && path === '/fog/override') return send(200, await engine.setFogOverride(body.visibility, body.minutes || 120));
  if (req.method === 'POST' && path === '/fog/clear') {
    await engine.clearFogOverride();
    return send(200, { ok: true });
  }
  if (req.method === 'POST' && path === '/fog/refresh') {
    try {
      return send(200, await engine.refreshFogForecast());
    } catch (e) {
      return send(502, { error: e.message });
    }
  }
  if (req.method === 'POST' && path === '/reset') {
    await engine.reset();
    return send(200, { ok: true });
  }
  return send(404, { error: 'not found' });
}

const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname !== '/ws') return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => {
    const id = `L${Math.random().toString(36).slice(2, 10)}`;
    sockets.set(id, ws);
    const q = Object.fromEntries(url.searchParams);
    if (!quiet) console.log(`+ ${q.role || 'driver'} ${q.vid || id}`);
    // handle each phone's messages in order, like API Gateway does per connection
    let chain = engine.connect(id, q);
    ws.on('message', (data) => {
      chain = chain
        .then(async () => {
          let msg;
          try {
            msg = JSON.parse(data.toString());
          } catch {
            return;
          }
          if (msg.action === 'pos') await engine.position(id, msg);
          else if (msg.action === 'report') {
            if (!quiet) console.log(`! report ${msg.type} from ${q.vid || id}`);
            await engine.report(id, msg);
          } else if (msg.action === 'hello') await engine.hello(id, msg);
          else if (msg.action === 'ping') await engine.ping(id, msg);
        })
        .catch((e) => console.error(e));
    });
    ws.on('close', () => {
      sockets.delete(id);
      chain = chain.then(() => engine.disconnect(id)).catch(() => {});
      if (!quiet) console.log(`- ${q.vid || id}`);
    });
  });
});

setInterval(() => engine.sweep().catch((e) => console.error(e)), 5000);

if (process.argv.includes('--forecast')) {
  const pull = () =>
    engine
      .refreshFogForecast()
      .then((r) => console.log(`fog forecast: lowest visibility ${r.minVisibility} m`))
      .catch((e) => console.log(`fog forecast unavailable: ${e.message}`));
  pull();
  setInterval(pull, 30 * 60000);
}

server.listen(PORT, () => {
  const lan = Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => i.address);
  console.log(`Kohra Kavach local server on http://localhost:${PORT}`);
  console.log(`  dashboard  http://localhost:${PORT}/dashboard.html`);
  console.log(`  phone app  http://localhost:${PORT}/drive.html   (replay mode works over plain http)`);
  console.log(`  simulator  http://localhost:${PORT}/sim.html`);
  for (const ip of lan) console.log(`  on your Wi-Fi: http://${ip}:${PORT}/drive.html?mode=replay`);
  console.log('  fleet      npm run fleet -- --fog 50');
});
