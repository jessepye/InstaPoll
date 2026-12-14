import { describe, expect, it } from 'vitest'
import { checkDraft, cleanText, parseClientMessage, parseServerMessage } from './protocol'
import { newCreatorKey, newVoterToken } from './ids'
import { LIMITS } from './limits'

const key = newCreatorKey()
const voter = newVoterToken()
const draft = { question: 'Lunch?', kind: 'single', options: ['Pizza', 'Tacos'], results: 'voted' }
const parse = (v: unknown) => parseClientMessage(JSON.stringify(v))

describe('checkDraft', () => {
  it('accepts a poll and tidies its spaces', () => {
    expect(checkDraft({ ...draft, question: '  Where   to\neat? ', options: [' Pizza ', 'Tacos'] })).toEqual({
      ok: true, msg: { question: 'Where to eat?', kind: 'single', options: ['Pizza', 'Tacos'], results: 'voted' },
    })
  })

  it('keeps a voting timer within range', () => {
    expect(checkDraft({ ...draft, duration: 300_000 })).toMatchObject({ ok: true, msg: { duration: 300_000 } })
    expect(checkDraft({ ...draft, duration: 0 })).toMatchObject({ ok: true, msg: { question: 'Lunch?' } })
    expect(checkDraft({ ...draft, duration: 10 }).ok).toBe(false)
    expect(checkDraft({ ...draft, duration: LIMITS.maxDurationMs + 1 }).ok).toBe(false)
    expect(checkDraft({ ...draft, duration: 1.5e6 + 0.5 }).ok).toBe(false)
  })

  it.each([
    [{ question: '  ' }, 'Add a question.'],
    [{ question: 'x'.repeat(LIMITS.maxQuestionLength + 1) }, 'Keep the question under 300 characters.'],
    [{ options: ['Only one'] }, 'Add at least 2 options.'],
    [{ options: ['A', ' '] }, 'An option is empty.'],
    [{ options: ['Same', 'same '] }, 'Two options are the same.'],
    [{ options: Array.from({ length: 13 }, (_, i) => `${i}`) }, 'A poll can have up to 12 options.'],
    [{ options: ['A', 'x'.repeat(121)] }, 'Keep each option under 120 characters.'],
    [{ kind: 'poll' }, 'kind must be single, multi or ranked'],
    [{ results: 'never' }, 'results must be live, voted or closed'],
  ])('refuses %j', (change, error) => {
    expect(checkDraft({ ...draft, ...change })).toEqual({ ok: false, error })
  })
})

describe('parseClientMessage', () => {
  it('reads create, with the draft checked', () => {
    expect(parse({ type: 'create', poll: draft, key, voter, extra: 1 })).toEqual({
      ok: true, msg: { type: 'create', poll: draft, key, voter },
    })
    expect(parse({ type: 'create', poll: { ...draft, options: [] }, key, voter }).ok).toBe(false)
    expect(parse({ type: 'create', poll: draft, key: 'short', voter }).ok).toBe(false)
    expect(parse({ type: 'create', poll: draft, key, voter: 'x' }).ok).toBe(false)
  })

  it('reads hello, with or without a creator key', () => {
    expect(parse({ type: 'hello', voter })).toEqual({ ok: true, msg: { type: 'hello', voter } })
    expect(parse({ type: 'hello', voter, key })).toEqual({ ok: true, msg: { type: 'hello', voter, key } })
    expect(parse({ type: 'hello', voter, key: 'nope' }).ok).toBe(false)
    expect(parse({ type: 'hello' }).ok).toBe(false)
  })

  it('reads a vote: option ids only', () => {
    expect(parse({ type: 'vote', choices: ['b', 'a'] })).toEqual({ ok: true, msg: { type: 'vote', choices: ['b', 'a'] } })
    expect(parse({ type: 'vote', choices: [] }).ok).toBe(false)
    expect(parse({ type: 'vote', choices: ['ab'] }).ok).toBe(false)
    expect(parse({ type: 'vote', choices: [1] }).ok).toBe(false)
    expect(parse({ type: 'vote', choices: 'a' }).ok).toBe(false)
  })

  it('reads the creator\'s controls and the small messages', () => {
    for (const type of ['unvote', 'close', 'reopen', 'delete', 'sync', 'ping']) {
      expect(parse({ type, junk: true })).toEqual({ ok: true, msg: { type } })
    }
    expect(parse({ type: 'show', results: 'live' })).toEqual({ ok: true, msg: { type: 'show', results: 'live' } })
    expect(parse({ type: 'show', results: 'everyone' }).ok).toBe(false)
  })

  it('refuses what is not a message', () => {
    expect(parseClientMessage('{nope')).toEqual({ ok: false, error: 'not JSON' })
    expect(parse([1, 2])).toEqual({ ok: false, error: 'message needs a type' })
    expect(parse({ type: 'launch' }).ok).toBe(false)
    expect(parseClientMessage('x'.repeat(200_000))).toEqual({ ok: false, error: 'message too large' })
  })
})

describe('parseServerMessage', () => {
  it('routes by type, and drops what it cannot read', () => {
    expect(parseServerMessage('{"type":"voted","mine":null,"seq":3}')).toEqual({ type: 'voted', mine: null, seq: 3 })
    expect(parseServerMessage('nope')).toBeNull()
    expect(parseServerMessage('[]')).toBeNull()
  })
})

describe('cleanText', () => {
  it('collapses whitespace', () => {
    expect(cleanText('\t a  b\n\nc ')).toBe('a b c')
  })
})
