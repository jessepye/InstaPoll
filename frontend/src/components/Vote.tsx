// Voting. Pick one and pick any are native radio buttons and checkboxes dressed as
// cards. Rank is a list you build by tapping options in order of preference, then
// reorder by dragging the number, with the arrow keys on it, or with the up and down
// buttons; changes glide (useFlip) and are announced to screen readers.

import { useLayoutEffect, useRef, useState } from 'react'
import type { Poll } from '@instapoll/shared'
import { useFlip } from '../lib/hooks'
import { Icon } from './Icon'

export function VoteForm({ poll, initial, editing, sending, onVote, onCancel }: {
  poll: Poll
  initial: string[]
  editing: boolean
  sending: boolean
  onVote: (choices: string[]) => void
  onCancel?: () => void
}) {
  const [draft, setDraft] = useState<string[]>(initial)
  const same = editing && draft.join() === initial.join()
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (draft.length && !same) onVote(draft)
  }
  const count = draft.length
  const label = editing ? 'Update vote' : 'Vote'
  return (
    <form onSubmit={submit} aria-label="Your vote">
      {poll.kind === 'ranked'
        ? <RankVote poll={poll} ranking={draft} onChange={setDraft} />
        : <ChoiceVote poll={poll} selected={draft} onChange={setDraft} />}
      <div className="vote-actions">
        <button type="submit" className="btn btn-primary btn-lg" disabled={!count || same || sending}>
          {sending ? <span className="spinner" aria-hidden="true" /> : null}
          {sending ? 'Sending…' : label}
        </button>
        {onCancel && (
          <button type="button" className="btn btn-ghost" onClick={onCancel}>Cancel</button>
        )}
        <span className="vote-note" aria-live="polite">
          {poll.kind === 'multi' && (count ? `${count} picked` : 'Pick as many as you like')}
          {poll.kind === 'ranked' && (count
            ? `${count} of ${poll.options.length} ranked${count < poll.options.length ? ' · rank as many as you like' : ''}`
            : '')}
        </span>
      </div>
    </form>
  )
}

export function ChoiceVote({ poll, selected, onChange, name = 'choice' }: {
  poll: Poll
  selected: string[]
  onChange: (choices: string[]) => void
  name?: string
}) {
  const multi = poll.kind === 'multi'
  return (
    <fieldset className="choices">
      <legend className="sr-only">{multi ? 'Pick all that apply' : 'Pick one'}</legend>
      {poll.options.map(o => {
        const checked = selected.includes(o.id)
        return (
          <label key={o.id} className="choice">
            <input
              type={multi ? 'checkbox' : 'radio'} name={name} value={o.id} checked={checked}
              onChange={() => onChange(multi
                ? (checked ? selected.filter(id => id !== o.id) : [...selected, o.id])
                : [o.id])}
            />
            <span className={`mark ${multi ? 'mark-check' : 'mark-radio'}`} aria-hidden="true">
              {multi && <Icon name="check" />}
            </span>
            <span className="choice-text">{o.text}</span>
          </label>
        )
      })}
    </fieldset>
  )
}

interface Drag {
  id: string
  pointer: number
  startY: number
  startTop: number
  startOrder: string[]
  centers: Map<string, number>
  height: number
}

export function RankVote({ poll, ranking, onChange }: {
  poll: Poll
  ranking: string[]
  onChange: (ranking: string[]) => void
}) {
  const listRef = useRef<HTMLOListElement>(null)
  const drag = useRef<Drag | null>(null)
  const lastY = useRef(0)
  const [dragging, setDragging] = useState<string | null>(null)
  const [announce, setAnnounce] = useState('')
  const text = (id: string) => poll.options.find(o => o.id === id)?.text ?? id
  const unranked = poll.options.filter(o => !ranking.includes(o.id))
  useFlip(listRef, [ranking.join()])

  const move = (id: string, to: number, focus?: 'up' | 'down' | 'grip') => {
    const from = ranking.indexOf(id)
    if (to < 0 || to >= ranking.length || to === from) return
    const next = ranking.filter(x => x !== id)
    next.splice(to, 0, id)
    onChange(next)
    setAnnounce(`${text(id)} moved to number ${to + 1} of ${next.length}.`)
    if (focus) {
      requestAnimationFrame(() => {
        const row = listRef.current?.querySelector<HTMLElement>(`[data-id="${id}"]`)
        const target = focus === 'grip' ? row?.querySelector<HTMLElement>('.grip')
          : row?.querySelector<HTMLButtonElement>(`[data-move="${focus}"]:not(:disabled)`) ?? row?.querySelector<HTMLElement>('.grip')
        target?.focus()
      })
    }
  }

  const add = (id: string) => {
    onChange([...ranking, id])
    setAnnounce(`${text(id)} ranked number ${ranking.length + 1}.`)
  }

  const remove = (id: string) => {
    onChange(ranking.filter(x => x !== id))
    setAnnounce(`${text(id)} removed from your ranking.`)
  }

  // While dragging, the row follows the pointer; as it passes other rows' middles the
  // order changes, and the row's offset is corrected for its new place in the list.
  const place = () => {
    const d = drag.current
    const row = d && listRef.current?.querySelector<HTMLElement>(`[data-id="${d.id}"]`)
    if (!d || !row) return
    const shift = row.offsetTop - d.startTop
    row.style.transform = `translateY(${lastY.current - d.startY - shift}px)`
  }

  useLayoutEffect(place)

  const onPointerDown = (e: React.PointerEvent, id: string) => {
    if (e.button !== 0) return
    const list = listRef.current
    const row = list?.querySelector<HTMLElement>(`[data-id="${id}"]`)
    if (!list || !row) return
    e.preventDefault()
    ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
    const centers = new Map<string, number>()
    for (const el of list.querySelectorAll<HTMLElement>('[data-id]')) {
      centers.set(el.dataset.id!, el.offsetTop + el.offsetHeight / 2)
    }
    drag.current = {
      id, pointer: e.pointerId, startY: e.clientY, startTop: row.offsetTop, startOrder: ranking,
      centers, height: row.offsetHeight,
    }
    lastY.current = e.clientY
    setDragging(id)
  }

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || e.pointerId !== d.pointer) return
    lastY.current = e.clientY
    const center = d.startTop + d.height / 2 + (e.clientY - d.startY)
    const others = d.startOrder.filter(x => x !== d.id)
    const index = others.filter(x => (d.centers.get(x) ?? 0) < center).length
    const next = [...others]
    next.splice(index, 0, d.id)
    if (next.join() !== ranking.join()) onChange(next)
    else place()
  }

  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || e.pointerId !== d.pointer) return
    drag.current = null
    setDragging(null)
    const row = listRef.current?.querySelector<HTMLElement>(`[data-id="${d.id}"]`)
    if (row) {
      const from = row.style.transform
      row.style.transform = ''
      if (from) row.animate?.([{ transform: from }, { transform: 'translateY(0)' }], { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' })
    }
    const to = ranking.indexOf(d.id)
    if (d.startOrder.indexOf(d.id) !== to) setAnnounce(`${text(d.id)} moved to number ${to + 1} of ${ranking.length}.`)
  }

  const onGripKey = (e: React.KeyboardEvent, id: string, i: number) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      move(id, i - 1, 'grip')
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      move(id, i + 1, 'grip')
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      remove(id)
    }
  }

  return (
    <div>
      <p className="rank-help">
        <Icon name="info" />
        {ranking.length
          ? 'Drag the numbers to reorder. Your first choice counts first.'
          : 'Tap the options in order of preference, favourite first.'}
      </p>
      <ol className="ranking" ref={listRef} aria-label="Your ranking">
        {ranking.map((id, i) => (
          <li
            key={id} className="rank-item" data-id={id} data-flip={dragging === id ? undefined : id}
            data-dragging={dragging === id || undefined}
          >
            <button
              type="button" className="rank-num grip"
              aria-label={`${text(id)}, number ${i + 1}. Drag, or use the arrow keys, to reorder`}
              onPointerDown={e => onPointerDown(e, id)} onPointerMove={onPointerMove}
              onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
              onKeyDown={e => onGripKey(e, id, i)}
            >
              {i + 1}
            </button>
            <span className="rank-text">{text(id)}</span>
            <span className="rank-tools">
              <button
                type="button" className="icon-btn icon-btn-sm" data-move="up" disabled={i === 0}
                onClick={() => move(id, i - 1, 'up')} aria-label={`Move ${text(id)} up`}
              >
                <Icon name="up" />
              </button>
              <button
                type="button" className="icon-btn icon-btn-sm" data-move="down" disabled={i === ranking.length - 1}
                onClick={() => move(id, i + 1, 'down')} aria-label={`Move ${text(id)} down`}
              >
                <Icon name="down" />
              </button>
              <button
                type="button" className="icon-btn icon-btn-sm" onClick={() => remove(id)}
                aria-label={`Remove ${text(id)} from your ranking`}
              >
                <Icon name="x" />
              </button>
            </span>
          </li>
        ))}
      </ol>
      {unranked.length > 0 && (
        <>
          {ranking.length > 0 && <p className="unranked-label">Tap to rank next</p>}
          <ul className="unranked">
            {unranked.map(o => (
              <li key={o.id}>
                <button type="button" onClick={() => add(o.id)} aria-label={`Rank ${o.text} number ${ranking.length + 1}`}>
                  <span className="plus" aria-hidden="true"><Icon name="plus" /></span>
                  <span>{o.text}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="sr-only" aria-live="polite">{announce}</p>
    </div>
  )
}
