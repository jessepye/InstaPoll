// Counting votes. The service counts (from every ballot, in tally()), and sends the
// results to whoever may see them; the browser only draws them.
//
// Pick one and pick any: each option's count, and the options with the most votes.
//
// Rank: instant runoff (IRV), round by round:
//   1. Each ballot counts for its highest-ranked option still in the race.
//   2. An option with more than half of those ballots wins.
//   3. Otherwise the option with the fewest is dropped, and its ballots count for their
//      next choice in the next round. Ballots with no choices left are "exhausted" and
//      no longer count toward the half.
// Options nobody ranked first (while others have votes) are dropped together: they
// can't win or change the order, so taking them one round at a time would only add
// empty rounds. A tie for fewest is broken by the earlier rounds (whoever had fewer
// there), then by how many ballots rank it at all, then by the poll's order (the one
// listed last goes). If every option left has the same count, they tie: the poll says
// so rather than pretending to pick.

import type { Poll } from './model'

export interface ChoiceResults {
  kind: 'single' | 'multi'
  /** Ballots counted. */
  ballots: number
  /** Votes per option id (every option, zero included). */
  counts: Record<string, number>
  /** The options with the most votes; none while nobody has voted. */
  winners: string[]
}

/** Why the option dropped after a round was that one, when several had the fewest. */
export type TieBreak = 'earlier-rounds' | 'mentions' | 'order'

export interface RankedRound {
  /** Ballots counting for each option still in the race, in the poll's order. */
  counts: Record<string, number>
  /** Ballots with none of their choices left in the race. */
  exhausted: number
  /** Options dropped after this round (none in the last round). */
  eliminated: string[]
  tieBreak?: TieBreak
}

export interface RankedResults {
  kind: 'ranked'
  ballots: number
  rounds: RankedRound[]
  /** The winner, or every option tied at the end; none while nobody has voted. */
  winners: string[]
}

export type Results = ChoiceResults | RankedResults

export function tally(poll: Pick<Poll, 'kind' | 'options'>, ballots: readonly (readonly string[])[]): Results {
  const ids = poll.options.map(o => o.id)
  if (poll.kind === 'ranked') return { kind: 'ranked', ballots: ballots.length, ...instantRunoff(ids, ballots) }
  const counts: Record<string, number> = Object.fromEntries(ids.map(id => [id, 0]))
  for (const ballot of ballots) {
    for (const id of new Set(ballot)) if (id in counts) counts[id]++
  }
  return { kind: poll.kind, ballots: ballots.length, counts, winners: leaders(ids, counts) }
}

/** The options with the highest count, if anyone voted. */
function leaders(ids: string[], counts: Record<string, number>): string[] {
  const max = Math.max(0, ...ids.map(id => counts[id] ?? 0))
  return max > 0 ? ids.filter(id => counts[id] === max) : []
}

export function instantRunoff(
  optionIds: readonly string[],
  ballots: readonly (readonly string[])[],
): { rounds: RankedRound[]; winners: string[] } {
  let continuing = [...optionIds]
  const rounds: RankedRound[] = []
  for (;;) {
    const live = new Set(continuing)
    const counts: Record<string, number> = Object.fromEntries(continuing.map(id => [id, 0]))
    let exhausted = 0
    for (const ballot of ballots) {
      const top = ballot.find(id => live.has(id))
      if (top === undefined) exhausted++
      else counts[top]++
    }
    const round: RankedRound = { counts, exhausted, eliminated: [] }
    rounds.push(round)

    const active = ballots.length - exhausted
    if (active === 0) return { rounds, winners: [] }
    const values = continuing.map(id => counts[id])
    const max = Math.max(...values)
    const min = Math.min(...values)
    if (max * 2 > active) return { rounds, winners: continuing.filter(id => counts[id] === max) }
    if (min === max) return { rounds, winners: [...continuing] }

    if (min === 0) {
      round.eliminated = continuing.filter(id => counts[id] === 0)
    } else {
      const tied = continuing.filter(id => counts[id] === min)
      if (tied.length === 1) {
        round.eliminated = tied
      } else {
        const { out, by } = breakTie(tied, rounds, ballots)
        round.eliminated = [out]
        round.tieBreak = by
      }
    }
    const out = new Set(round.eliminated)
    continuing = continuing.filter(id => !out.has(id))
  }
}

/** Picks which of several options with the fewest votes is dropped. */
function breakTie(
  tied: string[],
  rounds: RankedRound[],
  ballots: readonly (readonly string[])[],
): { out: string; by: TieBreak } {
  let left = tied
  // Fewest in the latest earlier round that tells them apart.
  for (let r = rounds.length - 2; r >= 0 && left.length > 1; r--) {
    const counts = rounds[r].counts
    const min = Math.min(...left.map(id => counts[id] ?? 0))
    left = left.filter(id => (counts[id] ?? 0) === min)
  }
  if (left.length === 1) return { out: left[0], by: 'earlier-rounds' }
  // Ranked by the fewest ballots at all.
  const mentions = (id: string) => ballots.reduce((n, b) => n + (b.includes(id) ? 1 : 0), 0)
  const min = Math.min(...left.map(mentions))
  left = left.filter(id => mentions(id) === min)
  if (left.length === 1) return { out: left[0], by: 'mentions' }
  // Listed last on the poll (`tied` keeps the poll's order).
  return { out: left[left.length - 1], by: 'order' }
}

/** Whole-number percentage of `part` in `whole` (0 when whole is 0). */
export const percent = (part: number, whole: number): number => (whole > 0 ? Math.round((part / whole) * 100) : 0)
