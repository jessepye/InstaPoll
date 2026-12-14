import { useEffect, useState } from 'react'
import { themeChoice } from '../lib/storage'
import { applyTheme, systemTheme } from '../lib/theme'
import { Icon } from './Icon'

/** Light or dark: follows the system until chosen here, then remembers the choice. */
export function ThemeToggle() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => themeChoice.get() ?? systemTheme())
  useEffect(() => {
    const q = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => {
      if (!themeChoice.get()) setTheme(systemTheme())
    }
    q.addEventListener('change', onChange)
    return () => q.removeEventListener('change', onChange)
  }, [])
  const flip = () => {
    const next = theme === 'dark' ? 'light' : 'dark'
    // Choosing what the system already shows goes back to following the system.
    const choice = next === systemTheme() ? null : next
    themeChoice.set(choice)
    applyTheme(choice)
    setTheme(next)
  }
  return (
    <button
      type="button" className="icon-btn" onClick={flip}
      aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
      title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
    >
      <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
    </button>
  )
}
