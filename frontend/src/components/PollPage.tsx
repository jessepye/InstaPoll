// A poll: vote, see your vote, see the results, and (for the browser that made it)
// manage it. Everything on it comes from the poll's PollSession.

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  canSeeResults, formatPollId, isOpen, newPollId, RESULTS_VISIBILITIES, KIND_LABELS,
  type Poll, type PollDraft, type ResultsVisibility,
} from '@instapoll/shared'
import { useNow } from '../lib/hooks'
import { copyLink, KIND_ICONS, RESULTS_LABELS, shortUrl, usePoll } from '../lib/poll'
import { navigate, onLinkClick, pollPath } from '../lib/route'
import { creatorKeys, duplicateDraft, pendingDrafts, yourPolls } from '../lib/storage'
import { plural, timeAgo } from '../lib/time'
import { toast } from '../lib/toast'
import type { PollSession, SessionState } from '../realtime/session'
import { Icon } from './Icon'
import { Modal } from './Modal'
import { Results } from './Results'
import { ShareSheet } from './ShareSheet'
import { PollState, StatusPill } from './Status'
import { Footer, TopBar } from './TopBar'
import { VoteForm } from './Vote'

export function PollPage({ id }: { id: string }) {
  const { session, state } = usePoll(id)
  const [sharing, setSharing] = useState(false)
  const poll = state?.poll ?? null

  useEffect(() => {
    document.title = poll ? `${poll.question} · InstaPoll` : 'InstaPoll'
    return () => {
      document.title = 'InstaPoll: live polls in seconds, no sign-up'
    }
  }, [poll?.question]) // eslint-disable-line react-hooks/exhaustive-deps

  // Remember the poll in "Your polls", and keep its line there current.
  const opened = useRef(false)
  useEffect(() => {
    if (!state?.poll || state.status === 'ended' || !state.created) return
    const p = state.poll
    yourPolls.save({
      id, question: p.question, kind: p.kind, votes: state.votes,
      closed: !isOpen(p, Date.now() + state.offset),
      role: state.admin ? 'created' : state.mine ? 'voted' : 'opened',
      ...(opened.current ? {} : { at: Date.now() }),
    })
    opened.current = true
  }, [id, state?.poll, state?.votes, state?.admin, state?.mine, state?.status, state?.created, state?.offset])

  // Errors the person should hear about (a refused vote, a lost connection).
  const lastNotice = useRef(0)
  useEffect(() => {
    const n = state?.notice
    if (!n || n.id === lastNotice.current) return
    lastNotice.current = n.id
    toast(n.message, 'error', 4500)
  }, [state?.notice])

  // A poll made here whose id turned out to be taken: make it again under a new one.
  useEffect(() => {
    if (state?.ended !== 'taken') return
    const draft = pendingDrafts.get(id)
    const key = creatorKeys.get(id)
    if (!draft || !key) return
    const next = newPollId()
    creatorKeys.set(next, key)
    pendingDrafts.set(next, draft)
    pendingDrafts.remove(id)
    creatorKeys.remove(id)
    navigate(pollPath(next), { replace: true })
  }, [state?.ended, id])

  if (!state || !session) return <Shell><PollSkeleton /></Shell>
  if (state.status === 'ended') {
    // A taken id is being swapped for a new one (above).
    if (state.ended === 'taken' && pendingDrafts.get(id)) return <Shell><PollSkeleton /></Shell>
    return <Shell><Ended reason={state.ended!} onRetry={() => session.retry()} /></Shell>
  }
  if (!poll) {
    return (
      <Shell pill={<StatusPill state={state} onRetry={() => session.retry()} />}>
        <PollSkeleton />
      </Shell>
    )
  }

  return (
    <Shell
      pill={<StatusPill state={state} onRetry={() => session.retry()} />}
      share={(
        <button type="button" className="btn btn-sm" onClick={() => setSharing(true)}>
          <Icon name="share" />Share
        </button>
      )}
    >
      <div className="poll-page">
        {state.admin && <AdminBar poll={poll} state={state} session={session} onShare={() => setSharing(true)} />}
        {state.status === 'offline' && (
          <div className="banner" role="status">
            <Icon name="wifiOff" />
            You're offline. Your vote will be sent when you're back.
            <button type="button" className="link-btn" onClick={() => session.retry()}>Retry now</button>
          </div>
        )}
        <PollCard poll={poll} state={state} session={session} />
      </div>
      {sharing && <ShareSheet id={id} question={poll.question} onClose={() => setSharing(false)} />}
    </Shell>
  )
}

function Shell({ children, pill, share }: { children: React.ReactNode; pill?: React.ReactNode; share?: React.ReactNode }) {
  return (
    <>
      <TopBar>
        {pill}
        {share}
      </TopBar>
      <main id="main" className="page" tabIndex={-1}>{children}</main>
      <Footer />
    </>
  )
}

function PollCard({ poll, state, session }: { poll: Poll; state: SessionState; session: PollSession }) {
  const timed = poll.closesAt !== undefined && poll.closedAt === undefined
  const now = useNow(timed ? 1000 : 30_000) + state.offset
  const open = isOpen(poll, now)
  const [editingVote, setEditing] = useState(false)
  const editing = editingVote && open
  const voted = state.mine !== null
  const showForm = open && (!voted || editing)
  const text = (id: string) => poll.options.find(o => o.id === id)?.text ?? id

  return (
    <article className="card card-pad poll-card" aria-labelledby="poll-question">
      <div className="poll-head">
        <span className="kind-tag">
          <Icon name={KIND_ICONS[poll.kind]} />
          {open ? KIND_LABELS[poll.kind].verb : KIND_LABELS[poll.kind].noun}
        </span>
        <PollState poll={poll} now={now} />
      </div>
      <h1 id="poll-question" className="poll-question">{poll.question}</h1>

      <div className="poll-body">
        {showForm ? (
          <VoteForm
            key={editing ? 'edit' : 'new'} poll={poll} initial={editing ? state.mine ?? [] : []}
            editing={editing} sending={state.sending}
            onVote={choices => {
              session.vote(choices)
              setEditing(false)
            }}
            onCancel={editing ? () => setEditing(false) : undefined}
          />
        ) : voted ? (
          <div className="voted" role="status">
            <span className="voted-check" aria-hidden="true">
              {state.sending ? <span className="spinner" /> : <Icon name="check" />}
            </span>
            <div className="voted-body">
              <p className="voted-title">{state.sending ? 'Sending your vote…' : open ? 'Your vote is in' : 'You voted'}</p>
              <div className="voted-choice">
                {poll.kind === 'ranked' && state.mine!.length > 1
                  ? <ol>{state.mine!.map(id => <li key={id}>{text(id)}</li>)}</ol>
                  : <p>{state.mine!.map(text).join(', ')}</p>}
              </div>
              {open && (
                <div className="voted-actions">
                  <button type="button" className="link-btn" onClick={() => setEditing(true)}>Change vote</button>
                  <button type="button" className="link-btn link-btn-quiet" onClick={() => session.vote(null)}>
                    Take back my vote
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : state.admin || state.results ? null : (
          <p className="closed-note"><Icon name="lock" />Voting has closed.</p>
        )}

        {state.results ? (
          <>
            {state.admin && open && poll.results !== 'live' && (
              <p className="admin-note">
                <Icon name="eye" />
                {poll.results === 'closed'
                  ? 'Only you can see the results until voting closes.'
                  : 'People see the results once they vote.'}
              </p>
            )}
            <Results poll={poll} results={state.results} mine={state.mine} open={open} />
          </>
        ) : (
          <HiddenResults poll={poll} voted={voted} now={now} />
        )}
      </div>

      <footer className="poll-foot">
        <span><Icon name="ballot" /><strong className="num">{state.votes.toLocaleString()}</strong> {state.votes === 1 ? 'vote' : 'votes'}</span>
        <span><Icon name="users" /><strong className="num">{state.here.toLocaleString()}</strong> here</span>
        <span><Icon name="clock" />Made {timeAgo(poll.createdAt, now)}</span>
        <span>Code <strong>{formatPollId(poll.id)}</strong></span>
      </footer>
    </article>
  )
}

function HiddenResults({ poll, voted, now }: { poll: Poll; voted: boolean; now: number }) {
  const willSee = canSeeResults(poll, { admin: false, voted: true }, now)
  let title: string
  let body: string
  if (poll.results === 'voted' && !voted) {
    title = 'Vote to see the results'
    body = 'The results appear as soon as your vote is in.'
  } else if (willSee) {
    title = 'Loading results…'
    body = 'They\'ll be here in a moment.'
  } else {
    title = 'Results appear when voting closes'
    body = poll.closesAt !== undefined ? 'They\'ll show here by themselves.' : 'The person who made this poll closes it.'
  }
  return (
    <div className="results-hidden">
      <Icon name="eyeOff" />
      <div>
        <strong>{title}</strong>
        {body}
      </div>
    </div>
  )
}

function AdminBar({ poll, state, session, onShare }: {
  poll: Poll
  state: SessionState
  session: PollSession
  onShare: () => void
}) {
  const now = useNow(5000) + state.offset
  const open = isOpen(poll, now)
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const draft: PollDraft = useMemo(() => ({
    question: poll.question, kind: poll.kind, options: poll.options.map(o => o.text), results: poll.results,
  }), [poll])

  const remove = async () => {
    setDeleting(true)
    const ok = await session.delete()
    setDeleting(false)
    if (!ok) {
      toast('Couldn\'t delete the poll. Check your connection and try again.', 'error')
      return
    }
    setConfirming(false)
    yourPolls.remove(poll.id)
    creatorKeys.remove(poll.id)
    toast('Poll deleted', 'success')
    navigate('/')
  }

  return (
    <section className="admin" aria-label="Manage your poll">
      <div className="admin-top">
        <span className="admin-title"><Icon name="sparkle" />Your poll</span>
        <button type="button" className="btn btn-sm" onClick={onShare}><Icon name="qr" />QR code</button>
        <a href={pollPath(poll.id, true)} className="btn btn-sm" onClick={onLinkClick}>
          <Icon name="present" />Present
        </a>
      </div>
      <div className="share-link">
        <code>{shortUrl(poll.id)}</code>
        <button type="button" className="btn btn-sm btn-primary" onClick={() => copyLink(poll.id)}>
          <Icon name="copy" />Copy link
        </button>
      </div>
      <div className="admin-actions">
        {open ? (
          <button type="button" className="btn btn-sm" onClick={() => session.close()} disabled={state.status !== 'live'}>
            <Icon name="lock" />Close voting
          </button>
        ) : (
          <button type="button" className="btn btn-sm" onClick={() => session.reopen()} disabled={state.status !== 'live'}>
            <Icon name="unlock" />Reopen voting
          </button>
        )}
        <label className="select-wrap" title="Who sees the results while voting is open">
          <span className="sr-only">Who sees results while voting is open</span>
          <select
            className="field" value={poll.results} disabled={state.status !== 'live'}
            onChange={e => session.showResults(e.target.value as ResultsVisibility)}
          >
            {RESULTS_VISIBILITIES.map(v => (
              <option key={v} value={v}>Results: {RESULTS_LABELS[v].short.toLowerCase()}</option>
            ))}
          </select>
          <Icon name="chevron" />
        </label>
        <span className="grow" />
        <button
          type="button" className="btn btn-sm btn-ghost"
          onClick={() => {
            duplicateDraft.put(draft)
            navigate('/')
          }}
        >
          <Icon name="duplicate" />Duplicate
        </button>
        <button type="button" className="btn btn-sm btn-ghost btn-danger" onClick={() => setConfirming(true)}>
          <Icon name="trash" />Delete
        </button>
      </div>
      {confirming && (
        <Modal title="Delete this poll?" onClose={() => setConfirming(false)}>
          <p className="modal-sub">
            It disappears for everyone, with its {plural(state.votes, 'vote')}. This can't be undone.
          </p>
          <div className="modal-actions">
            <button type="button" className="btn" onClick={() => setConfirming(false)} data-autofocus>Cancel</button>
            <button type="button" className="btn btn-danger-solid" onClick={remove} disabled={deleting}>
              {deleting ? <span className="spinner" aria-hidden="true" /> : <Icon name="trash" />}
              Delete poll
            </button>
          </div>
        </Modal>
      )}
    </section>
  )
}

function PollSkeleton() {
  return (
    <div className="poll-page" aria-busy="true" aria-label="Loading the poll">
      <div className="card card-pad">
        <div className="skeleton" style={{ width: 140, height: 18 }} />
        <div className="skeleton" style={{ width: '85%', height: 34, marginTop: 18 }} />
        <div className="skeleton" style={{ width: '55%', height: 34, marginTop: 10 }} />
        {[0, 1, 2].map(i => (
          <div key={i} className="skeleton" style={{ height: 58, marginTop: i ? 10 : 28, borderRadius: 18 }} />
        ))}
      </div>
    </div>
  )
}

const ENDED = {
  'not-found': {
    icon: 'search', title: 'This poll doesn\'t exist',
    body: 'The link may be mistyped, or the poll may have expired: polls are kept for 90 days after their last use.',
  },
  deleted: { icon: 'trash', title: 'This poll was deleted', body: 'The person who made it deleted it, with its votes.' },
  full: {
    icon: 'users', title: 'This poll is full',
    body: 'It already has as many people on it as it can take. Try again in a little while.',
  },
  taken: { icon: 'alert', title: 'Something went wrong', body: 'Try making the poll again.' },
} as const

function Ended({ reason, onRetry }: { reason: keyof typeof ENDED; onRetry: () => void }) {
  const e = ENDED[reason]
  return (
    <div className="ended">
      <div className="ended-icon"><Icon name={e.icon} /></div>
      <h1>{e.title}</h1>
      <p>{e.body}</p>
      {reason === 'full' ? (
        <button type="button" className="btn btn-primary btn-lg" onClick={onRetry}>Try again</button>
      ) : (
        <a href="/" className="btn btn-primary btn-lg" onClick={onLinkClick}><Icon name="plus" />Make a poll</a>
      )}
    </div>
  )
}

export function NotFound() {
  useEffect(() => {
    document.title = 'Not found · InstaPoll'
  }, [])
  return (
    <>
      <TopBar />
      <main id="main" className="page" tabIndex={-1}>
        <div className="ended">
          <div className="ended-icon"><Icon name="search" /></div>
          <h1>Nothing here</h1>
          <p>That address isn't a page or a poll. Poll links look like <code>{shortUrl('k3x9qz7m')}</code>.</p>
          <a href="/" className="btn btn-primary btn-lg" onClick={onLinkClick}><Icon name="plus" />Make a poll</a>
        </div>
      </main>
      <Footer />
    </>
  )
}
