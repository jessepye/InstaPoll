// The realtime service: what happens when a browser connects, sends a message, or
// leaves. Written against a Store and a Sender so the same code runs in Lambda (behind
// API Gateway's WebSocket API, with DynamoDB) and locally (a plain WebSocket server, in
// memory). docs/architecture.md has the whole picture.
//
// Every browser message is validated (parseClientMessage) and counted against the
// connection's rate limit before anything else.
//
// Live updates are gathered. API Gateway bills every message, including every copy sent
// out, so telling a room of 500 about each of 500 votes would be 250,000 messages. After
// a vote (or someone arriving or leaving) the function claims the poll's next broadcast,
// waits a moment (longer in a bigger room: pace()), then counts and sends everyone one
// snapshot. Anything that changes meanwhile finds that broadcast already due and is
// carried by it. A room's copies stay near BROADCAST_COPIES_PER_SECOND whatever the
// voting rate. The creator's changes (close, reopen, who sees results) go out at once.

import { createHash } from 'node:crypto'
import {
  LIMITS, canSeeResults, isOpen, isPollId, normalizeBallot, parseClientMessage, pollFromDraft, tally,
  type ClientMessage, type ErrorCode, type Poll, type ServerMessage, type Snapshot,
} from '@instapoll/shared'
import {
  hashCreatorKey, hashVoter,
  type ConnectionRecord, type CountedResults, type Store, type StoredPoll,
} from '../store/types'
import type { Sender } from './sender'

export interface RealtimeConfig {
  /** The kill switch: refuse every new connection. */
  disabled: boolean
  /** Sites whose pages may connect (the browser's Origin header). Empty allows any. */
  allowedOrigins: string[]
  /** Mixed into IP hashes so the stored hashes can't be matched to addresses. */
  ipSalt: string
}

export interface Realtime {
  onConnect(e: { connectionId: string; poll?: string; origin?: string; ip?: string }): Promise<{ status: number }>
  onDisconnect(e: { connectionId: string }): Promise<void>
  onMessage(e: { connectionId: string; body: string }): Promise<void>
}

export interface RealtimeDeps {
  store: Store
  sender: Sender
  config: RealtimeConfig
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  log?: (entry: Record<string, unknown>) => void
}

/** Copies of updates sent per second to a busy room, at most (about). */
export const BROADCAST_COPIES_PER_SECOND = 400

/** How long to gather changes before a broadcast, by the number of people here. */
export const pace = (here: number): number =>
  Math.min(3000, Math.max(200, Math.round((here / BROADCAST_COPIES_PER_SECOND) * 1000)))

/** Allows for the clocks of two Lambda machines disagreeing (store.claimBroadcast). */
const CLOCK_MARGIN_MS = 50

/** Sends to this many connections at once. */
const SEND_CONCURRENCY = 32

const ERRORS: Record<ErrorCode, string> = {
  invalid: 'That message wasn\'t understood.',
  'not-found': 'This poll doesn\'t exist. It may have expired, or the link may be mistyped.',
  deleted: 'This poll was deleted by the person who made it.',
  taken: 'That poll link is taken. Try creating the poll again.',
  full: `This poll already has ${LIMITS.maxPeoplePerPoll.toLocaleString('en-US')} people on it.`,
  closed: 'Voting has closed.',
  'ballot-limit': `This poll can't take more than ${LIMITS.maxBallotsPerPoll.toLocaleString('en-US')} votes.`,
  'ip-limit': 'Too many votes have come from your network for this poll.',
  'not-allowed': 'Only the person who made this poll can do that.',
  'not-joined': 'Reconnect to the poll first.',
}

export function createRealtime({
  store, sender, config, now = Date.now, log = defaultLog,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
}: RealtimeDeps): Realtime {
  const hashIp = (ip: string) => createHash('sha256').update(`${config.ipSalt}:${ip}`).digest('base64url').slice(0, 22)

  async function send(id: string, msg: ServerMessage) {
    if ((await sender.send(id, msg)) === 'gone') await store.removeConnection(id)
  }

  const error = (id: string, code: ErrorCode, message = ERRORS[code]) => send(id, { type: 'error', code, message })

  /** Tells a browser why, and ends its connection: for the errors it can't recover from. */
  async function refuse(id: string, code: ErrorCode) {
    await sender.send(id, { type: 'error', code, message: ERRORS[code] })
    await sender.close(id)
    await store.removeConnection(id)
  }

  /** What one person sees of the poll. */
  function snapshot(stored: StoredPoll, who: { admin: boolean }, counted: CountedResults, here: number, mine: string[] | null): Snapshot {
    const visible = canSeeResults(stored.poll, { admin: who.admin, voted: mine !== null }, now())
    return {
      poll: stored.poll, votes: counted.votes, here, mine, seq: counted.seq,
      ...(visible ? { results: counted.results } : {}),
    }
  }

  /** Counts every ballot, and keeps the count for people who join next. */
  async function count(pollId: string, stored: StoredPoll) {
    const ballots = await store.listBallots(pollId)
    const counted: CountedResults = { seq: stored.seq, results: tally(stored.poll, ballots.map(b => b.choices)), votes: ballots.length }
    await store.saveResults(pollId, counted)
    return { counted, byVoter: new Map(ballots.map(b => [b.voter, b.choices])) }
  }

  /** The kept count when it is current; otherwise counts now. */
  async function current(pollId: string, stored: StoredPoll): Promise<CountedResults> {
    return stored.cache?.seq === stored.seq ? stored.cache : (await count(pollId, stored)).counted
  }

  /** Sends everyone on the poll its state, now. */
  async function broadcast(pollId: string) {
    const stored = await store.getPoll(pollId)
    if (!stored || stored.deleted) return
    const { counted, byVoter } = await count(pollId, stored)
    const conns = await store.listConnections(pollId, now())
    const t = now()
    await eachLimited(conns, SEND_CONCURRENCY, c =>
      send(c.id, { type: 'update', now: t, ...snapshot(stored, c, counted, conns.length, byVoter.get(c.voter) ?? null) }))
    log({ event: 'broadcast', poll: pollId, to: conns.length, votes: counted.votes })
  }

  /** Sends everyone the poll's state a moment from now, gathering whatever else changes
   * meanwhile into the same broadcast. */
  async function soon(pollId: string) {
    const delay = pace(await store.countConnections(pollId, now()))
    const t = now()
    if (!(await store.claimBroadcast(pollId, t, t + delay))) return
    await sleep(delay + CLOCK_MARGIN_MS)
    await broadcast(pollId)
  }

  /** The joined connection, or an error to the browser. */
  async function joined(conn: ConnectionRecord): Promise<(ConnectionRecord & { voter: string }) | null> {
    if (conn.voter === undefined) {
      await error(conn.id, 'not-joined')
      return null
    }
    return conn as ConnectionRecord & { voter: string }
  }

  /** The poll, or (if it is gone) the browser is told and disconnected. */
  async function pollOf(conn: ConnectionRecord): Promise<StoredPoll | null> {
    const stored = await store.getPoll(conn.poll)
    if (stored && !stored.deleted) return stored
    await refuse(conn.id, stored?.deleted ? 'deleted' : 'not-found')
    return null
  }

  async function create(conn: ConnectionRecord, msg: Extract<ClientMessage, { type: 'create' }>) {
    if (conn.voter !== undefined) return error(conn.id, 'invalid', 'This connection has already joined a poll.')
    const poll = pollFromDraft(conn.poll, msg.poll, now())
    if (!(await store.createPoll(poll, hashCreatorKey(msg.key), now()))) return refuse(conn.id, 'taken')
    await store.joinPoll(conn, { voter: hashVoter(poll.id, msg.voter), admin: true }, now())
    const counted: CountedResults = { seq: 0, results: tally(poll, []), votes: 0 }
    await send(conn.id, { type: 'welcome', admin: true, now: now(), ...snapshot({ poll, keyHash: '', seq: 0, ballots: 0 }, { admin: true }, counted, 1, null) })
    log({ event: 'create', poll: poll.id, kind: poll.kind, options: poll.options.length })
  }

  async function hello(conn: ConnectionRecord, msg: Extract<ClientMessage, { type: 'hello' }>) {
    const stored = await pollOf(conn)
    if (!stored) return
    const voter = hashVoter(conn.poll, msg.voter)
    if (conn.voter !== undefined && conn.voter !== voter) return error(conn.id, 'invalid', 'This connection has joined as someone else.')
    const admin = !!msg.key && hashCreatorKey(msg.key) === stored.keyHash
    if (conn.voter === undefined && !admin && (await store.countConnections(conn.poll, now())) >= LIMITS.maxPeoplePerPoll) {
      log({ event: 'refused', reason: 'full', poll: conn.poll })
      return refuse(conn.id, 'full')
    }
    await store.joinPoll(conn, { voter, admin }, now())
    const [mine, counted, here] = await Promise.all([
      store.getBallot(conn.poll, voter),
      current(conn.poll, stored),
      store.countConnections(conn.poll, now()),
      store.touchPoll(conn.poll, now()),
    ])
    await send(conn.id, { type: 'welcome', admin, now: now(), ...snapshot(stored, { admin }, counted, here, mine) })
    log({ event: 'hello', poll: conn.poll, conn: conn.id, admin, here })
    await soon(conn.poll) // the others see one more here
  }

  async function vote(conn: ConnectionRecord & { voter: string }, choices: string[] | null) {
    const stored = await pollOf(conn)
    if (!stored) return
    if (!isOpen(stored.poll, now())) return error(conn.id, 'closed')
    let ballot: string[] | null = null
    let result
    if (choices) {
      const norm = normalizeBallot(stored.poll, choices)
      if (!norm.ok) return error(conn.id, 'invalid', norm.error)
      ballot = norm.choices
      result = await store.castBallot(conn.poll, conn.voter, conn.ipHash, ballot, now())
    } else {
      result = await store.withdrawBallot(conn.poll, conn.voter, now())
    }
    if (!result.ok) {
      log({ event: 'refused', reason: result.reason, poll: conn.poll })
      return result.reason === 'gone' ? pollOf(conn).then(() => {}) : error(conn.id, result.reason)
    }
    await send(conn.id, { type: 'voted', mine: ballot, seq: result.seq })
    await soon(conn.poll)
  }

  /** A change only the creator may make; everyone sees it at once. */
  async function change(conn: ConnectionRecord & { voter: string }, apply: (poll: Poll, now: number) => Poll) {
    if (!conn.admin) return error(conn.id, 'not-allowed')
    const t = now()
    if (!(await store.updatePoll(conn.poll, poll => apply(poll, t), t))) return void (await pollOf(conn))
    await broadcast(conn.poll)
  }

  async function remove(conn: ConnectionRecord & { voter: string }) {
    if (!conn.admin) return error(conn.id, 'not-allowed')
    await store.deletePoll(conn.poll, now())
    const conns = await store.listConnections(conn.poll, now())
    await eachLimited(conns, SEND_CONCURRENCY, c => refuse(c.id, 'deleted'))
    log({ event: 'delete', poll: conn.poll, closed: conns.length })
  }

  async function sync(conn: ConnectionRecord & { voter: string }) {
    const stored = await pollOf(conn)
    if (!stored) return
    const [mine, counted, here] = await Promise.all([
      store.getBallot(conn.poll, conn.voter),
      current(conn.poll, stored),
      store.countConnections(conn.poll, now()),
    ])
    await send(conn.id, { type: 'update', now: now(), ...snapshot(stored, { admin: !!conn.admin }, counted, here, mine) })
  }

  async function handle(conn: ConnectionRecord, msg: ClientMessage) {
    if (msg.type === 'ping') return
    if (msg.type === 'create') return create(conn, msg)
    if (msg.type === 'hello') return hello(conn, msg)
    const c = await joined(conn)
    if (!c) return
    switch (msg.type) {
      case 'vote':
        return vote(c, msg.choices)
      case 'unvote':
        return vote(c, null)
      case 'close':
        return change(c, (poll, t) => (poll.closedAt === undefined ? { ...poll, closedAt: t } : poll))
      case 'reopen':
        return change(c, (poll, t) => {
          const { closedAt: _closed, closesAt, ...rest } = poll
          // A timer that has run out is dropped: reopened, the poll stays open.
          return closesAt !== undefined && closesAt > t ? { ...rest, closesAt } : rest
        })
      case 'show':
        return change(c, poll => ({ ...poll, results: msg.results }))
      case 'delete':
        return remove(c)
      case 'sync':
        return sync(c)
    }
  }

  return {
    async onConnect({ connectionId, poll, origin, ip }) {
      if (config.disabled) return { status: 503 }
      if (!isPollId(poll)) return { status: 400 }
      if (config.allowedOrigins.length && !config.allowedOrigins.includes(origin ?? '')) {
        log({ event: 'refused', reason: 'origin', origin })
        return { status: 403 }
      }
      const ipHash = hashIp(ip ?? 'unknown')
      if ((await store.countConnectionsFromIp(ipHash, now())) >= LIMITS.maxConnectionsPerIp) {
        log({ event: 'refused', reason: 'ip-cap', poll })
        return { status: 429 }
      }
      await store.addConnection({ id: connectionId, poll, ipHash, now: now() })
      return { status: 200 }
    },

    async onDisconnect({ connectionId }) {
      const conn = await store.removeConnection(connectionId)
      if (conn?.voter !== undefined) await soon(conn.poll) // one fewer here
    },

    async onMessage({ connectionId, body }) {
      const parsed = parseClientMessage(body)
      if (!parsed.ok) {
        log({ event: 'invalid', conn: connectionId, error: parsed.error })
        return error(connectionId, 'invalid', parsed.error)
      }
      const use = await store.useConnection(connectionId, now())
      if (!use) return error(connectionId, 'not-joined')
      if (!use.allowed) {
        log({ event: 'rate-limited', conn: connectionId, poll: use.conn.poll })
        return
      }
      await handle(use.conn, parsed.msg)
    },
  }
}

/** Runs `fn` over `items`, at most `limit` at a time. */
async function eachLimited<T>(items: T[], limit: number, fn: (item: T) => Promise<unknown>) {
  let next = 0
  const worker = async () => {
    while (next < items.length) await fn(items[next++])
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
}

const defaultLog = (entry: Record<string, unknown>) => console.log(JSON.stringify(entry))
