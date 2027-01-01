/* Task 69 (#379): the desktop window goes down to 520 x 360. Task 294 (the owner's ruling on the
   Week at 900 wide): in the Week, a window under 1236 px folds the chat behind its toggle, so the
   Week's 730 px block has the window's width; a stage narrower than the block and a scrollbar
   (747 px, weekRoom.ts) draws no Week, and one line in its place says Focus fits
   ([data-week-room]), with the tap that opens Focus. The browser rows, on the built app, by the
   window's size, as the proof shows it (shoot-focusview.mjs):
   1. At 1000 x 740 the Week shows whole: the chat folded behind its toggle, the week block inside
      the stage across, and no line.
   2. At 700 x 740 and 520 x 360 the Week gives way to its line: no week block shows, the line in
      the window, word for word, in the middle of the stage across; what the window shows at the
      middle of the line and of its "Focus view" tap is each of them; and the tap opens Focus.
   3. At 520 x 360 the tour's card fits the window, its Next is reachable (the card scrolled to
      its end, the window shows Next at its centre, and a tap there steps the tour) on both steps,
      and so is the last step's Start.
   A boot waits for the dial at the default 1280 x 720 (at 520 x 360 auto draws the strip, with no
   dial), then the window shrinks. Seeds, proved before the asserts: no line at 1280 x 720; the
   window is the size. One shifted Date for the context (09:40 today, running; no ?t), every
   non-local host refused, 0 page errors and 0 console errors. Rows 1 and 2 were rewritten while
   local runs were paused (they swept the taps under the line over a cut Week, which no longer
   draws): CI's e2e job is their first run. */

import { test, expect, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { boot } from './helpers'

const WEEK_ROOM_LINE = 'The Week reads best in a wider window. Focus fits this one.'
const NARROW = [
  { width: 700, height: 740 },
  { width: 520, height: 360 },
] as const

const oneClock = (context: BrowserContext) =>
  context.addInitScript({
    content: `(() => {
  const Real = Date
  const t0 = ${Date.now()}
  const at = new Real(t0)
  at.setHours(9, 40, 0, 0)
  const now = () => Real.now() + (at.getTime() - t0)
  function OneClock(...a) {
    if (!new.target) return new Real(now()).toString()
    return a.length ? new Real(...a) : new Real(now())
  }
  OneClock.prototype = Real.prototype
  OneClock.now = now
  OneClock.parse = Real.parse
  OneClock.UTC = Real.UTC
  globalThis.Date = OneClock
})()`,
  })
async function localOnly(context: BrowserContext) {
  const refused: string[] = []
  await context.route(
    (url) => url.hostname !== 'localhost' && url.hostname !== '127.0.0.1',
    (route) => {
      refused.push(route.request().url())
      return route.abort()
    }
  )
  return refused
}
function watch(p: Page) {
  const w = { pageErrors: [] as string[], consoleErrors: [] as string[] }
  p.on('pageerror', (e) => w.pageErrors.push(e.message))
  p.on('console', (m) => {
    const where = m.location().url
    const outside =
      /^https?:/.test(where) && !/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(where)
    if (m.type() === 'error' && !outside) w.consoleErrors.push(m.text())
  })
  return w
}

/** two frames and 250 ms: past the switch's 0.18 s transition, so a read sees what is painted */
async function painted(p: Page) {
  await p.evaluate(async () => {
    for (let i = 0; i < 2; i++) await new Promise((done) => requestAnimationFrame(done))
  })
  await p.waitForTimeout(250)
}
const view = (page: Page, name: 'Focus' | 'Week') =>
  page.getByRole('group', { name: 'View' }).getByRole('button', { name, exact: true }).click()
const roomLine = (page: Page) => page.locator('[data-week-room]')

type Spot = { shown: boolean; inWindow: boolean; at: string; x: number; y: number }
/** what the window shows at the element's centre: it (or a child of it), or the chain of what
    covers it; and whether the element is wholly inside the window */
const centreHit = (l: Locator): Promise<Spot> =>
  l.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const x = r.left + r.width / 2
    const y = r.top + r.height / 2
    const hit = document.elementFromPoint(x, y)
    const chain: string[] = []
    for (let e = hit; e && chain.length < 4; e = e.parentElement)
      chain.push(`${e.tagName.toLowerCase()}.${e.getAttribute('class') ?? ''}`)
    return {
      shown: !!hit && el.contains(hit),
      inWindow: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth,
      at: chain.join(' < ') || 'nothing',
      x,
      y,
    }
  })

/** the stage's box, the week block's (when it draws), and the line's middle against the stage's */
const stageRead = (p: Page) =>
  p.evaluate(() => {
    const stage = document.querySelector('.left-stage') as HTMLElement
    const s = stage.getBoundingClientRect()
    /* the Week stays mounted under its line (round 2, m2): it draws when it lays out */
    const week = document.querySelector('.nxs1')
    const w = week?.getClientRects().length ? week.getBoundingClientRect() : undefined
    const line = document.querySelector('[data-week-room]')
    const l = line?.getBoundingClientRect()
    return {
      size: `${innerWidth}x${innerHeight}`,
      stage: `${Math.round(s.left)}..${Math.round(s.right)}`,
      week: w ? `${w.left.toFixed(1)}..${w.right.toFixed(1)}` : null,
      weekInside: !!w && w.left >= s.left - 0.5 && w.right <= s.left + stage.clientWidth + 0.5,
      lineOff: l ? Math.abs(l.left + l.width / 2 - (s.left + stage.clientWidth / 2)) : null,
    }
  })

test.describe('the Week room line at the window minimum (tasks 69 and 294)', () => {
  test.describe.configure({ timeout: 90_000 })
  let refused: string[] = []
  let errs: ReturnType<typeof watch>
  test.beforeEach(async ({ context, page }) => {
    await oneClock(context)
    refused = await localOnly(context)
    errs = watch(page)
  })
  test.afterEach(() => {
    expect(errs.pageErrors, 'page errors').toEqual([])
    expect(errs.consoleErrors, 'console errors').toEqual([])
    test
      .info()
      .annotations.push({ type: 'refused outside requests', description: String(refused.length) })
  })

  test('1000x740: the Week shows whole, its chat folded, and no line', async ({ page }) => {
    await boot(page, { at: '' })
    await view(page, 'Week')
    await expect(page.locator('.wk-grid'), 'the Week is open').toBeVisible()
    await expect(roomLine(page), 'seed: no line at 1280x720').toHaveCount(0)
    await page.setViewportSize({ width: 1000, height: 740 })
    await page.mouse.move(1, 1)
    await painted(page)
    const read = await stageRead(page)
    test.info().annotations.push({ type: '1000x740', description: JSON.stringify(read) })
    expect(read.size, 'seed: the window').toBe('1000x740')
    await expect(page.locator('#main-chat'), 'the chat is folded').toBeHidden()
    await expect(page.locator('.main-chat-toggle'), 'behind its toggle').toBeVisible()
    expect(
      read.weekInside,
      `the week block (${read.week}) is inside the stage (${read.stage})`
    ).toBe(true)
    await expect(roomLine(page), 'no line').toHaveCount(0)
  })

  for (const size of NARROW) {
    const tag = `${size.width}x${size.height}`
    test(`${tag}: the Week gives way to its line, and its tap opens Focus`, async ({ page }) => {
      await boot(page, { at: '' })
      await view(page, 'Week')
      await expect(page.locator('.wk-grid'), 'the Week is open').toBeVisible()
      await expect(roomLine(page), 'seed: no line at 1280x720').toHaveCount(0)
      await page.setViewportSize(size)
      await page.mouse.move(1, 1)
      await expect(roomLine(page), `the line shows at ${tag}`).toBeVisible()
      await expect(roomLine(page).locator('span').first()).toHaveText(WEEK_ROOM_LINE)
      await painted(page)
      const read = await stageRead(page)
      test.info().annotations.push({ type: tag, description: JSON.stringify(read) })
      expect(read.size, 'seed: the window').toBe(tag)
      expect(read.week, 'no week block draws under the line').toBe(null)
      expect(
        read.lineOff,
        `the line sits in the middle of the stage across (${read.lineOff} px off)`
      ).toBeLessThanOrEqual(1)
      const line = await centreHit(roomLine(page))
      expect(line.shown && line.inWindow, `the line is whole and shown: ${line.at}`).toBe(true)
      const tap = roomLine(page).getByRole('button', { name: 'Focus view', exact: true })
      const hit = await centreHit(tap)
      expect(hit.shown, `the window shows "Focus view" at its centre: ${hit.at}`).toBe(true)
      await tap.click()
      await expect(
        page
          .getByRole('group', { name: 'View' })
          .getByRole('button', { name: 'Focus', exact: true }),
        'the tap opens Focus'
      ).toHaveAttribute('aria-pressed', 'true')
      await expect(roomLine(page), 'and the line goes').toHaveCount(0)
    })
  }

  test("at 520x360: the tour's card fits, and its Next is reachable", async ({ page }) => {
    await boot(page, { at: '', skipOnboarding: false })
    const card = page.locator('.ob-card')
    const eyebrow = card.locator('.ob-eyebrow')
    await expect(eyebrow, 'seed: the tour, at its first step').toHaveText('Focus dial')
    await page.setViewportSize({ width: 520, height: 360 })
    await painted(page)
    const size = await page.evaluate(() => `${innerWidth}x${innerHeight}`)
    expect(size, 'seed: the window').toBe('520x360')
    const fits = await card.evaluate((c) => {
      const r = c.getBoundingClientRect()
      return r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth
    })
    expect(fits, 'the tour card fits the window').toBe(true)

    /* the card scrolled to its end, as a wheel over it would */
    const toCardEnd = () => card.evaluate((c) => c.scrollTo({ top: c.scrollHeight }))
    const steps = [
      ['Focus dial', 'Week grid'],
      ['Week grid', 'Talk to schedule'],
    ] as const
    for (const [from, to] of steps) {
      await expect(eyebrow).toHaveText(from)
      await toCardEnd()
      await painted(page)
      const next = await centreHit(card.getByRole('button', { name: 'Next', exact: true }))
      expect(
        next.shown && next.inWindow,
        `at "${from}", Next is what the window shows at its centre: ${next.at}`
      ).toBe(true)
      await page.mouse.click(next.x, next.y)
      await expect(eyebrow, `a tap on Next at "${from}" steps the tour`).toHaveText(to)
    }
    await toCardEnd()
    await painted(page)
    const start = await centreHit(card.getByRole('button', { name: 'Start', exact: true }))
    expect(
      start.shown && start.inWindow,
      `the last step's Start is what the window shows at its centre: ${start.at}`
    ).toBe(true)
  })
})
