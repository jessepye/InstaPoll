// The app's addresses, without a router library:
//   /                     make a poll (and your polls)
//   /p/<id>               a poll
//   /p/<id>/present       the poll on a big screen
// CloudFront sends every address without a file extension to index.html
// (infra/template.yaml, SiteRouter), so these work when opened directly.

import { useSyncExternalStore } from 'react'
import { POLL_ID_LENGTH, isPollId } from '@instapoll/shared'

export type Route =
  | { name: 'home' }
  | { name: 'poll'; id: string; present: boolean }
  | { name: 'missing' }

export function parseRoute(path: string): Route {
  const clean = path.replace(/\/+$/, '') || '/'
  if (clean === '/') return { name: 'home' }
  const m = /^\/p\/([^/]+)(\/present)?$/i.exec(clean)
  if (m) {
    const id = normalizePollId(m[1])
    if (id) return { name: 'poll', id, present: !!m[2] }
  }
  return { name: 'missing' }
}

/** Accepts an id as people type it: any case, with a dash or spaces in the middle. */
export function normalizePollId(raw: string): string | null {
  const id = decodeURIComponent(raw).toLowerCase().replace(/[\s-]/g, '')
  return id.length === POLL_ID_LENGTH && isPollId(id) ? id : null
}

export const pollPath = (id: string, present = false) => `/p/${id}${present ? '/present' : ''}`

const listeners = new Set<() => void>()
const notify = () => listeners.forEach(fn => fn())
if (typeof window !== 'undefined') window.addEventListener('popstate', notify)

export function navigate(path: string, { replace = false } = {}) {
  if (path === location.pathname + location.search) return
  if (replace) history.replaceState(null, '', path)
  else history.pushState(null, '', path)
  notify()
  if (!replace) window.scrollTo({ top: 0 })
}

export function usePath(): string {
  return useSyncExternalStore(
    fn => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    () => location.pathname,
  )
}

/** Follows a link inside the app without reloading; lets modified clicks open tabs. */
export function onLinkClick(e: React.MouseEvent<HTMLAnchorElement>) {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
  const href = e.currentTarget.getAttribute('href')
  if (!href || !href.startsWith('/')) return
  e.preventDefault()
  navigate(href)
}
