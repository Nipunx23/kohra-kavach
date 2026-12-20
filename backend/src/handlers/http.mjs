// HTTP API for the control-room dashboard.
//   GET  /state           live vehicles, hazards, fog, event log
//   GET  /health
//   POST /fog/override    { visibility, minutes }   (x-demo-key header)
//   POST /fog/clear                                  (x-demo-key header)
//   POST /fog/refresh     pull the Open-Meteo forecast now (x-demo-key header)
//   POST /reset           clear all hazards           (x-demo-key header)
import { getEngine, json } from '../lib/runtime.mjs';

export const handler = async (event) => {
  const method = event.requestContext?.http?.method || 'GET';
  const path = event.rawPath || '/';
  const engine = getEngine();

  if (method === 'GET' && path.endsWith('/state')) return json(200, await engine.getState());
  if (method === 'GET' && path.endsWith('/health')) return json(200, { ok: true, t: Date.now() });

  const key = event.headers?.['x-demo-key'];
  if (!process.env.DEMO_KEY || key !== process.env.DEMO_KEY) return json(403, { error: 'wrong or missing demo key' });
  let body = {};
  try {
    if (event.body) body = JSON.parse(event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body);
  } catch {
    return json(400, { error: 'bad json' });
  }
  if (method === 'POST' && path.endsWith('/fog/override')) return json(200, await engine.setFogOverride(body.visibility, body.minutes || 120));
  if (method === 'POST' && path.endsWith('/fog/clear')) {
    await engine.clearFogOverride();
    return json(200, { ok: true });
  }
  if (method === 'POST' && path.endsWith('/fog/refresh')) return json(200, await engine.refreshFogForecast());
  if (method === 'POST' && path.endsWith('/reset')) {
    await engine.reset();
    return json(200, { ok: true });
  }
  return json(404, { error: 'not found' });
};
