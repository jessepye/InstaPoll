import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { pollFromDraft, tally } from '@instapoll/shared'
import { Results } from './Results'

const poll = pollFromDraft('k3x9qz7m', {
  question: 'Offsite?', kind: 'ranked', options: ['Lisbon', 'Kyoto', 'Mexico City'], results: 'live',
}, 0)

describe('ranked results', () => {
  // a b c: first choices 2 / 2 / 1; Mexico City is out, its ballot goes to Kyoto.
  const results = tally(poll, [['a'], ['a', 'b'], ['b'], ['b'], ['c', 'b']])

  it('names the winner and explains each round', async () => {
    const user = userEvent.setup()
    render(<Results poll={poll} results={results} mine={['c', 'b']} open={false} />)
    expect(screen.getByText('Winner:')).toBeInTheDocument()
    expect(screen.getByText('Kyoto', { selector: 'em' })).toBeInTheDocument()
    expect(screen.getByText(/has 3 of the 5 ballots still counting/)).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Round 1' }))
    expect(screen.getByText(/has the\s+fewest \(1\), so it is out/)).toBeInTheDocument()
    expect(screen.getByText('Out after this round')).toBeInTheDocument()
  })
})

describe('choice results', () => {
  it('shows counts, shares and your choice', () => {
    const multi = { ...poll, kind: 'multi' as const }
    render(<Results poll={multi} results={tally(multi, [['a', 'b'], ['b']])} mine={['b']} open />)
    expect(screen.getByText('Leading:')).toBeInTheDocument()
    expect(screen.getByText('You')).toBeInTheDocument()
    expect(screen.getByText(/add up to more than 100/)).toBeInTheDocument()
  })
})
