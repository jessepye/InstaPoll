import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'

/** The time, updated every `ms` while `active`. */
export function useNow(ms = 1000, active = true): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const first = setTimeout(() => setNow(Date.now()), 0)
    const id = setInterval(() => setNow(Date.now()), ms)
    return () => {
      clearTimeout(first)
      clearInterval(id)
    }
  }, [ms, active])
  return now
}

const motionQuery = () => window.matchMedia('(prefers-reduced-motion: reduce)')

/** Whether the person asked their system for less motion. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(
    fn => {
      const q = motionQuery()
      q.addEventListener('change', fn)
      return () => q.removeEventListener('change', fn)
    },
    () => motionQuery().matches,
  )
}

export const prefersReducedMotion = () => typeof window !== 'undefined' && motionQuery().matches

/**
 * Animates the children of `ref` marked with data-flip="<key>" from where they were to
 * where they are, whenever `deps` change (the FLIP technique): reordered results and
 * rankings glide instead of jumping.
 */
export function useFlip(ref: React.RefObject<HTMLElement | null>, deps: unknown[]) {
  const last = useRef(new Map<string, DOMRect>())
  useLayoutEffect(() => {
    const root = ref.current
    if (!root) return
    const items = [...root.querySelectorAll<HTMLElement>('[data-flip]')]
    const next = new Map(items.map(el => [el.dataset.flip!, el.getBoundingClientRect()]))
    if (!prefersReducedMotion()) {
      for (const el of items) {
        const before = last.current.get(el.dataset.flip!)
        const after = next.get(el.dataset.flip!)!
        if (!before) continue
        const dy = before.top - after.top
        if (Math.abs(dy) < 1) continue
        el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }], {
          duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)',
        })
      }
    }
    last.current = next
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
}

/** Copies text, with a fallback for browsers without the async clipboard. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.append(area)
    area.select()
    const ok = document.execCommand?.('copy') ?? false
    area.remove()
    return ok
  }
}
