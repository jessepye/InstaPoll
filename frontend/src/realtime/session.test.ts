import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { newCreatorKey, newVoterToken, pollFromDraft, tally, type Poll, type PollDraft, type Snapshot } from '@instapoll/shared'
import { FakeSocket } from '../test/fakeSocket'
import { PollSession, type SessionOptions } from './session'

const draft: PollDraft = { question: 'Lunch?', kind: 'single', options: ['Tacos', 'Ramen'], results: 'live' }
const poll: Poll = pollFromDraft('k3x9qz7m', draft, 1_000)
const voter = newVoterToken()

function snapshot(over: Partial<Snapshot> = {}): Snapshot {
  return { poll, votes: 0, here: 1, results: tally(poll, []), mine: null, seq: 0, ...over }
}

function start(opts: Partial<SessionOptions> = {}) {
  const session = new PollSession({
    poll: poll.id, url: 'ws://test', voter, makeSocket: url => new FakeSocket(url), random: () => 0, ...opts,
  })
  session.start()
  return session
}

beforeEach(() => {
  vi.useFakeTimers()
  FakeSocket.reset()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('PollSession', () => {
  it('joins with hello and shows the welcome', () => {
    const s = start()
    expect(FakeSocket.last.url).toBe('ws://test/?poll=k3x9qz7m')
    expect(s.getState().status).toBe('connecting')
    FakeSocket.last.open()
    expect(FakeSocket.last.sent).toEqual([{ type: 'hello', voter }])
    FakeSocket.last.receive({ type: 'welcome', admin: false, now: Date.now(), ...snapshot({ here: 3 }) })
    expect(s.getState()).toMatchObject({ status: 'live', here: 3, poll: { question: 'Lunch?' }, admin: false })
    s.stop()
  })

  it('shows a poll made here at once, and sends create', () => {
    const key = newCreatorKey()
    const onCreated = vi.fn()
    const s = start({ key, create: draft, onCreated })
    expect(s.getState()).toMatchObject({ admin: true, created: false, poll: { question: 'Lunch?' } })
    FakeSocket.last.open()
    expect(FakeSocket.last.sent).toEqual([{ type: 'create', poll: draft, key, voter }])
    FakeSocket.last.receive({ type: 'welcome', admin: true, now: Date.now(), ...snapshot() })
    expect(s.getState().created).toBe(true)
    expect(onCreated).toHaveBeenCalledOnce()
    s.stop()
  })

  it('after "taken", asks as the creator whether the poll is its own', () => {
    const key = newCreatorKey()
    const onCreated = vi.fn()
    const s = start({ key, create: draft, onCreated })
    FakeSocket.last.open()
    FakeSocket.last.receive({ type: 'error', code: 'taken', message: 'taken' })
    FakeSocket.last.drop()
    vi.advanceTimersByTime(400)
    const second = FakeSocket.last
    expect(FakeSocket.all).toHaveLength(2)
    second.open()
    expect(second.sent).toEqual([{ type: 'hello', voter, key }])
    second.receive({ type: 'welcome', admin: true, now: Date.now(), ...snapshot() })
    expect(s.getState()).toMatchObject({ status: 'live', created: true })
    expect(onCreated).toHaveBeenCalledOnce()
    s.stop()
  })

  it('ends as "taken" when the id belongs to someone else', () => {
    const s = start({ key: newCreatorKey(), create: draft })
    FakeSocket.last.open()
    FakeSocket.last.receive({ type: 'error', code: 'taken', message: 'taken' })
    FakeSocket.last.drop()
    vi.advanceTimersByTime(400)
    FakeSocket.last.open()
    FakeSocket.last.receive({ type: 'welcome', admin: false, now: Date.now(), ...snapshot() })
    expect(s.getState()).toMatchObject({ status: 'ended', ended: 'taken' })
    s.stop()
  })

  it('shows a vote at once and keeps it through older snapshots', () => {
    const s = start()
    FakeSocket.last.open()
    FakeSocket.last.receive({ type: 'welcome', admin: false, now: Date.now(), ...snapshot({ seq: 4 }) })
    s.vote(['a'])
    expect(s.getState()).toMatchObject({ mine: ['a'], sending: true })
    expect(FakeSocket.last.lastSent).toEqual({ type: 'vote', choices: ['a'] })
    // A broadcast counted before the ballot arrives first: the ballot stays shown.
    FakeSocket.last.receive({ type: 'update', now: Date.now(), ...snapshot({ seq: 4, here: 2 }) })
    expect(s.getState()).toMatchObject({ mine: ['a'], here: 2 })
    FakeSocket.last.receive({ type: 'voted', mine: ['a'], seq: 5 })
    expect(s.getState()).toMatchObject({ mine: ['a'], sending: false })
    // Still older than the ballot: ignored for `mine`.
    FakeSocket.last.receive({ type: 'update', now: Date.now(), ...snapshot({ seq: 4 }) })
    expect(s.getState().mine).toEqual(['a'])
    // Counted with it.
    FakeSocket.last.receive({ type: 'update', now: Date.now(), ...snapshot({ seq: 5, votes: 1, mine: ['a'] }) })
    expect(s.getState()).toMatchObject({ mine: ['a'], votes: 1, seq: 5 })
    s.stop()
  })

  it('ignores a snapshot older than the one shown', () => {
    const s = start()
    FakeSocket.last.open()
    FakeSocket.last.receive({ type: 'welcome', admin: false, now: Date.now(), ...snapshot({ seq: 7, votes: 7 }) })
    FakeSocket.last.receive({ type: 'update', now: Date.now(), ...snapshot({ seq: 6, votes: 6 }) })
    expect(s.getState().votes).toBe(7)
    s.stop()
  })

  it('puts the ballot back when the service refuses a vote', () => {
    const s = start()
    FakeSocket.last.open()
    FakeSocket.last.receive({ type: 'welcome', admin: false, now: Date.now(), ...snapshot({ mine: ['b'] }) })
    s.vote(['a'])
    FakeSocket.last.receive({ type: 'error', code: 'ip-limit', message: 'Too many votes from your network.' })
    expect(s.getState()).toMatchObject({ mine: ['b'], sending: false, notice: { code: 'ip-limit' } })
    s.stop()
  })

  it('reconnects with backoff and sends a vote made while offline', () => {
    const s = start()
    FakeSocket.last.open()
    FakeSocket.last.receive({ type: 'welcome', admin: false, now: Date.now(), ...snapshot() })
    FakeSocket.last.drop()
    expect(s.getState().status).toBe('reconnecting')
    s.vote(['b'])
    expect(s.getState().mine).toEqual(['b'])
    vi.advanceTimersByTime(499)
    expect(FakeSocket.all).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(FakeSocket.all).toHaveLength(2)
    // That one fails too, and the next; then the session says it is offline.
    FakeSocket.last.drop()
    vi.advanceTimersByTime(1000)
    FakeSocket.last.drop()
    expect(s.getState().status).toBe('offline')
    vi.advanceTimersByTime(2000)
    const socket = FakeSocket.last
    socket.open()
    socket.receive({ type: 'welcome', admin: false, now: Date.now(), ...snapshot() })
    expect(socket.sent).toEqual([{ type: 'hello', voter }, { type: 'vote', choices: ['b'] }])
    expect(s.getState()).toMatchObject({ status: 'live', mine: ['b'], sending: true })
    s.stop()
  })

  it('stops for good on errors it cannot recover from', () => {
    const s = start()
    FakeSocket.last.open()
    FakeSocket.last.receive({ type: 'error', code: 'not-found', message: 'gone' })
    FakeSocket.last.drop()
    vi.advanceTimersByTime(60_000)
    expect(s.getState()).toMatchObject({ status: 'ended', ended: 'not-found' })
    expect(FakeSocket.all).toHaveLength(1)
    s.stop()
  })

  it('asks for the final state when a voting timer runs out', () => {
    const timed: Poll = { ...poll, closesAt: Date.now() + 60_000 }
    const s = start()
    FakeSocket.last.open()
    FakeSocket.last.receive({ type: 'welcome', admin: false, now: Date.now(), ...snapshot({ poll: timed }) })
    vi.advanceTimersByTime(60_000)
    expect(FakeSocket.last.lastSent).toEqual({ type: 'hello', voter })
    vi.advanceTimersByTime(300)
    expect(FakeSocket.last.lastSent).toEqual({ type: 'sync' })
    s.stop()
  })

  it('pings to keep the connection open', () => {
    const s = start()
    FakeSocket.last.open()
    FakeSocket.last.receive({ type: 'welcome', admin: false, now: Date.now(), ...snapshot() })
    vi.advanceTimersByTime(5 * 60_000)
    expect(FakeSocket.last.lastSent).toEqual({ type: 'ping' })
    s.stop()
  })

  it('reconnects quietly before API Gateway\'s two-hour limit', () => {
    const s = start()
    FakeSocket.last.open()
    FakeSocket.last.receive({ type: 'welcome', admin: false, now: Date.now(), ...snapshot() })
    const first = FakeSocket.last
    vi.advanceTimersByTime(110 * 60_000)
    expect(first.closed).toBe(true)
    expect(s.getState().status).toBe('live')
    vi.advanceTimersByTime(300)
    expect(FakeSocket.all).toHaveLength(2)
    s.stop()
  })

  it('applies a creator\'s change on screen before the service confirms it', () => {
    const s = start({ key: newCreatorKey() })
    FakeSocket.last.open()
    FakeSocket.last.receive({ type: 'welcome', admin: true, now: Date.now(), ...snapshot() })
    s.close()
    expect(FakeSocket.last.lastSent).toEqual({ type: 'close' })
    expect(s.getState().poll?.closedAt).toBeDefined()
    s.showResults('closed')
    expect(s.getState().poll?.results).toBe('closed')
    s.stop()
  })

  it('resolves delete once the service has deleted the poll', async () => {
    const s = start({ key: newCreatorKey() })
    FakeSocket.last.open()
    FakeSocket.last.receive({ type: 'welcome', admin: true, now: Date.now(), ...snapshot() })
    const done = s.delete()
    expect(FakeSocket.last.lastSent).toEqual({ type: 'delete' })
    FakeSocket.last.receive({ type: 'error', code: 'deleted', message: 'deleted' })
    await expect(done).resolves.toBe(true)
    s.stop()
  })
})
