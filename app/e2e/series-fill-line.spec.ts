/* PR #389 (task 186): the first start's series fill says what it added, once, with one chip,
   and a day the owner removed stays removed. Its browser walk, keyless, on the built app; the
   store's rows are series-fill.test.ts's (task 186's describe) and seriesFill.test.ts's.

   The profile: the RC boots once (the tables at its schema, the tour skipped), then, with MEW
   closed (a same-origin blank page), its tables are given an older MEW's week, the way
   sample-history-185.spec.ts gives its profile:
   - blocks: the owner's "Desk tidy" today at 16:00 (so the start finds their week and seeds no
     demo), and a weekly series, "Gym" every Monday at 18:00, made by an older MEW 10 weeks back:
     53 Mondays from that day (an older MEW made a series through 52 weeks from its first day), all
     open, with no end date. For case 2, its last two Mondays were removed one at a time: those two
     blocks are not there, and the rule has no end date;
   - settings: the RC's own, with no fill mark (no `seriesFill`, as an older MEW kept none) and
     sustenance off (no meal lands near the series), as series-fill.test.ts boots its store.
   The clock: Monday 2026-06-08 at 09:40 (series-fill.test.ts's Monday), on a shifted Date set by an
   init script, running; the first boot's dial counts the seed's 9:00 block. So the series was made
   on Monday 2026-03-30, the older MEW made it through Monday 2027-03-29, and the fill brings it to
   Monday 2027-06-07, today plus 52 weeks: ten Mondays more. Every host but this one is refused.

   The cases (the PR body's "The line, once"):
   1. at the first start, one line: the series now runs through Monday 7 June 2027, with ten more
      blocks; one lasting chip, [end it where it was];
   2. the last two Mondays, removed one at a time, stay removed after the fill, and the ten come
      after them;
   3. the tap: the ten added blocks (all open) come off, every block of the series ends on its last
      Monday left, and a second start adds nothing and says nothing;
   4. "undo that" right after the tap brings the ten back;
   5. "undo that" as the next message, with no tap, takes the fill back: the week before it, each
      block of the series ending on its last Monday;
   6. a hover on the chip draws what comes off: the Focus panel's preview line names each added
      block with "comes off".
   "A second start says nothing" (3) is read after a fence: the planner chunk, which the start
   loads and which the line waits for (store.ts afterPlanner), is imported in the page by the same
   URL, so its import resolves after the app's own, and any line owed is posted by then. Written by
   ui-tester-putback while local runs were paused: CI's e2e job is its first run. */

import { test, expect, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { boot } from './helpers'

const TODAY = '2026-06-08' // a Monday
/** the Monday `n` weeks from today (UTC arithmetic: day keys only) */
const keyIn = (n: number) => {
  const [y, m, d] = TODAY.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + 7 * n)).toISOString().slice(0, 10)
}
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => keyIn(from + i))
/** what the older MEW made: 53 Mondays from 10 weeks back; and what the fill adds after them */
const MADE = range(-10, 42)
const ADDED = range(43, 52)
const LAST_MADE = keyIn(42)
const SERIES = 'gym-older'

/* the words, exact (seriesWords.ts at b2d639e: fillLine, endFillLine) */
const LINE =
  'A series from before this update now runs through Monday 7 June 2027, with ten more blocks.'
const END = 'end it where it was'
const ENDED = 'Ended where it was: ten blocks came off, and "undo that" brings them back.'
const FROM_BEFORE = /from before this update/
const UNDONE = /^Undone — /

interface Row {
  id: string
  role: string
  body?: string
  ts: number
  choices?: { id: string; label: string; lasting?: boolean }[]
}
interface Block {
  id: string
  title: string
  dayKey: string
  startMin: number
  endMin: number
  status: string
  recurringBlockId?: string
  rrule?: { freq: string; interval: number; until?: string; byday?: string[] }
}

/** a table of the profile's IndexedDB ("mew"), read-only, as stored */
function table<T>(p: Page, name: 'chat' | 'blocks'): Promise<T[]> {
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
const settings = (p: Page) =>
  p.evaluate(
    () =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const get = db.transaction('kv', 'readonly').objectStore('kv').get('settings')
          get.onsuccess = () => {
            db.close()
            resolve((get.result?.value ?? {}) as Record<string, unknown>)
          }
          get.onerror = () => {
            db.close()
            reject(get.error)
          }
        }
      })
  )
const chat = async (p: Page) => (await table<Row>(p, 'chat')).sort((a, b) => a.ts - b.ts)
const said = async (p: Page, body: string | RegExp) =>
  (await chat(p)).filter((m) =>
    typeof body === 'string' ? m.body === body : body.test(m.body ?? '')
  )
/** the bodies stored after the owner's newest line `text` (ties by ts included) */
async function after(p: Page, text: string) {
  const rows = await chat(p)
  const own = rows.filter((m) => m.role === 'user' && m.body === text).at(-1)
  return own ? rows.filter((m) => m.id !== own.id && m.ts >= own.ts).map((m) => m.body ?? '') : []
}
/** the series' blocks on disk */
const series = async (p: Page) =>
  (await table<Block>(p, 'blocks'))
    .filter((b) => b.recurringBlockId === SERIES)
    .sort((a, b) => a.dayKey.localeCompare(b.dayKey))
const seriesDays = async (p: Page) => (await series(p)).map((b) => b.dayKey)
/** the series' blocks as "id|day|until", for a before-and-after */
const seriesRows = async (p: Page) =>
  (await series(p)).map((b) => `${b.id}|${b.dayKey}|${b.rrule?.until ?? '-'}`)
/** the days whose block's rule does not end on `until` (none: every block ends there) */
const notEndingOn = async (p: Page, until: string | undefined) =>
  (await series(p)).filter((b) => b.rrule?.until !== until).map((b) => b.dayKey)

/** page errors, console errors */
function watch(p: Page) {
  const w = { pageErrors: [] as string[], consoleErrors: [] as string[] }
  p.on('pageerror', (e) => w.pageErrors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') w.consoleErrors.push(m.text())
  })
  return w
}
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]'])
async function localOnly(context: BrowserContext) {
  const refused: string[] = []
  await context.route(
    (url) => !LOCAL.has(url.hostname),
    (route) => {
      refused.push(route.request().url())
      return route.abort('blockedbyclient')
    }
  )
  await context.route('**/__blank', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>blank</title>' })
  )
  return refused
}
/** Monday 2026-06-08 09:40 in the page's own time zone when the test starts, and running */
const monday = (context: BrowserContext) =>
  context.addInitScript({
    content: `(() => {
  const Real = Date
  const t0 = ${Date.now()}
  const at = new Real(2026, 5, 8, 9, 40, 0, 0)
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

/** the app is up once Focus's now panel paints (it paints NOW or NEXT alike), the loader is gone
    and no tour is open */
async function started(page: Page) {
  await expect(page.getByRole('region', { name: 'Current time slot' })).toBeVisible({
    timeout: 15_000,
  })
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.ob-scrim')).toHaveCount(0)
}

/** the chat row whose body (its paragraph: the row's text starts with "mew ❯") holds `text` */
const lineWith = (p: Page, text: string | RegExp): Locator =>
  p.locator('.session-scroll [data-msg]', { has: p.locator('p', { hasText: text }) }).last()
const chipIn = (r: Locator, label: string) =>
  r.getByRole('button', { name: `choose ${label}`, exact: true })

/** the planner chunk's URL, once this page has loaded it (resource timing) */
const plannerUrl = (p: Page) =>
  p.evaluate(
    () =>
      performance
        .getEntriesByType('resource')
        .map((e) => e.name)
        .find((name) => /\/assets\/dayProposal-[^/?]+\.js/.test(name)) ?? null
  )

/** With MEW closed: the older MEW's week (see the head of this file), then the first start on the
    RC. Returns the planner chunk's URL, read on the RC's own first boot (a fresh context, so the
    chunk came over the wire), for the fence below. */
async function olderStart(page: Page, { removedTail = false } = {}) {
  await boot(page, { at: '' })
  await expect
    .poll(async () => (await settings(page)).hasSeenOnboarding, { message: 'the tour is saved' })
    .toBe(true)
  await expect
    .poll(() => plannerUrl(page), { message: 'the first boot loads the planner chunk' })
    .not.toBeNull()
  const planner = (await plannerUrl(page))!
  await page.goto('/__blank')
  const days = removedTail ? MADE.slice(0, -2) : MADE
  const wrote = await page.evaluate(
    ({ today, days, series }) =>
      new Promise<boolean>((resolve, reject) => {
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
        const gym = days.map((day, n) => ({
          ...base,
          id: `${series}-made-${n}`,
          title: 'Gym',
          tag: 'private',
          dayKey: day,
          startMin: 18 * 60,
          endMin: 19 * 60,
          recurringBlockId: series,
          rrule: { freq: 'WEEKLY', interval: 1, byday: ['MO'] },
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
          let had = false
          const get = kv.get('settings')
          get.onsuccess = () => {
            const value = { ...((get.result?.value ?? {}) as Record<string, unknown>) }
            had = value.hasSeenOnboarding === true
            delete value.seriesFill
            value.sustenance = 'off'
            kv.put({ key: 'settings', value })
          }
          tx.oncomplete = () => {
            db.close()
            resolve(had)
          }
          tx.onerror = () => {
            db.close()
            reject(tx.error)
          }
        }
      }),
    { today: TODAY, days, series: SERIES }
  )
  expect(wrote, "the profile is the RC's, the tour seen").toBe(true)
  await page.goto('/')
  await started(page)
  await expect(lineWith(page, LINE), 'the first start says what it added').toBeVisible({
    timeout: 20_000,
  })
  return planner
}

/** A fence after a start: the planner chunk imported in the page by the URL the app imports it by.
    The app asked for it during hydrate, before the app painted, so its own import resolves first
    and runs what waited for it (a line owed is posted then). Two frames for the render, and a
    second for the chat row's write. A string, so the test's own build leaves `import()` alone. */
async function plannerIn(page: Page, url: string) {
  await page.evaluate(
    `import(${JSON.stringify(url)}).then(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))`
  )
  await page.waitForTimeout(1000)
}

async function say(page: Page, text: string) {
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(text)
  await box.press('Enter')
  await expect(page.locator('.mew-thinking')).toHaveCount(0, { timeout: 15_000 })
}
/** `text` typed, and a line matching `reply` among the lines after it */
async function answer(page: Page, text: string, reply: RegExp) {
  await say(page, text)
  await expect
    .poll(() => after(page, text), { message: `"${text}" → ${reply}` })
    .toContainEqual(expect.stringMatching(reply))
}
/** the chip tapped, and its reply on disk */
async function tapEnd(page: Page) {
  await chipIn(lineWith(page, LINE), END).click()
  await expect
    .poll(async () => (await said(page, ENDED)).length, { message: "the tap's reply" })
    .toBe(1)
}

test.describe("#389 (task 186): the first start's series fill says what it added, once, with one chip", () => {
  test.describe.configure({ timeout: 120_000 })
  let errs: ReturnType<typeof watch>
  let refused: string[]
  test.beforeEach(async ({ context, page }) => {
    refused = await localOnly(context)
    await monday(context)
    errs = watch(page)
  })
  test.afterEach(() => {
    expect(errs.pageErrors, 'page errors').toEqual([])
    expect(errs.consoleErrors, 'console errors').toEqual([])
    expect(refused, 'requests to another host').toEqual([])
  })

  test('(1) an older series: at the first start one line says through which day and how many more, with one lasting chip', async ({
    page,
  }) => {
    await olderStart(page)
    const line = lineWith(page, LINE)
    await expect(line.locator('.chip-choices button'), 'one chip').toHaveCount(1)
    await expect(chipIn(line, END)).toBeEnabled()
    /* the ten after the older MEW's last Monday, through today plus 52 weeks */
    await expect
      .poll(() => seriesDays(page), { message: 'the series on disk' })
      .toEqual([...MADE, ...ADDED])
    /* said once, on disk, with its one lasting chip */
    await expect.poll(async () => (await said(page, LINE)).length, { message: 'the line' }).toBe(1)
    const [row] = await said(page, LINE)
    expect(
      row.choices?.map((c) => [c.label, c.lasting]),
      'its chip, lasting'
    ).toEqual([[END, true]])
    expect(await said(page, FROM_BEFORE), 'one line of its kind').toHaveLength(1)
  })

  test('(2) the last two Mondays, removed one at a time, stay removed after the fill', async ({
    page,
  }) => {
    await olderStart(page, { removedTail: true })
    /* the two removed Mondays are not back; the ten come after them */
    await expect
      .poll(() => seriesDays(page), { message: 'the series on disk' })
      .toEqual([...MADE.slice(0, -2), ...ADDED])
    const days = await seriesDays(page)
    expect(
      [keyIn(41), keyIn(42)].filter((d) => days.includes(d)),
      'the removed Mondays'
    ).toEqual([])
    await expect
      .poll(async () => (await said(page, LINE)).length, { message: 'the line names the ten' })
      .toBe(1)
  })

  test('(3) the tap: the added blocks come off, the series ends on its last Monday left, and a second start adds nothing and says nothing', async ({
    page,
  }) => {
    const planner = await olderStart(page)
    await expect
      .poll(() => seriesDays(page), { message: 'the fill on disk' })
      .toEqual([...MADE, ...ADDED])
    await tapEnd(page)
    await expect
      .poll(() => seriesDays(page), { message: 'the ten came off, on disk' })
      .toEqual(MADE)
    await expect
      .poll(() => notEndingOn(page, LAST_MADE), {
        message: `every block of the series ends on ${LAST_MADE}`,
      })
      .toEqual([])
    await expect(
      lineWith(page, LINE).getByRole('button', { name: `${END} — picked`, exact: true }),
      'the chip, spent'
    ).toBeDisabled()

    /* a second start */
    const before = await seriesRows(page)
    await page.reload()
    await started(page)
    await plannerIn(page, planner)
    expect(await seriesRows(page), 'a second start adds nothing').toEqual(before)
    expect(await said(page, FROM_BEFORE), 'and says nothing').toHaveLength(1)
    expect(await said(page, ENDED), 'nor the reply again').toHaveLength(1)
  })

  test('(4) "undo that" right after the tap brings the blocks back', async ({ page }) => {
    await olderStart(page)
    await tapEnd(page)
    await expect.poll(() => seriesDays(page), { message: 'the ten came off' }).toEqual(MADE)
    await answer(page, 'undo that', UNDONE)
    await expect
      .poll(() => seriesDays(page), { message: 'the ten are back, on disk' })
      .toEqual([...MADE, ...ADDED])
    expect(await notEndingOn(page, undefined), 'and the series has no end date again').toEqual([])
  })

  test('(5) "undo that" as the next message, with no tap, takes the fill back', async ({
    page,
  }) => {
    await olderStart(page)
    await expect
      .poll(() => seriesDays(page), { message: 'the fill on disk' })
      .toEqual([...MADE, ...ADDED])
    await answer(page, 'undo that', UNDONE)
    await expect
      .poll(() => seriesDays(page), { message: 'the week before the fill, on disk' })
      .toEqual(MADE)
    await expect
      .poll(() => notEndingOn(page, LAST_MADE), {
        message: `every block of the series ends on ${LAST_MADE}`,
      })
      .toEqual([])
  })

  test('(6) a hover on the chip draws what comes off', async ({ page }) => {
    await olderStart(page)
    const chip = chipIn(lineWith(page, LINE), END)
    await expect(chip).toBeEnabled()
    /* nothing pointed at, nothing focused: nothing drawn */
    await page.mouse.move(1, 1)
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    const drawn = page.locator('.focus-now .focus-preview-item[data-ghost="touch"]')
    expect(await drawn.count(), 'nothing drawn before the hover').toBe(0)
    await chip.hover()
    /* the Focus panel's preview line: each added block, by its title, with what the tap does */
    await expect(drawn, 'the ten blocks that come off').toHaveCount(ADDED.length)
    await expect(drawn.first()).toBeVisible()
    expect(await drawn.allTextContents()).toEqual(ADDED.map(() => 'Gym: comes off'))
  })
})
