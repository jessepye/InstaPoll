import { describe, expect, it } from 'vitest'
import { instantRunoff, percent, tally } from './tally'
import type { Poll } from './model'

const poll = (kind: Poll['kind'], n: number): Pick<Poll, 'kind' | 'options'> => ({
  kind,
  options: Array.from({ length: n }, (_, i) => ({ id: String.fromCharCode(97 + i), text: `Option ${i + 1}` })),
})
const times = (n: number, ballot: string[]) => Array.from({ length: n }, () => ballot)

describe('pick one and pick any', () => {
  it('counts each option, zero included, and names the leader', () => {
    const r = tally(poll('single', 3), [['a'], ['b'], ['a']])
    expect(r).toEqual({ kind: 'single', ballots: 3, counts: { a: 2, b: 1, c: 0 }, winners: ['a'] })
  })

  it('names every option tied for the most', () => {
    expect(tally(poll('single', 3), [['a'], ['c']]).winners).toEqual(['a', 'c'])
  })

  it('names nobody before anyone votes', () => {
    expect(tally(poll('single', 2), [])).toEqual({ kind: 'single', ballots: 0, counts: { a: 0, b: 0 }, winners: [] })
  })

  it('counts every option on a pick-any ballot once, and ignores ones the poll lacks', () => {
    const r = tally(poll('multi', 3), [['a', 'b'], ['b', 'b', 'z'], ['c']])
    expect(r).toEqual({ kind: 'multi', ballots: 3, counts: { a: 1, b: 2, c: 1 }, winners: ['b'] })
  })
})

describe('ranked: instant runoff', () => {
  const ids = ['a', 'b', 'c', 'd', 'e']

  it('has one empty round and no winner before anyone votes', () => {
    expect(instantRunoff(['a', 'b'], [])).toEqual({
      rounds: [{ counts: { a: 0, b: 0 }, exhausted: 0, eliminated: [] }],
      winners: [],
    })
  })

  it('ends in the first round when an option has more than half', () => {
    const r = instantRunoff(ids.slice(0, 3), [...times(3, ['a', 'b']), ['b'], ['c']])
    expect(r.rounds).toHaveLength(1)
    expect(r.winners).toEqual(['a'])
  })

  it('drops the last option and moves its ballots to their next choice', () => {
    // A 4, B 3, C 2: no majority of 9. C goes; both its ballots go to B, which wins 5 to 4.
    const r = instantRunoff(ids.slice(0, 3), [...times(4, ['a', 'b']), ...times(3, ['b', 'c']), ...times(2, ['c', 'b'])])
    expect(r.rounds).toEqual([
      { counts: { a: 4, b: 3, c: 2 }, exhausted: 0, eliminated: ['c'] },
      { counts: { a: 4, b: 5 }, exhausted: 0, eliminated: [] },
    ])
    expect(r.winners).toEqual(['b'])
  })

  it('stops counting exhausted ballots toward the majority', () => {
    // A 3, B 2, C 2 (C's voters ranked nobody else). B and C tie for fewest with the same
    // mentions, so C, listed last, goes. Then A has 3 of the 5 ballots still counting.
    const r = instantRunoff(ids.slice(0, 3), [...times(3, ['a']), ...times(2, ['b']), ...times(2, ['c'])])
    expect(r.rounds).toEqual([
      { counts: { a: 3, b: 2, c: 2 }, exhausted: 0, eliminated: ['c'], tieBreak: 'order' },
      { counts: { a: 3, b: 2 }, exhausted: 2, eliminated: [] },
    ])
    expect(r.winners).toEqual(['a'])
  })

  it('breaks a tie for fewest by the earlier rounds', () => {
    const ballots = [...times(6, ['a']), ...times(4, ['b']), ...times(3, ['c', 'a']), ['d', 'c'], ['d']]
    const r = instantRunoff(ids.slice(0, 4), ballots)
    expect(r.rounds.map(x => x.counts)).toEqual([
      { a: 6, b: 4, c: 3, d: 2 },
      { a: 6, b: 4, c: 4 }, // B and C tie; C had fewer in round 1
      { a: 9, b: 4 },
    ])
    expect(r.rounds[1]).toMatchObject({ eliminated: ['c'], tieBreak: 'earlier-rounds', exhausted: 1 })
    expect(r.rounds[2].exhausted).toBe(2)
    expect(r.winners).toEqual(['a'])
  })

  it('then by how many ballots rank them at all', () => {
    // B and C tie in round 1; C is on two ballots, B on one, so B goes.
    const r = instantRunoff(ids.slice(0, 3), [['a', 'c'], ['a'], ['b'], ['c']])
    expect(r.rounds[0]).toMatchObject({ eliminated: ['b'], tieBreak: 'mentions' })
    expect(r.winners).toEqual(['a'])
  })

  it('drops every option nobody ranked first in one go', () => {
    const r = instantRunoff(ids, [...times(2, ['a']), ...times(2, ['b']), ['c']])
    expect(r.rounds.map(x => x.eliminated)).toEqual([['d', 'e'], ['c'], []])
    expect(r.rounds[0].tieBreak).toBeUndefined()
    // A and B are left with 2 each: a tie, said as one.
    expect(r.rounds[2]).toEqual({ counts: { a: 2, b: 2 }, exhausted: 1, eliminated: [] })
    expect(r.winners).toEqual(['a', 'b'])
  })

  it('calls it a tie when every option left has the same count', () => {
    expect(instantRunoff(ids.slice(0, 3), [['a'], ['b'], ['c']]).winners).toEqual(['a', 'b', 'c'])
  })

  it('is what tally() returns for a ranked poll', () => {
    const r = tally(poll('ranked', 2), [['b', 'a']])
    expect(r).toEqual({ kind: 'ranked', ballots: 1, rounds: [{ counts: { a: 0, b: 1 }, exhausted: 0, eliminated: [] }], winners: ['b'] })
  })

  it('always ends, whatever the ballots', () => {
    const opts = ids
    for (let seed = 1; seed < 200; seed++) {
      let x = seed
      const rand = () => ((x = (x * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)
      const ballots = Array.from({ length: Math.floor(rand() * 30) }, () =>
        [...opts].sort(() => rand() - 0.5).slice(0, 1 + Math.floor(rand() * 5)))
      const r = instantRunoff(opts, ballots)
      expect(r.rounds.length).toBeLessThanOrEqual(opts.length)
      const last = r.rounds.at(-1)!
      expect(last.eliminated).toEqual([])
      // Every ballot is counted for someone or exhausted, in every round.
      for (const round of r.rounds) {
        expect(Object.values(round.counts).reduce((a, b) => a + b, 0) + round.exhausted).toBe(ballots.length)
      }
      if (ballots.length) expect(r.winners.length).toBeGreaterThan(0)
    }
  })
})

describe('percent', () => {
  it('rounds to a whole number, and is 0 of nothing', () => {
    expect(percent(1, 3)).toBe(33)
    expect(percent(2, 3)).toBe(67)
    expect(percent(0, 0)).toBe(0)
  })
})
