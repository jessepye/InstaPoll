import { useEffect, useState, useSyncExternalStore } from 'react'
import { KIND_LABELS, optionIds, type Poll } from '@instapoll/shared'
import { navigate, normalizePollId, onLinkClick, pollPath } from '../lib/route'
import { yourPolls, type SavedPoll } from '../lib/storage'
import { timeAgo } from '../lib/time'
import { newFormState, type FormState } from '../lib/form'
import { KIND_ICONS } from '../lib/poll'
import { toast } from '../lib/toast'
import { CreateForm } from './CreateForm'
import { Icon } from './Icon'
import { Footer, TopBar } from './TopBar'
import { ChoiceVote, RankVote } from './Vote'

export function Landing() {
  const [form, setForm] = useState<FormState>(newFormState)
  useEffect(() => {
    document.title = 'InstaPoll: live polls in seconds, no sign-up'
  }, [])
  return (
    <>
      <TopBar />
      <main id="main" className="page" tabIndex={-1}>
        <section className="hero">
          <span className="eyebrow"><span className="dot" data-tone="live" />Live polls · no sign-up</span>
          <h1>
            Ask the{' '}
            <span className="squiggle">
              room.
              <svg viewBox="0 0 100 12" preserveAspectRatio="none" aria-hidden="true">
                <path d="M2 8.5C18 3 32 3 48 6.5S80 10 98 4" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" pathLength="1" />
              </svg>
            </span>
          </h1>
          <p className="hero-sub">
            Make a poll in seconds. Share a link or QR code, and watch the answers arrive live,
            on every screen at once.
          </p>
          <JoinByCode />
        </section>

        <div className="studio">
          <CreateForm form={form} setForm={setForm} />
          <div className="preview-col" inert>
            <p className="preview-label"><Icon name="eye" />What voters see</p>
            <Preview form={form} />
          </div>
        </div>

        <YourPolls />
        <Features />
      </main>
      <Footer />
    </>
  )
}

function JoinByCode() {
  const [code, setCode] = useState('')
  return (
    <div className="join">
      <form
        onSubmit={e => {
          e.preventDefault()
          // Accept a whole link as well as a code.
          const id = normalizePollId(code.trim().replace(/^.*\/p\//i, '').replace(/\/.*$/, ''))
          if (id) navigate(pollPath(id))
          else toast('Poll codes have 8 letters and numbers, like k3x9-qz7m.', 'error')
        }}
      >
        <label htmlFor="code">Have a code?</label>
        <input
          id="code" value={code} onChange={e => setCode(e.target.value)} placeholder="k3x9-qz7m"
          autoComplete="off" autoCapitalize="none" spellCheck={false} enterKeyHint="go"
        />
        <button type="submit" className="btn btn-sm" aria-label="Open poll"><Icon name="arrowRight" /></button>
      </form>
    </div>
  )
}

/** The poll as voters will see it, as it is typed. */
function Preview({ form }: { form: FormState }) {
  const texts = form.options.map(o => o.trim()).filter(Boolean)
  const shown = texts.length ? texts : ['Option A', 'Option B']
  const ids = optionIds(shown.length)
  const poll: Poll = {
    id: 'preview', question: form.question.trim(), kind: form.kind, results: form.results, createdAt: 0,
    options: shown.map((text, i) => ({ id: ids[i], text })),
  }
  return (
    <div className="preview preview-phone">
      <div className="card card-pad">
        <div className="poll-head">
          <span className="kind-tag"><Icon name={KIND_ICONS[form.kind]} />{KIND_LABELS[form.kind].verb}</span>
          <span className="state-tag">
            {form.duration ? <><Icon name="clock" />Timed</> : <><span className="dot" data-tone="live" />Voting open</>}
          </span>
        </div>
        <h2 className="poll-question" data-placeholder="What should we ask?">{poll.question}</h2>
        <div className="poll-body">
          {form.kind === 'ranked'
            ? <RankVote poll={poll} ranking={[]} onChange={() => {}} />
            : <ChoiceVote poll={poll} selected={[]} onChange={() => {}} name="preview" />}
          <div className="vote-actions">
            <button type="button" className="btn btn-primary btn-lg" disabled>Vote</button>
          </div>
        </div>
      </div>
    </div>
  )
}

const ROLE: Record<SavedPoll['role'], string> = { created: 'Made here', voted: 'Voted', opened: 'Opened' }

function YourPolls() {
  const polls = useSyncExternalStore(yourPolls.subscribe, yourPolls.list)
  const [all, setAll] = useState(false)
  if (!polls.length) return null
  const shown = all ? polls : polls.slice(0, 6)
  return (
    <section className="yours" aria-labelledby="yours-title">
      <div className="section-head">
        <h2 id="yours-title">Your polls</h2>
        {polls.length > 6 && (
          <button type="button" className="link-btn" onClick={() => setAll(!all)}>
            {all ? 'Show fewer' : `Show all ${polls.length}`}
          </button>
        )}
      </div>
      <ul className="yours-list">
        {shown.map(p => (
          <li key={p.id} className="yours-item">
            <span className="yours-kind" aria-hidden="true"><Icon name={KIND_ICONS[p.kind] ?? 'single'} /></span>
            <a href={pollPath(p.id)} onClick={onLinkClick}>
              <span className="yours-q">{p.question}</span>
              <span className="yours-meta">
                {p.role === 'created'
                  ? <span className="tag" data-tone="accent">{ROLE[p.role]}</span>
                  : <span className="tag">{ROLE[p.role]}</span>}
                {p.closed && <span className="tag"><Icon name="lock" />Closed</span>}
                {p.votes !== undefined && <span className="num">{p.votes.toLocaleString()} {p.votes === 1 ? 'vote' : 'votes'}</span>}
                <span aria-hidden="true">·</span>
                <span>{timeAgo(p.at)}</span>
              </span>
            </a>
            <button
              type="button" className="icon-btn icon-btn-sm" aria-label={`Remove “${p.question}” from this list`}
              title="Remove from this list"
              onClick={() => {
                yourPolls.remove(p.id)
                toast('Removed from your polls')
              }}
            >
              <Icon name="x" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

const FEATURES = [
  { icon: 'zap', title: 'Live as it happens', text: 'Votes and counts update on every screen within a moment. No refreshing.' },
  { icon: 'ranked', title: 'Rank the choices', text: 'Instant runoff finds the option a majority can live with, and shows each round.' },
  { icon: 'qr', title: 'Share in a scan', text: 'A short link, a QR code, and a presenter view for the big screen.' },
  { icon: 'lock', title: 'No accounts', text: 'Nothing to sign up for. Polls are deleted 90 days after their last use.' },
] as const

function Features() {
  return (
    <section className="features" aria-label="Why InstaPoll">
      {FEATURES.map(f => (
        <div key={f.title} className="feature">
          <span className="feature-icon"><Icon name={f.icon} /></span>
          <h3>{f.title}</h3>
          <p>{f.text}</p>
        </div>
      ))}
    </section>
  )
}
