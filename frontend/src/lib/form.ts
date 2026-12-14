// The create form's state, and turning it into a poll draft.

import {
  cleanText, DURATIONS, LIMITS, POLL_KINDS, RESULTS_VISIBILITIES,
  type PollDraft, type PollKind, type ResultsVisibility,
} from '@instapoll/shared'
import { duplicateDraft, formDraft } from './storage'

export interface FormState {
  question: string
  options: string[]
  kind: PollKind
  results: ResultsVisibility
  duration: number
}

export const KIND_HELP: Record<PollKind, string> = {
  single: 'Everyone picks one option. Most votes wins.',
  multi: 'Everyone picks as many options as they like. Good for "which of these work for you?"',
  ranked: 'Everyone ranks the options. Counted by instant runoff, so the winner has a majority.',
}

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)

/** Always one empty row at the end, up to the limit. */
export function withSpare(options: string[]): string[] {
  const filled = [...options]
  while (filled.length > 2 && !filled[filled.length - 1].trim() && !filled[filled.length - 2].trim()) filled.pop()
  if (filled.length < 2) return [...filled, ...Array(2 - filled.length).fill('')]
  if (filled.length < LIMITS.maxOptions && filled[filled.length - 1].trim()) filled.push('')
  return filled
}

export function newFormState(): FormState {
  const from = duplicateDraft.take() ?? formDraft.get()
  return {
    question: from?.question ?? '',
    options: withSpare(from?.options ?? []),
    kind: POLL_KINDS.includes(from?.kind as PollKind) ? from!.kind! : 'single',
    results: RESULTS_VISIBILITIES.includes(from?.results as ResultsVisibility) ? from!.results! : 'live',
    duration: DURATIONS.includes(from?.duration as never) ? from!.duration! : 0,
  }
}

export function toDraft(f: FormState): PollDraft {
  return {
    question: f.question, kind: f.kind, results: f.results,
    options: f.options.map(cleanText).filter(Boolean),
    ...(f.duration ? { duration: f.duration } : {}),
  }
}

/** Problems worth showing while typing (the rest wait for "Create"). */
export function liveProblems(f: FormState): { question?: string; options: Record<number, string> } {
  const out: { question?: string; options: Record<number, string> } = { options: {} }
  if (cleanText(f.question).length > LIMITS.maxQuestionLength) out.question = `Keep the question under ${LIMITS.maxQuestionLength} characters.`
  const seen = new Map<string, number>()
  f.options.forEach((o, i) => {
    const t = cleanText(o).toLocaleLowerCase()
    if (!t) return
    if (t.length > LIMITS.maxOptionLength) out.options[i] = `Keep options under ${LIMITS.maxOptionLength} characters.`
    else if (seen.has(t)) out.options[i] = `Same as option ${String.fromCharCode(65 + seen.get(t)!)}.`
    else seen.set(t, i)
  })
  return out
}

