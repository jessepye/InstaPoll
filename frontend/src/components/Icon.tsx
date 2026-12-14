// The app's icons: 24×24, 2px strokes, round joins. Inline, so they take the text color.

const PATHS = {
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  plus: <path d="M12 5v14M5 12h14" />,
  copy: <><rect x="8.5" y="8.5" width="11" height="11" rx="2.5" /><path d="M15.5 8.5V6a1.5 1.5 0 00-1.5-1.5H6A1.5 1.5 0 004.5 6v8A1.5 1.5 0 006 15.5h2.5" /></>,
  link: <><path d="M10 14a4.5 4.5 0 006.4 0l3-3a4.5 4.5 0 00-6.4-6.4l-1 1" /><path d="M14 10a4.5 4.5 0 00-6.4 0l-3 3a4.5 4.5 0 006.4 6.4l1-1" /></>,
  share: <><path d="M12 4v11" /><path d="M8 7.5L12 3.5l4 4" /><path d="M8 11H6.5A1.5 1.5 0 005 12.5v6A1.5 1.5 0 006.5 20h11a1.5 1.5 0 001.5-1.5v-6a1.5 1.5 0 00-1.5-1.5H16" /></>,
  qr: <><rect x="4" y="4" width="6" height="6" rx="1" /><rect x="14" y="4" width="6" height="6" rx="1" /><rect x="4" y="14" width="6" height="6" rx="1" /><path d="M14 14h2v2h-2zM18 18h2v2h-2zM14 18h.01M18 14h2" /></>,
  present: <><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M12 16v4M8 20h8" /></>,
  lock: <><rect x="5" y="10.5" width="14" height="9.5" rx="2" /><path d="M8.5 10.5V7.5a3.5 3.5 0 017 0v3" /></>,
  unlock: <><rect x="5" y="10.5" width="14" height="9.5" rx="2" /><path d="M8.5 10.5V7.5a3.5 3.5 0 016.8-1.2" /></>,
  trash: <><path d="M4.5 7h15M10 11v5.5M14 11v5.5" /><path d="M6.5 7l.8 11.2A2 2 0 009.3 20h5.4a2 2 0 002-1.8L17.5 7M9.5 7V5a1 1 0 011-1h3a1 1 0 011 1v2" /></>,
  duplicate: <><rect x="8.5" y="8.5" width="11" height="11" rx="2.5" /><path d="M14 11.5v5M11.5 14h5" /><path d="M15.5 8.5V6a1.5 1.5 0 00-1.5-1.5H6A1.5 1.5 0 004.5 6v8A1.5 1.5 0 006 15.5h2.5" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4" /></>,
  moon: <path d="M20 14.5A8 8 0 119.5 4a6.5 6.5 0 0010.5 10.5z" />,
  up: <path d="M7 14l5-5 5 5" />,
  down: <path d="M7 10l5 5 5-5" />,
  chevron: <path d="M7 10l5 5 5-5" />,
  back: <path d="M15 6l-6 6 6 6" />,
  grip: <><circle cx="9" cy="6.5" r="1.2" fill="currentColor" stroke="none" /><circle cx="15" cy="6.5" r="1.2" fill="currentColor" stroke="none" /><circle cx="9" cy="12" r="1.2" fill="currentColor" stroke="none" /><circle cx="15" cy="12" r="1.2" fill="currentColor" stroke="none" /><circle cx="9" cy="17.5" r="1.2" fill="currentColor" stroke="none" /><circle cx="15" cy="17.5" r="1.2" fill="currentColor" stroke="none" /></>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  users: <><circle cx="9" cy="8.5" r="3.5" /><path d="M2.5 19.5a6.5 6.5 0 0113 0" /><path d="M16 5.2a3.5 3.5 0 010 6.6M18.5 14a6.5 6.5 0 013 5.5" /></>,
  ballot: <><rect x="4.5" y="3.5" width="15" height="17" rx="2.5" /><path d="M8.5 9l1.8 1.8L14 7.2M8.5 15h7" /></>,
  chart: <><path d="M4 20h16" /><rect x="5.5" y="11" width="3" height="6" rx="1" /><rect x="10.5" y="6" width="3" height="11" rx="1" /><rect x="15.5" y="13" width="3" height="4" rx="1" /></>,
  play: <path d="M8 5.5v13l10.5-6.5z" />,
  pause: <path d="M8.5 5.5v13M15.5 5.5v13" />,
  eye: <><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3" /></>,
  eyeOff: <><path d="M3 3l18 18" /><path d="M10.6 5.6A9.9 9.9 0 0112 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 01-2.6 3.4M6.5 6.9C4 8.6 2.5 12 2.5 12S6 18.5 12 18.5a9.6 9.6 0 004.3-1" /><path d="M9.9 9.9a3 3 0 004.2 4.2" /></>,
  expand: <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />,
  shrink: <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />,
  alert: <><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5.5M12 16.5h.01" /></>,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5.5M12 7.5h.01" /></>,
  wifiOff: <><path d="M3 3l18 18" /><path d="M8.5 16.5a5 5 0 017 0M5 12.9a10 10 0 015.2-2.7M19 12.9a10 10 0 00-2.2-1.5M2 9a15 15 0 014.2-2.6M22 9a15 15 0 00-11-3.9" /><path d="M12 20h.01" /></>,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.3-4.3" /></>,
  sparkle: <path d="M12 3.5l1.9 5.1a2 2 0 001.2 1.2l5.1 1.9-5.1 1.9a2 2 0 00-1.2 1.2L12 20.5l-1.9-5.1a2 2 0 00-1.2-1.2L3.8 12.3l5.1-1.9a2 2 0 001.2-1.2z" />,
  zap: <path d="M13.5 3L5 13.5h6L10.5 21 19 10.5h-6z" />,
  trophy: <><path d="M8 4h8v5a4 4 0 01-8 0z" /><path d="M8 6H5a3 3 0 003 4M16 6h3a3 3 0 01-3 4M12 13v3.5M8.5 20h7M10 16.5h4" /></>,
  arrowRight: <path d="M5 12h14M13 6l6 6-6 6" />,
  external: <><path d="M14 4.5h5.5V10M19.5 4.5L11 13" /><path d="M17 13.5v4a2 2 0 01-2 2H6.5a2 2 0 01-2-2V9a2 2 0 012-2h4" /></>,
  // poll kinds
  single: <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="3.5" fill="currentColor" stroke="none" /></>,
  multi: <><rect x="3.5" y="3.5" width="17" height="17" rx="4.5" /><path d="M8 12.2l2.8 2.8L16.2 9.4" /></>,
  ranked: <><path d="M10 6.5h10M10 12h10M10 17.5h10" /><path d="M4.5 5.5l1.5-1v4" /><path d="M4 11.2a1.4 1.4 0 012.6.6c0 1-2.6 1.7-2.6 2.9h2.7" /></>,
} as const

export type IconName = keyof typeof PATHS

export function Icon({ name, className, title }: { name: IconName; className?: string; title?: string }) {
  return (
    <svg
      viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round"
      strokeLinejoin="round" className={className} aria-hidden={title ? undefined : true}
      role={title ? 'img' : undefined} aria-label={title} focusable="false"
    >
      {PATHS[name]}
    </svg>
  )
}
