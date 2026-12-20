import { getEngine } from '../lib/runtime.mjs';

export const handler = async (event) => {
  await getEngine().disconnect(event.requestContext.connectionId);
  return { statusCode: 200 };
};
