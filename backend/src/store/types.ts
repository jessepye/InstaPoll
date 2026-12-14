// Where the realtime service keeps polls, ballots and connections. Two implementations
// pass the same tests (store.contract.ts): MemoryStore for local development and unit
// tests, DynamoStore in AWS.

import { createHash } from 'node:crypto'
import type { Poll, Results } from '@instapoll/shared'

export interface ConnectionRecord {
  id: string
  poll: string
  /** A salted hash of the IP address; the address itself is never stored. */
  ipHash: string
  connectedAt: number
  /** Set once the connection has joined (hello or create): its ballot's key on this poll. */
  voter?: string
  /** Joined with the poll's creator key. */
  admin?: boolean
}

/** Someone with the poll open (joined). */
export interface PollConnection {
  id: string
  voter: string
  admin: boolean
}

/** The last count of a poll's ballots, kept so people joining don't each count again. */
export interface CountedResults {
  /** The poll's seq when it was counted. */
  seq: number
  results: Results
  votes: number
}

export interface StoredPoll {
  poll: Poll
  /** Hash of the creator key. */
  keyHash: string
  /** Counts the poll's changes (each ballot cast, changed or withdrawn, and each change
   * the creator makes). Snapshots carry it so browsers can order them. */
  seq: number
  /** Ballots cast. */
  ballots: number
  /** Deleted by its creator: kept only so the link says so until retention removes it. */
  deleted?: boolean
  cache?: CountedResults
}

export interface Ballot {
  voter: string
  choices: string[]
}

export type CastResult =
  | { ok: true; seq: number }
  | { ok: false; reason: 'closed' | 'ballot-limit' | 'ip-limit' | 'gone' }

export type WithdrawResult = { ok: true; seq: number } | { ok: false; reason: 'closed' | 'gone' }

export interface Store {
  // ─── connections
  addConnection(c: { id: string; poll: string; ipHash: string; now: number }): Promise<void>
  /** Forgets a connection; returns what it was, or null if it was unknown. */
  removeConnection(id: string): Promise<ConnectionRecord | null>
  /** Looks a connection up and counts one message against its rate window. Null when
   * the connection is unknown. */
  useConnection(id: string, now: number): Promise<{ conn: ConnectionRecord; allowed: boolean } | null>
  /** Puts a connection on its poll's list, as `voter`, creator or not. */
  joinPoll(conn: { id: string; poll: string }, who: { voter: string; admin: boolean }, now: number): Promise<void>
  /** The connections that have joined a poll (read consistently). */
  listConnections(poll: string, now: number): Promise<PollConnection[]>
  countConnections(poll: string, now: number): Promise<number>
  countConnectionsFromIp(ipHash: string, now: number): Promise<number>

  // ─── polls
  /** Stores a new poll; false if one with that id exists (or existed and is deleted). */
  createPoll(poll: Poll, keyHash: string, now: number): Promise<boolean>
  getPoll(id: string): Promise<StoredPoll | null>
  /** Keeps a poll for another retention period. Writes at most about once a day. */
  touchPoll(id: string, now: number): Promise<void>
  /** Applies a change the creator made, and counts it in seq. Null if the poll is gone. */
  updatePoll(id: string, change: (poll: Poll) => Poll, now: number): Promise<{ poll: Poll; seq: number } | null>
  /** Deletes a poll for everyone: its link says so until retention removes the rest. */
  deletePoll(id: string, now: number): Promise<void>
  /** Removes everything stored for a poll (retention cleanup). */
  deletePollData(id: string): Promise<void>

  // ─── ballots (`voter` is the per-poll hash, never the browser's token)
  getBallot(poll: string, voter: string): Promise<string[] | null>
  /** Casts or replaces a ballot, if voting is open and the poll and network have room. */
  castBallot(poll: string, voter: string, ipHash: string, choices: string[], now: number): Promise<CastResult>
  withdrawBallot(poll: string, voter: string, now: number): Promise<WithdrawResult>
  /** Every ballot, read consistently. */
  listBallots(poll: string): Promise<Ballot[]>

  // ─── counting and broadcasting
  /** Keeps a count, unless a newer one is kept already. */
  saveResults(poll: string, counted: CountedResults): Promise<void>
  /** Claims the next broadcast of a poll's state, due at `due`, unless one is already due
   * after `now` (which will include whatever just changed). */
  claimBroadcast(poll: string, now: number, due: number): Promise<boolean>
}

export const sha256 = (s: string): string => createHash('sha256').update(s).digest('base64url')

/** What the service keeps of a creator key: never the key itself. */
export const hashCreatorKey = (key: string): string => sha256(`key:${key}`)

/** A browser's ballot key on one poll. Per poll, so ballots can't be linked across polls. */
export const hashVoter = (poll: string, token: string): string => sha256(`voter:${poll}:${token}`).slice(0, 32)

export const CONNECTION_TTL_MS = (2 * 60 + 15) * 60_000 // API Gateway ends connections at 2 hours
export const DAY_MS = 24 * 3600_000
