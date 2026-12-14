// The results, drawn from what the service counted (shared/src/tally.ts).
//
// One series, every bar labelled with its option and count, so one bar color; the
// option in the lead wears the accent. Bars are a share of ballots (so a 40% bar is
// 40% of the track), rounded only at the data end. Rows sort by votes and glide to
// their new places as votes arrive (useFlip). Ranked polls show the instant-runoff
// rounds: a dashed line marks a majority of the ballots still counting, and each round
// says in words what happened and why.

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  percent, type ChoiceResults, type Poll, type RankedResults, type Results as ResultsData, type TieBreak,
} from '@instapoll/shared'
import { useFlip, useReducedMotion } from '../lib/hooks'
import { plural } from '../lib/time'
import { AnimatedNumber } from './AnimatedNumber'
import { Icon } from './Icon'

const list = (items: string[]) => new Intl.ListFormat('en', { type: 'conjunction' }).format(items)
const quote = (s: string) => `“${s}”`

export function Results({ poll, results, mine, open }: {
  poll: Poll
  results: ResultsData
  mine: string[] | null
  open: boolean
}) {
  return results.kind === 'ranked'
    ? <RankedResultsView poll={poll} results={results} mine={mine} open={open} />
    : <ChoiceResultsView poll={poll} results={results} mine={mine} open={open} />
}

function Lead({ label, names, open, ballots, rounds }: {
  label?: string
  names: string[]
  open: boolean
  ballots: number
  rounds?: number
}) {
  let text: React.ReactNode
  if (!ballots) text = 'No votes yet'
  else if (!names.length) text = 'No winner yet'
  else if (names.length > 1) text = <>{open ? 'Tied: ' : 'Tie: '}<em>{list(names)}</em></>
  else text = <>{open ? 'Leading: ' : 'Winner: '}<em>{names[0]}</em></>
  return (
    <div className="results-head">
      <div>
        <span className="results-title">{label ?? (open ? 'Live results' : 'Final results')}</span>
        <p className="results-lead" aria-live="polite">{text}</p>
      </div>
      <span className="results-count">
        <AnimatedNumber value={ballots} /> {ballots === 1 ? 'vote' : 'votes'}
        {rounds && rounds > 1 ? ` · ${rounds} rounds` : ''}
      </span>
    </div>
  )
}

function ChoiceResultsView({ poll, results, mine, open }: {
  poll: Poll
  results: ChoiceResults
  mine: string[] | null
  open: boolean
}) {
  const ref = useRef<HTMLOListElement>(null)
  const ids = poll.options.map(o => o.id)
  const order = [...ids].sort((a, b) => results.counts[b] - results.counts[a] || ids.indexOf(a) - ids.indexOf(b))
  useFlip(ref, [order.join()])
  const text = (id: string) => poll.options.find(o => o.id === id)?.text ?? id
  const lead = new Set(results.winners)
  return (
    <section className="results" aria-label="Results">
      <Lead names={results.winners.map(text)} open={open} ballots={results.ballots} />
      <ol className="bars" ref={ref}>
        {order.map(id => (
          <Bar
            key={id} id={id} name={text(id)} count={results.counts[id]} total={results.ballots}
            lead={lead.has(id)} you={!!mine?.includes(id)}
            tip={`${text(id)}: ${plural(results.counts[id], 'vote')} (${percent(results.counts[id], results.ballots)}%)`}
          />
        ))}
      </ol>
      {results.kind === 'multi' && results.ballots > 0 && (
        <p className="multi-note">People could pick more than one, so percentages add up to more than 100.</p>
      )}
    </section>
  )
}

function Bar({ id, name, count, total, lead, you, out, gone, outLabel, gain, tip, majority }: {
  id: string
  name: string
  count: number
  total: number
  lead?: boolean
  you?: boolean
  out?: boolean
  /** Out in an earlier round: listed without a bar. */
  gone?: boolean
  outLabel?: string
  gain?: number
  tip: string
  /** Mark half the track: more than this wins a ranked poll. */
  majority?: boolean
}) {
  const share = total > 0 ? count / total : 0
  return (
    <li className="bar-row" data-flip={id} data-lead={lead || undefined} data-out={out || gone || undefined} data-gone={gone || undefined}>
      <div className="bar-label">
        <span className="bar-name">
          {name}
          {you && <span className="you">You</span>}
          {outLabel && <span className="out-tag">{outLabel}</span>}
        </span>
        {!outLabel || count > 0 ? (
          <span className="bar-value">
            {gain ? <span className="bar-gain">+{gain}</span> : null}{' '}
            <strong><AnimatedNumber value={count} /></strong>
            <span aria-hidden="true"> · </span>
            <span className="sr-only">, </span>
            {percent(count, total)}%
          </span>
        ) : null}
      </div>
      <div className="bar-track" aria-hidden="true">
        <div className="bar-fill" style={{ width: `${share * 100}%` }} data-zero={count === 0 || undefined} />
        {majority && <div className="majority" />}
      </div>
      <span className="bar-tip" aria-hidden="true" style={{ '--tip-x': `${Math.max(12, Math.min(88, share * 100))}%` } as React.CSSProperties}>
        {tip}
      </span>
    </li>
  )
}

const TIE_BREAK: Record<TieBreak, string> = {
  'earlier-rounds': 'had fewer votes in an earlier round',
  mentions: 'was ranked on fewer ballots',
  order: 'was listed later in the poll',
}

function RankedResultsView({ poll, results, mine, open }: {
  poll: Poll
  results: RankedResults
  mine: string[] | null
  open: boolean
}) {
  const rounds = results.rounds
  const last = rounds.length - 1
  const [picked, setPicked] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)
  const reduced = useReducedMotion()
  const r = picked === null ? last : Math.min(picked, last)
  const ref = useRef<HTMLOListElement>(null)

  // Playing steps through the rounds from the first, then stays on the last.
  useEffect(() => {
    if (!playing) return
    const t = setTimeout(() => {
      if (r < last) return setPicked(r + 1)
      setPlaying(false)
      setPicked(null)
    }, reduced ? 900 : 1500)
    return () => clearTimeout(t)
  }, [playing, r, last, reduced])

  const text = (id: string) => poll.options.find(o => o.id === id)?.text ?? id
  const round = rounds[r]
  const ids = poll.options.map(o => o.id)
  const active = Object.values(round.counts).reduce((a, b) => a + b, 0)
  const out = useMemo(() => {
    // Options dropped before this round, most recent first, with the round they left.
    const gone: { id: string; after: number }[] = []
    for (let i = 0; i < r; i++) for (const id of rounds[i].eliminated) gone.unshift({ id, after: i })
    return gone
  }, [rounds, r])
  const inRace = ids.filter(id => id in round.counts)
    .sort((a, b) => round.counts[b] - round.counts[a] || ids.indexOf(a) - ids.indexOf(b))
  const top = inRace.length && round.counts[inRace[0]] > 0 ? round.counts[inRace[0]] : -1
  const leaders = r === last ? new Set(results.winners) : new Set(inRace.filter(id => round.counts[id] === top))
  const dropping = new Set(round.eliminated)
  const prev = r > 0 ? rounds[r - 1] : null
  const yourTop = mine?.find(id => id in round.counts)
  useFlip(ref, [r, inRace.join()])

  const majority = Math.floor(active / 2) + 1

  return (
    <section className="results" aria-label="Results">
      <Lead names={results.winners.map(text)} open={open} ballots={results.ballots} rounds={rounds.length} />
      {rounds.length > 1 && (
        <div className="rounds">
          <div className="round-tabs" role="tablist" aria-label="Rounds of counting">
            {rounds.map((_, i) => (
              <button
                key={i} type="button" role="tab" aria-selected={i === r}
                onClick={() => {
                  setPlaying(false)
                  setPicked(i === last ? null : i)
                }}
              >
                {i === 0 ? 'Round 1' : i + 1}
              </button>
            ))}
          </div>
          <button
            type="button" className="btn btn-sm btn-ghost"
            onClick={() => {
              if (playing) return setPlaying(false)
              setPicked(0)
              setPlaying(true)
            }}
          >
            <Icon name={playing ? 'pause' : 'play'} />
            {playing ? 'Pause' : 'Replay the count'}
          </button>
        </div>
      )}
      {results.ballots > 0 && active > 0 && (
        <div className="bars-ruler" aria-hidden="true">
          <span>More than half · {majority}</span>
        </div>
      )}
      <div className="bars-wrap">
        <ol className="bars" ref={ref}>
          {inRace.map(id => {
            const count = round.counts[id]
            const gain = prev && count > (prev.counts[id] ?? 0) ? count - prev.counts[id] : 0
            return (
              <Bar
                key={id} id={id} name={text(id)} count={count} total={active}
                lead={leaders.has(id) && count > 0} you={yourTop === id}
                out={dropping.has(id)} outLabel={dropping.has(id) ? 'Out after this round' : undefined}
                gain={gain} majority={active > 0}
                tip={`${text(id)}: ${plural(count, 'ballot')} in round ${r + 1} (${percent(count, active)}%)`}
              />
            )
          })}
          {out.map(({ id, after }) => (
            <Bar
              key={id} id={id} name={text(id)} count={0} total={active} gone
              outLabel={`Out in round ${after + 1}`} you={!!mine?.includes(id) && mine[0] === id}
              tip={`${text(id)} was out after round ${after + 1}`}
            />
          ))}
        </ol>
      </div>
      {results.ballots > 0 && (
        <p className="round-note" aria-live="polite">
          <RoundStory poll={poll} results={results} r={r} open={open} />
        </p>
      )}
    </section>
  )
}

/** What happened in a round, in words. */
function RoundStory({ poll, results, r, open }: { poll: Poll; results: RankedResults; r: number; open: boolean }) {
  const text = (id: string) => quote(poll.options.find(o => o.id === id)?.text ?? id)
  const rounds = results.rounds
  const round = rounds[r]
  const last = r === rounds.length - 1
  const counting = Object.values(round.counts).reduce((a, b) => a + b, 0)
  const exhausted = round.exhausted
    ? ` ${plural(round.exhausted, 'ballot')} ${round.exhausted === 1 ? 'has' : 'have'} no choices left in the race.`
    : ''
  if (last) {
    const winners = results.winners
    if (!winners.length) return <>No ballots are counting yet.</>
    if (winners.length > 1) {
      return (
        <>
          <strong>{list(winners.map(text))}</strong> have {plural(round.counts[winners[0]], 'ballot')} each, and no
          count can separate them: {open ? 'so far, it\'s a tie.' : 'it\'s a tie.'}{exhausted}
        </>
      )
    }
    const w = winners[0]
    const firstRound = r === 0
    return (
      <>
        <strong>{text(w)}</strong> has {round.counts[w]} of the {plural(counting, 'ballot')} still counting:
        more than half{firstRound ? ', on first choices alone' : ''}.
        {open ? ' Voting is still open, so this can change.' : ''}{exhausted}
      </>
    )
  }
  const gone = round.eliminated
  const counts = round.counts
  if (counts[gone[0]] === 0) {
    return (
      <>
        No option has more than half of the {plural(counting, 'ballot')}. {list(gone.map(text))}{' '}
        {gone.length === 1 ? 'has' : 'have'} no votes here, so {gone.length === 1 ? 'it is' : 'they are'} out.{exhausted}
      </>
    )
  }
  const min = counts[gone[0]]
  const tied = Object.keys(counts).filter(id => counts[id] === min)
  return (
    <>
      No option has more than half of the {plural(counting, 'ballot')}. <strong>{text(gone[0])}</strong> has the
      fewest ({min}), so it is out, and {min === 1 ? 'its ballot moves' : 'its ballots move'} to their next choice.
      {round.tieBreak && tied.length > 1
        ? ` It tied with ${list(tied.filter(id => id !== gone[0]).map(text))}, and ${TIE_BREAK[round.tieBreak]}.`
        : ''}
      {exhausted}
    </>
  )
}
