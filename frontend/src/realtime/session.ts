// One browser's live connection to one poll.
//
// A PollSession opens a WebSocket to the realtime service, introduces itself (create
// for a poll just made here, hello otherwise), and from then on keeps `state` in step
// with what the service sends. React reads it through useSyncExternalStore
// (usePollSession below); the page never touches the socket.
//
// It is built to be left open all day on a projector or a phone in a pocket:
//   - Reconnects by itself, backing off (0.5 s … 15 s, with jitter so a room of phones
//     that lost the same Wi-Fi doesn't come back in lockstep), and at once when the
//     browser says it is online again or the tab comes back into view.
//   - Pings every 5 minutes (API Gateway drops connections idle for 10) and reconnects
//     quietly before the 2-hour limit on a WebSocket connection.
//   - A vote is shown at once and sent; if the connection drops first, it is sent again
//     on the next one. The ballot shown only changes back if the service refuses it.
//   - Snapshots carry a sequence number: an older one never replaces a newer one, and a
//     snapshot counted before this browser's ballot never hides it (see protocol.ts).
//   - When a voting timer runs out, each browser asks for the final state a moment
//     after (the service has no timer of its own), spread over a second and a half.

import { useEffect, useMemo, useSyncExternalStore } from 'react'
import {
  encodeClientMessage, isOpen, parseServerMessage, pollFromDraft, tally,
  type ClientMessage, type ErrorCode, type Poll, type PollDraft, type Results, type ResultsVisibility,
  type ServerMessage, type Snapshot,
} from '@instapoll/shared'

export type SessionStatus =
  | 'connecting' // first connection, nothing from the service yet
  | 'live' // joined; updates arrive as they happen
  | 'reconnecting' // lost the connection, trying again
  | 'offline' // several tries failed; still trying, less often
  | 'ended' // nothing more will come (see `ended`)

/** Why a session stopped for good. */
export type EndReason = 'not-found' | 'deleted' | 'full' | 'taken'

export interface Notice {
  id: number
  code: ErrorCode | 'offline'
  message: string
}

export interface SessionState {
  status: SessionStatus
  ended: EndReason | null
  /** The poll, once known (at once for a poll made here). */
  poll: Poll | null
  votes: number
  here: number
  /** Present when this browser may see them. */
  results: Results | null
  /** This browser's ballot as shown: confirmed, or on its way. */
  mine: string[] | null
  /** A vote (or withdrawal) is on its way to the service. */
  sending: boolean
  /** This browser made the poll. */
  admin: boolean
  /** The service has confirmed the poll exists (always true for polls not made here). */
  created: boolean
  seq: number
  /** The service's clock minus this one (ms), to count down to closesAt. */
  offset: number
  /** The latest thing to tell the person (a refused vote, a dropped connection). */
  notice: Notice | null
}

/** What PollSession needs of a WebSocket (the browser's, or a fake in tests). */
export interface SocketLike {
  readyState: number
  onopen: ((e: unknown) => void) | null
  onmessage: ((e: { data: unknown }) => void) | null
  onclose: ((e: unknown) => void) | null
  onerror: ((e: unknown) => void) | null
  send(data: string): void
  close(code?: number, reason?: string): void
}

export interface SessionOptions {
  poll: string
  url: string
  voter: string
  /** The creator key, if this browser made the poll. */
  key?: string
  /** A poll made here and not yet confirmed: send create instead of hello. */
  create?: PollDraft
  /** Called once the service confirms a poll made here. */
  onCreated?: (poll: Poll) => void
  makeSocket?: (url: string) => SocketLike
  random?: () => number
}

const OPEN = 1
const BACKOFF_MS = [500, 1000, 2000, 4000, 8000, 15000]
const PING_MS = 5 * 60_000
/** API Gateway ends a WebSocket connection after 2 hours; reconnect before it does. */
const REFRESH_MS = 110 * 60_000
/** How long the tab may be out of view before coming back asks for the current state. */
const STALE_MS = 30_000
const FATAL: readonly ErrorCode[] = ['not-found', 'deleted', 'full', 'taken']

export class PollSession {
  private state: SessionState
  private readonly listeners = new Set<() => void>()
  private socket: SocketLike | null = null
  private started = false
  private stopped = false
  private failures = 0
  private joined = false
  /** create was refused as taken: find out whether by our own earlier create. */
  private verifying = false
  private planned = false
  private pendingVote: { choices: string[] | null } | null = null
  private confirmedMine: string[] | null = null
  private ackSeq = -1
  private hiddenAt = 0
  private noticeId = 0
  private timers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly random: () => number
  private readonly makeSocket: (url: string) => SocketLike

  constructor(private readonly opts: SessionOptions) {
    this.random = opts.random ?? Math.random
    this.makeSocket = opts.makeSocket ?? (url => new WebSocket(url) as unknown as SocketLike)
    const draft = opts.create
    const poll = draft ? pollFromDraft(opts.poll, draft, Date.now()) : null
    this.state = {
      status: 'connecting', ended: null, poll, votes: 0, here: draft ? 1 : 0,
      results: poll ? tally(poll, []) : null, mine: null, sending: false,
      admin: !!draft, created: !draft, seq: -1, offset: 0, notice: null,
    }
  }

  // --- for React ---

  getState = (): SessionState => this.state
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  private set(patch: Partial<SessionState>) {
    this.state = { ...this.state, ...patch }
    for (const fn of this.listeners) fn()
  }

  // --- life ---

  start() {
    if (this.stopped || this.started) return
    this.started = true
    this.connect()
    window.addEventListener('online', this.onOnline)
    document.addEventListener('visibilitychange', this.onVisibility)
  }

  stop() {
    this.stopped = true
    for (const t of this.timers.values()) clearTimeout(t)
    this.timers.clear()
    window.removeEventListener('online', this.onOnline)
    document.removeEventListener('visibilitychange', this.onVisibility)
    this.drop()
  }

  /** Try again now (the "Retry" button, or after "full"). */
  retry() {
    if (this.stopped) return
    if (this.state.status === 'ended') this.set({ status: 'connecting', ended: null })
    this.failures = 0
    this.drop()
    this.connect()
  }

  private connect() {
    this.clear('reconnect')
    const url = `${this.opts.url}/?poll=${encodeURIComponent(this.opts.poll)}`
    let socket: SocketLike
    try {
      socket = this.makeSocket(url)
    } catch {
      this.lost()
      return
    }
    this.socket = socket
    this.joined = false
    socket.onopen = () => this.introduce()
    socket.onmessage = e => {
      if (this.socket !== socket || typeof e.data !== 'string') return
      const msg = parseServerMessage(e.data)
      if (msg) this.receive(msg)
    }
    socket.onclose = () => {
      if (this.socket !== socket) return
      this.socket = null
      this.lost()
    }
    socket.onerror = () => {} // onclose follows
  }

  /** Closes the socket without treating it as lost. */
  private drop() {
    const socket = this.socket
    this.socket = null
    this.joined = false
    this.clear('ping')
    this.clear('refresh')
    if (socket) {
      socket.onclose = socket.onmessage = socket.onopen = socket.onerror = null
      try {
        socket.close()
      } catch {
        // already closed
      }
    }
  }

  private lost() {
    this.joined = false
    this.clear('ping')
    this.clear('refresh')
    if (this.stopped || this.state.status === 'ended') return
    const quiet = this.planned && this.failures === 0
    this.planned = false
    this.failures++
    if (!quiet) {
      if (this.failures > 2 && this.state.status !== 'offline') {
        this.set({ status: 'offline', notice: this.notice('offline', 'Can\'t reach InstaPoll. Still trying…') })
      } else if (this.state.status === 'live') {
        this.set({ status: 'reconnecting' })
      }
    }
    const base = quiet ? 0 : BACKOFF_MS[Math.min(this.failures - 1, BACKOFF_MS.length - 1)]
    this.later('reconnect', base + this.random() * (quiet ? 300 : base / 2), () => this.connect())
  }

  private introduce() {
    const { voter, key, create } = this.opts
    if (create && key && !this.state.created && !this.verifying) {
      this.send({ type: 'create', poll: create, key, voter })
    } else {
      this.send({ type: 'hello', voter, ...(key ? { key } : {}) })
    }
  }

  private send(msg: ClientMessage): boolean {
    if (this.socket?.readyState !== OPEN) return false
    try {
      this.socket.send(encodeClientMessage(msg))
      return true
    } catch {
      return false
    }
  }

  // --- from the service ---

  private receive(msg: ServerMessage) {
    switch (msg.type) {
      case 'welcome':
        return this.welcome(msg)
      case 'update':
        return this.apply(msg, msg.now)
      case 'voted':
        return this.voted(msg.mine, msg.seq)
      case 'error':
        return this.error(msg.code, msg.message)
    }
  }

  private welcome(msg: Extract<ServerMessage, { type: 'welcome' }>) {
    if (this.verifying) {
      this.verifying = false
      if (!msg.admin) return this.end('taken')
    }
    const wasCreated = this.state.created
    this.joined = true
    this.failures = 0
    this.set({ status: 'live', admin: msg.admin, created: true })
    this.apply(msg, msg.now, true)
    if (!wasCreated) this.opts.onCreated?.(msg.poll)
    if (this.pendingVote) this.sendVote()
    this.later('ping', PING_MS, () => this.ping())
    this.later('refresh', REFRESH_MS + this.random() * 60_000, () => this.refresh())
  }

  private apply(snap: Snapshot, now: number, force = false) {
    if (!force && snap.seq < this.state.seq) return
    const mine = this.pendingVote
      ? this.state.mine
      : snap.seq >= this.ackSeq ? snap.mine : this.confirmedMine
    if (!this.pendingVote && snap.seq >= this.ackSeq) this.confirmedMine = snap.mine
    this.set({
      poll: snap.poll, votes: snap.votes, here: snap.here, results: snap.results ?? null,
      mine, seq: snap.seq, offset: now - Date.now(),
    })
    this.watchTimer(snap.poll)
  }

  private voted(mine: string[] | null, seq: number) {
    this.pendingVote = null
    this.confirmedMine = mine
    this.ackSeq = Math.max(this.ackSeq, seq)
    this.set({ mine, sending: false })
  }

  private error(code: ErrorCode, message: string) {
    if (code === 'taken' && this.opts.create && !this.state.created) {
      // Our create may have reached the service on a connection that dropped before
      // the answer came back: ask as the creator, and see whether it knows us.
      this.verifying = true
      this.planned = true
      return
    }
    if (FATAL.includes(code)) return this.end(code as EndReason)
    if (code === 'not-joined') {
      // The service lost track of this connection: start a new one.
      this.planned = true
      this.drop()
      return this.lost()
    }
    if (this.pendingVote || this.state.sending) {
      // The vote was refused: show the ballot the service has.
      this.pendingVote = null
      this.set({ mine: this.confirmedMine, sending: false })
      if (code === 'closed') this.send({ type: 'sync' })
    }
    this.set({ notice: this.notice(code, message) })
  }

  private end(reason: EndReason) {
    this.pendingVote = null
    this.set({ status: 'ended', ended: reason, sending: false })
    this.drop()
    for (const t of this.timers.values()) clearTimeout(t)
    this.timers.clear()
  }

  private notice(code: Notice['code'], message: string): Notice {
    return { id: ++this.noticeId, code, message }
  }

  // --- keeping it fresh ---

  private ping() {
    this.send({ type: 'ping' })
    this.later('ping', PING_MS, () => this.ping())
  }

  /** Swaps the connection for a new one before API Gateway ends it. */
  private refresh() {
    if (this.stopped || !this.socket) return
    this.planned = true
    this.drop()
    this.lost()
  }

  /** Asks for the final state just after a voting timer runs out. */
  private watchTimer(poll: Poll) {
    this.clear('timer')
    if (poll.closesAt === undefined || poll.closedAt !== undefined) return
    const serverNow = Date.now() + this.state.offset
    if (!isOpen(poll, serverNow)) return
    const wait = poll.closesAt - serverNow + 250 + this.random() * 1500
    // setTimeout can't wait longer than ~24.8 days; a timer can be up to 30.
    this.later('timer', Math.min(wait, 2 ** 31 - 1), () => {
      if (!this.send({ type: 'sync' })) return
      this.set({}) // re-render: the poll is now closed by the clock
    })
  }

  private onOnline = () => {
    if (!this.socket && !this.stopped && this.state.status !== 'ended') {
      this.failures = 0
      this.connect()
    }
  }

  private onVisibility = () => {
    if (document.visibilityState === 'hidden') {
      this.hiddenAt = Date.now()
      return
    }
    if (this.stopped || this.state.status === 'ended') return
    if (!this.socket) {
      this.failures = 0
      this.connect()
    } else if (this.joined && Date.now() - this.hiddenAt > STALE_MS && this.hiddenAt) {
      this.send({ type: 'sync' })
    }
  }

  private later(name: string, ms: number, fn: () => void) {
    this.clear(name)
    this.timers.set(name, setTimeout(() => {
      this.timers.delete(name)
      fn()
    }, ms))
  }

  private clear(name: string) {
    const t = this.timers.get(name)
    if (t !== undefined) clearTimeout(t)
    this.timers.delete(name)
  }

  // --- what the person does ---

  /** Casts or changes this browser's ballot (null takes it back). */
  vote(choices: string[] | null) {
    this.pendingVote = { choices }
    this.set({ mine: choices, sending: true, notice: null })
    if (this.joined) this.sendVote()
  }

  private sendVote() {
    const v = this.pendingVote
    if (!v) return
    this.send(v.choices ? { type: 'vote', choices: v.choices } : { type: 'unvote' })
  }

  /** Creator: close voting now. */
  close() {
    this.admin(p => ({ ...p, closedAt: Date.now() + this.state.offset }), { type: 'close' })
  }

  /** Creator: open voting again. */
  reopen() {
    this.admin(p => {
      const { closedAt: _c, closesAt, ...rest } = p
      const now = Date.now() + this.state.offset
      return closesAt !== undefined && closesAt > now ? { ...rest, closesAt } : rest
    }, { type: 'reopen' })
  }

  /** Creator: change who sees results while voting is open. */
  showResults(results: ResultsVisibility) {
    this.admin(p => ({ ...p, results }), { type: 'show', results })
  }

  /** Creator: delete the poll for everyone. Resolves once the service has done it. */
  delete(): Promise<boolean> {
    if (!this.state.admin || !this.send({ type: 'delete' })) return Promise.resolve(false)
    return new Promise(resolve => {
      const finish = (ok: boolean) => {
        unsubscribe()
        clearTimeout(timeout)
        resolve(ok)
      }
      const unsubscribe = this.subscribe(() => {
        if (this.state.status === 'ended') finish(this.state.ended === 'deleted')
      })
      const timeout = setTimeout(() => finish(false), 10_000)
    })
  }

  /** Applies an admin change on screen at once; the service's update confirms it. */
  private admin(change: (p: Poll) => Poll, msg: ClientMessage) {
    const { poll, admin } = this.state
    if (!poll || !admin) return
    if (!this.send(msg)) {
      this.set({ notice: this.notice('offline', 'Not connected. Try again in a moment.') })
      return
    }
    const next = change(poll)
    this.set({ poll: next })
    this.watchTimer(next)
  }
}

// --- React ---

const sessions = new Map<string, { session: PollSession; users: number; timer?: ReturnType<typeof setTimeout> }>()

/** One session per poll id, shared by the views open on it and kept for a moment
 * after the last one goes, so switching to the presenter view (and React's development
 * double-mount) doesn't reconnect. Made during render (unstarted, so making one twice
 * is harmless); started by the first view that mounts. */
function sessionFor(id: string, make: () => PollSession): PollSession {
  const entry = sessions.get(id)
  if (entry && !(entry.users === 0 && entry.session.getState().status === 'ended')) return entry.session
  entry?.session.stop()
  const session = make()
  sessions.set(id, { session, users: 0 })
  return session
}

function retain(id: string, session: PollSession) {
  const entry = sessions.get(id)
  if (!entry || entry.session !== session) return
  if (entry.timer) clearTimeout(entry.timer)
  entry.timer = undefined
  entry.users++
  session.start()
}

function release(id: string, session: PollSession) {
  const entry = sessions.get(id)
  if (!entry || entry.session !== session) return
  entry.users--
  if (entry.users > 0) return
  entry.timer = setTimeout(() => {
    if (entry.users > 0) return
    entry.session.stop()
    if (sessions.get(id) === entry) sessions.delete(id)
  }, 1500)
}

/** For tests. */
export function closeAllSessions() {
  for (const { session, timer } of sessions.values()) {
    if (timer) clearTimeout(timer)
    session.stop()
  }
  sessions.clear()
}

export function usePollSession(id: string, make: () => PollSession): { session: PollSession; state: SessionState } {
  // `make` is a new function each render; the id decides the session.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const session = useMemo(() => sessionFor(id, make), [id])
  useEffect(() => {
    retain(id, session)
    return () => release(id, session)
  }, [id, session])
  const state = useSyncExternalStore(session.subscribe, session.getState)
  return { session, state }
}
