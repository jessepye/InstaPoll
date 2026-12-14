// Light or dark. The page follows the system until a theme is picked by hand; the pick
// is saved (lib/storage.ts) and applied before first paint by index.html.

import { themeChoice } from './storage'

const COLORS = { light: '#F5F2EB', dark: '#131217' }

export const systemTheme = (): 'light' | 'dark' =>
  window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'

export function applyTheme(theme: 'light' | 'dark' | null) {
  const root = document.documentElement
  if (theme) root.dataset.theme = theme
  else delete root.dataset.theme
  // The browser's own toolbar follows the page, not only the system.
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach(meta => {
    const media = meta.dataset.media ?? meta.media
    meta.dataset.media = media
    if (theme) {
      meta.removeAttribute('media')
      meta.content = COLORS[theme]
    } else {
      meta.media = media
      meta.content = media.includes('dark') ? COLORS.dark : COLORS.light
    }
  })
}

export const applySavedTheme = () => applyTheme(themeChoice.get())
