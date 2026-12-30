/* The Week's hover card names the block under the pointer, or none (task 178, #351). It kept
   naming the last block over an empty spot until the pointer left the grid. The fix: a block's
   mouse leave lets the card go after 100 ms unless the pointer lands on a block first (that
   block's 150 ms dwell decides), and the now line lets the pointer through to the block under it.

   On the seeded week at Wednesday 09:40, at 1440x900, the card's every change is recorded in the
   page (a MutationObserver, stamped with performance.now()), so each step reads exactly when the
   card changed and that it changed nowhere else:
   - on Walk → it names "Walk 16:00–17:00"; to an empty spot (3:00) of its own column, then of
     another column → gone within 200 ms and still gone at 600 ms; back on Walk → named again;
   - Q3 deck to Team standup, across the 4 px gap between them → the card never goes, and it
     changes once, straight to Team standup, after the dwell;
   - resting on the now line inside Q3 deck → the point resolves to Q3 deck's tile, and the card
     keeps naming Q3 deck to 600 ms;
   - a sweep up Sunday's column through Reading and Groceries to 3:00 (the tip check's path) →
     gone within 200 ms of arriving;
   - the scrubber still shows over an empty spot; leaving the grid takes card and scrubber away.
   The 0 grid renders and the frame numbers stay with perf-week.mjs's pass (ui-proofs).

   Shifted Date by init script (Wednesday 2027-01-13, 09:40, running), every non-local host
   blocked, neutral names; 0 page errors, 0 console errors and 0 non-local requests asserted.
   Written while local runs were paused: CI's e2e job is its first run. */

import { expect, test, type BrowserContext, type Page } from '@playwright/test'

const OFFSET_KEY = '__e2eClockOffset'
const WED_0940 = new Date(2027, 0, 13, 9, 40).getTime() // a Wednesday
/** how long each step watches the card after the move */
const HOLD_MS = 600

/** the in-page hooks and the card recorder this spec uses; typed here, so global.d.ts stays as is */
interface Hooks {
  __mewHydrated?: () => boolean
  __mewConfigure?: (patch: Record<string, unknown>) => void
  __cardLog?: CardChange[]
}
/** the card's state from `at` on: "title start–end", or null with no card */
interface CardChange {
  at: number
  names: string | null
}
interface Point {
  x: number
  y: number
}
/** what is under a point: its column's day and the tile's spoken name, if any */
interface Hit {
  day: string | null
  tile: string | null
}

/** The page's Date, `startAt` from the first load on, real time after (morning-after.spec.ts). */
async function shiftedClock(page: Page, startAt: number) {
  await page.addInitScript(
    ({ key, at }) => {
      const Real = Date
      if (localStorage.getItem(key) == null) localStorage.setItem(key, String(at - Real.now()))
      const offset = () => Number(localStorage.getItem(key))
      class Shifted extends Real {
        constructor(...args: [] | [string | number | Date]) {
          if (args.length) super(...args)
          else super(Real.now() + offset())
        }
        static now() {
          return Real.now() + offset()
        }
      }
      window.Date = Shifted as DateConstructor
    },
    { key: OFFSET_KEY, at: startAt }
  )
}

/** every host but this machine is refused; what was asked for is kept */
async function keyless(context: BrowserContext) {
  const refused: string[] = []
  await context.route('**/*', (route) => {
    const { hostname } = new URL(route.request().url())
    if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]')
      return route.continue()
    refused.push(route.request().url())
    return route.abort('blockedbyclient')
  })
  return refused
}

/** page errors and console errors, from the first load */
function watch(p: Page) {
  const w = { pageErrors: [] as string[], consoleErrors: [] as string[] }
  p.on('pageerror', (e) => w.pageErrors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') w.consoleErrors.push(m.text())
  })
  return w
}

/** "Walk, 16:00 to 17:00, held" → "Walk 16:00–17:00", the way the card writes it */
function namesOf(label: string | null) {
  const said = /^(.*), (\d{1,2}:\d\d) to (\d{1,2}:\d\d)/.exec(label ?? '')
  return said ? `${said[1]} ${said[2]}–${said[3]}` : null
}

const now = (page: Page) => page.evaluate(() => performance.now())

/** start recording the card: every change of what it names, with its time */
async function recordCard(page: Page) {
  await page.evaluate(() => {
    const names = () => {
      const t = document.querySelector('.wk-preview .wk-preview-t')
      const m = document.querySelector('.wk-preview .wk-preview-m')
      if (!t || !m) return null
      return `${(t.textContent ?? '').replace(/^✓ /, '')} ${(m.textContent ?? '').split(' · ')[0]}`
    }
    let last = names()
    const log: CardChange[] = [{ at: performance.now(), names: last }]
    ;(window as unknown as Hooks).__cardLog = log
    new MutationObserver(() => {
      const next = names()
      if (next !== last) {
        last = next
        log.push({ at: performance.now(), names: next })
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true })
  })
}

/** Move the pointer (in `steps` moves), watch the card HOLD_MS, and read the step:
    - `ms`: from `from` (the move's start, or its arrival for a sweep) to the card naming `want`
      (0 when it already did);
    - `held`: it changed nowhere after that;
    - `wentAway`: it showed no card at any moment after the move began;
    - `changes`: every change after the move began, for the failure message. */
async function step(
  page: Page,
  to: Point,
  want: string | null,
  opts: { steps?: number; fromArrival?: boolean } = {}
) {
  const t0 = await now(page)
  await page.mouse.move(to.x, to.y, { steps: opts.steps ?? 1 })
  const arrived = await now(page)
  await page.waitForTimeout(HOLD_MS)
  const log = await page.evaluate(() => (window as unknown as Hooks).__cardLog ?? [])
  const from = opts.fromArrival ? arrived : t0
  const stateAt = (t: number) => {
    let names: string | null = null
    for (const e of log) if (e.at <= t) names = e.names
    return names
  }
  const after = log.filter((e) => e.at > t0)
  const reach = stateAt(from) === want ? from : log.find((e) => e.at > from && e.names === want)?.at
  return {
    ms: reach == null ? null : Math.round(reach - from),
    held: reach != null && log.filter((e) => e.at > reach).every((e) => e.names === want),
    wentAway: after.some((e) => e.names === null),
    named: after.map((e) => e.names),
    final: stateAt(Number.POSITIVE_INFINITY),
    changes:
      after.map((e) => `${Math.round(e.at - t0)} ms: ${e.names ?? 'no card'}`).join(', ') || 'none',
  }
}

/** the scrubber's line and time, as shown */
const scrubber = (page: Page) =>
  page.evaluate(() => {
    const line = document.querySelector<HTMLElement>('.wk-grid .scrub-line')
    const tag = document.querySelector<HTMLElement>('.wk-grid .scrub-tag')
    return {
      shown: !!line && line.style.display !== 'none' && !!tag && tag.style.display !== 'none',
      time: tag?.textContent ?? '',
    }
  })

test('the Week hover card names the block under the pointer, or none (#351)', async ({
  page,
  context,
}) => {
  test.setTimeout(90_000)
  const refused = await keyless(context)
  const errs = watch(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await shiftedClock(page, WED_0940)
  await page.goto('/')
  await expect(page.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.ob-scrim')).toBeVisible({ timeout: 15_000 })
  await page.getByRole('button', { name: 'Skip all' }).click()
  await expect(page.locator('.ob-scrim')).toHaveCount(0, { timeout: 5_000 })
  await page.waitForFunction(() => (window as unknown as Hooks).__mewHydrated?.() === true)
  /* quiet hours over the test's clock: a nudge posting mid-step scrolls the chat, and any scroll
     takes the card away by design; one tick (5 s) lets whatever the first tick made settle */
  await page.evaluate(() =>
    (window as unknown as Hooks).__mewConfigure?.({
      quietHours: { startMin: 9 * 60, endMin: 23 * 60 },
    })
  )
  await page.locator('.seg2 button', { hasText: 'Week' }).click()
  await expect(page.locator('.wk-grid .nxb-blk').first()).toBeVisible()
  await page.locator('.wk-grid').scrollIntoViewIfNeeded()
  await page.mouse.move(2, 2)
  await page.waitForTimeout(6_000)

  /* the places the pointer goes, read from the grid as drawn */
  const aim = await page.evaluate(() => {
    const d = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    const today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    const cols = [...document.querySelectorAll<HTMLElement>('.wk-grid .nxb-col[data-daykey]')]
    const col = (k: string | undefined) => cols.find((c) => c.dataset.daykey === k) ?? null
    const todayCol = col(today)
    const i = todayCol ? cols.indexOf(todayCol) : -1
    const tomorrowCol = i >= 0 ? (cols[i + 1] ?? null) : null
    const lastCol = cols.at(-1) ?? null
    const tile = (c: HTMLElement | null, title: string) =>
      c
        ? ([...c.querySelectorAll<HTMLElement>('.nxb-blk')].find((b) =>
            (b.getAttribute('aria-label') ?? '').startsWith(`${title}, `)
          ) ?? null)
        : null
    const mid = (e: HTMLElement | null) => {
      if (!e) return null
      const b = e.getBoundingClientRect()
      return { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 }
    }
    const hour = (c: HTMLElement | null, h: number) => {
      if (!c) return null
      const b = c.getBoundingClientRect()
      return { x: (b.left + b.right) / 2, y: b.top + (h / 24) * b.height }
    }
    const walk = tile(todayCol, 'Walk')
    const deck = tile(todayCol, 'Q3 deck — deep work')
    const standup = tile(todayCol, 'Team standup')
    const line = todayCol?.querySelector<HTMLElement>('.nxb-now') ?? null
    const lineBox = line?.getBoundingClientRect() ?? null
    const deckMid = mid(deck)
    return {
      today,
      tomorrow: tomorrowCol?.dataset.daykey ?? null,
      last: lastCol?.dataset.daykey ?? null,
      walk: { at: mid(walk), label: walk?.getAttribute('aria-label') ?? null },
      deck: { at: deckMid, label: deck?.getAttribute('aria-label') ?? null },
      standup: { at: mid(standup), label: standup?.getAttribute('aria-label') ?? null },
      /* just above the now line, inside Q3 deck, and the line's own middle */
      aboveLine: lineBox && deckMid ? { x: deckMid.x, y: lineBox.top - 6 } : null,
      onLine: lineBox && deckMid ? { x: deckMid.x, y: (lineBox.top + lineBox.bottom) / 2 } : null,
      todayEmpty: hour(todayCol, 3),
      tomorrowEmpty: hour(tomorrowCol, 3),
      sweepFrom: hour(lastCol, 20),
      sweepTo: hour(lastCol, 3),
    }
  })
  const hit = (p: Point) =>
    page.evaluate(({ x, y }) => {
      const e = document.elementFromPoint(x, y)
      return {
        day: e?.closest('[data-daykey]')?.getAttribute('data-daykey') ?? null,
        tile: e?.closest('.nxb-blk')?.getAttribute('aria-label') ?? null,
      } as Hit
    }, p)
  const need = <T>(v: T | null, what: string): T => {
    expect(v, `(precondition) ${what}`).not.toBeNull()
    return v as T
  }

  /* preconditions: the seeded week as this spec reads it; a red here is SPEC, not APP */
  expect(aim.today, '(precondition) the shifted clock reads Wednesday 2027-01-13').toBe(
    '2027-01-13'
  )
  const walk = need(aim.walk.at, "today's Walk tile")
  const walkNames = need(namesOf(aim.walk.label), "Walk's spoken name")
  const deck = need(aim.deck.at, "today's Q3 deck tile")
  const deckNames = need(namesOf(aim.deck.label), "Q3 deck's spoken name")
  const standup = need(aim.standup.at, "today's Team standup tile")
  const standupNames = need(namesOf(aim.standup.label), "Team standup's spoken name")
  const aboveLine = need(aim.aboveLine, 'the now line in Q3 deck')
  const onLine = need(aim.onLine, 'the now line in Q3 deck')
  const todayEmpty = need(aim.todayEmpty, "today's 3:00")
  const tomorrowEmpty = need(aim.tomorrowEmpty, "tomorrow's 3:00")
  const sweepFrom = need(aim.sweepFrom, "Sunday's 20:00")
  const sweepTo = need(aim.sweepTo, "Sunday's 3:00")
  expect(walkNames, '(precondition) Walk is 16:00–17:00').toBe('Walk 16:00–17:00')
  expect(deckNames, '(precondition) Q3 deck is 9:00–11:30').toBe('Q3 deck — deep work 9:00–11:30')
  expect(standupNames, '(precondition) Team standup is 11:30–12:00').toBe(
    'Team standup 11:30–12:00'
  )
  expect(await hit(walk), '(precondition) the pointer at Walk is on Walk').toEqual({
    day: aim.today,
    tile: aim.walk.label,
  })
  expect(await hit(deck), '(precondition) the pointer at Q3 deck is on Q3 deck').toEqual({
    day: aim.today,
    tile: aim.deck.label,
  })
  expect(await hit(standup), '(precondition) the pointer at Team standup is on it').toEqual({
    day: aim.today,
    tile: aim.standup.label,
  })
  expect(await hit(aboveLine), '(precondition) just above the now line is Q3 deck').toEqual({
    day: aim.today,
    tile: aim.deck.label,
  })
  expect(await hit(todayEmpty), "(precondition) today's 3:00 is an empty spot").toEqual({
    day: aim.today,
    tile: null,
  })
  expect(await hit(tomorrowEmpty), "(precondition) tomorrow's 3:00 is an empty spot").toEqual({
    day: aim.tomorrow,
    tile: null,
  })
  expect(await hit(sweepFrom), "(precondition) Sunday's 20:00 is an empty spot").toEqual({
    day: aim.last,
    tile: null,
  })
  expect(await hit(sweepTo), "(precondition) Sunday's 3:00 is an empty spot").toEqual({
    day: aim.last,
    tile: null,
  })

  /* the now line lets the pointer through to the block under it (components.css) */
  expect
    .soft(await hit(onLine), "the now line's middle resolves to Q3 deck's tile, not the line")
    .toEqual({ day: aim.today, tile: aim.deck.label })

  await recordCard(page)

  /* 1. on Walk: the card names it */
  let s = await step(page, walk, walkNames)
  expect
    .soft(s.ms, `on Walk: the card names "${walkNames}" within 500 ms (${s.changes})`)
    .not.toBeNull()
  expect.soft(s.ms ?? Infinity, `on Walk: within 500 ms (${s.changes})`).toBeLessThanOrEqual(500)
  expect
    .soft(s.held, `on Walk: the card keeps naming it to ${HOLD_MS} ms (${s.changes})`)
    .toBe(true)
  expect.soft((await scrubber(page)).shown, 'on Walk: the scrubber shows').toBe(true)

  /* 2. an empty spot of its own column: the card goes */
  s = await step(page, todayEmpty, null)
  expect
    .soft(s.ms ?? Infinity, `today 3:00: the card is gone within 200 ms (${s.changes})`)
    .toBeLessThanOrEqual(200)
  expect.soft(s.held, `today 3:00: the card stays gone to ${HOLD_MS} ms (${s.changes})`).toBe(true)
  const scrub = await scrubber(page)
  expect.soft(scrub.shown, 'today 3:00: the scrubber still shows over an empty spot').toBe(true)
  expect.soft(scrub.time, "today 3:00: the scrubber's tag reads a time").toMatch(/^\d{1,2}:\d\d$/)

  /* 3. back on Walk: named again */
  s = await step(page, walk, walkNames)
  expect
    .soft(s.ms ?? Infinity, `back on Walk: named within 500 ms (${s.changes})`)
    .toBeLessThanOrEqual(500)
  expect.soft(s.held, `back on Walk: held (${s.changes})`).toBe(true)

  /* 4. an empty spot of another column: the card goes */
  s = await step(page, tomorrowEmpty, null)
  expect
    .soft(s.ms ?? Infinity, `tomorrow 3:00: the card is gone within 200 ms (${s.changes})`)
    .toBeLessThanOrEqual(200)
  expect
    .soft(s.held, `tomorrow 3:00: the card stays gone to ${HOLD_MS} ms (${s.changes})`)
    .toBe(true)

  /* 5. Q3 deck, then across the 4 px gap to Team standup: the card never goes, and changes once */
  s = await step(page, deck, deckNames)
  expect
    .soft(s.ms ?? Infinity, `on Q3 deck: named within 500 ms (${s.changes})`)
    .toBeLessThanOrEqual(500)
  s = await step(page, standup, standupNames, { steps: 6 })
  expect
    .soft(s.wentAway, `Q3 deck → Team standup: the card never goes in the gap (${s.changes})`)
    .toBe(false)
  expect
    .soft(s.named, `Q3 deck → Team standup: one change, straight to Team standup (${s.changes})`)
    .toEqual([standupNames])
  expect
    .soft(s.ms ?? Infinity, `Q3 deck → Team standup: the 150 ms dwell still decides (${s.changes})`)
    .toBeGreaterThanOrEqual(140)
  expect
    .soft(s.ms ?? Infinity, `Q3 deck → Team standup: named within 400 ms (${s.changes})`)
    .toBeLessThanOrEqual(400)
  expect.soft(s.held, `Team standup: held (${s.changes})`).toBe(true)

  /* 6. resting on the now line inside Q3 deck: the card keeps naming Q3 deck */
  s = await step(page, aboveLine, deckNames)
  expect
    .soft(s.ms ?? Infinity, `just above the now line: Q3 deck named within 500 ms (${s.changes})`)
    .toBeLessThanOrEqual(500)
  s = await step(page, onLine, deckNames)
  expect.soft(s.ms, `on the now line: the card still names Q3 deck (${s.changes})`).toBe(0)
  expect.soft(s.wentAway, `on the now line: the card never goes (${s.changes})`).toBe(false)
  expect.soft(s.held, `on the now line: held to ${HOLD_MS} ms (${s.changes})`).toBe(true)

  /* 7. the tip check's path: up Sunday's column through Reading and Groceries to 3:00 */
  s = await step(page, sweepFrom, null)
  expect
    .soft(s.ms ?? Infinity, `Sunday 20:00: the card is gone within 200 ms (${s.changes})`)
    .toBeLessThanOrEqual(200)
  s = await step(page, sweepTo, null, { steps: 60, fromArrival: true })
  expect(
    s.named.some((n) => n != null),
    `(precondition) the sweep raised a card on the way (${s.changes})`
  ).toBe(true)
  expect
    .soft(
      s.ms ?? Infinity,
      `Sunday 3:00 after the sweep: gone within 200 ms of arriving (${s.changes})`
    )
    .toBeLessThanOrEqual(200)
  expect
    .soft(s.held, `Sunday 3:00 after the sweep: stays gone to ${HOLD_MS} ms (${s.changes})`)
    .toBe(true)

  /* 8. off the grid: card and scrubber go */
  await step(page, deck, deckNames)
  s = await step(page, { x: 2, y: 2 }, null)
  expect.soft(s.final, `off the grid: no card (${s.changes})`).toBeNull()
  expect.soft((await scrubber(page)).shown, 'off the grid: the scrubber hides').toBe(false)

  expect(errs.pageErrors).toEqual([])
  expect(errs.consoleErrors).toEqual([])
  expect(refused).toEqual([])
})
