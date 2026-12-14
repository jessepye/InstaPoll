// What the poll views share: the live session for a poll, its links, and labels.

import type { PollKind, ResultsVisibility } from '@instapoll/shared'
import { SITE_URL, WS_URL } from '../config'
import { PollSession, usePollSession } from '../realtime/session'
import { copyText } from './hooks'
import { pollPath } from './route'
import { creatorKeys, pendingDrafts, voterToken, yourPolls } from './storage'
import { toast } from './toast'

/** Opens (or reuses) the live session for a poll, as creator when this browser made it. */
export function usePoll(id: string) {
  return usePollSession(id, () => {
    const pending = pendingDrafts.get(id)
    return new PollSession({
      poll: id, url: WS_URL, voter: voterToken(), key: creatorKeys.get(id),
      ...(pending ? { create: pending } : {}),
      onCreated: poll => {
        pendingDrafts.remove(id)
        yourPolls.save({ id, question: poll.question, kind: poll.kind, role: 'created', votes: 0 })
      },
    })
  })
}

export const pollUrl = (id: string) => `${SITE_URL}${pollPath(id)}`

/** The link as people would type it: no scheme. */
export const shortUrl = (id: string) => pollUrl(id).replace(/^https?:\/\//, '')

export async function copyLink(id: string) {
  if (await copyText(pollUrl(id))) toast('Link copied', 'success')
  else toast('Couldn\'t copy. Select the link and copy it.', 'error')
}

export const RESULTS_LABELS: Record<ResultsVisibility, { short: string; long: string }> = {
  live: { short: 'Always', long: 'As votes come in' },
  voted: { short: 'After voting', long: 'After someone votes' },
  closed: { short: 'When closed', long: 'When voting closes' },
}

export const KIND_ICONS = { single: 'single', multi: 'multi', ranked: 'ranked' } as const satisfies Record<PollKind, string>
