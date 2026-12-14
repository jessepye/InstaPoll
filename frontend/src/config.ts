// Where the realtime service is. The deploy sets VITE_WS_URL from the stack
// (infra/deploy.sh: wss://ws.instapoll.online). Locally it is the dev server on port
// 3001 (npm run dev at the repo root starts it with the frontend).

export const WS_URL: string =
  import.meta.env.VITE_WS_URL || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.hostname}:3001`

/** The address people are sent to, shown in share links and the presenter view. */
export const SITE_URL: string = location.origin
