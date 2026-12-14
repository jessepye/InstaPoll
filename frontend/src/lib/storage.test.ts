import { beforeEach, describe, expect, it } from 'vitest'
import { isVoterToken } from '@instapoll/shared'
import { creatorKeys, resetStorageCache, voterToken, yourPolls } from './storage'

beforeEach(() => resetStorageCache())

describe('storage', () => {
  it('keeps one voter token per browser', () => {
    const t = voterToken()
    expect(isVoterToken(t)).toBe(true)
    resetStorageCache()
    expect(voterToken()).toBe(t)
  })

  it('keeps creator keys by poll', () => {
    const key = 'A'.repeat(43)
    creatorKeys.set('k3x9qz7m', key)
    expect(creatorKeys.get('k3x9qz7m')).toBe(key)
    creatorKeys.remove('k3x9qz7m')
    expect(creatorKeys.get('k3x9qz7m')).toBeUndefined()
  })

  it('lists your polls newest first, and never downgrades a role', () => {
    yourPolls.save({ id: 'aaaaaaaa', question: 'One', kind: 'single', role: 'created', at: 1 })
    yourPolls.save({ id: 'bbbbbbbb', question: 'Two', kind: 'multi', at: 2 })
    yourPolls.save({ id: 'aaaaaaaa', question: 'One', kind: 'single', role: 'voted', votes: 3 })
    const list = yourPolls.list()
    expect(list.map(p => p.id)).toEqual(['bbbbbbbb', 'aaaaaaaa'])
    expect(list[1]).toMatchObject({ role: 'created', votes: 3 })
    yourPolls.save({ id: 'bbbbbbbb', question: 'Two', kind: 'multi', role: 'voted' })
    expect(yourPolls.list()[0].role).toBe('voted')
    yourPolls.save({ id: 'aaaaaaaa', question: 'One', kind: 'single', at: 5 })
    expect(yourPolls.list()[0].id).toBe('aaaaaaaa')
  })
})
