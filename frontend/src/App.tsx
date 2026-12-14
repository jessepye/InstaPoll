import { useEffect } from 'react'
import { navigate, parseRoute, pollPath, usePath } from './lib/route'
import { Landing } from './components/Landing'
import { NotFound, PollPage } from './components/PollPage'
import { PresentView } from './components/PresentView'
import { Toaster } from './components/Toast'

export function App() {
  const path = usePath()
  const route = parseRoute(path)

  // Show the canonical address (lowercase, no dash) for a poll typed any other way.
  const canonical = route.name === 'poll' ? pollPath(route.id, route.present) : null
  useEffect(() => {
    if (canonical && canonical !== path) navigate(canonical, { replace: true })
  }, [canonical, path])

  return (
    <div className="app">
      <a href="#main" className="skip-link">Skip to content</a>
      {route.name === 'home' && <Landing />}
      {route.name === 'poll' && (route.present ? <PresentView key={route.id} id={route.id} /> : <PollPage key={route.id} id={route.id} />)}
      {route.name === 'missing' && <NotFound />}
      <Toaster />
    </div>
  )
}
