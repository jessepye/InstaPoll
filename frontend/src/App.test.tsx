import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pollFromDraft, tally, type Poll, type PollDraft, type Snapshot } from '@instapoll/shared'
import { App } from './App'
import { closeAllSessions } from './realtime/session'
import { creatorKeys, resetStorageCache } from './lib/storage'
import { FakeSocket } from './test/fakeSocket'

const draft: PollDraft = { question: 'Where should the offsite be?', kind: 'single', options: ['Lisbon', 'Kyoto'], results: 'live' }

function snapshot(poll: Poll, over: Partial<Snapshot> = {}): Snapshot {
  return { poll, votes: 0, here: 1, results: tally(poll, []), mine: null, seq: 0, ...over }
}

function go(path: string) {
  history.replaceState(null, '', path)
  return render(<App />)
}

beforeEach(() => {
  FakeSocket.reset()
  resetStorageCache()
  vi.stubGlobal('WebSocket', FakeSocket)
})

afterEach(() => {
  closeAllSessions()
  vi.unstubAllGlobals()
})

describe('making a poll', () => {
  it('moves through the form from the keyboard and makes the poll', async () => {
    const user = userEvent.setup()
    go('/')
    const question = screen.getByLabelText('Your question')
    await user.type(question, 'Where should the offsite be?{Enter}')
    expect(screen.getByRole('textbox', { name: 'Option A' })).toHaveFocus()
    await user.keyboard('Lisbon{Enter}Kyoto{Enter}')
    expect(screen.getByRole('textbox', { name: 'Option C' })).toHaveFocus()
    await user.click(screen.getByRole('radio', { name: 'Rank' }))
    expect(screen.getByText(/instant runoff/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Create poll' }))

    // The poll shows at once, as its creator's, while the service confirms it.
    expect(location.pathname).toMatch(/^\/p\/[a-z2-9]{8}$/)
    expect(await screen.findByRole('heading', { name: 'Where should the offsite be?' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Manage your poll' })).toBeInTheDocument()
    const id = location.pathname.slice(3)
    expect(creatorKeys.get(id)).toBeDefined()
    act(() => FakeSocket.last.open())
    expect(FakeSocket.last.sent[0]).toMatchObject({
      type: 'create', poll: { question: 'Where should the offsite be?', kind: 'ranked', options: ['Lisbon', 'Kyoto'] },
    })
  })

  it('fills several options from a pasted list', async () => {
    const user = userEvent.setup()
    go('/')
    await user.click(screen.getByRole('textbox', { name: 'Option A' }))
    await user.paste('- Tacos\n- Ramen\n- Pizza')
    expect(screen.getByRole('textbox', { name: 'Option A' })).toHaveValue('Tacos')
    expect(screen.getByRole('textbox', { name: 'Option C' })).toHaveValue('Pizza')
    expect(screen.getByRole('textbox', { name: 'Option D' })).toHaveValue('')
  })

  it('says what is missing, and removes an emptied option with backspace', async () => {
    const user = userEvent.setup()
    go('/')
    await user.click(screen.getByRole('button', { name: 'Create poll' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Add a question.')
    expect(location.pathname).toBe('/')
    await user.type(screen.getByLabelText('Your question'), 'Lunch?')
    expect(screen.getByRole('alert')).toHaveTextContent('Add at least 2 options.')
    await user.type(screen.getByRole('textbox', { name: 'Option A' }), 'Tacos{Enter}tacos')
    expect(screen.getByText('Same as option A.')).toBeInTheDocument()
    await user.keyboard('{Backspace>5/}')
    expect(screen.getByRole('textbox', { name: 'Option B' })).toHaveValue('')
  })
})

describe('a poll', () => {
  const poll = pollFromDraft('k3x9qz7m', draft, Date.now())

  it('takes a vote and shows the results', async () => {
    const user = userEvent.setup()
    go('/p/k3x9qz7m')
    expect(screen.getByLabelText('Loading the poll')).toBeInTheDocument()
    const socket = FakeSocket.last
    act(() => socket.open())
    expect(socket.sent[0]).toMatchObject({ type: 'hello' })
    act(() => socket.receive({ type: 'welcome', admin: false, now: Date.now(), ...snapshot(poll, { here: 4 }) }))
    expect(screen.getByRole('heading', { name: draft.question })).toBeInTheDocument()
    expect(screen.getByText(/4/, { selector: '.pill *' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Manage your poll' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: 'Kyoto' }))
    await user.click(screen.getByRole('button', { name: 'Vote' }))
    expect(socket.lastSent).toEqual({ type: 'vote', choices: ['b'] })
    expect(screen.getByText('Sending your vote…')).toBeInTheDocument()
    act(() => socket.receive({ type: 'voted', mine: ['b'], seq: 1 }))
    act(() => socket.receive({
      type: 'update', now: Date.now(),
      ...snapshot(poll, { votes: 1, seq: 1, mine: ['b'], results: tally(poll, [['b']]) }),
    }))
    expect(screen.getByText('Your vote is in')).toBeInTheDocument()
    const results = screen.getByRole('region', { name: 'Results' })
    expect(within(results).getByText('Leading:')).toBeInTheDocument()
    expect(within(results).getByText('You')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Change vote' }))
    expect(screen.getByRole('radio', { name: 'Kyoto' })).toBeChecked()
    expect(screen.getByRole('button', { name: 'Update vote' })).toBeDisabled()
  })

  it('keeps results hidden until voting closes when asked to', () => {
    go('/p/k3x9qz7m')
    const hidden = { ...poll, results: 'closed' as const }
    act(() => FakeSocket.last.open())
    act(() => FakeSocket.last.receive({ type: 'welcome', admin: false, now: Date.now(), ...snapshot(hidden, { results: undefined }) }))
    expect(screen.getByText('Results appear when voting closes')).toBeInTheDocument()
  })

  it('says so when the poll does not exist', () => {
    go('/p/k3x9qz7m')
    act(() => FakeSocket.last.open())
    act(() => FakeSocket.last.receive({ type: 'error', code: 'not-found', message: 'not found' }))
    expect(screen.getByRole('heading', { name: 'This poll doesn\'t exist' })).toBeInTheDocument()
  })

  it('gives its creator the controls', async () => {
    const user = userEvent.setup()
    creatorKeys.set('k3x9qz7m', 'A'.repeat(43))
    go('/p/k3x9qz7m')
    act(() => FakeSocket.last.open())
    expect(FakeSocket.last.sent[0]).toMatchObject({ type: 'hello', key: 'A'.repeat(43) })
    act(() => FakeSocket.last.receive({ type: 'welcome', admin: true, now: Date.now(), ...snapshot(poll) }))
    await user.click(screen.getByRole('button', { name: 'Close voting' }))
    expect(FakeSocket.last.lastSent).toEqual({ type: 'close' })
    expect(screen.getByRole('button', { name: 'Reopen voting' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    const dialog = screen.getByRole('dialog', { name: 'Delete this poll?' })
    await user.click(within(dialog).getByRole('button', { name: 'Delete poll' }))
    expect(FakeSocket.last.lastSent).toEqual({ type: 'delete' })
    act(() => FakeSocket.last.receive({ type: 'error', code: 'deleted', message: 'deleted' }))
    await waitFor(() => expect(location.pathname).toBe('/'))
  })

  it('shows a canonical address for a typed one', () => {
    go('/P/K3X9-QZ7M')
    expect(location.pathname).toBe('/p/k3x9qz7m')
  })
})
