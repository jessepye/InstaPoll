import { describe, expect, it } from 'vitest'
import { LIMITS } from '@instapoll/shared'
import { MemoryStore } from './memory'
import { makePoll, storeContract } from './store.contract'

storeContract('MemoryStore', () => new MemoryStore())

describe('MemoryStore retention', () => {
  it('keeps a poll for the retention period after it was last opened', async () => {
    const store = new MemoryStore()
    const day = 24 * 3600_000
    await store.createPoll(makePoll('abcdefgh'), 'k', 0)
    expect(store.expiresAt('abcdefgh')).toBe(LIMITS.retentionDays * day)
    await store.touchPoll('abcdefgh', 10 * day)
    expect(store.expiresAt('abcdefgh')).toBe((LIMITS.retentionDays + 10) * day)
  })
})
