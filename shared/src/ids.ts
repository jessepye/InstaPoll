// Poll ids are short, so a link read off a projector can be typed: 8 characters from an
// alphabet without look-alikes (no 0/o, 1/l/i), 31^8 ≈ 8.5 × 10^11 of them. The browser
// that makes a poll picks its id; the service refuses one that is taken.
//
// A creator key proves "this browser made that poll": 32 random bytes, kept by the
// browser that made it and sent with its hello; the service keeps only a hash. It is
// what lets the creator close, reopen and delete the poll.
//
// A voter token stands for one browser's ballot, on every poll it votes in: 16 random
// bytes, kept in the browser. The service keeps only a hash per poll, so ballots can't be
// linked across polls.

const POLL_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'
export const POLL_ID_LENGTH = 8
const POLL_ID = new RegExp(`^[${POLL_ALPHABET}]{${POLL_ID_LENGTH}}$`)
const CREATOR_KEY = /^[A-Za-z0-9_-]{43}$/
const VOTER_TOKEN = /^[A-Za-z0-9_-]{22}$/

export function newPollId(): string {
  // 248 is the largest multiple of 31 below 256: rejecting bytes above it keeps every
  // character equally likely.
  let out = ''
  while (out.length < POLL_ID_LENGTH) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) {
      if (b < 248 && out.length < POLL_ID_LENGTH) out += POLL_ALPHABET[b % 31]
    }
  }
  return out
}

function randomBase64Url(bytes: number): string {
  let bin = ''
  for (const b of crypto.getRandomValues(new Uint8Array(bytes))) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export const newCreatorKey = (): string => randomBase64Url(32)
export const newVoterToken = (): string => randomBase64Url(16)

export const isPollId = (s: unknown): s is string => typeof s === 'string' && POLL_ID.test(s)
export const isCreatorKey = (s: unknown): s is string => typeof s === 'string' && CREATOR_KEY.test(s)
export const isVoterToken = (s: unknown): s is string => typeof s === 'string' && VOTER_TOKEN.test(s)

/** Splits an id for reading aloud or typing: "k3x9qz7m" → "k3x9-qz7m". */
export const formatPollId = (id: string): string => `${id.slice(0, 4)}-${id.slice(4)}`
