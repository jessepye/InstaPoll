import { useLayoutEffect, useRef } from 'react'
import { prefersReducedMotion } from '../lib/hooks'

const plain = (n: number) => n.toLocaleString()

/** A number that counts to its new value instead of jumping. It writes its own text,
 * frame by frame, without re-rendering React. */
export function AnimatedNumber({ value, format = plain }: { value: number; format?: (n: number) => string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const shown = useRef<number | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const from = shown.current
    const show = (n: number) => {
      shown.current = n
      el.textContent = format(Math.round(n))
    }
    if (from === null || from === value || prefersReducedMotion() || typeof requestAnimationFrame === 'undefined') {
      show(value)
      return
    }
    const start = performance.now()
    let frame = requestAnimationFrame(function tick(t) {
      const p = Math.min(1, (t - start) / 600)
      show(from + (value - from) * (1 - Math.pow(1 - p, 3)))
      if (p < 1) frame = requestAnimationFrame(tick)
    })
    return () => {
      cancelAnimationFrame(frame)
      show(value)
    }
  }, [value, format])
  return <span ref={ref} className="num" />
}
