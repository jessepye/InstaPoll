// The wire protocol between the browser and the realtime service: JSON text messages over
// one WebSocket per poll (wss://ws.<domain>/?poll=<id>). API Gateway passes every message
// to the realtime function.
//
// Browser → service                          Service → browser
//   create {poll, key, voter}  make the poll    welcome {…snapshot, admin, now}  reply to create / hello
//   hello  {voter, key?}       join a poll      update  {…snapshot, now}         something changed
//   vote   {choices}           cast or change   voted   {mine, seq}              your ballot is saved
//   unvote                     take it back     error   {code, message}
//   close / reopen             (creator) stop or restart voting
//   show   {results}           (creator) change who sees results
//   delete                     (creator) delete the poll for everyone
//   sync                       send me the current state (a voting timer ran out)
//   ping                       keeps the connection open (API Gateway closes it after 10 idle minutes)
//
// A snapshot is the whole state a browser shows: the poll, how many have voted, how many
// are here, the results (only when this person may see them: model.ts canSeeResults),
// and this browser's own ballot. Updates after votes and arrivals are gathered and sent
// a moment later, at most a few times a second (backend/src/realtime/app.ts), so a room
// of hundreds voting at once costs hundreds of messages a second, not hundreds squared.
//
// `seq` orders snapshots: it counts the poll's changes, so a browser ignores a snapshot
// older than the one it shows. `voted` carries the seq of the ballot it confirms, so a
// snapshot counted before that ballot doesn't undo it on screen.
//
// Every message from a browser goes through parseClientMessage before anything acts on
// it: unknown types and fields are dropped, sizes and ranges are checked.

import { LIMITS } from './limits'
import { isCreatorKey, isVoterToken } from './ids'
import { POLL_KINDS, RESULTS_VISIBILITIES, type Poll, type PollDraft, type ResultsVisibility } from './model'
import type { Results } from './tally'

/** API Gateway refuses WebSocket messages over 128 KB. */
export const MAX_MESSAGE_BYTES = 128 * 1024

export type ClientMessage =
  | { type: 'create'; poll: PollDraft; key: string; voter: string }
  | { type: 'hello'; voter: string; key?: string }
  | { type: 'vote'; choices: string[] }
  | { type: 'unvote' }
  | { type: 'close' }
  | { type: 'reopen' }
  | { type: 'show'; results: ResultsVisibility }
  | { type: 'delete' }
  | { type: 'sync' }
  | { type: 'ping' }

export type ErrorCode =
  | 'invalid' // the message failed validation
  | 'not-found' // no such poll (never made, or expired)
  | 'deleted' // its creator deleted it
  | 'taken' // create: a poll with that id exists
  | 'full' // too many people on the poll
  | 'closed' // voting is closed
  | 'ballot-limit' // the poll has as many ballots as it can take
  | 'ip-limit' // too many ballots from this network
  | 'not-allowed' // only the poll's creator can do that
  | 'not-joined' // a message before hello, or from an unknown connection

export interface Snapshot {
  poll: Poll
  /** Ballots cast. */
  votes: number
  /** People with the poll open. */
  here: number
  /** Present only when this person may see them. */
  results?: Results
  /** This browser's ballot, or null. */
  mine: string[] | null
  /** Orders snapshots: see above. */
  seq: number
}

export type ServerMessage =
  | ({ type: 'welcome'; admin: boolean; now: number } & Snapshot)
  | ({ type: 'update'; now: number } & Snapshot)
  | { type: 'voted'; mine: string[] | null; seq: number }
  | { type: 'error'; code: ErrorCode; message: string }

export type ParseResult<T> = { ok: true; msg: T } | { ok: false; error: string }

export const encodeServerMessage = (msg: ServerMessage): string => JSON.stringify(msg)
export const encodeClientMessage = (msg: ClientMessage): string => JSON.stringify(msg)

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })

/** Collapses runs of whitespace and trims; what the service stores and shows. */
export const cleanText = (s: string): string => s.replace(/\s+/g, ' ').trim()

/** Checks a poll draft; the same rules the create form shows as you type. */
export function checkDraft(v: unknown): ParseResult<PollDraft> {
  if (!isObj(v)) return fail('poll must be an object')
  const question = typeof v.question === 'string' ? cleanText(v.question) : ''
  if (!question) return fail('Add a question.')
  if (question.length > LIMITS.maxQuestionLength) return fail(`Keep the question under ${LIMITS.maxQuestionLength} characters.`)
  if (!POLL_KINDS.includes(v.kind as never)) return fail('kind must be single, multi or ranked')
  if (!RESULTS_VISIBILITIES.includes(v.results as never)) return fail('results must be live, voted or closed')
  if (!Array.isArray(v.options) || v.options.some(o => typeof o !== 'string')) return fail('options must be a list of text')
  const options = (v.options as string[]).map(cleanText)
  if (options.some(o => !o)) return fail('An option is empty.')
  if (options.length < LIMITS.minOptions) return fail(`Add at least ${LIMITS.minOptions} options.`)
  if (options.length > LIMITS.maxOptions) return fail(`A poll can have up to ${LIMITS.maxOptions} options.`)
  if (options.some(o => o.length > LIMITS.maxOptionLength)) return fail(`Keep each option under ${LIMITS.maxOptionLength} characters.`)
  const lower = options.map(o => o.toLocaleLowerCase())
  if (new Set(lower).size !== lower.length) return fail('Two options are the same.')
  let duration: number | undefined
  if (v.duration !== undefined && v.duration !== 0) {
    if (typeof v.duration !== 'number' || !Number.isInteger(v.duration)) return fail('duration must be whole milliseconds')
    if (v.duration < LIMITS.minDurationMs || v.duration > LIMITS.maxDurationMs) return fail('duration is out of range')
    duration = v.duration
  }
  return {
    ok: true,
    msg: {
      question, kind: v.kind as PollDraft['kind'], options, results: v.results as ResultsVisibility,
      ...(duration ? { duration } : {}),
    },
  }
}

export function parseClientMessage(raw: string): ParseResult<ClientMessage> {
  if (raw.length > MAX_MESSAGE_BYTES) return fail('message too large')
  let v: unknown
  try {
    v = JSON.parse(raw)
  } catch {
    return fail('not JSON')
  }
  if (!isObj(v) || typeof v.type !== 'string') return fail('message needs a type')
  switch (v.type) {
    case 'create': {
      if (!isCreatorKey(v.key)) return fail('create needs a creator key')
      if (!isVoterToken(v.voter)) return fail('create needs a voter token')
      const draft = checkDraft(v.poll)
      if (!draft.ok) return draft
      return { ok: true, msg: { type: 'create', poll: draft.msg, key: v.key, voter: v.voter } }
    }
    case 'hello': {
      if (!isVoterToken(v.voter)) return fail('hello needs a voter token')
      if (v.key !== undefined && !isCreatorKey(v.key)) return fail('bad creator key')
      return { ok: true, msg: { type: 'hello', voter: v.voter, ...(v.key ? { key: v.key as string } : {}) } }
    }
    case 'vote': {
      const c = v.choices
      if (!Array.isArray(c) || c.length < 1 || c.length > LIMITS.maxOptions) return fail('choices must list 1 to 12 options')
      if (c.some(id => typeof id !== 'string' || !/^[a-z]$/.test(id))) return fail('choices must be option ids')
      return { ok: true, msg: { type: 'vote', choices: c as string[] } }
    }
    case 'show':
      if (!RESULTS_VISIBILITIES.includes(v.results as never)) return fail('results must be live, voted or closed')
      return { ok: true, msg: { type: 'show', results: v.results as ResultsVisibility } }
    case 'unvote':
    case 'close':
    case 'reopen':
    case 'delete':
    case 'sync':
    case 'ping':
      return { ok: true, msg: { type: v.type } }
    default:
      return fail(`unknown message type ${JSON.stringify(v.type).slice(0, 40)}`)
  }
}

/** Parses what the service sends. The browser trusts its service, so this only checks
 * the shape enough to route the message. */
export function parseServerMessage(raw: string): ServerMessage | null {
  try {
    const v = JSON.parse(raw)
    return isObj(v) && typeof v.type === 'string' ? (v as ServerMessage) : null
  } catch {
    return null
  }
}
