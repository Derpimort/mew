/* Task 69 (#379): the desktop window goes down to 520 x 360. On a stage narrower than the Week
   is wide (730 px), one line at the stage's foot says Focus fits ([data-week-room],
   weekRoom.ts). In the Week it rides after the week block, sticky at the stage's visible foot,
   and takes room of its own at the end of the scroll (components.css). The browser rows, on the
   built app, the line shown the way the proof shows it (shoot-focusview.mjs): by the window's
   size, at 1000 x 740 (the chat beside a 548 px stage) and at 520 x 360 (the chat folded).
   1. The line covers no Week tap. At the top, the middle and the end of the stage's scroll, every
      tap target in the week block that the line's box overlaps is reached either beside the line
      (where it shows outside it, the window shows it: elementFromPoint at nine points) or, wholly
      behind it, by the nearest scroll (a focus's; the stage's scroll padding), the window then
      showing it. At the end nothing is under the line, and the last hour, the grid, the dock and
      the week's summary row end above it. Run with no card open and with one open.
   2. A clicked block's first action (the dock's first .ca) is reachable: scrolled to sit under
      the line, it is reached beside it or by the nearest scroll; focused (the keyboard's way),
      the window shows it at its centre; and so it does with the stage scrolled to its end (the
      pointer's way; the stage is never scrolled across, as overflow-x hidden lets no pointer).
   3. At 520 x 360 the tour's card fits the window, its Next is reachable (the card scrolled to
      its end, the window shows Next at its centre, and a tap there steps the tour) on both steps,
      and so is the last step's Start.
   A boot waits for the dial at the default 1280 x 720 (at 520 x 360 auto draws the strip, with no
   dial), then the window shrinks. Seeds, proved before the asserts: no line at 1280 x 720; the
   window is the size; the line shows; the stage scrolls; the Week has blocks in the stage; the
   first action, scrolled under the line, has the line over it. One shifted Date for the context
   (09:40 today, running; no ?t), every non-local host refused, 0 page errors and 0 console
   errors. Written while local runs were paused: CI's e2e job is its first run. */

import { test, expect, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { boot } from './helpers'

const WEEK_ROOM_LINE = 'The Week reads best in a wider window. Focus fits this one.'
const SIZES = [
  { width: 1000, height: 740 },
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

type Scroll = 'top' | 'middle' | 'end'
/** the stage (the Week's scroller) to the top, the middle or the end of its scroll, never across */
const scrollStage = (p: Page, to: Scroll) =>
  p.evaluate((where) => {
    const stage = document.querySelector('.left-stage.week-stage') as HTMLElement
    const max = stage.scrollHeight - stage.clientHeight
    stage.scrollLeft = 0
    stage.scrollTop = where === 'top' ? 0 : where === 'end' ? max : Math.round(max / 2)
  }, to)

/** the window's size, the stage's scroll range, and the grid's blocks in the stage's columns */
const seedRead = (p: Page) =>
  p.evaluate(() => {
    const stage = document.querySelector('.left-stage.week-stage') as HTMLElement
    const s = stage.getBoundingClientRect()
    const inColumns = [...document.querySelectorAll('.wk-grid .nxb-blk')].filter((b) => {
      const r = b.getBoundingClientRect()
      return r.right > s.left && r.left < s.left + stage.clientWidth
    })
    return {
      size: `${innerWidth}x${innerHeight}`,
      range: stage.scrollHeight - stage.clientHeight,
      blocks: inColumns.length,
    }
  })

type Under = {
  target: string
  first: boolean
  way: 'beside' | 'scrolled' | 'covered'
  lineOnIt: boolean
  at: string
}
/** At the stage's scroll now: every tap target in the week block that the line's box overlaps,
    and how a tap reaches it. 'beside': where it shows outside the line (8 px or more each way),
    the window shows it at one of nine points. 'scrolled': wholly behind the line, the nearest
    scroll brings it clear (the stage is put back after). 'covered': neither. `lineOnIt`: the
    window shows the line at the overlap's centre; `at`: what it shows at the target's visible
    centre; `first`: the dock's first action. `line`: the line is wholly inside the window. */
const sweep = (p: Page): Promise<{ line: boolean; under: Under[] }> =>
  p.evaluate(() => {
    type Box = { left: number; top: number; right: number; bottom: number }
    const stage = document.querySelector('.left-stage.week-stage') as HTMLElement
    const lineEl = document.querySelector('[data-week-room]') as HTMLElement
    const firstAction = document.querySelector('.wk-dock .ca')
    const cut = (a: Box, b: Box): Box | null => {
      const c = {
        left: Math.max(a.left, b.left),
        top: Math.max(a.top, b.top),
        right: Math.min(a.right, b.right),
        bottom: Math.min(a.bottom, b.bottom),
      }
      return c.right > c.left && c.bottom > c.top ? c : null
    }
    /* what the stage shows: its box less its scrollbar, inside the window */
    const port = (): Box => {
      const s = stage.getBoundingClientRect()
      const left = s.left + stage.clientLeft
      const top = s.top + stage.clientTop
      const box = { left, top, right: left + stage.clientWidth, bottom: top + stage.clientHeight }
      return cut(box, { left: 0, top: 0, right: innerWidth, bottom: innerHeight }) ?? box
    }
    const named = (x: number, y: number) => {
      const chain: string[] = []
      for (let e = document.elementFromPoint(x, y); e && chain.length < 4; e = e.parentElement)
        chain.push(`${e.tagName.toLowerCase()}.${e.getAttribute('class') ?? ''}`)
      return chain.join(' < ') || 'nothing'
    }
    const label = (el: Element) => {
      const words = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 48)
      return `${el.tagName.toLowerCase()}.${el.getAttribute('class') ?? ''} "${words}"`
    }
    /* the parts of a target that show outside the line, 8 px or more each way */
    const clearParts = (el: Element): Box[] => {
      const vis = cut(el.getBoundingClientRect(), port())
      if (!vis) return []
      const line = lineEl.getBoundingClientRect()
      if (!cut(vis, line)) return [vis]
      return [
        { ...vis, bottom: Math.min(vis.bottom, line.top) },
        { ...vis, top: Math.max(vis.top, line.bottom) },
        { ...vis, right: Math.min(vis.right, line.left) },
        { ...vis, left: Math.max(vis.left, line.right) },
      ].filter((b) => b.right - b.left >= 8 && b.bottom - b.top >= 8)
    }
    const tappable = (el: Element) => {
      for (const b of clearParts(el))
        for (const fx of [0.5, 0.2, 0.8])
          for (const fy of [0.5, 0.2, 0.8]) {
            const x = b.left + (b.right - b.left) * fx
            const y = b.top + (b.bottom - b.top) * fy
            const hit = document.elementFromPoint(x, y)
            if (hit && el.contains(hit)) return true
          }
      return false
    }

    const lineBox = lineEl.getBoundingClientRect()
    const whole = (b: Box) =>
      b.top >= 0 && b.left >= 0 && b.bottom <= innerHeight && b.right <= innerWidth
    const taps = '.nxs1 :is(button, [role="button"], a[href], input, select, textarea)'
    const under: Under[] = []
    for (const el of stage.querySelectorAll(taps)) {
      if (getComputedStyle(el).visibility !== 'visible') continue
      const vis = cut(el.getBoundingClientRect(), port())
      const over = vis && cut(vis, lineBox)
      if (!vis || !over) continue
      const mid = document.elementFromPoint(
        (over.left + over.right) / 2,
        (over.top + over.bottom) / 2
      )
      const at = named((vis.left + vis.right) / 2, (vis.top + vis.bottom) / 2)
      let way: Under['way'] = 'covered'
      if (tappable(el)) way = 'beside'
      else {
        const top0 = stage.scrollTop
        const left0 = stage.scrollLeft
        el.scrollIntoView({ block: 'nearest' })
        stage.scrollLeft = left0 // no pointer scrolls the stage across (overflow-x hidden)
        if (tappable(el)) way = 'scrolled'
        stage.scrollTop = top0
      }
      under.push({
        target: label(el),
        first: el === firstAction,
        way,
        lineOnIt: !!mid && lineEl.contains(mid),
        at,
      })
    }
    return { line: whole(lineBox), under }
  })

/** how far above the line's top each part of the week ends, in px (negative: under it) */
const endsAbove = (p: Page) =>
  p.evaluate(() => {
    const lineEl = document.querySelector('[data-week-room]') as HTMLElement
    const line = lineEl.getBoundingClientRect()
    const gap = (selector: string) => {
      const all = document.querySelectorAll(selector)
      const last = all[all.length - 1]
      return last ? Math.round(line.top - last.getBoundingClientRect().bottom) : null
    }
    return {
      lastHour: gap('.wk-grid .nxb-hl'),
      grid: gap('.wk-grid'),
      dock: gap('.wk-dock'),
      summary: gap('.week-summary'),
    }
  })

/** row 1 at one size: at the top, the middle and the end of the scroll */
async function noTapCovered(page: Page, where: string) {
  for (const to of ['top', 'middle', 'end'] as const) {
    await scrollStage(page, to)
    await painted(page)
    const s = await sweep(page)
    test.info().annotations.push({
      type: `${where}, ${to}: under the line`,
      description: s.under.map((u) => `${u.target}: ${u.way}`).join(' | ') || 'nothing',
    })
    expect(s.line, `${where}, ${to}: the line is inside the window`).toBe(true)
    expect(
      s.under.filter((u) => u.way === 'covered'),
      `${where}, ${to}: a tap under the line, reached neither beside it nor by the nearest scroll`
    ).toEqual([])
    if (to !== 'end') continue
    expect(s.under, `${where}, end: nothing is under the line`).toEqual([])
    const ends = await endsAbove(page)
    expect(
      Object.values(ends).every((gap) => gap !== null && gap >= 0),
      `${where}, end: the week ends above the line (px above its top): ${JSON.stringify(ends)}`
    ).toBe(true)
  }
}

/** a block of the grid inside the stage across, below its top band and clear of the line, found
    at the middle, the top or the end of the scroll (the stage stays there), marked for a click */
const pickBlock = (p: Page) =>
  p.evaluate(() => {
    const stage = document.querySelector('.left-stage.week-stage') as HTMLElement
    const lineEl = document.querySelector('[data-week-room]') as HTMLElement
    const max = stage.scrollHeight - stage.clientHeight
    for (const at of [Math.round(max / 2), 0, max]) {
      stage.scrollLeft = 0
      stage.scrollTop = at
      const s = stage.getBoundingClientRect()
      const line = lineEl.getBoundingClientRect()
      const pick = [...document.querySelectorAll('.wk-grid .nxb-blk')].find((b) => {
        const r = b.getBoundingClientRect()
        return (
          r.height > 12 &&
          r.left >= s.left &&
          r.right <= s.left + stage.clientWidth &&
          r.top >= s.top + 80 &&
          r.bottom <= line.top - 4
        )
      })
      if (pick) {
        pick.setAttribute('data-e2e-pick', '')
        return pick.getAttribute('aria-label') ?? '(no label)'
      }
    }
    return null
  })

/** the stage scrolled so the dock's first action sits on the line's centre, when the scroll's
    range allows it: `need` < 0, it shows above the line at the top of the scroll already */
const firstActionUnderLine = (p: Page) =>
  p.evaluate(() => {
    const stage = document.querySelector('.left-stage.week-stage') as HTMLElement
    const lineEl = document.querySelector('[data-week-room]') as HTMLElement
    const line = lineEl.getBoundingClientRect()
    const act = (document.querySelector('.wk-dock .ca') as HTMLElement).getBoundingClientRect()
    const max = stage.scrollHeight - stage.clientHeight
    const need = Math.round(
      stage.scrollTop + (act.top + act.height / 2) - (line.top + line.height / 2)
    )
    stage.scrollLeft = 0
    if (need >= 0 && need < max) stage.scrollTop = need
    return { need, max }
  })

test.describe('the Week room line at the window minimum (task 69)', () => {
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

  for (const size of SIZES) {
    const tag = `${size.width}x${size.height}`
    test(`${tag}: the line covers no tap; the first action is in reach`, async ({ page }) => {
      await boot(page, { at: '' })
      await view(page, 'Week')
      await expect(page.locator('.wk-grid'), 'the Week is open').toBeVisible()
      await expect(roomLine(page), 'seed: no line at 1280x720').toHaveCount(0)

      /* the line shows the way the proof shows it: by the window's size */
      await page.setViewportSize(size)
      await page.mouse.move(1, 1)
      await expect(roomLine(page), `seed: the line shows at ${tag}`).toBeVisible()
      await expect(roomLine(page)).toContainText(WEEK_ROOM_LINE)
      await painted(page)
      const seed = await seedRead(page)
      expect(seed.size, 'seed: the window').toBe(tag)
      expect(seed.range, 'seed: the stage scrolls').toBeGreaterThan(0)
      expect(seed.blocks, "seed: the Week has blocks in the stage's columns").toBeGreaterThan(0)

      /* row 1, no card open */
      await noTapCovered(page, `${tag}, no card`)

      /* row 2: a clicked block's first action */
      const picked = await pickBlock(page)
      expect(picked, 'seed: a block to click, clear of the line').not.toBe(null)
      await page.locator('[data-e2e-pick]').click()
      await page.mouse.move(1, 1)
      const first = page.locator('.wk-dock .ca').first()
      await expect(first, "a clicked block's details land in the dock").toBeVisible()
      const under = await firstActionUnderLine(page)
      test.info().annotations.push({
        type: `${tag}: the scroll that puts the first action under the line`,
        description: `${picked}: ${JSON.stringify(under)}`,
      })
      expect(
        under.need,
        `${tag}: the first action is under the line even at the end of the scroll`
      ).toBeLessThan(under.max)
      if (under.need >= 0) {
        await painted(page)
        const it = (await sweep(page)).under.find((u) => u.first)
        expect(it?.lineOnIt, `seed, ${tag}: the line is over the first action`).toBe(true)
        expect(
          it?.way,
          `${tag}: under the line, the first action is reached beside it or scrolled: ${it?.at}`
        ).not.toBe('covered')
      }
      await first.focus()
      await painted(page)
      const focused = await centreHit(first)
      expect(
        focused.shown,
        `${tag}: focused, the first action is what the window shows at its centre: ${focused.at}`
      ).toBe(true)
      await scrollStage(page, 'end')
      await painted(page)
      const atEnd = await centreHit(first)
      /* at its centre, as the keyboard's row above: the 730 px week is cut at a narrower
         stage's edges (overflow-x hidden), so the dock's right-hand actions can run past it */
      test.info().annotations.push({
        type: `${tag}: the first action, the stage at its end`,
        description: `${atEnd.at}; its whole box in the window: ${atEnd.inWindow}`,
      })
      expect(
        atEnd.shown,
        `${tag}: the stage at its end, the window shows the first action: ${atEnd.at}`
      ).toBe(true)

      /* row 1 again, the card open (the dock is taller by it) */
      await noTapCovered(page, `${tag}, a card open`)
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
