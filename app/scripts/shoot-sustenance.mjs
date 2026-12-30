/* Sustenance scaffold proof (#299), offered through the morning day
   proposal (PLANNER slice 6): the canonical 9:40 morning against the REAL
   seeded week. The boot tick posts the brief, then one proposal for the day
   (dinner + a breather around the seeded lunch) with its chips, and the week
   stays as it is. The tap on "use this day" lands exactly those through the
   executor, with its receipt card and one line. Fails loudly on any miss:
   build identity, the exact proposal exactly once, the week untouched until
   the tap, once-per-day over re-ticks, the receipt and line after the tap,
   and the meal blocks standing on the week view.
   Usage: node scripts/shoot-sustenance.mjs [baseUrl] */

import { chromium } from 'playwright-core'
import { mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { findChromium } from './lib/chromium.mjs'
import { clockUrl } from './lib/shootClock.mjs'
import { PROPOSAL_CHIPS, useTheDay } from './lib/dayProposal.mjs'
import { configure } from './lib/configure.mjs'

const base = process.argv[2] ?? 'http://localhost:5199'
const exe = findChromium()
const outDir = path.resolve('shots')
mkdirSync(outDir, { recursive: true })

const browser = await chromium.launch({ executablePath: exe })
const ctx = await browser.newContext({ viewport: { width: 1280, height: 840 } })
const page = await ctx.newPage()
page.on('console', (m) => {
  if (m.type() === 'error') console.log('CONSOLE ERROR:', m.text())
})
page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message))

const assert = (cond, msg) => {
  if (!cond) {
    console.log('SUSTENANCE FAIL:', msg)
    process.exitCode = 1
    throw new Error(msg)
  }
}

/* fail with pixels, same pattern as shoot.mjs */
let phase = 'boot'
let failing = false
process.on('uncaughtException', (err) => {
  if (failing) return
  failing = true
  console.log(`SHOOT FAIL during ${phase}:`, err)
  setTimeout(() => process.exit(1), 8000)
  page
    .screenshot({ path: `${outDir}/fail-sustenance-${phase}.png` })
    .then(() => console.log('fail shot →', `${outDir}/fail-sustenance-${phase}.png`))
    .catch(() => {})
    .finally(() => process.exit(1))
})

/* 0 · build-identity guard: the served page must carry THIS checkout's bundle,
   or the proof would be shot against someone else's build */
phase = 'identity'
const distHtml = readFileSync(path.resolve('dist/index.html'), 'utf8')
const wantSrc = distHtml.match(/src="([^"]*assets\/index-[^"]+\.js)"/)?.[1]
assert(wantSrc, 'dist/index.html has no hashed index bundle — run pnpm build first')
await page.goto(clockUrl(base, '9:40'))
const servedSrc = await page.evaluate(() =>
  [...document.querySelectorAll('script[src]')].map((s) => s.getAttribute('src')).join(' ')
)
assert(
  servedSrc.includes(wantSrc),
  `served bundle (${servedSrc}) is not this build's (${wantSrc}) — wrong server?`
)
console.log('build identity:', wantSrc)

/* 1 · the 9:40 boot tick posted the proposal: once, exact voice, after the brief */
phase = 'proposal'
await page.waitForSelector('.nx-stage', { timeout: 15000 })
await configure(page, { hasSeenOnboarding: true })
await page.waitForSelector('.ob-scrim', { state: 'detached', timeout: 5000 }).catch(() => {})
const PROPOSAL =
  'Today has room: 6 hours free around your blocks. A shape for today: breather 12:00–12:15 · dinner 19:00–20:00. Pick one and it lands; the day stays as it is until then.'
const LINE =
  'Today is set: breather 12:00–12:15 · dinner 19:00–20:00. "undo that" takes it back in one step.'
const count = (want) =>
  page.$$eval(
    '.log',
    (els, w) => els.filter((e) => (e.textContent ?? '').replace(/\s+/g, ' ').includes(w)).length,
    want
  )
await page.waitForSelector(PROPOSAL_CHIPS, { timeout: 5000 })
assert(
  (await count(PROPOSAL)) === 1,
  `expected the exact proposal once, found ${await count(PROPOSAL)}`
)
const chipLabels = await page.$$eval(`${PROPOSAL_CHIPS} button`, (els) =>
  els.map((e) => (e.textContent ?? '').trim())
)
assert(
  chipLabels.length === 2 &&
    chipLabels[0].includes('use this day') &&
    chipLabels[1].includes('keep the day as it is'),
  `proposal chips: ${JSON.stringify(chipLabels)}`
)
/* nothing changes until the tap: no plan receipt on the log yet */
const receipts = () =>
  page.$$eval('.tool-card', (els) =>
    els.map((e) => e.getAttribute('aria-label') ?? '').filter((l) => /placing blocks/.test(l))
  )
assert((await receipts()).length === 0, `a plan receipt before the tap: ${await receipts()}`)
/* the shared tick, ordered: the brief composes first, over the day as it stands */
const briefText = await page.$$eval(
  '.tui-nudge',
  (els) =>
    els
      .find((e) => e.querySelector('.h')?.textContent?.includes('nudge/morning-brief'))
      ?.textContent?.replace(/\s+/g, ' ') ?? ''
)
console.log('brief:', briefText)
assert(/today: 6 blocks, 9:00–19:00/.test(briefText), `brief shape: ${briefText}`)

/* the proposal at the live edge of the log, its chips under it */
await page.screenshot({ path: `${outDir}/9-sustenance-proposal.png` })

/* 2 · once per day: three more real engine ticks add nothing */
phase = 'once-per-day'
for (let i = 0; i < 3; i++) {
  await page.evaluate(() => window.__mewSetIdle?.(0))
  await page.waitForTimeout(120)
}
assert((await count(PROPOSAL)) === 1, 'once-per-day broken: the proposal multiplied under re-ticks')

/* 2b · the tap: the executor's receipt card (#282/#294), then one line */
phase = 'tap'
await useTheDay(page)
const settled = await page.$$eval('.tool-card', (els) =>
  els.map((e) => e.getAttribute('aria-label') ?? '')
)
assert(
  settled.some((l) => /placing blocks/.test(l) && /done/.test(l)),
  `no settled "placing blocks" receipt among ${JSON.stringify(settled)}`
)
assert(
  (await count(LINE)) === 1,
  `expected the exact set-day line once, found ${await count(LINE)}`
)

/* 3 · the meals stand on the week — Dinner and the Breather as real tiles */
phase = 'week'
await page.click('.seg2 button:has-text("Week")')
await page.waitForTimeout(600)
const tiles = await page.$$eval('.nxb-blk', (els) =>
  els.map((e) => e.getAttribute('aria-label') ?? '')
)
assert(
  tiles.some((l) => /dinner/i.test(l)),
  'no Dinner tile on the week'
)
assert(
  tiles.some((l) => /breather/i.test(l)),
  'no Breather tile on the week'
)
console.log('week tiles:', JSON.stringify(tiles.filter((l) => /dinner|breather|lunch/i.test(l))))

/* 4 · the canonical morning shot: the log at its live edge (the proposal,
   the receipt card and the set-day line) beside the week that holds the
   meals after the tap */
phase = 'shot'
await page.evaluate(() => {
  const scroll = document.querySelector('.session-scroll')
  if (scroll) scroll.scrollTop = scroll.scrollHeight
})
await page.waitForTimeout(400)
await page.screenshot({ path: `${outDir}/9-sustenance-morning.png` })

await browser.close()
console.log(
  'scaffold proof: proposal ×1 · week untouched until the tap · receipt card · line ×1 · dinner+breather on week'
)
console.log('done →', `${outDir}/9-sustenance-morning.png`)
