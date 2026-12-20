// Builds one Engine per Lambda container (reused across invocations).

import { readFileSync } from 'node:fs';
import { ApiGatewayManagementApiClient, PostToConnectionCommand } from '@aws-sdk/client-apigatewaymanagementapi';
import { Engine } from '../shared/engine.js';
import { createCorridor } from '../shared/corridor.js';
import { DynamoStore } from './store-dynamo.mjs';

let engine;

export function makePush(endpoint) {
  const client = new ApiGatewayManagementApiClient({ endpoint });
  return async (connectionId, msg) => {
    try {
      await client.send(new PostToConnectionCommand({ ConnectionId: connectionId, Data: Buffer.from(JSON.stringify(msg)) }));
      return true;
    } catch (e) {
      if (e.name === 'GoneException' || e.$metadata?.httpStatusCode === 410) return false; // phone went away
      throw e;
    }
  };
}

export function getEngine() {
  if (engine) return engine;
  const data = JSON.parse(readFileSync(new URL('../data/corridor-yex.json', import.meta.url), 'utf8'));
  engine = new Engine({
    store: new DynamoStore({
      connTable: process.env.CONN_TABLE,
      hazardTable: process.env.HAZARD_TABLE,
      fogTable: process.env.FOG_TABLE,
    }),
    push: makePush(process.env.WS_ENDPOINT),
    corridor: createCorridor(data),
    log: (...args) => console.log(...args),
  });
  return engine;
}

export const json = (statusCode, body) => ({
  statusCode,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  body: JSON.stringify(body),
});
