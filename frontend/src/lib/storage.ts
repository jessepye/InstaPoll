// What this browser remembers, in localStorage (nothing leaves the browser except the
// voter token and creator keys, which go to the realtime service):
//
//   instapoll.voter        this browser's voter token (one ballot per poll per browser)
//   instapoll.keys         the creator keys of the polls made here, by poll id
//   instapoll.pending.<id> a poll made here whose creation hasn't been confirmed yet
//   instapoll.polls        "Your polls": made, voted in or opened here
//   instapoll.theme        light or dark, when chosen by hand
//
// Every access survives storage being unavailable (private modes, full disks): the app
// then forgets between visits, but works.

import { isCreatorKey, isVoterToken, newVoterToken, type PollDraft, type PollKind } from '@instapoll/shared'

const PREFIX = 'instapoll.'

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key)
    return raw === null ? fallback : (JSON.parse(raw) as T)
  } catch {
    return fallback
  }
}

function write(key: string, value: unknown) {
  try {
    if (value === undefined) localStorage.removeItem(PREFIX + key)
    else localStorage.setItem(PREFIX + key, JSON.stringify(value))
  } catch {
    // Storage is full or off: carry on without it.
  }
}

let memoryVoter: string | null = null

/** This browser's voter token, made on first use. */
export function voterToken(): string {
  const saved = read<string | null>('voter', null)
  if (isVoterToken(saved)) return saved
  memoryVoter ??= newVoterToken()
  write('voter', memoryVoter)
  return memoryVoter
}

export const creatorKeys = {
  get(poll: string): string | undefined {
    const key = read<Record<string, string>>('keys', {})[poll]
    return isCreatorKey(key) ? key : undefined
  },
  set(poll: string, key: string) {
    write('keys', { ...read<Record<string, string>>('keys', {}), [poll]: key })
  },
  remove(poll: string) {
    const keys = read<Record<string, string>>('keys', {})
    delete keys[poll]
    write('keys', keys)
  },
}

export const pendingDrafts = {
  get: (poll: string): PollDraft | null => read<PollDraft | null>(`pending.${poll}`, null),
  set: (poll: string, draft: PollDraft) => write(`pending.${poll}`, draft),
  remove: (poll: string) => write(`pending.${poll}`, undefined),
}

export type PollRole = 'created' | 'voted' | 'opened'

export interface SavedPoll {
  id: string
  question: string
  kind: PollKind
  role: PollRole
  /** When it was last opened here (ms). */
  at: number
  votes?: number
  closed?: boolean
}

const MAX_SAVED = 50
const listeners = new Set<() => void>()
let cached: SavedPoll[] | null = null

/** "Your polls": the polls made, voted in or opened in this browser, newest first. */
export const yourPolls = {
  list(): SavedPoll[] {
    cached ??= read<SavedPoll[]>('polls', []).filter(p => p && typeof p.id === 'string')
    return cached
  },
  /** Adds or updates a poll. A poll made here stays "created"; voting upgrades "opened". */
  save(entry: Omit<SavedPoll, 'role' | 'at'> & { role?: PollRole; at?: number }) {
    const list = yourPolls.list()
    const old = list.find(p => p.id === entry.id)
    const rank: Record<PollRole, number> = { opened: 0, voted: 1, created: 2 }
    const role = old && rank[old.role] >= rank[entry.role ?? 'opened'] ? old.role : (entry.role ?? 'opened')
    const next: SavedPoll = { ...old, ...entry, role, at: entry.at ?? old?.at ?? Date.now() }
    if (old && JSON.stringify(old) === JSON.stringify(next)) return
    const rest = list.filter(p => p.id !== entry.id)
    const moved = !old || entry.at !== undefined
    update(moved ? [next, ...rest] : list.map(p => (p.id === entry.id ? next : p)))
  },
  remove(id: string) {
    update(yourPolls.list().filter(p => p.id !== id))
  },
  subscribe(fn: () => void) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
}

function update(list: SavedPoll[]) {
  cached = list.slice(0, MAX_SAVED)
  write('polls', cached)
  for (const fn of listeners) fn()
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', e => {
    if (e.key === `${PREFIX}polls`) {
      cached = null
      for (const fn of listeners) fn()
    }
  })
}

export type ThemeChoice = 'light' | 'dark' | null

export const themeChoice = {
  get: (): ThemeChoice => {
    const t = read<string | null>('theme', null)
    return t === 'light' || t === 'dark' ? t : null
  },
  set: (t: ThemeChoice) => write('theme', t ?? undefined),
}

/** A draft handed from "Duplicate" on a poll to the create form. */
export const duplicateDraft = {
  take(): PollDraft | null {
    try {
      const raw = sessionStorage.getItem(`${PREFIX}duplicate`)
      sessionStorage.removeItem(`${PREFIX}duplicate`)
      return raw ? (JSON.parse(raw) as PollDraft) : null
    } catch {
      return null
    }
  },
  put(draft: PollDraft) {
    try {
      sessionStorage.setItem(`${PREFIX}duplicate`, JSON.stringify(draft))
    } catch {
      // nothing to carry it in
    }
  },
}

/** The create form as last typed in this tab, so a reload doesn't lose it. */
export const formDraft = {
  get(): Partial<PollDraft> & { options?: string[] } | null {
    try {
      const raw = sessionStorage.getItem(`${PREFIX}form`)
      return raw ? (JSON.parse(raw) as PollDraft) : null
    } catch {
      return null
    }
  },
  set(draft: PollDraft | null) {
    try {
      if (draft) sessionStorage.setItem(`${PREFIX}form`, JSON.stringify(draft))
      else sessionStorage.removeItem(`${PREFIX}form`)
    } catch {
      // nothing to keep it in
    }
  },
}

/** For tests. */
export function resetStorageCache() {
  cached = null
  memoryVoter = null
}
