/* global document */
// The theme picked by hand on this device, applied before the first paint so the page
// never flashes the wrong one. A file rather than an inline script: the site's
// Content-Security-Policy allows only scripts from the site itself.
try {
  const theme = JSON.parse(localStorage.getItem('instapoll.theme'))
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme
} catch {
  // Storage blocked or garbled: the system theme applies, which is fine.
}
