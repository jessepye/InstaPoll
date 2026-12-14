// The local server end to end: real WebSockets, the real app, the memory store.

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { newCreatorKey, newPollId, newVoterToken, type ServerMessage } from '@instapoll/shared'
import { startLocalServer, type LocalServer } from './server'

describe('the local server', () => {
  let server: LocalServer
  beforeEach(async () => {
    server = await startLocalServer({ port: 0 })
  })
  afterEach(() => server.close())

  function open(poll: string) {
    const ws = new WebSocket(`ws://localhost:${server.port}/?poll=${poll}`)
    const inbox: ServerMessage[] = []
    const waiters: (() => void)[] = []
    ws.on('message', data => {
      inbox.push(JSON.parse(String(data)))
      waiters.splice(0).forEach(w => w())
    })
    return {
      ws,
      ready: new Promise<void>((resolve, reject) => {
        ws.on('open', () => resolve())
        ws.on('error', reject)
      }),
      send: (msg: object) => ws.send(JSON.stringify(msg)),
      /** Waits for a message of this type (and matching `test`), and returns it. */
      async next<T extends ServerMessage['type']>(type: T, test: (m: Extract<ServerMessage, { type: T }>) => boolean = () => true) {
        for (;;) {
          const i = inbox.findIndex(m => m.type === type && test(m as Extract<ServerMessage, { type: T }>))
          if (i >= 0) return inbox.splice(i, 1)[0] as Extract<ServerMessage, { type: T }>
          await new Promise<void>(resolve => waiters.push(resolve))
        }
      },
    }
  }

  it('creates a poll, takes votes, and shows them live to everyone', async () => {
    const poll = newPollId()
    const creator = open(poll)
    await creator.ready
    creator.send({ type: 'create', poll: { question: 'Tea or coffee?', kind: 'single', options: ['Tea', 'Coffee'], results: 'live' }, key: newCreatorKey(), voter: newVoterToken() })
    expect(await creator.next('welcome')).toMatchObject({ admin: true, poll: { question: 'Tea or coffee?' } })

    const voter = open(poll)
    await voter.ready
    voter.send({ type: 'hello', voter: newVoterToken() })
    expect(await voter.next('welcome')).toMatchObject({ admin: false, here: 2, results: { counts: { a: 0, b: 0 } } })
    voter.send({ type: 'vote', choices: ['b'] })
    expect(await voter.next('voted')).toMatchObject({ mine: ['b'] })
    const update = await creator.next('update', m => m.votes === 1)
    expect(update.results).toMatchObject({ counts: { a: 0, b: 1 }, winners: ['b'] })
    creator.ws.close()
    voter.ws.close()
  })

  it('refuses a connection without a poll id', async () => {
    const ws = new WebSocket(`ws://localhost:${server.port}/`)
    const status = await new Promise(resolve => ws.on('unexpected-response', (_req, res) => resolve(res.statusCode)))
    expect(status).toBe(400)
  })
})
