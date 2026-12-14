// Draws the toasts (lib/toast.ts). Screen readers hear them through the polite live
// region, which is there from the start (the Toaster mounts with the app), so the first
// toast is announced too.

import { useSyncExternalStore } from 'react'
import { toastStore, type Toast } from '../lib/toast'
import { Icon, type IconName } from './Icon'

const ICONS: Record<Toast['tone'], IconName> = { info: 'info', error: 'alert', success: 'check' }

export function Toaster() {
  const list = useSyncExternalStore(toastStore.subscribe, toastStore.get)
  return (
    <div className="toasts" role="status" aria-live="polite">
      {list.map(t => (
        <div key={t.id} className="toast" data-tone={t.tone} data-leaving={t.leaving || undefined}>
          <Icon name={ICONS[t.tone]} />
          {t.text}
        </div>
      ))}
    </div>
  )
}
