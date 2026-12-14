// A QR code drawn as SVG: square modules (the most readable from across a room) with
// rounded finder patterns. The link is encoded in capitals, which QR codes store more
// compactly (alphanumeric mode): fewer, larger modules for the same printed size, so a
// phone at the back of the room reads it sooner. Domains are case-blind, and the app
// reads /P/K3X9QZ7M as /p/k3x9qz7m (lib/route.ts).

import { useMemo } from 'react'
import { encode } from 'uqr'

const ALPHANUMERIC = /^[0-9A-Z $%*+\-./:]*$/

function qrText(url: string): string {
  const upper = url.toUpperCase()
  return ALPHANUMERIC.test(upper) ? upper : url
}

export function QrCode({ url, label, className = 'qr' }: { url: string; label: string; className?: string }) {
  const { size, path, finders } = useMemo(() => {
    const qr = encode(qrText(url), { ecc: 'M', border: 0 })
    const n = qr.size
    const inFinder = (x: number, y: number) =>
      (x < 7 && y < 7) || (x >= n - 7 && y < 7) || (x < 7 && y >= n - 7)
    let d = ''
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        if (!qr.data[y][x] || inFinder(x, y)) continue
        // Runs of dark modules on a row become one rectangle: a smaller path, and no
        // hairline seams between neighbours when scaled.
        let run = 1
        while (x + run < n && qr.data[y][x + run] && !inFinder(x + run, y)) run++
        d += `M${x} ${y}h${run}v1h-${run}z`
        x += run - 1
      }
    }
    return { size: n, path: d, finders: [[0, 0], [n - 7, 0], [0, n - 7]] }
  }, [url])

  return (
    <svg viewBox={`0 0 ${size} ${size}`} className={className} role="img" aria-label={label} shapeRendering="crispEdges">
      <path d={path} fill="currentColor" />
      {finders.map(([x, y]) => (
        <g key={`${x}-${y}`} shapeRendering="geometricPrecision">
          <path
            fill="currentColor" fillRule="evenodd"
            d={`M${x + 2} ${y}h3a2 2 0 012 2v3a2 2 0 01-2 2h-3a2 2 0 01-2-2v-3a2 2 0 012-2z M${x + 2.2} ${y + 1}h2.6a1.2 1.2 0 011.2 1.2v2.6a1.2 1.2 0 01-1.2 1.2h-2.6a1.2 1.2 0 01-1.2-1.2v-2.6a1.2 1.2 0 011.2-1.2z`}
          />
          <rect x={x + 2} y={y + 2} width={3} height={3} rx={0.9} fill="currentColor" />
        </g>
      ))}
    </svg>
  )
}
