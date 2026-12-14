// The Store in DynamoDB: one on-demand table, keyed by `pk` and `sk`.
//
//   pk            sk            what
//   P#<poll>      M             the poll (`poll`), its creator key's hash, `n` (seq: its
//                               changes), `b` (ballots), the last count (`cache`, at seq
//                               `cn`), `bd` (when the next broadcast is due), `deleted`,
//                               expiresAt (90 days after it was last opened)
//   P#<poll>      V#<voter>     a ballot: `ch` (option ids), ipHash, at
//   P#<poll>      I#<ipHash>    how many ballots came from one IP address (`c`)
//   P#<poll>      C#<conn>      someone with the poll open: voter, admin, expiresAt
//   C#<conn>      C             a connection: its poll, IP hash, rate-limit window, and
//                               once joined its voter and role
//   IP#<hash>     C#<conn>      counts connections per IP address
//   BREAKER       S             the cost breaker's state (breaker/lambda.ts)
//
// Casting a ballot is a transaction: the poll must be open and have room, and the IP
// address under its cap, for the ballot to be written. Then `n` goes up, so a snapshot
// that read n ≥ this ballot's seq counted it (protocol.ts, "seq").
//
// Ballots and connections have no expiry of their own. When a poll's M item expires
// (DynamoDB's TTL deletes it), the cleanup function sees that in the table's stream and
// deletes the rest of the poll (cleanup/lambda.ts). Connection items expire on their own,
// in case a disconnect was missed.

import {
  CreateTableCommand, DescribeTableCommand, UpdateTimeToLiveCommand, type DynamoDBClient,
} from '@aws-sdk/client-dynamodb'
import {
  BatchWriteCommand, DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand,
  QueryCommand, TransactWriteCommand, UpdateCommand, type NativeAttributeValue,
} from '@aws-sdk/lib-dynamodb'
import { LIMITS, isOpen, type Poll } from '@instapoll/shared'
import {
  CONNECTION_TTL_MS, DAY_MS,
  type Ballot, type CastResult, type ConnectionRecord, type CountedResults, type PollConnection,
  type Store, type StoredPoll, type WithdrawResult,
} from './types'

type Row = Record<string, NativeAttributeValue>

const P = (poll: string) => `P#${poll}`
const C = (conn: string) => `C#${conn}`
const IP = (hash: string) => `IP#${hash}`
const V = (voter: string) => `V#${voter}`
const META = 'M'
const seconds = (ms: number) => Math.floor(ms / 1000)
const retention = (now: number) => seconds(now + LIMITS.retentionDays * DAY_MS)
const windowOf = (now: number) => Math.floor(now / (LIMITS.rateWindowSeconds * 1000))
const isConditionFailure = (err: unknown) => (err as { name?: string })?.name === 'ConditionalCheckFailedException'
const cancelReasons = (err: unknown): string[] | null =>
  (err as { name?: string })?.name === 'TransactionCanceledException'
    ? ((err as { CancellationReasons?: { Code?: string }[] }).CancellationReasons ?? []).map(r => r.Code ?? 'None')
    : null

/** The poll is there, not deleted, and taking votes (aliases #p, #d; value :now). */
const OPEN = 'attribute_exists(pk) AND attribute_not_exists(#d) AND attribute_not_exists(#p.closedAt) AND (attribute_not_exists(#p.closesAt) OR #p.closesAt > :now)'

export class DynamoStore implements Store {
  private db: DynamoDBDocumentClient

  constructor(client: DynamoDBClient, private table: string) {
    this.db = DynamoDBDocumentClient.from(client, { marshallOptions: { removeUndefinedValues: true } })
  }

  // ─── connections ──────────────────────────────────────────────────────────

  async addConnection({ id, poll, ipHash, now }: { id: string; poll: string; ipHash: string; now: number }) {
    const expiresAt = seconds(now + CONNECTION_TTL_MS)
    await Promise.all([
      this.put({ pk: C(id), sk: 'C', poll, ipHash, connectedAt: now, rw: windowOf(now), rc: 0, expiresAt }),
      this.put({ pk: IP(ipHash), sk: C(id), expiresAt }),
    ])
  }

  async removeConnection(id: string): Promise<ConnectionRecord | null> {
    const res = await this.db.send(new DeleteCommand({ TableName: this.table, Key: { pk: C(id), sk: 'C' }, ReturnValues: 'ALL_OLD' }))
    const row = res.Attributes
    if (!row) return null
    await Promise.all([
      this.delete({ pk: IP(row.ipHash), sk: C(id) }),
      this.delete({ pk: P(row.poll), sk: C(id) }),
    ])
    return toConnection(row)
  }

  async useConnection(id: string, now: number) {
    const w = windowOf(now)
    const Key = { pk: C(id), sk: 'C' }
    try {
      // The usual case: same window, under the limit.
      const res = await this.db.send(new UpdateCommand({
        TableName: this.table, Key,
        UpdateExpression: 'SET rc = rc + :one',
        ConditionExpression: 'attribute_exists(pk) AND rw = :w AND rc < :max',
        ExpressionAttributeValues: { ':one': 1, ':w': w, ':max': LIMITS.maxMessagesPerWindow },
        ReturnValues: 'ALL_NEW',
      }))
      return { conn: toConnection(res.Attributes!), allowed: true }
    } catch (err) {
      if (!isConditionFailure(err)) throw err
    }
    try {
      // A new window starts its count again.
      const res = await this.db.send(new UpdateCommand({
        TableName: this.table, Key,
        UpdateExpression: 'SET rw = :w, rc = :one',
        ConditionExpression: 'attribute_exists(pk) AND rw < :w',
        ExpressionAttributeValues: { ':one': 1, ':w': w },
        ReturnValues: 'ALL_NEW',
      }))
      return { conn: toConnection(res.Attributes!), allowed: true }
    } catch (err) {
      if (!isConditionFailure(err)) throw err
    }
    // Over the limit, or unknown.
    const row = await this.get({ pk: C(id), sk: 'C' })
    return row ? { conn: toConnection(row), allowed: false } : null
  }

  async joinPoll(conn: { id: string; poll: string }, who: { voter: string; admin: boolean }, now: number) {
    try {
      await this.db.send(new UpdateCommand({
        TableName: this.table, Key: { pk: C(conn.id), sk: 'C' },
        UpdateExpression: 'SET voter = :v, #a = :a',
        ConditionExpression: 'attribute_exists(pk)',
        ExpressionAttributeNames: { '#a': 'admin' },
        ExpressionAttributeValues: { ':v': who.voter, ':a': who.admin },
      }))
    } catch (err) {
      if (isConditionFailure(err)) return // already gone
      throw err
    }
    await this.put({ pk: P(conn.poll), sk: C(conn.id), voter: who.voter, admin: who.admin, expiresAt: seconds(now + CONNECTION_TTL_MS) })
  }

  async listConnections(poll: string, now: number): Promise<PollConnection[]> {
    const rows = await this.query(P(poll), 'C#', { consistent: true })
    return rows
      .filter(r => r.expiresAt > seconds(now))
      .map(r => ({ id: String(r.sk).slice(2), voter: String(r.voter), admin: !!r.admin }))
  }

  async countConnections(poll: string, now: number) {
    const rows = await this.query(P(poll), 'C#', { projection: 'expiresAt', consistent: true })
    return rows.filter(r => r.expiresAt > seconds(now)).length
  }

  async countConnectionsFromIp(ipHash: string, now: number) {
    const rows = await this.query(IP(ipHash), 'C#', { projection: 'expiresAt' })
    return rows.filter(r => r.expiresAt > seconds(now)).length
  }

  // ─── polls ────────────────────────────────────────────────────────────────

  async createPoll(poll: Poll, keyHash: string, now: number) {
    try {
      await this.db.send(new PutCommand({
        TableName: this.table,
        Item: { pk: P(poll.id), sk: META, poll, keyHash, n: 0, b: 0, expiresAt: retention(now) },
        ConditionExpression: 'attribute_not_exists(pk)',
      }))
      return true
    } catch (err) {
      if (isConditionFailure(err)) return false
      throw err
    }
  }

  async getPoll(id: string): Promise<StoredPoll | null> {
    const row = await this.get({ pk: P(id), sk: META }, true)
    if (!row) return null
    return {
      poll: row.poll as Poll, keyHash: row.keyHash, seq: Number(row.n), ballots: Number(row.b),
      ...(row.deleted ? { deleted: true } : {}),
      ...(typeof row.cache === 'string' ? { cache: JSON.parse(row.cache) as CountedResults } : {}),
    }
  }

  async touchPoll(id: string, now: number) {
    await this.ifAllowed(new UpdateCommand({
      TableName: this.table, Key: { pk: P(id), sk: META },
      UpdateExpression: 'SET expiresAt = :e',
      // At most about once a day: only when a day of the retention period has gone by.
      ConditionExpression: 'attribute_exists(pk) AND attribute_not_exists(#d) AND expiresAt < :soon',
      ExpressionAttributeNames: { '#d': 'deleted' },
      ExpressionAttributeValues: { ':e': retention(now), ':soon': retention(now - DAY_MS) },
    }))
  }

  async updatePoll(id: string, change: (poll: Poll) => Poll) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const stored = await this.getPoll(id)
      if (!stored || stored.deleted) return null
      const poll = change(structuredClone(stored.poll))
      try {
        const res = await this.db.send(new UpdateCommand({
          TableName: this.table, Key: { pk: P(id), sk: META },
          UpdateExpression: 'SET #p = :p, #n = #n + :one',
          ConditionExpression: 'attribute_exists(pk) AND attribute_not_exists(#d) AND #n = :seq',
          ExpressionAttributeNames: { '#p': 'poll', '#n': 'n', '#d': 'deleted' },
          ExpressionAttributeValues: { ':p': poll, ':one': 1, ':seq': stored.seq },
          ReturnValues: 'UPDATED_NEW',
        }))
        return { poll, seq: Number(res.Attributes!.n) }
      } catch (err) {
        if (!isConditionFailure(err)) throw err // someone voted meanwhile: read again
      }
    }
    throw new Error(`poll ${id} kept changing`)
  }

  async deletePoll(id: string, now: number) {
    await this.ifAllowed(new UpdateCommand({
      TableName: this.table, Key: { pk: P(id), sk: META },
      UpdateExpression: 'SET #d = :true, expiresAt = :now REMOVE #c, cn',
      ConditionExpression: 'attribute_exists(pk)',
      ExpressionAttributeNames: { '#d': 'deleted', '#c': 'cache' },
      ExpressionAttributeValues: { ':true': true, ':now': seconds(now) },
    }))
  }

  async deletePollData(id: string) {
    const rows = await this.query(P(id), '', { projection: 'pk, sk' })
    await this.batchWrite(rows.map(r => ({ DeleteRequest: { Key: { pk: r.pk, sk: r.sk } } })))
  }

  // ─── ballots ──────────────────────────────────────────────────────────────

  async getBallot(poll: string, voter: string) {
    const row = await this.get({ pk: P(poll), sk: V(voter) }, true)
    return row ? (row.ch as string[]) : null
  }

  async castBallot(poll: string, voter: string, ipHash: string, choices: string[], now: number): Promise<CastResult> {
    const ballot = { pk: P(poll), sk: V(voter), ch: choices, ipHash, at: now }
    const open = {
      TableName: this.table, Key: { pk: P(poll), sk: META },
      ExpressionAttributeNames: { '#d': 'deleted', '#p': 'poll', '#b': 'b' },
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const isNew = (await this.getBallot(poll, voter)) === null
      try {
        await this.db.send(new TransactWriteCommand({
          TransactItems: isNew
            ? [
                { ConditionCheck: { ...open, ConditionExpression: `${OPEN} AND #b < :max`, ExpressionAttributeValues: { ':now': now, ':max': LIMITS.maxBallotsPerPoll } } },
                { Put: { TableName: this.table, Item: ballot, ConditionExpression: 'attribute_not_exists(pk)' } },
                {
                  Update: {
                    TableName: this.table, Key: { pk: P(poll), sk: `I#${ipHash}` },
                    UpdateExpression: 'ADD #c :one',
                    ConditionExpression: 'attribute_not_exists(#c) OR #c < :max',
                    ExpressionAttributeNames: { '#c': 'c' },
                    ExpressionAttributeValues: { ':one': 1, ':max': LIMITS.maxBallotsPerIp },
                  },
                },
              ]
            : [
                { ConditionCheck: { ...open, ExpressionAttributeNames: { '#d': 'deleted', '#p': 'poll' }, ConditionExpression: OPEN, ExpressionAttributeValues: { ':now': now } } },
                { Put: { TableName: this.table, Item: ballot, ConditionExpression: 'attribute_exists(pk)' } },
              ],
        }))
      } catch (err) {
        const reasons = cancelReasons(err)
        if (!reasons) throw err
        if (reasons[0] === 'ConditionalCheckFailed') return { ok: false, reason: await this.whyClosed(poll, now) }
        if (reasons[2] === 'ConditionalCheckFailed') return { ok: false, reason: 'ip-limit' }
        continue // the ballot appeared or vanished meanwhile (another tab): try again
      }
      const seq = await this.countChange(poll, isNew ? 1 : 0)
      return seq === null ? { ok: false, reason: 'gone' } : { ok: true, seq }
    }
    throw new Error('ballot kept changing')
  }

  async withdrawBallot(poll: string, voter: string, now: number): Promise<WithdrawResult> {
    try {
      await this.db.send(new TransactWriteCommand({
        TransactItems: [
          {
            ConditionCheck: {
              TableName: this.table, Key: { pk: P(poll), sk: META }, ConditionExpression: OPEN,
              ExpressionAttributeNames: { '#d': 'deleted', '#p': 'poll' }, ExpressionAttributeValues: { ':now': now },
            },
          },
          { Delete: { TableName: this.table, Key: { pk: P(poll), sk: V(voter) }, ConditionExpression: 'attribute_exists(pk)' } },
        ],
      }))
    } catch (err) {
      const reasons = cancelReasons(err)
      if (!reasons) throw err
      if (reasons[0] === 'ConditionalCheckFailed') {
        const why = await this.whyClosed(poll, now)
        return { ok: false, reason: why === 'closed' ? 'closed' : 'gone' }
      }
      // No ballot to take back: nothing changed.
      const stored = await this.getPoll(poll)
      return stored ? { ok: true, seq: stored.seq } : { ok: false, reason: 'gone' }
    }
    const seq = await this.countChange(poll, -1)
    return seq === null ? { ok: false, reason: 'gone' } : { ok: true, seq }
  }

  async listBallots(poll: string): Promise<Ballot[]> {
    const rows = await this.query(P(poll), 'V#', { projection: 'sk, ch', consistent: true })
    return rows.map(r => ({ voter: String(r.sk).slice(2), choices: r.ch as string[] }))
  }

  // ─── counting and broadcasting ────────────────────────────────────────────

  async saveResults(poll: string, counted: CountedResults) {
    await this.ifAllowed(new UpdateCommand({
      TableName: this.table, Key: { pk: P(poll), sk: META },
      UpdateExpression: 'SET #c = :c, cn = :seq',
      ConditionExpression: 'attribute_exists(pk) AND attribute_not_exists(#d) AND (attribute_not_exists(cn) OR cn <= :seq)',
      ExpressionAttributeNames: { '#c': 'cache', '#d': 'deleted' },
      ExpressionAttributeValues: { ':c': JSON.stringify(counted), ':seq': counted.seq },
    }))
  }

  async claimBroadcast(poll: string, now: number, due: number) {
    return this.ifAllowed(new UpdateCommand({
      TableName: this.table, Key: { pk: P(poll), sk: META },
      UpdateExpression: 'SET bd = :due',
      ConditionExpression: 'attribute_exists(pk) AND (attribute_not_exists(bd) OR bd <= :now)',
      ExpressionAttributeValues: { ':due': due, ':now': now },
    }))
  }

  // ─── helpers ──────────────────────────────────────────────────────────────

  /** Counts a change in seq (and `ballots` by `delta`); null if the poll is gone. */
  private async countChange(poll: string, delta: number): Promise<number | null> {
    try {
      const res = await this.db.send(new UpdateCommand({
        TableName: this.table, Key: { pk: P(poll), sk: META },
        UpdateExpression: 'ADD #n :one, #b :delta',
        ConditionExpression: 'attribute_exists(pk)',
        ExpressionAttributeNames: { '#n': 'n', '#b': 'b' },
        ExpressionAttributeValues: { ':one': 1, ':delta': delta },
        ReturnValues: 'UPDATED_NEW',
      }))
      return Number(res.Attributes!.n)
    } catch (err) {
      if (isConditionFailure(err)) return null
      throw err
    }
  }

  /** Why a poll refused a ballot. */
  private async whyClosed(poll: string, now: number): Promise<'closed' | 'ballot-limit' | 'gone'> {
    const stored = await this.getPoll(poll)
    if (!stored || stored.deleted) return 'gone'
    if (!isOpen(stored.poll, now)) return 'closed'
    return 'ballot-limit'
  }

  /** Runs a conditional update; false when its condition didn't hold. */
  private async ifAllowed(cmd: UpdateCommand): Promise<boolean> {
    try {
      await this.db.send(cmd)
      return true
    } catch (err) {
      if (isConditionFailure(err)) return false
      throw err
    }
  }

  private async get(Key: Row, consistent = false) {
    const res = await this.db.send(new GetCommand({ TableName: this.table, Key, ConsistentRead: consistent }))
    return res.Item ?? null
  }

  private put(Item: Row) {
    return this.db.send(new PutCommand({ TableName: this.table, Item }))
  }

  private delete(Key: Row) {
    return this.db.send(new DeleteCommand({ TableName: this.table, Key }))
  }

  private async query(pk: string, skPrefix: string, opts: { projection?: string; consistent?: boolean } = {}) {
    const rows: Row[] = []
    let ExclusiveStartKey: Row | undefined
    const names: Record<string, string> = {}
    const projection = opts.projection?.split(',').map(s => s.trim()).map(a => {
      names[`#${a}`] = a
      return `#${a}`
    }).join(', ')
    do {
      const res = await this.db.send(new QueryCommand({
        TableName: this.table,
        KeyConditionExpression: skPrefix ? 'pk = :pk AND begins_with(sk, :sk)' : 'pk = :pk',
        ExpressionAttributeValues: skPrefix ? { ':pk': pk, ':sk': skPrefix } : { ':pk': pk },
        ...(projection ? { ProjectionExpression: projection, ExpressionAttributeNames: names } : {}),
        ConsistentRead: opts.consistent ?? false,
        ExclusiveStartKey,
      }))
      rows.push(...(res.Items ?? []))
      ExclusiveStartKey = res.LastEvaluatedKey
    } while (ExclusiveStartKey)
    return rows
  }

  /** BatchWriteItem takes 25 requests at a time and may hand some back: retry those. */
  private async batchWrite(requests: NonNullable<ConstructorParameters<typeof BatchWriteCommand>[0]['RequestItems']>[string]) {
    const groups: (typeof requests)[] = []
    for (let i = 0; i < requests.length; i += 25) groups.push(requests.slice(i, i + 25))
    for (let i = 0; i < groups.length; i += 8) {
      await Promise.all(groups.slice(i, i + 8).map(async group => {
        let pending = group
        for (let attempt = 0; pending.length; attempt++) {
          if (attempt > 0) await new Promise(r => setTimeout(r, Math.min(1000, 50 * 2 ** attempt)))
          if (attempt > 8) throw new Error(`DynamoDB kept ${pending.length} writes unprocessed`)
          const res = await this.db.send(new BatchWriteCommand({ RequestItems: { [this.table]: pending } }))
          pending = res.UnprocessedItems?.[this.table] ?? []
        }
      }))
    }
  }
}

function toConnection(row: Row): ConnectionRecord {
  return {
    id: String(row.pk).slice(2), poll: row.poll, ipHash: row.ipHash, connectedAt: Number(row.connectedAt),
    ...(typeof row.voter === 'string' ? { voter: row.voter, admin: !!row.admin } : {}),
  }
}

/** Creates the table as the SAM template does (for tests and local development). */
export async function createTable(client: DynamoDBClient, table: string) {
  await client.send(new CreateTableCommand({
    TableName: table,
    BillingMode: 'PAY_PER_REQUEST',
    AttributeDefinitions: [{ AttributeName: 'pk', AttributeType: 'S' }, { AttributeName: 'sk', AttributeType: 'S' }],
    KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }, { AttributeName: 'sk', KeyType: 'RANGE' }],
  }))
  for (let i = 0; i < 50; i++) {
    const { Table } = await client.send(new DescribeTableCommand({ TableName: table }))
    if (Table?.TableStatus === 'ACTIVE') break
    await new Promise(r => setTimeout(r, 100))
  }
  await client.send(new UpdateTimeToLiveCommand({
    TableName: table, TimeToLiveSpecification: { AttributeName: 'expiresAt', Enabled: true },
  })).catch(() => {}) // DynamoDB Local accepts this; nothing depends on it locally
}
