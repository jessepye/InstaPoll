import { describe, expect, it } from 'vitest'
import { canSeeResults, isOpen, normalizeBallot, optionIds, pollFromDraft, type Poll } from './model'
import { formatPollId, isCreatorKey, isPollId, isVoterToken, newCreatorKey, newPollId, newVoterToken } from './ids'

const NOW = 1_800_000_000_000

const make = (over: Partial<Poll> = {}): Poll => ({
  id: 'abcdefgh', question: 'Q', kind: 'single', results: 'voted', createdAt: NOW,
  options: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }, { id: 'c', text: 'C' }],
  ...over,
})

describe('pollFromDraft', () => {
  it('gives options letter ids and starts the timer from now', () => {
    expect(pollFromDraft('abcdefgh', { question: 'Q', kind: 'ranked', options: ['X', 'Y'], results: 'live', duration: 60_000 }, NOW)).toEqual({
      id: 'abcdefgh', question: 'Q', kind: 'ranked', results: 'live', createdAt: NOW, closesAt: NOW + 60_000,
      options: [{ id: 'a', text: 'X' }, { id: 'b', text: 'Y' }],
    })
    expect(optionIds(3)).toEqual(['a', 'b', 'c'])
  })
})

describe('isOpen', () => {
  it('is open until closed by hand or by its timer', () => {
    expect(isOpen(make(), NOW)).toBe(true)
    expect(isOpen(make({ closedAt: NOW - 1 }), NOW)).toBe(false)
    expect(isOpen(make({ closesAt: NOW + 1 }), NOW)).toBe(true)
    expect(isOpen(make({ closesAt: NOW }), NOW)).toBe(false)
  })
})

describe('canSeeResults', () => {
  const who = (admin: boolean, voted: boolean) => ({ admin, voted })
  it('shows the creator everything, and everyone the results once voting closes', () => {
    expect(canSeeResults(make({ results: 'closed' }), who(true, false), NOW)).toBe(true)
    expect(canSeeResults(make({ results: 'closed', closedAt: NOW }), who(false, false), NOW)).toBe(true)
  })
  it('follows the poll\'s setting while voting is open', () => {
    expect(canSeeResults(make({ results: 'live' }), who(false, false), NOW)).toBe(true)
    expect(canSeeResults(make({ results: 'voted' }), who(false, false), NOW)).toBe(false)
    expect(canSeeResults(make({ results: 'voted' }), who(false, true), NOW)).toBe(true)
    expect(canSeeResults(make({ results: 'closed' }), who(false, true), NOW)).toBe(false)
  })
})

describe('normalizeBallot', () => {
  it('takes exactly one option in a pick-one poll', () => {
    expect(normalizeBallot(make(), ['b'])).toEqual({ ok: true, choices: ['b'] })
    expect(normalizeBallot(make(), ['a', 'b'])).toEqual({ ok: false, error: 'Choose one option.' })
  })
  it('puts a pick-any ballot in the poll\'s order', () => {
    expect(normalizeBallot(make({ kind: 'multi' }), ['c', 'a'])).toEqual({ ok: true, choices: ['a', 'c'] })
  })
  it('keeps a ranking in the voter\'s order', () => {
    expect(normalizeBallot(make({ kind: 'ranked' }), ['c', 'a'])).toEqual({ ok: true, choices: ['c', 'a'] })
  })
  it('refuses empty, unknown and repeated choices', () => {
    expect(normalizeBallot(make({ kind: 'ranked' }), []).ok).toBe(false)
    expect(normalizeBallot(make({ kind: 'ranked' }), ['z']).ok).toBe(false)
    expect(normalizeBallot(make({ kind: 'ranked' }), ['a', 'a']).ok).toBe(false)
  })
})

describe('ids', () => {
  it('makes short poll ids without look-alike characters', () => {
    const ids = new Set(Array.from({ length: 500 }, newPollId))
    expect(ids.size).toBe(500)
    for (const id of ids) {
      expect(isPollId(id)).toBe(true)
      expect(id).not.toMatch(/[01ilo]/)
    }
    expect(isPollId('ABCDEFGH')).toBe(false)
    expect(isPollId('abcdefg')).toBe(false)
    expect(formatPollId('k3x9qz7m')).toBe('k3x9-qz7m')
  })
  it('makes creator keys and voter tokens', () => {
    expect(isCreatorKey(newCreatorKey())).toBe(true)
    expect(isVoterToken(newVoterToken())).toBe(true)
    expect(isCreatorKey(newVoterToken())).toBe(false)
  })
})
