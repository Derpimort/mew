/* Desktop OAuth proof: with the shell stubbed (lib/tauri-stub.mjs), drives the
   REAL Settings connect flow end to end, fully offline:
   1. connect → the system browser receives today's implicit-grant URL for the
      loopback port
   2. a simulated loopback redirect carries the token back
   3. the flow calls the Calendar API with that token (answered by page.route —
      nothing leaves the box) and Settings offers the account's calendars
   4. picking one connects it
   Any request to a host other than localhost/googleapis is aborted and fails
   the proof.
   And task 296's copy chip: while a sign-in waits, its card offers "copy the
   sign-in link" (the calendar card, in both themes, and a refused clipboard's
   field; then the ChatGPT plan card; then the calendar cleanup card in chat).
   Owns canon: shots/oauth-1-connecting.png · shots/oauth-2-after-redirect.png
   Usage: node scripts/shoot-oauth.mjs [baseUrl]  (default http://localhost:5199) */

import {
  assertBuild,
  baseUrl,
  boot,
  checks,
  launch,
  shot,
  shotsDir,
  until,
} from './lib/harness.mjs'
import { installTauriStub } from './lib/tauri-stub.mjs'
import { configure } from './lib/configure.mjs'

const base = baseUrl()
await assertBuild(base)
const out = shotsDir()
const { browser, page, pageErrors } = await launch()
const { check, finish } = checks()

const PORT = 17893
const TOKEN = 'proof-token'
const apiCalls = [] // { path, auth }
const strayHosts = new Set()

/* the Calendar API, answered locally: a primary account + one read-only calendar */
await page.route('https://www.googleapis.com/**', async (route) => {
  const req = route.request()
  const url = new URL(req.url())
  apiCalls.push({ path: url.pathname, auth: req.headers()['authorization'] ?? '' })
  const body = url.pathname.endsWith('/users/me/calendarList')
    ? {
        items: [
          { id: 'you@proof.dev', summary: 'you@proof.dev', primary: true, accessRole: 'owner' },
          { id: 'team-offsites@proof.dev', summary: 'Team offsites', accessRole: 'reader' },
        ],
      }
    : { items: [] }
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
})
/* everything else off-box is a leak: abort it and remember the host */
await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1|www\.googleapis\.com)/, async (route) => {
  strayHosts.add(new URL(route.request().url()).host)
  await route.abort()
})

await page.addInitScript(installTauriStub, { oauthPort: PORT })
await boot(page, base)
await configure(page, { googleClientId: 'proof-client-id.apps.googleusercontent.com' })

/* 1 · connect → the system browser gets the implicit-grant URL on the loopback port */
await page.click('.navlink:has-text("settings")')
await page.waitForSelector('.set-card h2')
const connect = page.locator('button', { hasText: '+ connect a calendar' })
await connect.scrollIntoViewIfNeeded()
await connect.click()
const opened = await until(() => page.evaluate(() => window.__tauri.openedUrls[0]), 5000)
console.log('system browser received:', opened?.slice(0, 120) ?? 'NOTHING')
const u = opened ? new URL(opened) : null
check(
  !!u && u.origin + u.pathname === 'https://accounts.google.com/o/oauth2/v2/auth',
  'the auth URL goes to Google’s OAuth endpoint'
)
check(
  u?.searchParams.get('redirect_uri') === `http://localhost:${PORT}`,
  `redirect_uri is the loopback port ${PORT}`
)
check(u?.searchParams.get('response_type') === 'token', 'implicit grant (response_type=token)')
check(
  u?.searchParams.get('client_id') === 'proof-client-id.apps.googleusercontent.com',
  'carries the configured client id'
)
const state = u?.searchParams.get('state') ?? ''
check(state.length >= 32, 'carries a state for the loopback to match (SEC 4)')
await shot(page, `${out}/oauth-1-connecting.png`)

/* 1b · task 296: while that sign-in waits, the card offers its link to copy,
   in both themes; a refused clipboard shows the link in a read-only field */
const chip = page.locator('button.vis-chip', { hasText: 'copy the sign-in link' })
check((await chip.count()) === 1, 'the calendar card offers "copy the sign-in link"')
await configure(page, { themeMode: 'white' })
await shot(page, `${out}/signin-link-calendar-white.png`)
await configure(page, { themeMode: 'carbon' })
await page.evaluate(() =>
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async () => {
        throw new DOMException('refused', 'NotAllowedError')
      },
    },
  })
)
await chip.click()
const field = page.locator('input[aria-label="sign-in link"]')
check(
  !!(await until(async () => (await field.count()) === 1, 3000)),
  'a refused clipboard shows the link in a read-only field'
)
check((await field.inputValue()) === opened, 'the field holds the link the browser was sent')
await shot(page, `${out}/signin-link-calendar-refused.png`)

/* 2 · a hit with another state changes nothing (SEC 4); the loopback re-posts
   the response-bearing URL with the sign-in's own state, and the token flows on */
const picker = page.locator('text=pick calendars:')
await page.evaluate(
  ({ port }) =>
    window.__tauri.emit('oauth://url', `http://localhost:${port}/?error=access_denied&state=x`),
  { port: PORT }
)
await page.waitForTimeout(400)
check((await picker.count()) === 0, 'a hit with another state leaves the sign-in waiting')
await page.evaluate(
  ({ port, token, state }) =>
    window.__tauri.emit(
      'oauth://url',
      `http://localhost:${port}/?access_token=${token}&expires_in=3599&state=${state}`
    ),
  { port: PORT, token: TOKEN, state }
)
check(
  !!(await until(async () => (await picker.count()) > 0, 8000)),
  'Settings offers the account’s calendars'
)
const listCall = apiCalls.find((c) => c.path.endsWith('/users/me/calendarList'))
check(listCall?.auth === `Bearer ${TOKEN}`, 'the Calendar API was called with the redirected token')
check(
  (await page.locator('button', { hasText: '+ Team offsites (ro)' }).count()) === 1,
  'a read-only calendar is marked (ro)'
)
await picker.scrollIntoViewIfNeeded()
await shot(page, `${out}/oauth-2-after-redirect.png`)

/* 3 · picking one connects it */
await page.locator('button', { hasText: '+ Team offsites' }).click()
check(
  !!(await until(
    async () => (await page.locator('text=Google · Team offsites').count()) > 0,
    5000
  )),
  'picking a calendar connects it (Google · Team offsites)'
)

/* 4 · task 296: the ChatGPT plan card offers its own sign-in's link the same way. The
   card shows with the ChatGPT plan chosen: OpenAI, reached through a plan. */
await configure(page, { modelLocation: 'remote', remoteProvider: 'openai', modelAccess: 'plan' })
const plan = page.locator('button', { hasText: 'Continue with ChatGPT' })
await plan.scrollIntoViewIfNeeded()
await plan.click()
const planLink = await until(() => page.evaluate(() => window.__tauri.openedUrls[1]), 5000)
check(planLink?.startsWith('https://auth.openai.com/') === true, 'the plan sign-in opened')
check(
  !!(await until(async () => (await chip.count()) === 1, 3000)),
  'the plan card offers "copy the sign-in link"'
)
await chip.scrollIntoViewIfNeeded()
await shot(page, `${out}/signin-link-plan.png`)
await configure(page, { themeMode: 'white' })
await shot(page, `${out}/signin-link-plan-white.png`)
await configure(page, { themeMode: 'carbon' })

/* 5 · task 296 (review round 2): the calendar cleanup card in chat offers its own
   sign-in's link. MEW keeps the Google token in memory only, so a fresh load is
   signed out. First, on a same-origin page with no MEW running, one kept record
   of an event MEW sent to "Team offsites" goes in; after the load, disconnecting
   that calendar while signed out makes MEW post its "sign in and remove" card. */
const OFFSITES = 'team-offsites@proof.dev'
await page.route('**/__blank', (route) =>
  route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><title>blank</title>',
  })
)
await page.goto(new URL('/__blank', base).toString())
await page.evaluate(
  (calId) =>
    new Promise((resolve, reject) => {
      const req = indexedDB.open('mew')
      req.onerror = () => reject(req.error)
      req.onsuccess = () => {
        const db = req.result
        const tx = db.transaction('sync', 'readwrite')
        tx.objectStore('sync').put({
          id: 'block:proof-sent',
          blockId: 'proof-sent',
          calId,
          eventId: 'proof-event',
          hash: 'Offsite prep|2027-01-01|600|660',
        })
        tx.oncomplete = () => {
          db.close()
          resolve()
        }
        tx.onerror = () => {
          db.close()
          reject(tx.error)
        }
      }
    }),
  OFFSITES
)
await boot(page, base)
await page.click('.navlink:has-text("settings")')
await page.waitForSelector('.set-card h2')
const calendarsCard = page.locator('.set-card', { hasText: 'Calendars & what they see' })
await calendarsCard.locator('button.navlink', { hasText: /^edit$/ }).click()
await calendarsCard.locator('button.vis-chip', { hasText: /^disconnect$/ }).click()
await page.click('text=← back to your week')
const cleanup = page.locator('[data-msg]', { hasText: 'sign in and remove' }).last()
check(
  !!(await until(async () => (await cleanup.count()) === 1, 8000)),
  'disconnecting while signed out posts the "sign in and remove" card'
)
await cleanup.locator('button', { hasText: 'sign in and remove' }).click()
const cardLink = await until(() => page.evaluate(() => window.__tauri.openedUrls[0]), 5000)
check(
  cardLink?.startsWith('https://accounts.google.com/') === true,
  'the card’s tap opened Google’s sign-in'
)
const cardChip = cleanup.locator('button.vis-chip', { hasText: 'copy the sign-in link' })
check(
  !!(await until(async () => (await cardChip.count()) === 1, 3000)),
  'the cleanup card offers "copy the sign-in link"'
)
await cleanup.scrollIntoViewIfNeeded()
await shot(page, `${out}/signin-link-cleanup-card.png`)

check(
  strayHosts.size === 0,
  `nothing left the box${strayHosts.size ? `: ${[...strayHosts].join(', ')}` : ''}`
)
await finish(browser, pageErrors, `✓ oauth loopback proof → ${out}`)
