// One set of tests for every Store: the in-memory one (local dev and unit tests) and the
// DynamoDB one (production, tested against DynamoDB Local). Passing the same tests is
// what lets the app be developed against memory and trusted on DynamoDB.

import { beforeEach, describe, expect, it } from 'vitest'
import { LIMITS, newPollId, tally, type Poll } from '@instapoll/shared'
import type { Store } from './types'

const NOW = 1_800_000_000_000
const HOUR = 3600_000

export const makePoll = (id: string, over: Partial<Poll> = {}): Poll => ({
  id, question: 'Lunch?', kind: 'single', results: 'voted', createdAt: NOW,
  options: [{ id: 'a', text: 'Pizza' }, { id: 'b', text: 'Tacos' }, { id: 'c', text: 'Ramen' }],
  ...over,
})

export function storeContract(name: string, makeStore: () => Promise<Store> | Store) {
  describe(`${name}: the Store contract`, () => {
    let store: Store
    let poll: string
    beforeEach(async () => {
      store = await makeStore()
      poll = newPollId() // a fresh poll per test, so a shared table works
    })
    const conn = () => `c-${crypto.randomUUID()}`

    describe('connections', () => {
      it('remembers a connection\'s poll, lists it once joined, and forgets it on disconnect', async () => {
        await store.createPoll(makePoll(poll), 'k', NOW)
        const id = conn()
        await store.addConnection({ id, poll, ipHash: 'ip1', now: NOW })
        expect(await store.listConnections(poll, NOW)).toEqual([])
        expect(await store.useConnection(id, NOW)).toMatchObject({ allowed: true, conn: { id, poll, ipHash: 'ip1' } })

        await store.joinPoll({ id, poll }, { voter: 'v1', admin: true }, NOW)
        expect(await store.listConnections(poll, NOW)).toEqual([{ id, voter: 'v1', admin: true }])
        expect(await store.countConnections(poll, NOW)).toBe(1)
        expect((await store.useConnection(id, NOW))?.conn).toMatchObject({ voter: 'v1', admin: true })

        expect(await store.removeConnection(id)).toMatchObject({ id, poll, voter: 'v1' })
        expect(await store.listConnections(poll, NOW)).toEqual([])
        expect(await store.useConnection(id, NOW)).toBeNull()
        expect(await store.removeConnection(id)).toBeNull()
      })

      it('does not list a connection that left before it joined', async () => {
        await store.createPoll(makePoll(poll), 'k', NOW)
        const id = conn()
        await store.addConnection({ id, poll, ipHash: 'ip', now: NOW })
        await store.removeConnection(id)
        await store.joinPoll({ id, poll }, { voter: 'v', admin: false }, NOW)
        expect(await store.listConnections(poll, NOW)).toEqual([])
      })

      it('lets a connection send a burst per window, then refuses until the next', async () => {
        const id = conn()
        await store.addConnection({ id, poll, ipHash: 'ip', now: NOW })
        for (let i = 0; i < LIMITS.maxMessagesPerWindow; i++) {
          expect((await store.useConnection(id, NOW))?.allowed).toBe(true)
        }
        expect((await store.useConnection(id, NOW))?.allowed).toBe(false)
        expect((await store.useConnection(id, NOW + LIMITS.rateWindowSeconds * 1000))?.allowed).toBe(true)
      })

      it('counts connections per IP address, until they expire', async () => {
        const ip = `ip-${crypto.randomUUID()}`
        await store.addConnection({ id: conn(), poll, ipHash: ip, now: NOW })
        await store.addConnection({ id: conn(), poll, ipHash: ip, now: NOW })
        expect(await store.countConnectionsFromIp(ip, NOW)).toBe(2)
        expect(await store.countConnectionsFromIp(ip, NOW + 3 * HOUR)).toBe(0)
      })
    })

    describe('polls', () => {
      it('stores a poll once, and refuses its id again', async () => {
        expect(await store.createPoll(makePoll(poll), 'hash', NOW)).toBe(true)
        expect(await store.createPoll(makePoll(poll, { question: 'Other' }), 'other', NOW)).toBe(false)
        expect(await store.getPoll(poll)).toEqual({ poll: makePoll(poll), keyHash: 'hash', seq: 0, ballots: 0 })
        expect(await store.getPoll(newPollId())).toBeNull()
      })

      it('applies the creator\'s changes and counts them in seq', async () => {
        await store.createPoll(makePoll(poll), 'k', NOW)
        const closed = await store.updatePoll(poll, p => ({ ...p, closedAt: NOW + 5 }), NOW)
        expect(closed).toEqual({ poll: makePoll(poll, { closedAt: NOW + 5 }), seq: 1 })
        expect((await store.getPoll(poll))?.poll.closedAt).toBe(NOW + 5)
        expect(await store.updatePoll(newPollId(), p => p, NOW)).toBeNull()
      })

      it('says a deleted poll was deleted, and takes no more changes or ballots', async () => {
        await store.createPoll(makePoll(poll), 'k', NOW)
        await store.castBallot(poll, 'v', 'ip', ['a'], NOW)
        await store.deletePoll(poll, NOW)
        expect(await store.getPoll(poll)).toMatchObject({ deleted: true })
        expect(await store.updatePoll(poll, p => p, NOW)).toBeNull()
        expect(await store.castBallot(poll, 'v2', 'ip', ['a'], NOW)).toEqual({ ok: false, reason: 'gone' })
        expect(await store.createPoll(makePoll(poll), 'k', NOW)).toBe(false)
      })

      it('removes everything of a poll on cleanup', async () => {
        await store.createPoll(makePoll(poll), 'k', NOW)
        await store.castBallot(poll, 'v', 'ip', ['a'], NOW)
        await store.deletePollData(poll)
        expect(await store.getPoll(poll)).toBeNull()
        expect(await store.listBallots(poll)).toEqual([])
      })
    })

    describe('ballots', () => {
      beforeEach(async () => {
        await store.createPoll(makePoll(poll), 'k', NOW)
      })

      it('casts, replaces and withdraws a ballot, counting each change', async () => {
        expect(await store.castBallot(poll, 'v1', 'ip', ['a'], NOW)).toEqual({ ok: true, seq: 1 })
        expect(await store.castBallot(poll, 'v2', 'ip', ['b'], NOW)).toEqual({ ok: true, seq: 2 })
        expect(await store.castBallot(poll, 'v1', 'ip', ['c'], NOW)).toEqual({ ok: true, seq: 3 })
        expect(await store.getBallot(poll, 'v1')).toEqual(['c'])
        expect((await store.listBallots(poll)).sort((x, y) => x.voter.localeCompare(y.voter))).toEqual([
          { voter: 'v1', choices: ['c'] }, { voter: 'v2', choices: ['b'] },
        ])
        expect(await store.getPoll(poll)).toMatchObject({ seq: 3, ballots: 2 })

        expect(await store.withdrawBallot(poll, 'v1', NOW)).toEqual({ ok: true, seq: 4 })
        expect(await store.getBallot(poll, 'v1')).toBeNull()
        expect(await store.withdrawBallot(poll, 'v1', NOW)).toEqual({ ok: true, seq: 4 })
        expect(await store.getPoll(poll)).toMatchObject({ seq: 4, ballots: 1 })
      })

      it('keeps a ranking in order', async () => {
        await store.castBallot(poll, 'v', 'ip', ['c', 'a', 'b'], NOW)
        expect(await store.getBallot(poll, 'v')).toEqual(['c', 'a', 'b'])
      })

      it('refuses ballots once voting is closed, by hand or by timer', async () => {
        await store.castBallot(poll, 'v1', 'ip', ['a'], NOW)
        await store.updatePoll(poll, p => ({ ...p, closedAt: NOW }), NOW)
        expect(await store.castBallot(poll, 'v2', 'ip', ['a'], NOW)).toEqual({ ok: false, reason: 'closed' })
        expect(await store.withdrawBallot(poll, 'v1', NOW)).toEqual({ ok: false, reason: 'closed' })

        const timed = newPollId()
        await store.createPoll(makePoll(timed, { closesAt: NOW + 1000 }), 'k', NOW)
        expect((await store.castBallot(timed, 'v', 'ip', ['a'], NOW + 999)).ok).toBe(true)
        expect(await store.castBallot(timed, 'v', 'ip', ['b'], NOW + 1000)).toEqual({ ok: false, reason: 'closed' })
      })

      it('refuses ballots for a poll that does not exist', async () => {
        expect(await store.castBallot(newPollId(), 'v', 'ip', ['a'], NOW)).toEqual({ ok: false, reason: 'gone' })
      })

      it('caps new ballots per IP address, but lets them be changed', async () => {
        const ip = 'crowded'
        for (let i = 0; i < LIMITS.maxBallotsPerIp; i++) {
          expect((await store.castBallot(poll, `v${i}`, ip, ['a'], NOW)).ok).toBe(true)
        }
        expect(await store.castBallot(poll, 'one-more', ip, ['a'], NOW)).toEqual({ ok: false, reason: 'ip-limit' })
        expect((await store.castBallot(poll, 'v0', ip, ['b'], NOW)).ok).toBe(true)
        expect((await store.castBallot(poll, 'elsewhere', 'other-ip', ['a'], NOW)).ok).toBe(true)
      }, 30_000)
    })

    describe('counting and broadcasting', () => {
      beforeEach(async () => {
        await store.createPoll(makePoll(poll), 'k', NOW)
      })

      it('keeps the newest count', async () => {
        const results = tally(makePoll(poll), [['a']])
        await store.saveResults(poll, { seq: 2, results, votes: 1 })
        await store.saveResults(poll, { seq: 1, results: tally(makePoll(poll), []), votes: 0 })
        expect((await store.getPoll(poll))?.cache).toEqual({ seq: 2, results, votes: 1 })
      })

      it('gives the next broadcast to one caller at a time', async () => {
        expect(await store.claimBroadcast(poll, NOW, NOW + 500)).toBe(true)
        expect(await store.claimBroadcast(poll, NOW + 100, NOW + 600)).toBe(false)
        expect(await store.claimBroadcast(poll, NOW + 500, NOW + 1000)).toBe(true)
        expect(await store.claimBroadcast(newPollId(), NOW, NOW + 500)).toBe(false)
      })

      it('keeps a poll another retention period when it is opened, at most daily', async () => {
        await store.touchPoll(poll, NOW + 2 * 24 * HOUR)
        await store.touchPoll(poll, NOW + 2 * 24 * HOUR + HOUR) // no write needed
        expect(await store.getPoll(poll)).toMatchObject({ seq: 0 })
      })
    })
  })
}
