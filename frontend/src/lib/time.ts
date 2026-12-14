// Times as people say them.

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** "just now", "5 min ago", "3 h ago", "yesterday", "4 days ago", "12 Mar". */
export function timeAgo(then: number, now = Date.now()): string {
  const d = Math.max(0, now - then)
  if (d < MINUTE) return 'just now'
  if (d < HOUR) return `${Math.floor(d / MINUTE)} min ago`
  if (d < DAY) return `${Math.floor(d / HOUR)} h ago`
  if (d < 2 * DAY) return 'yesterday'
  if (d < 7 * DAY) return `${Math.floor(d / DAY)} days ago`
  return new Date(then).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

/** A countdown: "0:42", "14:05", "2 h 14 min", "3 days". */
export function countdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000))
  if (s < 3600) return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
  if (ms < DAY) {
    const h = Math.floor(s / 3600)
    const m = Math.floor((s % 3600) / 60)
    return m ? `${h} h ${m} min` : `${h} h`
  }
  const days = Math.round(ms / DAY)
  return `${days} day${days === 1 ? '' : 's'}`
}

/** The label of a voting timer choice. */
export function durationLabel(ms: number): string {
  if (!ms) return 'No time limit'
  if (ms < HOUR) return `${ms / MINUTE} minutes`
  if (ms < DAY) return ms === HOUR ? '1 hour' : `${ms / HOUR} hours`
  if (ms < 7 * DAY) return ms === DAY ? '1 day' : `${ms / DAY} days`
  return ms === 7 * DAY ? '1 week' : `${Math.round(ms / DAY)} days`
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`
