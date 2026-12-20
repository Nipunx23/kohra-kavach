// DynamoDB implementation of the store interface used by web/shared/engine.js.
// Tables (see template.yaml):
//   Connections  PK connectionId           GSI bySeg (segKey, chainage)  -> "who is on this carriageway, where"
//   Hazards      PK segKey, SK hazardId    (+ event log rows under segKey = "EVENTS")
//   Fog          PK corridorId, SK bucket  (10 km buckets; -1 = manual override; 1000+b = crowd signal)

import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
  DeleteCommand,
  QueryCommand,
  ScanCommand,
  BatchWriteCommand,
} from '@aws-sdk/lib-dynamodb';

const EVENTS_PK = 'EVENTS';

export class DynamoStore {
  constructor({ connTable, hazardTable, fogTable, client } = {}) {
    this.connTable = connTable;
    this.hazardTable = hazardTable;
    this.fogTable = fogTable;
    this.ddb = DynamoDBDocumentClient.from(client || new DynamoDBClient({}), {
      marshallOptions: { removeUndefinedValues: true },
    });
  }

  async queryAll(input) {
    const items = [];
    let ExclusiveStartKey;
    do {
      const r = await this.ddb.send(new QueryCommand({ ...input, ExclusiveStartKey }));
      items.push(...(r.Items || []));
      ExclusiveStartKey = r.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return items;
  }

  // ------------------------------------------------------------ connections
  async getConn(id) {
    const r = await this.ddb.send(new GetCommand({ TableName: this.connTable, Key: { connectionId: id } }));
    return r.Item || null;
  }

  async putConn(item) {
    await this.ddb.send(new PutCommand({ TableName: this.connTable, Item: item }));
  }

  async updateConn(id, fields) {
    const sets = [];
    const removes = [];
    const names = {};
    const values = {};
    let i = 0;
    for (const [k, v] of Object.entries(fields)) {
      if (k === 'connectionId') continue;
      const nk = `#f${i}`;
      names[nk] = k;
      if (v === null || v === undefined) {
        removes.push(nk);
      } else {
        const vk = `:v${i}`;
        values[vk] = v;
        sets.push(`${nk} = ${vk}`);
      }
      i++;
    }
    if (!sets.length && !removes.length) return;
    let expr = '';
    if (sets.length) expr += `SET ${sets.join(', ')}`;
    if (removes.length) expr += `${expr ? ' ' : ''}REMOVE ${removes.join(', ')}`;
    const input = {
      TableName: this.connTable,
      Key: { connectionId: id },
      UpdateExpression: expr,
      ExpressionAttributeNames: names,
    };
    if (Object.keys(values).length) input.ExpressionAttributeValues = values;
    await this.ddb.send(new UpdateCommand(input));
  }

  async deleteConn(id) {
    await this.ddb.send(new DeleteCommand({ TableName: this.connTable, Key: { connectionId: id } }));
  }

  async listConns() {
    const items = [];
    let ExclusiveStartKey;
    do {
      const r = await this.ddb.send(new ScanCommand({ TableName: this.connTable, ExclusiveStartKey }));
      items.push(...(r.Items || []));
      ExclusiveStartKey = r.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return items;
  }

  async queryConnsBySeg(segKey, minC, maxC, since) {
    return this.queryAll({
      TableName: this.connTable,
      IndexName: 'bySeg',
      KeyConditionExpression: '#s = :s AND #c BETWEEN :a AND :b',
      FilterExpression: '#ls >= :t',
      ExpressionAttributeNames: { '#s': 'segKey', '#c': 'chainage', '#ls': 'lastSeen' },
      ExpressionAttributeValues: { ':s': segKey, ':a': minC, ':b': maxC, ':t': since },
    });
  }

  // ------------------------------------------------------------ hazards
  async getHazard(segKey, hazardId) {
    const r = await this.ddb.send(new GetCommand({ TableName: this.hazardTable, Key: { segKey, hazardId } }));
    return r.Item || null;
  }

  async putHazard(h) {
    await this.ddb.send(new PutCommand({ TableName: this.hazardTable, Item: h }));
  }

  async listHazards(segKey) {
    return this.queryAll({
      TableName: this.hazardTable,
      KeyConditionExpression: '#s = :s',
      ExpressionAttributeNames: { '#s': 'segKey' },
      ExpressionAttributeValues: { ':s': segKey },
    });
  }

  // ------------------------------------------------------------ event log
  async putEvent(e) {
    const { segKey, ...rest } = e;
    await this.ddb.send(
      new PutCommand({
        TableName: this.hazardTable,
        Item: { ...rest, evSegKey: segKey, segKey: EVENTS_PK, hazardId: e.eventId },
      })
    );
  }

  async listEvents(limit = 25) {
    const r = await this.ddb.send(
      new QueryCommand({
        TableName: this.hazardTable,
        KeyConditionExpression: '#s = :s',
        ExpressionAttributeNames: { '#s': 'segKey' },
        ExpressionAttributeValues: { ':s': EVENTS_PK },
        ScanIndexForward: false,
        Limit: limit,
      })
    );
    return (r.Items || []).map(({ segKey, hazardId, evSegKey, ...rest }) => ({ ...rest, segKey: evSegKey }));
  }

  async deleteAllEvents() {
    const items = await this.queryAll({
      TableName: this.hazardTable,
      KeyConditionExpression: '#s = :s',
      ExpressionAttributeNames: { '#s': 'segKey', '#h': 'hazardId' },
      ExpressionAttributeValues: { ':s': EVENTS_PK },
      ProjectionExpression: '#s, #h',
    });
    for (let i = 0; i < items.length; i += 25) {
      const chunk = items.slice(i, i + 25);
      await this.ddb.send(
        new BatchWriteCommand({
          RequestItems: {
            [this.hazardTable]: chunk.map((it) => ({ DeleteRequest: { Key: { segKey: it.segKey, hazardId: it.hazardId } } })),
          },
        })
      );
    }
  }

  // ------------------------------------------------------------ fog
  async listFog(corridorId) {
    return this.queryAll({
      TableName: this.fogTable,
      KeyConditionExpression: '#c = :c',
      ExpressionAttributeNames: { '#c': 'corridorId' },
      ExpressionAttributeValues: { ':c': corridorId },
    });
  }

  async putFog(item) {
    await this.ddb.send(new PutCommand({ TableName: this.fogTable, Item: item }));
  }

  async deleteFog(corridorId, bucket) {
    await this.ddb.send(new DeleteCommand({ TableName: this.fogTable, Key: { corridorId, bucket } }));
  }
}
