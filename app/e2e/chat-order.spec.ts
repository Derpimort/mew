/* PR #419 (task 247), through the built app, keyless: after a reload the chat reads in the order
   it was shown. The browser half of state/__tests__/chat-order-247.test.ts's two red rows:
   - a series made keyless ('add gym every wednesday at 7am'): its receipt, then the one-day
     offer, parked during the turn and shown under the receipt. After a reload the offer is still
     under its receipt, and every line is where it was shown;
   - one keyless turn in one millisecond ('add call with sam at 15:00'): the owner's line, its
     tool card and MEW's reply keep the order they were shown in across a reload.

   Chat order is read from the page's own rows (each row's data-msg, in document order), never
   from storage. A start reads the chat back by stamp, then id.

   The clock: Tuesday 2026-09-15 at 09:40 on a shifted Date set by an init script, for every page
   of the context (no page.clock, no ?t=). As the unit rows have it:
   - each reading of the clock is later than the one before, as a real clock is over a turn, so
     the offer (made while the series is placed) is stamped before the receipt said after it;
   - while __e2eHold holds a number, every reading is that number: the second test's turn runs in
     one millisecond;
   - while __e2eIdsDown is set, Math.random walks down, so each new id sorts before the one made
     before it (an id is Math.random first, time.ts uid).
   The seed's today has 15:00-16:00 clear (Reply to Sam ends at 15:00), and tomorrow is the first
   Wednesday, clear at 7:00-8:00. Every host but this one is refused.

   Expected on the release tip 07c1bef, which lacks the fix: CLAIMS 1 and 2 red (the offer reads
   back above its receipt), CLAIMS 3 and 4 red (the turn's lines read back in their ids' order,
   the owner's line last). Every SPEC line green there too. On the PR's head: all green.

   Written while local runs were paused: CI's e2e job is its first run. */

import { test, expect, type BrowserContext, type Page } from '@playwright/test'
import { boot } from './helpers'

/** the series line; its receipt; the one-day offer's chip under it */
const SERIES = 'add gym every wednesday at 7am'
const RECEIPT = /\bgym repeats\b/i
const ONE_DAY = 'choose just Wednesday'
/** the one-turn line: one block today at 15:00 */
const ONE_TURN = 'add call with sam at 15:00'
/** a start shows the newest 50 rows (sessionWindow.ts PAGE); this chat stays under that */
const WINDOW = 50

interface Hooks {
  __mewHydrated?: () => boolean
  __e2eHold?: number
  __e2eIdsDown?: boolean
}
interface Row {
  id: string
  /** 'you', 'mew', 'tool', 'nudge' or 'other', read from the row's class and marks */
  kind: string
}

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]'])
/** every host but this one is refused, and counted */
async function localOnly(context: BrowserContext) {
  const refused: string[] = []
  await context.route(
    (url) => !LOCAL.has(url.hostname),
    (route) => {
      refused.push(route.request().url())
      return route.abort('blockedbyclient')
    }
  )
  return refused
}

/** Tuesday 2026-09-15 at 09:40, running: each reading later than the last, held while
    __e2eHold is a number, ids walking down while __e2eIdsDown is set (the header says why) */
const tuesday = (context: BrowserContext) =>
  context.addInitScript({
    content: `(() => {
  const Real = Date
  const realRandom = Math.random
  const t0 = ${Date.now()}
  const at = new Real(2026, 8, 15, 9, 40, 0, 0)
  let last = 0
  const now = () => {
    const held = globalThis.__e2eHold
    if (typeof held === 'number') return held
    last = Math.max(Real.now() + (at.getTime() - t0), last + 1)
    return last
  }
  function OneClock(...a) {
    if (!new.target) return new Real(now()).toString()
    return a.length ? new Real(...a) : new Real(now())
  }
  OneClock.prototype = Real.prototype
  OneClock.now = now
  OneClock.parse = Real.parse
  OneClock.UTC = Real.UTC
  globalThis.Date = OneClock
  let down = 0.9
  Math.random = () => (globalThis.__e2eIdsDown ? (down -= 1e-6) : realRandom())
})()`,
  })

/** page errors and console errors */
function watch(p: Page) {
  const w = { pageErrors: [] as string[], consoleErrors: [] as string[] }
  p.on('pageerror', (e) => w.pageErrors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') w.consoleErrors.push(m.text())
  })
  return w
}
function clean(at: string, w: ReturnType<typeof watch>, refused: string[]) {
  expect(w.pageErrors, `SPEC (${at}): no page error`).toEqual([])
  expect(w.consoleErrors, `SPEC (${at}): no console error`).toEqual([])
  expect(refused, `SPEC (${at}): no request left this machine`).toEqual([])
}

/** what a test notes for the reader of its report, beside the assertions */
const note = (type: string, description: string) =>
  test.info().annotations.push({ type, description })

/** a start: Focus's now panel paints (in every state), the loader is gone, the store hydrated */
async function started(page: Page) {
  await expect(page.getByRole('region', { name: 'Current time slot' })).toBeVisible({
    timeout: 15_000,
  })
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await page.waitForFunction(() => (window as unknown as Hooks).__mewHydrated?.() === true)
}

/* ── the chat, as the page shows it ─────────────────────────────────────── */

/** the chat's rows in document order: every row carries its message's id (SessionLog.tsx) */
const rows = (page: Page) => page.locator('.session-scroll [data-msg]')
const shownIds = (page: Page) =>
  rows(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-msg') ?? ''))
/** each row's id and kind, from its class and its speaker's mark element (no text read) */
const shownRows = (page: Page): Promise<Row[]> =>
  rows(page).evaluateAll((els) =>
    els.map((e) => ({
      id: e.getAttribute('data-msg') ?? '',
      kind: e.classList.contains('tool-card')
        ? 'tool'
        : e.classList.contains('tui-nudge')
          ? 'nudge'
          : e.querySelector(':scope > .p-you')
            ? 'you'
            : e.querySelector(':scope > .p-mew')
              ? 'mew'
              : 'other',
    }))
  )
/** the owner's row for `line`: the row whose bold words are exactly the line */
const ownRow = (page: Page, line: string) =>
  rows(page).filter({ has: page.getByText(line, { exact: true }) })

async function say(page: Page, line: string) {
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(line)
  await box.press('Enter')
}

/** the turn for `line` is over: the owner's row is in, and MEW no longer thinks (the parked
    lines post in the beat the thinking row goes: speak's finally, store.ts) */
async function turnOver(page: Page, line: string) {
  await expect(ownRow(page, line), `SPEC: the owner's line '${line}', once`).toHaveCount(1, {
    timeout: 15_000,
  })
  await expect(page.locator('.mew-thinking'), 'SPEC: the turn is over').toHaveCount(0, {
    timeout: 20_000,
  })
}

/** the order shown, read a beat after the last line, then a second for each one's write */
async function settledOrder(page: Page) {
  await page.waitForTimeout(1_500)
  const shown = await shownIds(page)
  expect(shown.length, `SPEC: the chat fits one start's window`).toBeLessThanOrEqual(WINDOW)
  note('shown before the reload', JSON.stringify(await shownRows(page)))
  await page.waitForTimeout(1_000)
  return shown
}

/** a reload, then the lines shown before it, in the order the page shows them now (a line the
    start adds is left out) */
async function readBack(page: Page, shown: string[]) {
  await page.reload()
  await started(page)
  await expect
    .poll(
      async () => {
        const onScreen = await shownIds(page)
        return shown.filter((id) => !onScreen.includes(id))
      },
      { message: 'SPEC: every line shown before the reload is on screen again', timeout: 15_000 }
    )
    .toEqual([])
  note('on screen after the reload', JSON.stringify(await shownRows(page)))
  const onScreen = await shownIds(page)
  return onScreen.filter((id) => shown.includes(id))
}

test.describe('PR #419: after a reload, the chat reads in the order it was shown', () => {
  test.describe.configure({ timeout: 90_000 })

  test('a keyless series: the one-day offer stays under its receipt, and every line where it was shown', async ({
    page,
    context,
  }) => {
    const refused = await localOnly(context)
    await tuesday(context)
    const errs = watch(page)
    await boot(page, { at: '' })

    await say(page, SERIES)
    await turnOver(page, SERIES)
    const receipt = rows(page).filter({ hasText: RECEIPT })
    await expect(receipt, "SPEC: the series' receipt ('gym repeats …'), once").toHaveCount(1)
    const offer = rows(page).filter({
      has: page.getByRole('button', { name: ONE_DAY, exact: true }),
    })
    await expect(offer, "SPEC: the one-day offer ('just Wednesday'), once").toHaveCount(1)
    note('the receipt', (await receipt.textContent()) ?? '')
    const own = (await ownRow(page, SERIES).getAttribute('data-msg')) ?? ''
    const receiptId = (await receipt.getAttribute('data-msg')) ?? ''
    const offerId = (await offer.getAttribute('data-msg')) ?? ''

    const shown = await settledOrder(page)
    expect(shown.indexOf(own), "SPEC: the owner's line is shown").toBeGreaterThanOrEqual(0)
    expect(shown.indexOf(receiptId), "SPEC: the receipt answers the owner's line").toBeGreaterThan(
      shown.indexOf(own)
    )
    expect(
      shown.indexOf(offerId),
      'SPEC: shown, the one-day offer is under its receipt'
    ).toBeGreaterThan(shown.indexOf(receiptId))

    const back = await readBack(page, shown)
    expect
      .soft(
        back.indexOf(offerId),
        'CLAIM 1: after the reload, the offer is still under its receipt'
      )
      .toBeGreaterThan(back.indexOf(receiptId))
    expect.soft(back, 'CLAIM 2: after the reload, every line is where it was shown').toEqual(shown)
    clean('the series', errs, refused)
  })

  test("one turn in one millisecond: the owner's line, its tool card and MEW's reply keep their order across a reload", async ({
    page,
    context,
  }) => {
    const refused = await localOnly(context)
    await tuesday(context)
    const errs = watch(page)
    await boot(page, { at: '' })
    await page.waitForTimeout(6_000) // the first tick's lines are in before the turn

    /* from just before the line to the turn's end: the clock holds, and ids walk down */
    const held = await page.evaluate(() => {
      const w = window as unknown as Hooks
      const t = Date.now()
      w.__e2eIdsDown = true
      w.__e2eHold = t
      return t
    })
    await say(page, ONE_TURN)
    await turnOver(page, ONE_TURN)
    const own = (await ownRow(page, ONE_TURN).getAttribute('data-msg')) ?? ''
    await expect
      .poll(
        async () => {
          const now = await shownRows(page)
          const i = now.findIndex((r) => r.id === own)
          return i >= 0 && now.slice(i + 1).some((r) => r.kind === 'mew')
        },
        { message: "SPEC: MEW's line follows the owner's", timeout: 15_000 }
      )
      .toBe(true)
    await page.waitForTimeout(500) // a line posted on the turn's last beat
    const all = await shownRows(page)
    const turn = all.slice(all.findIndex((r) => r.id === own))
    const clock = await page.evaluate(() => Date.now())
    await page.evaluate(() => {
      const w = window as unknown as Hooks
      delete w.__e2eHold
      delete w.__e2eIdsDown
    })
    note('the turn', JSON.stringify(turn))
    expect(clock, 'SPEC: the clock held through the turn').toBe(held)
    expect(turn[0]?.id, "SPEC: the turn starts at the owner's line").toBe(own)
    const kinds = turn.slice(1).map((r) => r.kind)
    expect(kinds, "SPEC: a tool card answered the owner's line").toContain('tool')
    expect(kinds, "SPEC: and a line of MEW's").toContain('mew')
    const ids = turn.map((r) => r.id)
    expect(
      [...ids].sort(),
      "SPEC: the turn's ids sort in another order than shown (a stamp tie reads back so)"
    ).not.toEqual(ids)

    const shown = await settledOrder(page)
    const from = shown.indexOf(own)
    expect(shown.slice(from, from + ids.length), "SPEC: the turn's lines read as they did").toEqual(
      ids
    )

    const back = await readBack(page, shown)
    expect
      .soft(
        back.filter((id) => ids.includes(id)),
        "CLAIM 3: after the reload, the owner's line, its tool card and MEW's reply as shown"
      )
      .toEqual(ids)
    expect.soft(back, 'CLAIM 4: after the reload, every line is where it was shown').toEqual(shown)
    clean('one turn', errs, refused)
  })
})
