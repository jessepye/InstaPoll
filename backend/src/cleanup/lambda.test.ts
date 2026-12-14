import { describe, expect, it, vi } from 'vitest'
import { createCleanup } from './lambda'

const record = (over: object = {}) => ({
  eventName: 'REMOVE',
  userIdentity: { type: 'Service', principalId: 'dynamodb.amazonaws.com' },
  dynamodb: { Keys: { pk: { S: 'P#abcdefgh' }, sk: { S: 'M' } } },
  ...over,
})

describe('cleanup', () => {
  it('deletes the rest of a poll whose M item expired', async () => {
    const deletePollData = vi.fn(async () => {})
    await createCleanup({ deletePollData }, () => {})({ Records: [record()] })
    expect(deletePollData).toHaveBeenCalledWith('abcdefgh')
  })

  it('ignores deletions that were not made by TTL, and other items', async () => {
    const deletePollData = vi.fn(async () => {})
    await createCleanup({ deletePollData }, () => {})({
      Records: [
        record({ userIdentity: undefined }),
        record({ eventName: 'MODIFY' }),
        record({ dynamodb: { Keys: { pk: { S: 'P#abcdefgh' }, sk: { S: 'V#x' } } } }),
        record({ dynamodb: { Keys: { pk: { S: 'C#conn' }, sk: { S: 'M' } } } }),
      ],
    })
    expect(deletePollData).not.toHaveBeenCalled()
  })
})
