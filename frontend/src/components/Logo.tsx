import { onLinkClick } from '../lib/route'

/** The mark: three result bars on a vermilion tile, the longest one leading. */
export function LogoMark({ className = 'logo-mark' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="9" fill="var(--accent)" />
      <rect className="b1" x="7" y="8.5" width="18" height="4" rx="2" fill="#FFF8F2" />
      <rect className="b2" x="7" y="14" width="12" height="4" rx="2" fill="#FFF8F2" opacity="0.78" />
      <rect className="b3" x="7" y="19.5" width="7.5" height="4" rx="2" fill="#FFF8F2" opacity="0.56" />
    </svg>
  )
}

export function Logo() {
  return (
    <a href="/" className="logo" onClick={onLinkClick} aria-label="InstaPoll home">
      <LogoMark />
      <span>InstaPoll</span>
    </a>
  )
}
