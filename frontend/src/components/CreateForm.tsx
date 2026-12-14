// Making a poll. Built to be done in one breath from the keyboard:
//   - Enter in the question goes to the first option; Enter in an option goes to the
//     next, adding a row when needed. There is always one empty row to type into.
//   - Backspace in an empty option removes it. Pasting several lines fills several
//     options. Cmd/Ctrl+Enter creates the poll from anywhere in the form.
// The poll is made by the browser (id, creator key) and opened at once; its page
// shows it straight away while the service confirms it (realtime/session.ts).

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  checkDraft, cleanText, DURATIONS, KIND_LABELS, LIMITS, newCreatorKey, newPollId, POLL_KINDS,
  RESULTS_VISIBILITIES, optionIds,
  type PollKind, type ResultsVisibility,
} from '@instapoll/shared'
import { isMac, KIND_HELP, liveProblems, toDraft, withSpare, type FormState } from '../lib/form'
import { KIND_ICONS, RESULTS_LABELS } from '../lib/poll'
import { navigate, pollPath } from '../lib/route'
import { creatorKeys, formDraft, pendingDrafts, yourPolls } from '../lib/storage'
import { durationLabel } from '../lib/time'
import { Icon } from './Icon'

export function CreateForm({ form, setForm }: {
  form: FormState
  setForm: (f: FormState | ((f: FormState) => FormState)) => void
}) {
  // Problems are shown once "Create" was pressed, and then kept current as you type.
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const rows = useRef<(HTMLInputElement | null)[]>([])
  const question = useRef<HTMLTextAreaElement>(null)
  const focusNext = useRef<{ index: number; at?: 'end' | number } | null>(null)
  const problems = liveProblems(form)
  const ids = optionIds(form.options.length)

  useEffect(() => {
    formDraft.set(toDraft(form))
  }, [form])

  // Focus moves after the rows render (a row added or removed).
  useLayoutEffect(() => {
    const f = focusNext.current
    if (!f) return
    focusNext.current = null
    const input = rows.current[f.index]
    if (!input) return
    input.focus()
    const at = f.at === 'end' || f.at === undefined ? input.value.length : f.at
    input.setSelectionRange(at, at)
  })

  // The question grows with its text (where field-sizing: content isn't supported).
  useLayoutEffect(() => {
    const el = question.current
    if (!el || CSS.supports?.('field-sizing', 'content')) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [form.question])

  const setOption = (i: number, value: string) =>
    setForm(f => ({ ...f, options: withSpare(f.options.map((o, j) => (j === i ? value : o))) }))

  const removeOption = (i: number, focus: 'prev' | 'same' = 'prev') => {
    setForm(f => ({ ...f, options: withSpare(f.options.filter((_, j) => j !== i)) }))
    focusNext.current = { index: focus === 'prev' ? Math.max(0, i - 1) : i, at: 'end' }
  }

  const submit = () => {
    setTried(true)
    const checked = checkDraft(toDraft(form))
    if (!checked.ok) {
      if (!cleanText(form.question)) question.current?.focus()
      else {
        const empty = form.options.findIndex(o => !o.trim())
        rows.current[empty >= 0 ? empty : 0]?.focus()
      }
      return
    }
    setBusy(true)
    const id = newPollId()
    const key = newCreatorKey()
    creatorKeys.set(id, key)
    pendingDrafts.set(id, checked.msg)
    yourPolls.save({ id, question: checked.msg.question, kind: checked.msg.kind, role: 'created', votes: 0, at: Date.now() })
    formDraft.set(null)
    navigate(pollPath(id))
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      submit()
    }
  }

  const onOptionKey = (e: React.KeyboardEvent<HTMLInputElement>, i: number) => {
    const value = e.currentTarget.value
    if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) {
      e.preventDefault()
      if (i < form.options.length - 1) rows.current[i + 1]?.focus()
      else if (value.trim()) focusNext.current = { index: i + 1 }
    } else if (e.key === 'Backspace' && !value && form.options.length > 2 && i > 0) {
      e.preventDefault()
      removeOption(i)
    } else if (e.key === 'ArrowDown' && i < form.options.length - 1) {
      e.preventDefault()
      rows.current[i + 1]?.focus()
    } else if (e.key === 'ArrowUp' && i > 0) {
      e.preventDefault()
      rows.current[i - 1]?.focus()
    }
  }

  const onOptionPaste = (e: React.ClipboardEvent<HTMLInputElement>, i: number) => {
    const lines = e.clipboardData.getData('text').split(/\r?\n/)
      .map(l => l.replace(/^\s*(?:[-*•]|\d+[.)]|[a-zA-Z][.)])\s+/, '').trim()).filter(Boolean)
    if (lines.length < 2) return
    e.preventDefault()
    setForm(f => {
      const before = f.options.slice(0, i)
      const current = f.options[i].trim() ? [f.options[i]] : []
      const after = f.options.slice(i + 1).filter(o => o.trim())
      const next = [...before, ...current, ...lines, ...after].slice(0, LIMITS.maxOptions)
      focusNext.current = { index: Math.min(before.length + current.length + lines.length, next.length) }
      return { ...f, options: withSpare(next) }
    })
  }

  const filled = form.options.filter(o => o.trim()).length
  const questionLength = cleanText(form.question).length
  const checkedNow = tried ? checkDraft(toDraft(form)) : null
  const shownError = checkedNow && !checkedNow.ok ? checkedNow.error : null

  return (
    <form
      className="card card-pad create" onKeyDown={onKeyDown} noValidate aria-label="Make a poll"
      onSubmit={e => {
        e.preventDefault()
        submit()
      }}
    >
      <div className="question-field">
        <label className="label" htmlFor="question">Your question</label>
        <textarea
          id="question" ref={question} className="question-input" rows={1} value={form.question}
          placeholder="What should we ask?" maxLength={LIMITS.maxQuestionLength + 50} autoComplete="off"
          aria-invalid={!!problems.question || undefined} aria-describedby={problems.question ? 'question-error' : undefined}
          onChange={e => setForm(f => ({ ...f, question: e.target.value.replace(/\n/g, ' ') }))}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) {
              e.preventDefault()
              rows.current[0]?.focus()
            }
          }}
        />
        {questionLength > LIMITS.maxQuestionLength - 60 && (
          <span className="counter num" data-over={questionLength > LIMITS.maxQuestionLength}>
            {questionLength}/{LIMITS.maxQuestionLength}
          </span>
        )}
        {problems.question && <span id="question-error" className="sr-only">{problems.question}</span>}
      </div>

      <div>
        <div className="options-head">
          <span className="label" id="options-label">Options</span>
          <small>{filled < LIMITS.maxOptions ? 'Enter adds another · paste a list to add many' : `${LIMITS.maxOptions} is the most a poll can have`}</small>
        </div>
        <ol className="option-list" aria-labelledby="options-label">
          {form.options.map((o, i) => {
            const empty = !o.trim()
            const problem = problems.options[i]
            const spare = empty && i === form.options.length - 1 && i >= 2
            return (
              <li key={i} className="option-row" data-empty={empty || undefined} data-invalid={!!problem || undefined}>
                <span className="badge-letter" aria-hidden="true">{ids[i]}</span>
                <input
                  ref={el => { rows.current[i] = el }} value={o} autoComplete="off"
                  aria-label={`Option ${ids[i].toUpperCase()}`} aria-invalid={!!problem || undefined}
                  aria-describedby={problem ? `option-error-${i}` : undefined}
                  placeholder={spare ? 'Add another option' : `Option ${ids[i].toUpperCase()}`}
                  maxLength={LIMITS.maxOptionLength + 30}
                  onChange={e => setOption(i, e.target.value)}
                  onKeyDown={e => onOptionKey(e, i)}
                  onPaste={e => onOptionPaste(e, i)}
                  enterKeyHint={i === form.options.length - 1 ? 'done' : 'next'}
                />
                {problem && <span id={`option-error-${i}`} className="option-problem">{problem}</span>}
                {form.options.length > 2 && !spare ? (
                  <button
                    type="button" className="icon-btn icon-btn-sm" onClick={() => removeOption(i, 'same')}
                    aria-label={`Remove option ${ids[i].toUpperCase()}`} tabIndex={-1}
                  >
                    <Icon name="x" />
                  </button>
                ) : null}
              </li>
            )
          })}
        </ol>
      </div>

      <div>
        <span className="label" id="kind-label" style={{ marginBottom: 10 }}>How people vote</span>
        <KindPicker kind={form.kind} onChange={kind => setForm(f => ({ ...f, kind }))} />
        <p className="kind-help" aria-live="polite">{KIND_HELP[form.kind]}</p>
      </div>

      <div className="settings">
        <div>
          <label className="label" htmlFor="results">Show results</label>
          <span className="select-wrap">
            <select
              id="results" className="field" value={form.results}
              onChange={e => setForm(f => ({ ...f, results: e.target.value as ResultsVisibility }))}
            >
              {RESULTS_VISIBILITIES.map(v => <option key={v} value={v}>{RESULTS_LABELS[v].long}</option>)}
            </select>
            <Icon name="chevron" />
          </span>
        </div>
        <div>
          <label className="label" htmlFor="duration">Close voting</label>
          <span className="select-wrap">
            <select
              id="duration" className="field" value={form.duration}
              onChange={e => setForm(f => ({ ...f, duration: Number(e.target.value) }))}
            >
              {DURATIONS.map(d => <option key={d} value={d}>{d ? `After ${durationLabel(d)}` : 'When I close it'}</option>)}
            </select>
            <Icon name="chevron" />
          </span>
        </div>
      </div>

      <div className="create-foot">
        <button type="submit" className="btn btn-primary btn-lg" disabled={busy}>
          <Icon name="zap" />Create poll
        </button>
        {shownError ? (
          <p className="form-error" role="alert" key={shownError}><Icon name="alert" />{shownError}</p>
        ) : (
          <span className="create-hint"><kbd>{isMac ? '⌘' : 'Ctrl'}</kbd> <kbd>↵</kbd> to create · no sign-up</span>
        )}
      </div>
    </form>
  )
}

function KindPicker({ kind, onChange }: { kind: PollKind; onChange: (k: PollKind) => void }) {
  const index = POLL_KINDS.indexOf(kind)
  const onKey = (e: React.KeyboardEvent) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const next = POLL_KINDS[(index + step + POLL_KINDS.length) % POLL_KINDS.length]
    onChange(next)
    ;(e.currentTarget.querySelector(`[data-kind="${next}"]`) as HTMLElement | null)?.focus()
  }
  return (
    <div className="segmented" role="radiogroup" aria-labelledby="kind-label" onKeyDown={onKey}>
      <span className="segmented-thumb" aria-hidden="true" style={{ transform: `translateX(calc(${index} * (100% + 4px)))` }} />
      {POLL_KINDS.map(k => (
        <button
          key={k} type="button" role="radio" aria-checked={k === kind} data-kind={k}
          tabIndex={k === kind ? 0 : -1} onClick={() => onChange(k)}
        >
          <Icon name={KIND_ICONS[k]} />
          {KIND_LABELS[k].name}
        </button>
      ))}
    </div>
  )
}
