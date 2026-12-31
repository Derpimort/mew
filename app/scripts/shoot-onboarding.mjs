/* e2e + screenshots for first-run onboarding (#160 tour + #306 guided steps) —
   drives the BUILT app the way a new user meets it: fresh IndexedDB → the tour
   opens over the dial → step through Focus → Week → Talk → Start → the three
   guided steps (Keys, Calendar, Plan today) → send the canned braindump → pick
   a scenario → a planned day with tool-card receipts → reload → onboarding is
   gone for good. Captures a shot per panel. Uses the same playwright-core
   harness as the other shoot scripts (no extra test runner).
   Usage: node scripts/shoot-onboarding.mjs [baseUrl] */

import { chromium } from 'playwright-core'
import { findChromium } from './lib/chromium.mjs'
import { clockUrl, SHOOT_DATE } from './lib/shootClock.mjs'
import { configure } from './lib/configure.mjs'
import { shot } from './lib/harness.mjs'
import { mkdirSync } from 'node:fs'
import path from 'node:path'

const base = process.argv[2] ?? 'http://localhost:5199'
const outDir = path.resolve('shots/onboarding')
mkdirSync(outDir, { recursive: true })

/* this file's inline resolver moved to lib/chromium.mjs (shared seam) —
   the shoot scripts must all pick the same browser */
const browser = await chromium.launch({ executablePath: findChromium() })
const page = await (await browser.newContext({ viewport: { width: 1280, height: 840 } })).newPage()
page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message))

const fail = (msg) => {
  console.log(`✗ ${msg}`)
  process.exitCode = 1
}

/* fresh context = empty IndexedDB = first run. Start clean to be certain, then
   reload into the genuine first-run state. */
await page.goto(clockUrl(base, '9:40'))
await page.waitForSelector('.nx-stage', { timeout: 15000 })
await page.evaluate(() => window.__mewReset?.())
await page.waitForSelector('.nx-stage', { timeout: 15000 })

/* the tour opens, on step one (Focus) */
await page.waitForSelector('.ob-scrim[role="dialog"]', { timeout: 8000 })
const stepOne = await page.textContent('.ob-card')
if (!/Focus dial/.test(stepOne ?? '')) fail('step 1 is not the Focus dial')
if (!/1 \/ 3/.test(stepOne ?? '')) fail('step counter not at 1 / 3')
await page.screenshot({ path: `${outDir}/1-focus.png` })

/* Next → step two (Week) */
await page.click('.ob-nav .btn-primary')
await page.waitForTimeout(400)
if (!/Week grid/.test((await page.textContent('.ob-card')) ?? ''))
  fail('step 2 is not the Week grid')
await page.screenshot({ path: `${outDir}/2-week.png` })

/* Next → step three (Talk) — the primary now reads "Start" */
await page.click('.ob-nav .btn-primary')
await page.waitForTimeout(400)
const stepThree = await page.textContent('.ob-card')
if (!/Talk to schedule/.test(stepThree ?? '')) fail('step 3 is not Talk to schedule')
if (!/3 \/ 3/.test(stepThree ?? '')) fail('step counter not at 3 / 3')
await page.screenshot({ path: `${outDir}/3-talk.png` })

/* Start → the guided steps begin (#306) — the tour no longer closes here */
await page.click('.ob-nav .btn-primary')

const cardText = () => page.textContent('.ob-card')
const onStep = (n) =>
  page.waitForFunction(
    (re) => new RegExp(re).test(document.querySelector('.ob-card')?.textContent ?? ''),
    `Step ${n} of 3`,
    { timeout: 8000 }
  )

/* Step 1 · Keys — the #161 probe field is reused; "later" keeps the keyless floor */
await onStep(1)
if (!(await page.$('input[aria-label="Anthropic API key"]')))
  fail('keys step is missing the reused probe field')
if (!/later — stay keyless/.test((await cardText()) ?? '')) fail('keys step has no keyless "later"')
await page.screenshot({ path: `${outDir}/4-keys.png` })
await page.click('.ob-later')

/* Step 2 · Calendar — the three loopback redirect URIs (copyable) + client-id field */
await onStep(2)
const uris = await page.$$eval('.ob-uri code', (els) => els.map((e) => e.textContent ?? ''))
for (const port of [17893, 17894, 17895]) {
  if (!uris.some((u) => u.includes(`localhost:${port}`)))
    fail(`calendar step missing redirect URI for port ${port}`)
}
if (!(await page.$('input[aria-label="Google OAuth client ID"]')))
  fail('calendar step missing the client-id field')
await page.screenshot({ path: `${outDir}/5-calendar.png` })
await page.click('.ob-later')

/* Step 3 · Plan today — the canned braindump is prefilled + editable */
await onStep(3)
const dump = await page.$eval('textarea[aria-label="your first braindump"]', (el) => el.value)
if (!/block .*launch plan/i.test(dump)) fail('plan step braindump is not prefilled')
await page.screenshot({ path: `${outDir}/6-plan.png` })

/* plan my day → the modal closes for good and the keyless picker appears */
await page.click('.ob-foot .btn-primary')
await page.waitForSelector('.ob-scrim', { state: 'detached', timeout: 5000 })
await page.waitForSelector('.scn-card', { timeout: 15000 })
if ((await page.$$eval('.scn-card', (els) => els.length)) < 2)
  fail('the keyless braindump did not offer the scenario picker')
await page.screenshot({ path: `${outDir}/7-picker.png` })

/* pick the first scenario → the first placed day, with tool-card receipts (#294) */
await page.click('.scn-card button')
await page.waitForSelector('.tool-card', { timeout: 10000 })
await page.screenshot({ path: `${outDir}/8-planned.png` })
if (!(await page.isVisible('.nx-stage'))) fail('the stage is not visible after onboarding')

/* reload — onboarding must NOT return (persisted flag) */
await page.reload()
await page.waitForSelector('.nx-stage', { timeout: 15000 })
await page.waitForTimeout(800)
if (await page.$('.ob-scrim')) fail('onboarding reappeared after reload')
else console.log('✓ onboarding gone after reload')

/* and Skip all on a fresh run jumps straight to the week (skips ALL of it) */
await page.evaluate(() => window.__mewReset?.())
await page.waitForSelector('.ob-scrim[role="dialog"]', { timeout: 8000 })
await page.click('.ob-skip')
await page.waitForSelector('.ob-scrim', { state: 'detached', timeout: 5000 })
/* persistSettings is fire-and-forget (putSettings().catch()) — give the
   IndexedDB write a beat to commit before reloading, or a too-fast reload
   races the flush and the flag reads unset. A real user never reloads this
   fast; the settle just makes the harness deterministic. */
await page.waitForTimeout(400)
await page.reload()
await page.waitForSelector('.nx-stage', { timeout: 15000 })
await page.waitForTimeout(600)
if (await page.$('.ob-scrim')) fail('Skip all did not stick across reload')
else console.log('✓ Skip all sticks across reload')

/* an older profile's unmarked series: the first start's fill line and its chip */
const keyIn = (weeks) => {
  const [year, month, day] = SHOOT_DATE.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + weeks * 7)).toISOString().slice(0, 10)
}
const dayWords = (key) => {
  const date = new Date(`${key}T12:00:00Z`)
  const weekday = date.toLocaleString('en-US', { weekday: 'long', timeZone: 'UTC' })
  const month = date.toLocaleString('en-US', { month: 'long', timeZone: 'UTC' })
  return `${weekday} ${date.getUTCDate()} ${month} ${date.getUTCFullYear()}`
}
const MADE = Array.from({ length: 53 }, (_, n) => keyIn(n - 10))
const SERIES = 'gym-older'
const FILL_LINE = `A series from before this update now runs through ${dayWords(keyIn(52))}, with ten more blocks.`
const END = 'end it where it was'
await page.route('**/__blank', (route) =>
  route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>blank</title>' })
)
await page.goto(new URL('/__blank', base).toString())
const profileWritten = await page.evaluate(
  ({ today, days, series, byday }) =>
    new Promise((resolve, reject) => {
      const base = {
        protected: false,
        status: 'open',
        calendarRefs: [],
        estimateSource: 'user',
      }
      const desk = {
        ...base,
        id: 'desk',
        title: 'Desk tidy',
        tag: 'work',
        dayKey: today,
        startMin: 16 * 60,
        endMin: 16 * 60 + 30,
      }
      const gym = days.map((dayKey, n) => ({
        ...base,
        id: `${series}-made-${n}`,
        title: 'Gym',
        tag: 'private',
        dayKey,
        startMin: 18 * 60,
        endMin: 19 * 60,
        recurringBlockId: series,
        rrule: { freq: 'WEEKLY', interval: 1, byday: [byday] },
      }))
      const req = indexedDB.open('mew')
      req.onerror = () => reject(req.error)
      req.onsuccess = () => {
        const db = req.result
        const tx = db.transaction(['blocks', 'kv'], 'readwrite')
        const blocks = tx.objectStore('blocks')
        blocks.clear()
        for (const b of [desk, ...gym]) blocks.put(b)
        const kv = tx.objectStore('kv')
        let seen = false
        const get = kv.get('settings')
        get.onsuccess = () => {
          const value = { ...(get.result?.value ?? {}) }
          seen = value.hasSeenOnboarding === true
          delete value.seriesFill
          value.sustenance = 'off'
          kv.put({ key: 'settings', value })
        }
        tx.oncomplete = () => {
          db.close()
          resolve(seen)
        }
        tx.onerror = () => {
          db.close()
          reject(tx.error)
        }
      }
    }),
  {
    today: SHOOT_DATE,
    days: MADE,
    series: SERIES,
    byday: ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'][
      new Date(`${SHOOT_DATE}T12:00:00Z`).getUTCDay()
    ],
  }
)
if (!profileWritten) fail('the older profile could not be written without losing the seen tour')
await page.goto(clockUrl(base, '9:40'))
await page.waitForSelector('.nx-stage', { timeout: 15000 })
await page.waitForSelector('.ob-scrim', { state: 'detached', timeout: 5000 }).catch(() => {})
const fillRow = page
  .locator('.session-scroll [data-msg]', {
    has: page.locator('p', { hasText: FILL_LINE }),
  })
  .last()
await fillRow.waitFor({ timeout: 20000 })
const fillWords = (await fillRow.locator('p').first().textContent())?.trim()
if (fillWords !== FILL_LINE) fail(`the fill line reads "${fillWords}", expected "${FILL_LINE}"`)
const fillChip = fillRow.getByRole('button', { name: `choose ${END}`, exact: true })
if ((await fillRow.locator('.chip-choices button').count()) !== 1)
  fail('the fill line does not have exactly one chip')
if (!(await fillChip.isEnabled())) fail('the fill line’s chip is not live')
await fillRow.scrollIntoViewIfNeeded()
for (const theme of ['carbon', 'white']) {
  await configure(page, { themeMode: theme })
  if (theme === 'white' && !(await page.$('.sys--light')))
    fail('the white fill shot is not in white')
  await shot(page, `${outDir}/9-series-fill-${theme}.png`)
}
console.log('✓ an unmarked older series: fill line and chip read on the page, shot in both themes')

await browser.close()

if (process.exitCode) console.log('\n✗ onboarding e2e: failures above')
else
  console.log(`\n✓ onboarding e2e: tour + 3 guided steps + pick + persistence verified → ${outDir}`)
