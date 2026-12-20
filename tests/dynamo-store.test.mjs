// Runs the engine against the real DynamoStore code with a fake DynamoDB document client
// that understands the exact expressions the store sends. Catches expression bugs before
// they show up at 2 AM after a deploy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createCorridor } from '../web/shared/corridor.js';
import { Engine } from '../web/shared/engine.js';
import { DynamoStore } from '../backend/src/lib/store-dynamo.mjs';

const KEYS = {
  conns: ['connectionId'],
  hazards: ['segKey', 'hazardId'],
  fog: ['corridorId', 'bucket'],
};

class FakeDocClient {
  constructor() {
    this.tables = { conns: new Map(), hazards: new Map(), fog: new Map() };
    this.calls = 0;
  }
  key(table, k) {
    return KEYS[table].map((f) => JSON.stringify(k[f])).join('|');
  }
  resolveNames(expr, names = {}) {
    return expr.replace(/#\w+/g, (m) => names[m] ?? m);
  }
  async send(cmd) {
    this.calls++;
    const name = cmd.constructor.name;
    const i = cmd.input;
    const t = i.TableName || Object.keys(i.RequestItems || {})[0];
    const tbl = this.tables[t];
    if (!tbl) throw new Error(`unknown table ${t}`);
    const clone = (o) => (o ? JSON.parse(JSON.stringify(o)) : o);
    switch (name) {
      case 'GetCommand':
        return { Item: clone(tbl.get(this.key(t, i.Key))) };
      case 'PutCommand':
        for (const [k, v] of Object.entries(i.Item)) if (v === undefined) delete i.Item[k];
        tbl.set(this.key(t, i.Item), clone(i.Item));
        return {};
      case 'DeleteCommand':
        tbl.delete(this.key(t, i.Key));
        return {};
      case 'UpdateCommand': {
        const k = this.key(t, i.Key);
        const item = tbl.get(k) || clone(i.Key);
        const expr = i.UpdateExpression;
        const setPart = (expr.match(/SET (.*?)(?: REMOVE |$)/) || [])[1];
        const remPart = (expr.match(/REMOVE (.*)$/) || [])[1];
        if (setPart) {
          for (const a of setPart.split(',').map((s) => s.trim())) {
            const [n, v] = a.split('=').map((s) => s.trim());
            assert.ok(n in i.ExpressionAttributeNames, `name ${n}`);
            assert.ok(v in i.ExpressionAttributeValues, `value ${v}`);
            item[i.ExpressionAttributeNames[n]] = clone(i.ExpressionAttributeValues[v]);
          }
        }
        if (remPart) for (const n of remPart.split(',').map((s) => s.trim())) delete item[i.ExpressionAttributeNames[n]];
        tbl.set(k, item);
        return {};
      }
      case 'ScanCommand':
        return { Items: [...tbl.values()].map(clone) };
      case 'QueryCommand': {
        const kc = this.resolveNames(i.KeyConditionExpression, i.ExpressionAttributeNames);
        const v = i.ExpressionAttributeValues;
        let items = [...tbl.values()];
        const eq = kc.match(/^(\w+) = (:\w+)/);
        items = items.filter((it) => it[eq[1]] === v[eq[2]]);
        const btw = kc.match(/AND (\w+) BETWEEN (:\w+) AND (:\w+)/);
        if (btw) items = items.filter((it) => it[btw[1]] >= v[btw[2]] && it[btw[1]] <= v[btw[3]]);
        if (i.FilterExpression) {
          const f = this.resolveNames(i.FilterExpression, i.ExpressionAttributeNames).match(/^(\w+) >= (:\w+)$/);
          items = items.filter((it) => it[f[1]] >= v[f[2]]);
        }
        const sortKey = i.IndexName === 'bySeg' ? 'chainage' : KEYS[t][1];
        if (sortKey) items.sort((a, b) => (a[sortKey] > b[sortKey] ? 1 : -1));
        if (i.ScanIndexForward === false) items.reverse();
        if (i.Limit) items = items.slice(0, i.Limit);
        return { Items: items.map(clone) };
      }
      case 'BatchWriteCommand':
        for (const r of i.RequestItems[t]) tbl.delete(this.key(t, r.DeleteRequest.Key));
        return {};
      default:
        throw new Error(`unhandled ${name}`);
    }
  }
}

const data = JSON.parse(readFileSync(new URL('../web/data/corridor-yex.json', import.meta.url), 'utf8'));
const corridor = createCorridor(data);
const S = 'YEX#S';
const at = (segKey, km) => {
  const c = corridor.chainageAtKm(segKey, km);
  const [lat, lon] = corridor.pointAt(segKey, c);
  return { lat, lon, heading: corridor.bearingAt(segKey, c) };
};

test('DynamoStore: full warning flow through the real store code', async () => {
  const store = new DynamoStore({ connTable: 'conns', hazardTable: 'hazards', fogTable: 'fog' });
  store.ddb = new FakeDocClient();
  const inbox = new Map();
  const nowRef = { t: 1_700_000_000_000 };
  const push = async (id, msg) => {
    if (!inbox.has(id)) inbox.set(id, []);
    inbox.get(id).push(msg);
    return id !== 'gone';
  };
  const engine = new Engine({ store, push, corridor, now: () => nowRef.t });

  await engine.setFogOverride(40, 30);
  for (const id of ['stopper', 'behind', 'gone']) await engine.connect(id, { role: 'sim', lang: 'en' });
  await engine.position('behind', { ...at(S, 125.5), speed: 22 });
  await engine.position('gone', { ...at(S, 126), speed: 22 });
  const res = await engine.report('stopper', { type: 'HARD_STOP', ...at(S, 127) });
  assert.ok(res.hazard);
  const msgs = inbox.get('behind').filter((m) => m.type === 'hazards');
  assert.equal(msgs.at(-1).hazards.length, 1);
  assert.equal(msgs.at(-1).fog.visibility, 40);
  assert.equal(await store.getConn('gone'), null, 'gone connection removed after a 410');

  nowRef.t += 5000;
  await engine.position('behind', { ...at(S, 126.95), speed: 0 }); // joins the queue
  const st = await engine.getState();
  assert.equal(st.hazards.length, 1);
  assert.ok(corridor.chainageAtKm(S, 127) - st.hazards[0].tail > 30, 'queue tail moved back');
  assert.ok(st.events.length >= 3, 'events logged');
  assert.ok(st.events.every((e) => e.text), 'events have text');
  const conn = await store.getConn('behind');
  assert.equal(conn.stoppedSince, nowRef.t);

  nowRef.t += 5000;
  await engine.position('behind', { ...at(S, 126.95), speed: 15 });
  assert.equal((await store.getConn('behind')).stoppedSince, undefined, 'REMOVE works');

  await engine.reset();
  const st2 = await engine.getState();
  assert.equal(st2.hazards.length, 0);
  assert.equal(st2.events.length, 1); // only the "reset" event
  await engine.clearFogOverride();
  assert.equal((await engine.fogAt(S, 1000)).source, 'none');
});
