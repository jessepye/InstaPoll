import { beforeEach, describe, expect, it } from 'vitest'
import {
  LIMITS, newCreatorKey, newPollId, newVoterToken,
  type ChoiceResults, type PollDraft, type RankedResults, type ServerMessage,
} from '@instapoll/shared'
import { MemoryStore } from '../store/memory'
import { createRealtime, pace, type Realtime } from './app'
import type { Sender } from './sender'

class FakeSender implements Sender {
  inbox = new Map<string, ServerMessage[]>()
  closed = new Set<string>()
  async send(id: string, msg: ServerMessage) {
    if (this.closed.has(id)) return 'gone' as const
    this.inbox.set(id, [...(this.inbox.get(id) ?? []), msg])
    return 'ok' as const
  }
  async close(id: string) {
    this.closed.add(id)
  }
  /** Takes the messages a connection received since last asked. */
  take(id: string): ServerMessage[] {
    const msgs = this.inbox.get(id) ?? []
    this.inbox.set(id, [])
    return msgs
  }
  last<T extends ServerMessage['type']>(id: string, type: T): Extract<ServerMessage, { type: T }> | undefined {
    return (this.inbox.get(id) ?? []).filter(m => m.type === type).at(-1) as Extract<ServerMessage, { type: T }> | undefined
  }
}

const NOW = 1_800_000_000_000
const draft: PollDraft = { question: 'Lunch?', kind: 'single', options: ['Pizza', 'Tacos', 'Ramen'], results: 'voted' }

describe('the realtime service', () => {
  let store: MemoryStore
  let sender: FakeSender
  let app: Realtime
  let t: number
  let logs: Record<string, unknown>[]
  let poll: string
  let key: string
  let n = 0

  beforeEach(() => {
    store = new MemoryStore()
    sender = new FakeSender()
    t = NOW
    logs = []
    poll = newPollId()
    key = newCreatorKey()
    app = createRealtime({
      store, sender, config: { disabled: false, allowedOrigins: [], ipSalt: 'salt' },
      // Waiting moves the clock on, as it would.
      now: () => t, sleep: async ms => { t += ms }, log: e => logs.push(e),
    })
  })

  const send = (id: string, msg: object) => app.onMessage({ connectionId: id, body: JSON.stringify(msg) })
  async function connect(opts: { poll?: string; ip?: string } = {}) {
    const id = `conn-${++n}`
    const { status } = await app.onConnect({ connectionId: id, poll: opts.poll ?? poll, ip: opts.ip ?? `10.0.0.${n}` })
    expect(status).toBe(200)
    return id
  }
  async function creator(d: PollDraft = draft) {
    const id = await connect()
    await send(id, { type: 'create', poll: d, key, voter: newVoterToken() })
    return id
  }
  async function voter(voterToken = newVoterToken(), ip?: string) {
    const id = await connect({ ip })
    await send(id, { type: 'hello', voter: voterToken })
    return id
  }

  describe('connecting', () => {
    it('refuses when switched off, for a bad poll id, a foreign site, or too many from one address', async () => {
      const off = createRealtime({ store, sender, config: { disabled: true, allowedOrigins: [], ipSalt: '' } })
      expect(await off.onConnect({ connectionId: 'x', poll })).toEqual({ status: 503 })
      expect(await app.onConnect({ connectionId: 'x', poll: 'nope' })).toEqual({ status: 400 })

      const strict = createRealtime({ store, sender, config: { disabled: false, allowedOrigins: ['https://instapoll.online'], ipSalt: '' }, log: () => {} })
      expect(await strict.onConnect({ connectionId: 'x', poll, origin: 'https://evil.example' })).toEqual({ status: 403 })
      expect(await strict.onConnect({ connectionId: 'x', poll, origin: 'https://instapoll.online' })).toEqual({ status: 200 })

      for (let i = 0; i < LIMITS.maxConnectionsPerIp; i++) {
        expect((await app.onConnect({ connectionId: `ip-${i}`, poll, ip: '1.2.3.4' })).status).toBe(200)
      }
      expect(await app.onConnect({ connectionId: 'one-more', poll, ip: '1.2.3.4' })).toEqual({ status: 429 })
    })

    it('never stores or logs the IP address', async () => {
      await app.onConnect({ connectionId: 'x', poll, ip: '203.0.113.7' })
      expect(JSON.stringify(logs)).not.toContain('203.0.113.7')
      expect((await store.useConnection('x', NOW))?.conn.ipHash).not.toContain('203.0.113.7')
    })
  })

  describe('creating a poll', () => {
    it('welcomes its creator with the poll and empty results', async () => {
      const id = await creator({ ...draft, duration: 60_000 })
      expect(sender.last(id, 'welcome')).toEqual({
        type: 'welcome', admin: true, now: NOW, votes: 0, here: 1, mine: null, seq: 0,
        poll: {
          id: poll, question: 'Lunch?', kind: 'single', results: 'voted', createdAt: NOW, closesAt: NOW + 60_000,
          options: [{ id: 'a', text: 'Pizza' }, { id: 'b', text: 'Tacos' }, { id: 'c', text: 'Ramen' }],
        },
        results: { kind: 'single', ballots: 0, counts: { a: 0, b: 0, c: 0 }, winners: [] },
      })
    })

    it('refuses an id that is taken, and closes the connection', async () => {
      await creator()
      const again = await creator()
      expect(sender.last(again, 'error')).toMatchObject({ code: 'taken' })
      expect(sender.closed.has(again)).toBe(true)
    })

    it('refuses an invalid draft', async () => {
      const id = await connect()
      await send(id, { type: 'create', poll: { ...draft, options: ['Only'] }, key, voter: newVoterToken() })
      expect(sender.last(id, 'error')).toEqual({ type: 'error', code: 'invalid', message: 'Add at least 2 options.' })
    })
  })

  describe('joining', () => {
    it('says so when the poll does not exist, and closes the connection', async () => {
      const id = await voter()
      expect(sender.last(id, 'error')).toMatchObject({ code: 'not-found' })
      expect(sender.closed.has(id)).toBe(true)
    })

    it('welcomes a voter without the results until they vote, and tells the others they arrived', async () => {
      const admin = await creator()
      sender.take(admin)
      const v = await voter()
      const welcome = sender.last(v, 'welcome')!
      expect(welcome).toMatchObject({ admin: false, votes: 0, here: 2, mine: null })
      expect(welcome.results).toBeUndefined()
      expect(sender.last(admin, 'update')).toMatchObject({ here: 2 })
    })

    it('makes the creator an admin again with the creator key, and nobody else', async () => {
      await creator()
      const back = await connect()
      await send(back, { type: 'hello', voter: newVoterToken(), key })
      expect(sender.last(back, 'welcome')).toMatchObject({ admin: true })
      const guess = await connect()
      await send(guess, { type: 'hello', voter: newVoterToken(), key: newCreatorKey() })
      expect(sender.last(guess, 'welcome')).toMatchObject({ admin: false })
    })

    it('refuses messages before joining', async () => {
      await creator()
      const id = await connect()
      await send(id, { type: 'vote', choices: ['a'] })
      expect(sender.last(id, 'error')).toMatchObject({ code: 'not-joined' })
    })
  })

  describe('voting', () => {
    it('confirms the ballot, then shows everyone allowed the new count', async () => {
      const admin = await creator()
      const a = await voter()
      const b = await voter()
      for (const id of [admin, a, b]) sender.take(id)

      await send(a, { type: 'vote', choices: ['b'] })
      expect(sender.take(a)).toEqual([
        { type: 'voted', mine: ['b'], seq: 1 },
        expect.objectContaining({ type: 'update', votes: 1, here: 3, mine: ['b'], seq: 1, results: expect.objectContaining({ counts: { a: 0, b: 1, c: 0 } }) }),
      ])
      // B hasn't voted: the count, not the results. The creator sees them.
      const toB = sender.take(b)
      expect(toB).toEqual([expect.objectContaining({ type: 'update', votes: 1, mine: null })])
      expect((toB[0] as { results?: unknown }).results).toBeUndefined()
      expect(sender.last(admin, 'update')?.results).toMatchObject({ winners: ['b'] })
    })

    it('replaces a changed vote, and takes one back', async () => {
      await creator()
      const a = await voter()
      await send(a, { type: 'vote', choices: ['a'] })
      await send(a, { type: 'vote', choices: ['c'] })
      expect(sender.last(a, 'update')).toMatchObject({ votes: 1, mine: ['c'], results: { counts: { a: 0, b: 0, c: 1 } } })
      await send(a, { type: 'unvote' })
      expect(sender.last(a, 'voted')).toEqual({ type: 'voted', mine: null, seq: 3 })
      expect(sender.last(a, 'update')).toMatchObject({ votes: 0, mine: null })
      expect(sender.last(a, 'update')?.results).toBeUndefined()
    })

    it('knows a browser by its voter token: a second tab sees the same ballot', async () => {
      await creator()
      const token = newVoterToken()
      const tab1 = await voter(token)
      const tab2 = await voter(token)
      await send(tab1, { type: 'vote', choices: ['a'] })
      expect(sender.last(tab2, 'update')).toMatchObject({ votes: 1, mine: ['a'] })
      const reload = await voter(token)
      expect(sender.last(reload, 'welcome')).toMatchObject({ mine: ['a'], results: { counts: { a: 1 } } })
    })

    it('counts a ranked poll by instant runoff, in the voter\'s order', async () => {
      const admin = await creator({ ...draft, kind: 'ranked' })
      for (const ballot of [['a', 'b'], ['a'], ['b', 'c'], ['c', 'b'], ['c', 'b']]) {
        await send(await voter(), { type: 'vote', choices: ballot })
      }
      const results = sender.last(admin, 'update')!.results as RankedResults
      expect(results.rounds.map(r => r.counts)).toEqual([{ a: 2, b: 1, c: 2 }, { a: 2, c: 3 }])
      expect(results.winners).toEqual(['c'])
    })

    it('puts a pick-any ballot in the poll\'s order', async () => {
      await creator({ ...draft, kind: 'multi' })
      const a = await voter()
      await send(a, { type: 'vote', choices: ['c', 'a'] })
      expect(sender.last(a, 'voted')).toMatchObject({ mine: ['a', 'c'] })
    })

    it('refuses a ballot that does not fit the poll', async () => {
      await creator()
      const a = await voter()
      await send(a, { type: 'vote', choices: ['a', 'b'] })
      expect(sender.last(a, 'error')).toEqual({ type: 'error', code: 'invalid', message: 'Choose one option.' })
      await send(a, { type: 'vote', choices: ['z'] })
      expect(sender.last(a, 'error')).toMatchObject({ code: 'invalid' })
    })

    it('refuses ballots once the timer runs out, and answers sync with the results', async () => {
      await creator({ ...draft, results: 'closed', duration: 60_000 })
      const a = await voter()
      await send(a, { type: 'vote', choices: ['a'] })
      expect(sender.last(a, 'update')?.results).toBeUndefined()
      t = NOW + 60_000
      await send(a, { type: 'vote', choices: ['b'] })
      expect(sender.last(a, 'error')).toMatchObject({ code: 'closed' })
      await send(a, { type: 'sync' })
      expect(sender.last(a, 'update')).toMatchObject({ votes: 1, mine: ['a'], results: { counts: { a: 1 } } })
    })
  })

  describe('gathering updates', () => {
    it('sends one broadcast for the changes made while one is due', async () => {
      const admin = await creator()
      const voters = [await voter(), await voter(), await voter()]
      sender.take(admin)

      let wake = () => {}
      app = createRealtime({
        store, sender, config: { disabled: false, allowedOrigins: [], ipSalt: '' }, now: () => t, log: () => {},
        sleep: () => new Promise<void>(resolve => {
          wake = resolve
        }),
      })
      // The first vote claims the next broadcast and waits; the others find it due.
      const first = send(voters[0], { type: 'vote', choices: ['a'] })
      await new Promise(r => setTimeout(r, 0))
      await send(voters[1], { type: 'vote', choices: ['b'] })
      await send(voters[2], { type: 'vote', choices: ['b'] })
      expect(sender.take(admin)).toEqual([])
      t += pace(4) + 100
      wake()
      await first
      const updates = sender.take(admin)
      expect(updates).toHaveLength(1)
      expect(updates[0]).toMatchObject({ type: 'update', votes: 3, results: { counts: { a: 1, b: 2, c: 0 } } })
    })

    it('waits longer in a bigger room, within limits', () => {
      expect(pace(1)).toBe(200)
      expect(pace(400)).toBe(1000)
      expect(pace(100_000)).toBe(3000)
    })

    it('tells the others when someone leaves', async () => {
      const admin = await creator()
      const a = await voter()
      sender.take(admin)
      await app.onDisconnect({ connectionId: a })
      expect(sender.last(admin, 'update')).toMatchObject({ here: 1 })
    })
  })

  describe('the creator\'s controls', () => {
    it('closes voting for everyone, showing all the results, and reopens it', async () => {
      const admin = await creator({ ...draft, results: 'closed' })
      const a = await voter()
      const b = await voter()
      await send(a, { type: 'vote', choices: ['a'] })
      expect(sender.last(b, 'update')?.results).toBeUndefined()

      const closedAt = (t += 1000)
      await send(admin, { type: 'close' })
      expect(sender.last(b, 'update')).toMatchObject({ poll: { closedAt }, results: { winners: ['a'] } })
      await send(b, { type: 'vote', choices: ['b'] })
      expect(sender.last(b, 'error')).toMatchObject({ code: 'closed' })

      await send(admin, { type: 'reopen' })
      expect(sender.last(b, 'update')?.poll.closedAt).toBeUndefined()
      expect(sender.last(b, 'update')?.results).toBeUndefined()
      await send(b, { type: 'vote', choices: ['b'] })
      expect(sender.last(b, 'voted')).toMatchObject({ mine: ['b'] })
    })

    it('keeps a timer that has not run out on reopening, and drops one that has', async () => {
      const admin = await creator({ ...draft, duration: 60_000 })
      await send(admin, { type: 'close' })
      await send(admin, { type: 'reopen' })
      expect(sender.last(admin, 'update')?.poll.closesAt).toBe(NOW + 60_000)
      t = NOW + 120_000
      await send(admin, { type: 'reopen' })
      expect(sender.last(admin, 'update')?.poll.closesAt).toBeUndefined()
    })

    it('changes who sees the results', async () => {
      const admin = await creator()
      const a = await voter()
      await send(admin, { type: 'show', results: 'live' })
      expect(sender.last(a, 'update')).toMatchObject({ poll: { results: 'live' }, results: { ballots: 0 } })
    })

    it('lets only the creator use them', async () => {
      await creator()
      const a = await voter()
      for (const type of ['close', 'reopen', 'delete']) {
        await send(a, { type })
        expect(sender.last(a, 'error')).toMatchObject({ code: 'not-allowed' })
      }
    })

    it('deletes the poll: everyone is told and disconnected, and the link says so', async () => {
      const admin = await creator()
      const a = await voter()
      await send(a, { type: 'vote', choices: ['a'] })
      await send(admin, { type: 'delete' })
      for (const id of [admin, a]) {
        expect(sender.last(id, 'error')).toMatchObject({ code: 'deleted' })
        expect(sender.closed.has(id)).toBe(true)
      }
      const late = await voter()
      expect(sender.last(late, 'error')).toMatchObject({ code: 'deleted' })
    })
  })

  describe('abuse', () => {
    it('drops messages past the rate limit, and refuses bad JSON', async () => {
      await creator()
      const a = await voter()
      for (let i = 0; i < LIMITS.maxMessagesPerWindow + 5; i++) await send(a, { type: 'ping' })
      expect(logs.some(l => l.event === 'rate-limited')).toBe(true)
      await app.onMessage({ connectionId: a, body: '{oops' })
      expect(sender.last(a, 'error')).toMatchObject({ code: 'invalid', message: 'not JSON' })
    })

    it('caps ballots from one network', async () => {
      const admin = await creator()
      // Connections are capped per address too, so vote and leave.
      for (let i = 0; i < LIMITS.maxBallotsPerIp; i++) {
        const v = await voter(newVoterToken(), '192.0.2.1')
        await send(v, { type: 'vote', choices: ['a'] })
        await app.onDisconnect({ connectionId: v })
      }
      const extra = await voter(newVoterToken(), '192.0.2.1')
      await send(extra, { type: 'vote', choices: ['a'] })
      expect(sender.last(extra, 'error')).toMatchObject({ code: 'ip-limit' })
      expect((sender.last(admin, 'update')?.results as ChoiceResults).counts.a).toBe(LIMITS.maxBallotsPerIp)
    })
  })
})
