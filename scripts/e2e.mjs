// npm run e2e: the whole app in a real browser. Starts the realtime service (in memory)
// and the frontend, then plays a poll from start to finish with several browsers at
// once: make a ranked poll, vote from three others, watch the count arrive live, present
// it, close it, and check every screen agrees. Exits non-zero on the first failure.
//
//   SCREENSHOTS=dir npm run e2e   also saves screenshots of each step at phone, tablet,
//                                 laptop and desktop sizes, light and dark
//   CHROMIUM=/path/to/chrome      use that browser instead of Playwright's own
//                                 (npx playwright install chromium installs it)
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const WS_PORT = 3101
const WEB_PORT = 5199
const DIST = '../node_modules/.e2e-dist'
const BASE = `http://localhost:${WEB_PORT}`
const SHOTS = process.env.SCREENSHOTS
const SIZES = [
  ['phone-se', 320, 568, { isMobile: true, hasTouch: true }],
  ['phone', 390, 664, { isMobile: true, hasTouch: true }],
  ['tablet', 834, 1194, { hasTouch: true }],
  ['tablet-wide', 1194, 834, { hasTouch: true }],
  ['laptop', 1366, 657, {}],
  ['desktop', 1280, 800, {}],
]

const children = []
function start(name, cmd, args, { env = {}, cwd = '.', ready }) {
  return new Promise((resolve, reject) => {
    // Its own process group, so stopping it stops what npx started too.
    const child = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
    children.push(child)
    let out = ''
    const onData = chunk => {
      out += chunk
      if (ready.test(out)) resolve(child)
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('exit', code => reject(new Error(`${name} exited (${code}):\n${out}`)))
    child.unref()
    setTimeout(() => reject(new Error(`${name} didn't start:\n${out}`)), 60_000)
  })
}

function stopAll() {
  for (const c of children) {
    try {
      process.kill(-c.pid, 'SIGTERM')
    } catch {
      // already gone
    }
  }
}
process.on('exit', stopAll)
process.on('SIGINT', () => process.exit(130))

const step = name => console.log(`· ${name}`)

async function run() {
  process.chdir(new URL('..', import.meta.url).pathname)
  // The frontend as it ships: built, then served as static files (vite preview).
  step('build the frontend')
  const build = spawnSync('npx', ['vite', 'build', '--outDir', DIST, '--emptyOutDir', '--logLevel', 'warn'], {
    cwd: 'frontend', env: { ...process.env, VITE_WS_URL: `ws://localhost:${WS_PORT}` }, stdio: 'inherit',
  })
  if (build.status !== 0) throw new Error('the frontend build failed')
  await Promise.all([
    start('service', 'npx', ['tsx', 'src/local/server.ts'], { cwd: 'backend', env: { PORT: String(WS_PORT) }, ready: /realtime service/ }),
    start('web', 'npx', ['vite', 'preview', '--outDir', DIST, '--port', String(WEB_PORT), '--strictPort'], {
      cwd: 'frontend', ready: /Local:/,
    }),
  ])

  const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {})
  const problems = []
  const open = async (opts = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...opts })
    const page = await ctx.newPage()
    page.on('pageerror', e => problems.push(`page error: ${e.message}`))
    page.on('console', m => {
      if (m.type() === 'error') problems.push(`console error: ${m.text()}`)
    })
    return page
  }
  
  step('make a ranked poll')
  const host = await open()
  await host.goto(BASE)
  await host.getByLabel('Your question').fill('Where should the offsite be?')
  await host.getByLabel('Your question').press('Enter')
  await host.keyboard.type('Lisbon')
  await host.keyboard.press('Enter')
  await host.keyboard.type('Kyoto')
  await host.keyboard.press('Enter')
  await host.keyboard.type('Mexico City')
  await host.getByRole('radio', { name: 'Rank' }).click()
  await host.getByRole('button', { name: 'Create poll' }).click()
  await host.waitForURL(/\/p\/[a-z2-9]{8}$/)
  const url = host.url()
  await host.getByRole('region', { name: 'Manage your poll' }).waitFor()
  await host.getByText('Live', { exact: false }).first().waitFor()

  step('three people vote')
  const ballots = [['Lisbon', 'Kyoto'], ['Kyoto'], ['Mexico City', 'Kyoto']]
  const voters = []
  for (const ballot of ballots) {
    const v = await open()
    await v.goto(url)
    for (const choice of ballot) await v.getByRole('button', { name: new RegExp(`^Rank ${choice}`) }).click()
    await v.getByRole('button', { name: 'Vote' }).click()
    await v.getByText('Your vote is in').waitFor()
    voters.push(v)
  }

  step('the count arrives live everywhere')
  for (const page of [host, ...voters]) {
    await page.locator('.results-count').filter({ hasText: '3 votes' }).waitFor({ timeout: 10_000 })
  }
  await host.locator('.pill').filter({ hasText: '4 here' }).waitFor({ timeout: 10_000 })

  step('change a vote')
  await voters[0].getByRole('button', { name: 'Change vote' }).click()
  await voters[0].getByRole('button', { name: 'Remove Lisbon from your ranking' }).click()
  await voters[0].getByRole('button', { name: 'Update vote' }).click()
  await voters[0].getByText('Your vote is in').waitFor()

  step('present it')
  const screen = await open({ viewport: { width: 1440, height: 900 } })
  await screen.goto(`${url}/present`)
  await screen.getByRole('img', { name: /QR code/ }).waitFor()
  await screen.locator('.present-stat b').first().filter({ hasText: '3' }).waitFor()

  step('close voting; everyone sees the winner')
  await host.getByRole('button', { name: 'Close voting' }).click()
  for (const page of [host, ...voters, screen]) {
    await page.getByText('Winner:').waitFor({ timeout: 10_000 })
    assert.equal(await page.locator('.results-lead em').first().textContent(), 'Kyoto')
  }
  assert.equal(await voters[1].getByRole('button', { name: 'Change vote' }).count(), 0)

  step('a poll that does not exist')
  const lost = await open()
  await lost.goto(`${BASE}/p/zzzzzzzz`)
  await lost.getByRole('heading', { name: 'This poll doesn\'t exist' }).waitFor()

  if (SHOTS) {
    step(`screenshots in ${SHOTS}`)
    mkdirSync(SHOTS, { recursive: true })
    for (const scheme of ['light', 'dark']) {
      for (const [name, width, height, extra] of SIZES) {
        const page = await open({ viewport: { width, height }, colorScheme: scheme, deviceScaleFactor: 2, ...extra })
        for (const [what, path] of [['home', BASE], ['poll', url], ['present', `${url}/present`]]) {
          await page.goto(path)
          await page.waitForTimeout(900)
          await page.screenshot({ path: `${SHOTS}/${what}-${name}-${scheme}.png`, fullPage: what !== 'present' })
        }
        await page.context().close()
      }
    }
  }

  step('delete it')
  await host.goto(url)
  await host.getByRole('button', { name: 'Delete' }).click()
  await host.getByRole('button', { name: 'Delete poll' }).click()
  await host.waitForURL(BASE + '/')
  await voters[2].getByRole('heading', { name: 'This poll was deleted' }).waitFor({ timeout: 10_000 })

  await browser.close()
  // A refused WebSocket shows up as a console error; the only one expected is the lost poll's.
  const unexpected = problems.filter(p => !/zzzzzzzz/.test(p))
  assert.deepEqual(unexpected, [], 'no errors in the browsers')
  console.log('✓ end to end: all good')
}

run().then(() => {
  stopAll()
  process.exit(0)
}, err => {
  console.error(err)
  stopAll()
  process.exit(1)
})
