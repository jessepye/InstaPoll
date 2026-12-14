import { describe, expect, it } from 'vitest'
import { normalizePollId, parseRoute, pollPath } from './route'

describe('parseRoute', () => {
  it('reads the app\'s addresses', () => {
    expect(parseRoute('/')).toEqual({ name: 'home' })
    expect(parseRoute('/p/k3x9qz7m')).toEqual({ name: 'poll', id: 'k3x9qz7m', present: false })
    expect(parseRoute('/p/k3x9qz7m/present/')).toEqual({ name: 'poll', id: 'k3x9qz7m', present: true })
    expect(parseRoute('/nope')).toEqual({ name: 'missing' })
    expect(parseRoute('/p/k3x9')).toEqual({ name: 'missing' })
  })

  it('accepts ids as people type them, and the capitals in QR codes', () => {
    expect(parseRoute('/P/K3X9QZ7M')).toEqual({ name: 'poll', id: 'k3x9qz7m', present: false })
    expect(parseRoute('/p/k3x9-qz7m')).toMatchObject({ id: 'k3x9qz7m' })
    expect(normalizePollId(' K3X9 QZ7M ')).toBe('k3x9qz7m')
    expect(normalizePollId('k3x9qz7o')).toBeNull() // no o in poll ids
  })

  it('writes poll paths', () => {
    expect(pollPath('k3x9qz7m')).toBe('/p/k3x9qz7m')
    expect(pollPath('k3x9qz7m', true)).toBe('/p/k3x9qz7m/present')
  })
})
