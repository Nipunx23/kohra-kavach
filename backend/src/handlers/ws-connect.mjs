// WebSocket $connect: wss://.../prod?role=driver&lang=hi&vid=abc123
import { getEngine } from '../lib/runtime.mjs';

export const handler = async (event) => {
  await getEngine().connect(event.requestContext.connectionId, event.queryStringParameters || {});
  return { statusCode: 200 };
};
