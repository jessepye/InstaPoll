// The poll on a projector or a shared screen: the question and results large, the QR
// code and link beside them, and the counts. Keys: H hides or shows the results,
// F toggles full screen, Escape goes back.
//
// Results follow what the audience may see (the poll's setting), not what the creator
// may: a presenter who wants to reveal "closed" results early presses H.

import { useCallback, useEffect, useState } from 'react'
import { canSeeResults, isOpen, KIND_LABELS } from '@instapoll/shared'
import { useNow } from '../lib/hooks'
import { navigate, onLinkClick, pollPath } from '../lib/route'
import { AnimatedNumber } from './AnimatedNumber'
import { KIND_ICONS, pollUrl, shortUrl, usePoll } from '../lib/poll'
import { Icon } from './Icon'
import { QrCode } from './QrCode'
import { Results } from './Results'
import { PollState, StatusPill } from './Status'
import { ThemeToggle } from './ThemeToggle'

// iPhone Safari has no full-screen API for pages, so the button would do nothing there.
const canFullScreen = typeof document !== 'undefined' && document.fullscreenEnabled !== false

export function PresentView({ id }: { id: string }) {
  const { session, state } = usePoll(id)
  const poll = state?.poll ?? null
  const timed = !!poll && poll.closesAt !== undefined && poll.closedAt === undefined
  const now = useNow(1000, timed) + (state?.offset ?? 0)
  const [reveal, setReveal] = useState<boolean | null>(null)
  const [full, setFull] = useState(false)

  const audienceSees = !!poll && canSeeResults(poll, { admin: false, voted: false }, now)
  const showing = reveal ?? audienceSees

  const toggleFull = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void document.documentElement.requestFullscreen?.().catch(() => {})
  }, [])

  useEffect(() => {
    const onFull = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', onFull)
    return () => document.removeEventListener('fullscreenchange', onFull)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if ((e.target as HTMLElement).closest('input, select, textarea')) return
      const key = e.key.toLowerCase()
      if (key === 'h') setReveal(r => !(r ?? audienceSees))
      else if (key === 'f') toggleFull()
      else if (key === 'escape' && !document.fullscreenElement) navigate(pollPath(id))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [id, audienceSees, toggleFull])

  useEffect(() => {
    if (poll) document.title = `${poll.question} · InstaPoll`
  }, [poll?.question]) // eslint-disable-line react-hooks/exhaustive-deps

  const open = !!poll && isOpen(poll, now)

  const ended = state?.status === 'ended'
  return (
    <div className="present">
      <div className="present-bar">
        <a href={pollPath(id)} className="btn btn-sm btn-ghost" onClick={onLinkClick} aria-label="Back to the poll">
          <Icon name="back" /><span className="present-back-label">Back</span>
        </a>
        {state && session && <StatusPill state={state} onRetry={() => session.retry()} />}
        <span className="grow" />
        <span className="hint"><kbd>H</kbd> results · <kbd>F</kbd> full screen</span>
        {poll && (
          <button
            type="button" className="icon-btn" onClick={() => setReveal(!showing)}
            aria-label={showing ? 'Hide results' : 'Show results'} aria-pressed={showing}
            title={showing ? 'Hide results (H)' : 'Show results (H)'}
          >
            <Icon name={showing ? 'eyeOff' : 'eye'} />
          </button>
        )}
        {canFullScreen && (
          <button
            type="button" className="icon-btn present-full" onClick={toggleFull}
            aria-label={full ? 'Leave full screen' : 'Full screen'} title="Full screen (F)"
          >
            <Icon name={full ? 'shrink' : 'expand'} />
          </button>
        )}
        <ThemeToggle />
      </div>

      <div className="present-main">
        <div>
          {ended ? (
            <h1 className="present-q">{state?.ended === 'deleted' ? 'This poll was deleted.' : 'This poll isn\'t available.'}</h1>
          ) : poll && state ? (
            <>
              <p className="present-kind">
                <Icon name={KIND_ICONS[poll.kind]} />
                {isOpen(poll, now) ? KIND_LABELS[poll.kind].verb : KIND_LABELS[poll.kind].noun}
                <span aria-hidden="true">·</span>
                <PollState poll={poll} now={now} />
              </p>
              <h1 className="present-q">{poll.question}</h1>
              {showing && state.results ? (
                <Results poll={poll} results={state.results} mine={null} open={open} />
              ) : (
                <div className="present-hidden">
                  <Icon name="eyeOff" />
                  <span>
                    {showing ? 'The results are hidden from this browser until voting closes.' : (
                      <>Results are hidden{state.results ? <> · press <kbd>H</kbd> to show them</> : ''}.</>
                    )}
                  </span>
                </div>
              )}
            </>
          ) : (
            <div className="skeleton" style={{ height: '1.4em', width: '70%', fontSize: 'clamp(32px, 4.4vw, 80px)' }} />
          )}
        </div>

        <aside className="present-side" aria-label="How to vote">
          <div className="present-qr">
            <QrCode url={pollUrl(id)} label={`QR code: scan to vote at ${shortUrl(id)}`} />
          </div>
          <p className="present-url">
            Scan, or go to
            <strong>
              {shortUrl(id).replace(/\/p\/.*$/, '')}<wbr />{shortUrl(id).replace(/^.*?(\/p\/)/, '$1')}
            </strong>
          </p>
          {state && (
            <div className="present-stats">
              <div className="present-stat">
                <b><AnimatedNumber value={state.votes} /></b>
                <span>{state.votes === 1 ? 'vote' : 'votes'}</span>
              </div>
              <div className="present-stat">
                <b><AnimatedNumber value={state.here} /></b>
                <span>here</span>
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  )
}
