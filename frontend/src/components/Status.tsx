import type { Poll } from '@instapoll/shared'
import { isOpen } from '@instapoll/shared'
import type { SessionState } from '../realtime/session'
import { countdown, timeAgo } from '../lib/time'
import { Icon } from './Icon'

/** How the connection is: live (and how many are here), or trying to get back. */
export function StatusPill({ state, onRetry }: { state: SessionState; onRetry: () => void }) {
  switch (state.status) {
    case 'connecting':
      return <span className="pill"><span className="dot" data-tone="warn" />Connecting…</span>
    case 'live':
      return (
        <span className="pill" title="People with this poll open right now">
          <span className="dot" data-tone="live" />
          <span>Live<span className="sr-only">,</span> · <span className="num">{state.here.toLocaleString()}</span> here</span>
        </span>
      )
    case 'reconnecting':
      return <span className="pill"><span className="dot" data-tone="warn" />Reconnecting…</span>
    case 'offline':
      return (
        <span className="pill">
          <span className="dot" />
          Offline
          <button type="button" onClick={onRetry}>Retry</button>
        </span>
      )
    default:
      return null
  }
}

/** Open, closing soon (a countdown), or closed. */
export function PollState({ poll, now }: { poll: Poll; now: number }) {
  if (!isOpen(poll, now)) {
    const when = poll.closedAt ?? poll.closesAt!
    return (
      <span className="state-tag" data-tone="closed">
        <Icon name="lock" />
        Voting closed{now - when > 60_000 ? ` · ${timeAgo(when, now)}` : ''}
      </span>
    )
  }
  if (poll.closesAt !== undefined) {
    const left = poll.closesAt - now
    return (
      <span className="state-tag" data-tone={left < 60_000 ? 'soon' : undefined}>
        <Icon name="clock" />
        <span>Closes in <span className="num">{countdown(left)}</span></span>
      </span>
    )
  }
  return (
    <span className="state-tag">
      <span className="dot" data-tone="live" />
      Voting open
    </span>
  )
}
