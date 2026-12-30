/* Task 213, case 8 (SWEEP 12 #8; #342, #300, #319): a way-back tap after a reload puts back only
   its slot, and what changed since stays. The unit row (mover-way-back.test.ts:208) runs
   through fakeDb, which keeps the chip's row by reference; here the row, its preview and the
   week come back from real IndexedDB after a reload before the tap.
   The clock is 11:40 today: Team standup (11:30–12:00) is the running block, so its card offers
   "Done — a mew". The check-off is on the card because a check-off typed in chat would be a
   newer user message, which leaves the way-back chip inert (it is not a lasting one). At 09:40
   a later block's card offers only "Start now", which moves it.
   Seed, each part proved before the assert:
   - the sample teaches no standing rule (no preference rows), so Lunch has no usual time and
     can move (an anchor is never moved: mover.ts ownStarts);
   - "block 1h for report today at 13:00" puts report at 13:00–14:00 and moves Lunch out of its
     way, and the line "Moved Lunch, away from screen to … to make room for report." carries its
     one chip;
   - Team standup is done, and after the reload it is still done, Lunch is still where the
     mover put it, and the chip is live.
   Then the tap: Lunch is at 13:00–13:45 again, report at 13:00–14:00, Team standup done, and
   every other block as it was before the tap. A second reload shows the same week, with the
   chip picked. One shifted Date for the context (11:40 today, running; no ?t), every
   non-local host refused, 0 page errors and 0 console errors. Written by ui-tester-drag while
   local runs were paused: CI's e2e job is its first run. */

import { test, expect, type BrowserContext, type Page } from '@playwright/test'
import { boot } from './helpers'

interface Block {
  id: string
  title: string
  dayKey: string
  startMin: number
  endMin: number
  status: string
}
interface Row {
  id: string
  role: string
  body?: string
  choices?: { id: string; label: string; picked?: boolean }[]
}
type AnyRow = Record<string, unknown>

const LUNCH = 'Lunch, away from screen'
const STANDUP = 'Team standup'
const REPORT = 'report'
/* the mover's chip: "put <the block's name> back" (mover.ts driftBackOffer) */
const CHIP = `put ${LUNCH} back`
const DRIFT_BACK = 'drift-back'

/** One clock, running, for every page of the context: 11:40 today at the test's start, in the
    page's own time zone (Team standup runs then). No `?t=`, so the clock goes on through a
    reload. */
const oneClock = (context: BrowserContext) =>
  context.addInitScript({
    content: `(() => {
  const Real = Date
  const t0 = ${Date.now()}
  const at = new Real(t0)
  at.setHours(11, 40, 0, 0)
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

/** a table of the profile's IndexedDB ("mew"), read raw, as stored */
function table<T>(p: Page, name: 'blocks' | 'chat' | 'memory'): Promise<T[]> {
  return p.evaluate(
    (name) =>
      new Promise<unknown[]>((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const get = db.transaction(name, 'readonly').objectStore(name).getAll()
          get.onsuccess = () => {
            db.close()
            resolve(get.result)
          }
          get.onerror = () => {
            db.close()
            reject(get.error)
          }
        }
      }),
    name
  ) as Promise<T[]>
}
const blocks = (p: Page) => table<Block>(p, 'blocks')
/** the one block with this title (the sample has one Lunch and one Team standup, both today) */
function one(rows: Block[], title: string): Block {
  const found = rows.filter((b) => b.title.toLowerCase() === title.toLowerCase())
  expect(
    found.map((b) => b.title),
    `one "${title}"`
  ).toHaveLength(1)
  return found[0]
}
const slot = (b: Block) => `${b.dayKey} ${b.startMin}-${b.endMin} ${b.status}`
/** the week as the way back may touch it: each block's title, slot and status, by id */
const week = (rows: Block[]) => rows.map((b) => `${b.id} ${b.title} ${slot(b)}`).sort()
/** the chat row that carries the mover's chip */
async function chipRow(p: Page): Promise<Row> {
  const rows = (await table<Row>(p, 'chat')).filter((m) =>
    m.choices?.some((c) => c.id === DRIFT_BACK)
  )
  expect(
    rows.map((m) => m.id),
    'one row with the way back'
  ).toHaveLength(1)
  return rows[0]
}

async function say(page: Page, text: string) {
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(text)
  await box.press('Enter')
  await expect(page.locator('.mew-thinking')).toHaveCount(0, { timeout: 15_000 })
}
const view = (page: Page, name: 'Focus' | 'Week') =>
  page.getByRole('group', { name: 'View' }).getByRole('button', { name }).click()
/** the chip, live (a picked one is named "… — picked") */
const chip = (page: Page) => page.getByRole('button', { name: `choose ${CHIP}`, exact: true })
/** the app up again after a reload: no running block once Team standup is done (Lunch starts
    at 12:00 or later), so the countdown is not waited for */
async function up(page: Page) {
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.getByLabel('compose message to MEW')).toBeVisible({ timeout: 15_000 })
}

test.describe('the way back after a reload (task 213, case 8)', () => {
  test.describe.configure({ timeout: 40_000 })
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

  test("after a reload, 'put Lunch back' returns Lunch alone", async ({ page }) => {
    await boot(page, { at: '' })
    /* seed: the sample teaches no standing rule, so Lunch has no usual time */
    const memory = await table<AnyRow>(page, 'memory')
    expect(
      memory.filter((m) => m.kind === 'preference'),
      'no standing rule in the sample'
    ).toEqual([])
    const start = await blocks(page)
    const lunch = one(start, LUNCH)
    const today = lunch.dayKey
    expect(slot(lunch), 'Lunch at 13:00–13:45').toBe(`${today} 780-825 open`)
    expect(slot(one(start, STANDUP)), 'Team standup at 11:30–12:00, running').toBe(
      `${today} 690-720 open`
    )

    /* seed: report lands at 13:00, Lunch moves out of its way, and the line carries the chip */
    await say(page, `block 1h for ${REPORT} today at 13:00`)
    await expect
      .poll(async () => (await blocks(page)).some((b) => b.title.toLowerCase() === REPORT), {
        message: 'report is stored',
      })
      .toBe(true)
    const placed = await blocks(page)
    expect(slot(one(placed, REPORT)), 'report at 13:00–14:00').toBe(`${today} 780-840 open`)
    const moved = one(placed, LUNCH)
    expect(moved.id).toBe(lunch.id)
    expect(moved.dayKey, 'Lunch stays today').toBe(today)
    expect(moved.startMin, 'Lunch moved to make room').not.toBe(780)
    expect(moved.endMin <= 780 || moved.startMin >= 840, 'Lunch clear of report').toBe(true)
    await expect
      .poll(
        async () =>
          (await table<Row>(page, 'chat')).filter((m) =>
            m.choices?.some((c) => c.id === DRIFT_BACK)
          ).length,
        { message: 'the way back is stored' }
      )
      .toBe(1)
    const offer = await chipRow(page)
    expect(offer.body ?? '').toMatch(
      /^Moved Lunch, away from screen to \d{1,2}:\d{2} to make room for report\./
    )
    expect(offer.choices!.map((c) => c.label)).toEqual([CHIP])
    await expect(chip(page)).toBeEnabled()

    /* what changes since: Team standup checked off on its card */
    await view(page, 'Week')
    await page.locator(`.wk-grid .nxb-blk[aria-label^="${STANDUP}"]`).click()
    const card = page.locator('.wk-dock .nx-card', { hasText: STANDUP })
    await card.getByRole('button', { name: /done — a mew/i }).click()
    await expect
      .poll(async () => one(await blocks(page), STANDUP).status, {
        message: 'Team standup is done',
      })
      .toBe('done')

    /* the reload; the seed holds through it */
    await page.reload()
    await up(page)
    const before = await blocks(page)
    expect(one(before, STANDUP).status, 'Team standup still done after the reload').toBe('done')
    expect(slot(one(before, LUNCH)), 'Lunch still where the mover put it').toBe(slot(moved))
    expect((await chipRow(page)).choices!.find((c) => c.id === DRIFT_BACK)!.picked ?? false).toBe(
      false
    )
    await expect(chip(page), 'the chip is live after the reload').toBeEnabled()

    /* the action: the tap */
    await chip(page).click()
    await expect(
      page.locator('.session-scroll [data-msg]', {
        hasText: `Back as it was — ${LUNCH} 13:00–13:45.`,
      }),
      "the way back's line"
    ).toHaveCount(1)
    const after = await blocks(page)
    expect(slot(one(after, LUNCH)), 'Lunch back at 13:00–13:45').toBe(`${today} 780-825 open`)
    expect(slot(one(after, REPORT)), 'report still at 13:00–14:00').toBe(`${today} 780-840 open`)
    expect(one(after, STANDUP).status, 'Team standup still done').toBe('done')
    const rest = (rows: Block[]) => week(rows.filter((b) => b.id !== lunch.id))
    expect(rest(after), 'every other block as it was before the tap').toEqual(rest(before))

    /* a second reload shows the same, and the chip is picked */
    await page.reload()
    await up(page)
    expect(week(await blocks(page)), 'the same week after a second reload').toEqual(week(after))
    await expect(page.getByRole('button', { name: `${CHIP} — picked`, exact: true })).toBeDisabled()
    await expect(chip(page)).toHaveCount(0)
  })
})
