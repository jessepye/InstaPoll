// The Store in memory: for local development (npm run dev) and tests. Same behaviour as
// DynamoStore (store.contract.ts runs both), without the network.

import { LIMITS, isOpen, type Poll } from '@instapoll/shared'
import {
  CONNECTION_TTL_MS, DAY_MS,
  type Ballot, type CastResult, type ConnectionRecord, type CountedResults, type PollConnection,
  type Store, type StoredPoll, type WithdrawResult,
} from './types'

interface Conn extends ConnectionRecord {
  window: number
  count: number
  expiresAt: number
}

interface PollRow extends StoredPoll {
  expiresAt: number
  broadcastDue?: number
  /** Ballots by voter, and how many each IP address has cast. */
  votes: Map<string, { choices: string[]; ipHash: string }>
  perIp: Map<string, number>
  /** Joined connections. */
  present: Set<string>
}

const clone = <T>(v: T): T => structuredClone(v)
const windowOf = (now: number) => Math.floor(now / (LIMITS.rateWindowSeconds * 1000))

export class MemoryStore implements Store {
  private conns = new Map<string, Conn>()
  private polls = new Map<string, PollRow>()

  private live(id: string, now: number): Conn | undefined {
    const c = this.conns.get(id)
    return c && c.expiresAt > now ? c : undefined
  }

  async addConnection({ id, poll, ipHash, now }: { id: string; poll: string; ipHash: string; now: number }) {
    this.conns.set(id, { id, poll, ipHash, connectedAt: now, window: windowOf(now), count: 0, expiresAt: now + CONNECTION_TTL_MS })
  }

  async removeConnection(id: string) {
    const c = this.conns.get(id)
    if (!c) return null
    this.conns.delete(id)
    this.polls.get(c.poll)?.present.delete(id)
    return record(c)
  }

  async useConnection(id: string, now: number) {
    const c = this.conns.get(id)
    if (!c) return null
    const w = windowOf(now)
    if (c.window !== w) {
      c.window = w
      c.count = 0
    }
    if (c.count >= LIMITS.maxMessagesPerWindow) return { conn: record(c), allowed: false }
    c.count++
    return { conn: record(c), allowed: true }
  }

  async joinPoll(conn: { id: string; poll: string }, who: { voter: string; admin: boolean }) {
    const c = this.conns.get(conn.id)
    if (!c) return
    c.voter = who.voter
    c.admin = who.admin
    this.polls.get(conn.poll)?.present.add(conn.id)
  }

  async listConnections(poll: string, now: number): Promise<PollConnection[]> {
    const row = this.polls.get(poll)
    if (!row) return []
    return [...row.present]
      .map(id => this.live(id, now))
      .filter((c): c is Conn => !!c && c.voter !== undefined)
      .map(c => ({ id: c.id, voter: c.voter!, admin: !!c.admin }))
  }

  async countConnections(poll: string, now: number) {
    return (await this.listConnections(poll, now)).length
  }

  async countConnectionsFromIp(ipHash: string, now: number) {
    let n = 0
    for (const c of this.conns.values()) if (c.ipHash === ipHash && c.expiresAt > now) n++
    return n
  }

  async createPoll(poll: Poll, keyHash: string, now: number) {
    if (this.polls.has(poll.id)) return false
    this.polls.set(poll.id, {
      poll: clone(poll), keyHash, seq: 0, ballots: 0, expiresAt: now + LIMITS.retentionDays * DAY_MS,
      votes: new Map(), perIp: new Map(), present: new Set(),
    })
    return true
  }

  async getPoll(id: string): Promise<StoredPoll | null> {
    const row = this.polls.get(id)
    if (!row) return null
    const { poll, keyHash, seq, ballots, deleted, cache } = row
    return clone({ poll, keyHash, seq, ballots, ...(deleted ? { deleted } : {}), ...(cache ? { cache } : {}) })
  }

  async touchPoll(id: string, now: number) {
    const row = this.polls.get(id)
    if (row && !row.deleted) row.expiresAt = Math.max(row.expiresAt, now + LIMITS.retentionDays * DAY_MS)
  }

  async updatePoll(id: string, change: (poll: Poll) => Poll) {
    const row = this.polls.get(id)
    if (!row || row.deleted) return null
    row.poll = clone(change(clone(row.poll)))
    row.seq++
    return { poll: clone(row.poll), seq: row.seq }
  }

  async deletePoll(id: string, now: number) {
    const row = this.polls.get(id)
    if (!row) return
    row.deleted = true
    row.expiresAt = now
    row.votes.clear()
    row.perIp.clear()
    delete row.cache
  }

  async deletePollData(id: string) {
    this.polls.delete(id)
  }

  async getBallot(poll: string, voter: string) {
    const v = this.polls.get(poll)?.votes.get(voter)
    return v ? [...v.choices] : null
  }

  async castBallot(poll: string, voter: string, ipHash: string, choices: string[], now: number): Promise<CastResult> {
    const row = this.polls.get(poll)
    if (!row || row.deleted) return { ok: false, reason: 'gone' }
    if (!isOpen(row.poll, now)) return { ok: false, reason: 'closed' }
    if (!row.votes.has(voter)) {
      if (row.ballots >= LIMITS.maxBallotsPerPoll) return { ok: false, reason: 'ballot-limit' }
      const fromIp = row.perIp.get(ipHash) ?? 0
      if (fromIp >= LIMITS.maxBallotsPerIp) return { ok: false, reason: 'ip-limit' }
      row.perIp.set(ipHash, fromIp + 1)
      row.ballots++
    }
    row.votes.set(voter, { choices: [...choices], ipHash })
    return { ok: true, seq: ++row.seq }
  }

  async withdrawBallot(poll: string, voter: string, now: number): Promise<WithdrawResult> {
    const row = this.polls.get(poll)
    if (!row || row.deleted) return { ok: false, reason: 'gone' }
    if (!isOpen(row.poll, now)) return { ok: false, reason: 'closed' }
    if (!row.votes.delete(voter)) return { ok: true, seq: row.seq }
    row.ballots--
    return { ok: true, seq: ++row.seq }
  }

  async listBallots(poll: string): Promise<Ballot[]> {
    const row = this.polls.get(poll)
    return row ? [...row.votes].map(([voter, v]) => ({ voter, choices: [...v.choices] })) : []
  }

  async saveResults(poll: string, counted: CountedResults) {
    const row = this.polls.get(poll)
    if (row && !row.deleted && (!row.cache || row.cache.seq <= counted.seq)) row.cache = clone(counted)
  }

  async claimBroadcast(poll: string, now: number, due: number) {
    const row = this.polls.get(poll)
    if (!row || (row.broadcastDue !== undefined && row.broadcastDue > now)) return false
    row.broadcastDue = due
    return true
  }

  /** For tests: when the poll would expire. */
  expiresAt(poll: string): number | undefined {
    return this.polls.get(poll)?.expiresAt
  }
}

function record(c: Conn): ConnectionRecord {
  return {
    id: c.id, poll: c.poll, ipHash: c.ipHash, connectedAt: c.connectedAt,
    ...(c.voter !== undefined ? { voter: c.voter, admin: !!c.admin } : {}),
  }
}
