// WebSocket $default route. Messages from phones:
//   { action: "pos",    lat, lon, speed, heading, accuracy, t, segKey? }   once a second
//   { action: "report", type: "HARD_STOP" | "STOPPED" | "CLEAR", lat, lon, heading, vBefore, impact }
//   { action: "hello",  lang, role, vid, label }
//   { action: "ping",   t }
import { getEngine } from '../lib/runtime.mjs';

export const handler = async (event) => {
  const id = event.requestContext.connectionId;
  let msg;
  try {
    msg = JSON.parse(event.body || '{}');
  } catch {
    return { statusCode: 400, body: 'bad json' };
  }
  const engine = getEngine();
  switch (msg.action) {
    case 'pos':
      await engine.position(id, msg);
      break;
    case 'report':
      await engine.report(id, msg);
      break;
    case 'hello':
      await engine.hello(id, msg);
      break;
    case 'ping':
      await engine.ping(id, msg);
      break;
    default:
      break;
  }
  return { statusCode: 200 };
};
