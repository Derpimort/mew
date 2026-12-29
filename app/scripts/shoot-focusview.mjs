import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { findChromium } from './lib/chromium.mjs'
import { clockUrl } from './lib/shootClock.mjs'

const base = process.argv[2] ?? 'http://localhost:5199'
const outDir = path.resolve('shots/latest')
mkdirSync(outDir, { recursive: true })
const assert = (condition, message) => {
  if (!condition) throw new Error(`Focus view proof: ${message}`)
}

const browser = await chromium.launch({ executablePath: findChromium(), args: ['--disable-gpu'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('pageerror', (error) => console.log('PAGE ERROR:', error.message))
await page.goto(clockUrl(base, '9:40'))
await page.waitForSelector('.nx-stage')
await page.evaluate(() => window.__mewConfigure?.({ hasSeenOnboarding: true }))
await page.waitForSelector('.ob-scrim', { state: 'detached', timeout: 5000 }).catch(() => {})
await page.waitForSelector('.focus-now-title')
await page.waitForTimeout(1400)

assert((await page.locator('.focus-now-title').textContent())?.includes('Q3 deck'), 'panel name')
assert((await page.locator('.focus-now-range').textContent())?.includes('9:00'), 'panel range')
assert((await page.locator('.focus-now-left').textContent())?.includes('left'), 'panel time left')
assert(await page.locator('.focus-row.current').isVisible(), 'NOW row rendered')
assert((await page.locator('.focus-row.current').textContent())?.includes('NOW'), 'NOW pill')

const arcs = page.locator('.nx-stage path[role="button"]')
const arcCount = await arcs.count()
assert(arcCount === 8, `expected the original 8 arc buttons, found ${arcCount}`)
for (let index = 0; index < arcCount; index++) {
  console.log('arc click:', index + 1, await arcs.nth(index).getAttribute('aria-label'))
  const point = await arcs.nth(index).evaluate((arc) => {
    const midpoint = arc.getPointAtLength(arc.getTotalLength() / 2)
    const screen = new DOMPoint(midpoint.x, midpoint.y).matrixTransform(arc.getScreenCTM())
    return { x: screen.x, y: screen.y }
  })
  await page.mouse.click(point.x, point.y)
  await page.waitForSelector('.nx-card.center', { state: 'visible', timeout: 3000 })
  await page.locator('.nx-card.center .cx').click()
  await page.waitForSelector('.nx-card.center', { state: 'detached' })
}

const keyboard = await page.locator('.focus-row').evaluateAll((rows) =>
  rows.map((row) => ({
    tabIndex: row.tabIndex,
    label: row.getAttribute('aria-label') ?? '',
  }))
)
assert(keyboard.length === arcCount, 'every dial block also has a day row')
assert(
  keyboard.every((row) => row.tabIndex === 0 && /\d{1,2}:\d{2}/.test(row.label)),
  'every row is focusable and announces its time'
)
await page.locator('.focus-row').first().focus()
assert(
  await page
    .locator('.focus-row')
    .first()
    .evaluate((row) => row === document.activeElement),
  'row focus'
)

const nowInView = await page.locator('.focus-row.current').evaluate((row) => {
  const list = row.closest('.focus-day-list').getBoundingClientRect()
  const rect = row.getBoundingClientRect()
  return rect.top >= list.top - 1 && rect.bottom <= list.bottom + 1
})
assert(nowInView, 'NOW row is visible inside the faded list window')
await page.screenshot({ path: path.join(outDir, 'focusview-1440.png') })

await page.setViewportSize({ width: 960, height: 1080 })
await page.waitForSelector('.focus-view[data-mode="list"]')
assert((await page.locator('.nx-stage').count()) === 0, 'half-screen list mode hides the dial')
assert(await page.locator('.focus-now-title').isVisible(), 'half-screen panel remains')
assert((await page.locator('.focus-row').count()) === arcCount, 'half-screen keeps every row')
await page.screenshot({ path: path.join(outDir, 'focusview-half.png') })

console.log(
  `focus view: ${arcCount} arcs clickable · panel name/range/time left · NOW visible · ` +
    `${keyboard.length} keyboard rows · 1440x900 dial + 960x1080 list → ${outDir}`
)
await browser.close()
