// A WebSocket stand-in: records what the page sends, and lets a test play the service.

import { encodeServerMessage, type ClientMessage, type ServerMessage } from '@instapoll/shared'
import type { SocketLike } from '../realtime/session'

export class FakeSocket implements SocketLike {
  static all: FakeSocket[] = []
  static get last(): FakeSocket {
    return FakeSocket.all[FakeSocket.all.length - 1]
  }

  readyState = 0
  sent: ClientMessage[] = []
  onopen: ((e: unknown) => void) | null = null
  onmessage: ((e: { data: unknown }) => void) | null = null
  onclose: ((e: unknown) => void) | null = null
  onerror: ((e: unknown) => void) | null = null
  closed = false

  constructor(public url: string) {
    FakeSocket.all.push(this)
  }

  send(data: string) {
    this.sent.push(JSON.parse(data))
  }

  close() {
    this.closed = true
    this.readyState = 3
  }

  // --- the test plays the service ---

  open() {
    this.readyState = 1
    this.onopen?.({})
  }

  receive(msg: ServerMessage) {
    this.onmessage?.({ data: encodeServerMessage(msg) })
  }

  /** The connection drops (or the service ends it). */
  drop() {
    this.readyState = 3
    this.onclose?.({})
  }

  get lastSent(): ClientMessage | undefined {
    return this.sent[this.sent.length - 1]
  }

  static reset() {
    FakeSocket.all = []
  }
}
