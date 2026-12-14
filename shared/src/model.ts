// What a poll is. The browser sends a PollDraft to create one; the service fills in the
// rest (ids, times) and keeps it. Everyone who opens the poll gets the Poll.

/** How people vote:
 *  - single: pick one option
 *  - multi:  pick any number of options (approval voting)
 *  - ranked: put options in order of preference; counted by instant runoff (tally.ts) */
export type PollKind = 'single' | 'multi' | 'ranked'
export const POLL_KINDS: readonly PollKind[] = ['single', 'multi', 'ranked']

/** Who sees the results while voting is open (the creator always does, and everyone
 * does once it closes):
 *  - live:   everyone, before and after voting
 *  - voted:  people who have voted
 *  - closed: nobody until voting closes */
export type ResultsVisibility = 'live' | 'voted' | 'closed'
export const RESULTS_VISIBILITIES: readonly ResultsVisibility[] = ['live', 'voted', 'closed']

export interface PollOption {
  /** 'a', 'b', 'c'… in the order the creator listed them. */
  id: string
  text: string
}

/** What the browser sends to create a poll. */
export interface PollDraft {
  question: string
  kind: PollKind
  options: string[]
  results: ResultsVisibility
  /** Voting closes this long after the poll is made (ms); 0 or missing: no timer. */
  duration?: number
}

export interface Poll {
  id: string
  question: string
  kind: PollKind
  options: PollOption[]
  results: ResultsVisibility
  /** Server time (ms) the poll was made. */
  createdAt: number
  /** Server time voting closes by itself, if it has a timer. */
  closesAt?: number
  /** Server time the creator closed voting by hand. */
  closedAt?: number
}

/** The option ids of a poll with n options: a, b, c, … */
export const optionIds = (n: number): string[] => Array.from({ length: n }, (_, i) => String.fromCharCode(97 + i))

/** Whether people can still vote. */
export function isOpen(poll: Pick<Poll, 'closesAt' | 'closedAt'>, now: number): boolean {
  if (poll.closedAt !== undefined) return false
  return poll.closesAt === undefined || now < poll.closesAt
}

/** Whether someone may see the results now. */
export function canSeeResults(
  poll: Pick<Poll, 'results' | 'closesAt' | 'closedAt'>,
  who: { admin: boolean; voted: boolean },
  now: number,
): boolean {
  if (who.admin || !isOpen(poll, now)) return true
  if (poll.results === 'live') return true
  if (poll.results === 'voted') return who.voted
  return false
}

/** Turns a draft into the poll the service keeps. */
export function pollFromDraft(id: string, draft: PollDraft, now: number): Poll {
  const ids = optionIds(draft.options.length)
  return {
    id,
    question: draft.question,
    kind: draft.kind,
    options: draft.options.map((text, i) => ({ id: ids[i], text })),
    results: draft.results,
    createdAt: now,
    ...(draft.duration ? { closesAt: now + draft.duration } : {}),
  }
}

/** Puts a ballot in its canonical form, or explains why it can't be one:
 *  single: exactly one option; multi: one or more, in the poll's order; ranked: one or
 *  more, in the voter's order. No option twice, none the poll doesn't have. */
export function normalizeBallot(
  poll: Pick<Poll, 'kind' | 'options'>,
  choices: readonly string[],
): { ok: true; choices: string[] } | { ok: false; error: string } {
  const known = poll.options.map(o => o.id)
  if (!choices.length) return { ok: false, error: 'Choose at least one option.' }
  if (choices.some(c => !known.includes(c))) return { ok: false, error: 'That option is not in this poll.' }
  if (new Set(choices).size !== choices.length) return { ok: false, error: 'An option was chosen twice.' }
  switch (poll.kind) {
    case 'single':
      if (choices.length !== 1) return { ok: false, error: 'Choose one option.' }
      return { ok: true, choices: [...choices] }
    case 'multi':
      return { ok: true, choices: known.filter(id => choices.includes(id)) }
    case 'ranked':
      return { ok: true, choices: [...choices] }
  }
}

/** name: the short label in the form; verb: the instruction while voting is open;
 * noun: what the poll was, once voting has closed. */
export const KIND_LABELS: Record<PollKind, { name: string; verb: string; noun: string }> = {
  single: { name: 'Pick one', verb: 'Pick one', noun: 'Single choice' },
  multi: { name: 'Pick any', verb: 'Pick all that apply', noun: 'Multiple choice' },
  ranked: { name: 'Rank', verb: 'Rank your choices', noun: 'Ranked choice' },
}
