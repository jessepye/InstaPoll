// Short messages at the bottom of the screen ("Link copied", "Vote not counted: …").
// Anything can call toast(); the one <Toaster> (components/Toast.tsx) draws them.

export interface Toast {
  id: number
  text: string
  tone: 'info' | 'error' | 'success'
  leaving?: boolean
}

let toasts: Toast[] = []
let nextId = 1
const listeners = new Set<() => void>()
const emit = () => listeners.forEach(fn => fn())

export function toast(text: string, tone: Toast['tone'] = 'info', ms = 3200) {
  const id = nextId++
  // The same message twice in a row is shown once.
  toasts = [...toasts.filter(t => t.text !== text), { id, text, tone }].slice(-3)
  emit()
  setTimeout(() => {
    toasts = toasts.map(t => (t.id === id ? { ...t, leaving: true } : t))
    emit()
    setTimeout(() => {
      toasts = toasts.filter(t => t.id !== id)
      emit()
    }, 200)
  }, ms)
}

export const toastStore = {
  subscribe(fn: () => void) {
    listeners.add(fn)
    return () => void listeners.delete(fn)
  },
  get: () => toasts,
}
