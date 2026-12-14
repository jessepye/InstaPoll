import { useEffect, useState, type ReactNode } from 'react'
import { Logo } from './Logo'
import { ThemeToggle } from './ThemeToggle'

export function TopBar({ children }: { children?: ReactNode }) {
  const [scrolled, setScrolled] = useState(false)
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  return (
    <header className="topbar" data-scrolled={scrolled}>
      <Logo />
      <div className="topbar-end">
        {children}
        <ThemeToggle />
      </div>
    </header>
  )
}

export function Footer() {
  return (
    <footer className="footer">
      <span>InstaPoll · polls are kept 90 days after their last use</span>
      <a href="https://github.com/jessepye/InstaPoll" rel="noopener">Source on GitHub</a>
    </footer>
  )
}
