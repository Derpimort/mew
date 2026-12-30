/* Task 161 (#338), through the built app, keyless: a move on a series honours the scope word
   typed with it, and the receipt says what moved and what stayed. The browser half of
   state/__tests__/series-move-161.test.ts (each scope word, a named day, the bare move's one
   ask, "undo that"), on a series made in the chat ("repeat pottery every day at 19:30") rather
   than one written into the store; counts are read from IndexedDB. The clock is a Tuesday at
   09:40 (the seed has a block running then), so Thursday is two days on, as in those rows: "from
   Thursday on" leaves today's and Wednesday's at 19:30. 19:30-20:30 and 20:30-21:30 are clear of
   the seed on every day (its latest block ends at 19:00). Written by ui-tester-drag while local
   runs were paused: CI's e2e job is its first run. */

import { test, expect, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { boot } from './helpers'

interface Row {
  id: string
  role: string
  body?: string
  ts: number
}
interface Block {
  id: string
  title: string
  dayKey: string
  startMin: number
  status?: string
  recurringBlockId?: string
}

const SERIES = 'repeat pottery every day at 19:30'
const ASK = '"pottery" repeats — which do you mean?'
const CHIPS = ['just this one', 'this & the ones after', 'the whole series']

/** One clock, running: this week's Tuesday at 09:40 (the next one when today is past it), in
    the page's own time zone, for every page of the context. No `?t=`. */
const tuesdayClock = (context: BrowserContext) =>
  context.addInitScript({
    content: `(() => {
  const Real = Date
  const t0 = ${Date.now()}
  const at = new Real(t0)
  at.setDate(at.getDate() + ((2 - at.getDay() + 7) % 7))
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
/** every host but this one's is refused; what was asked for is kept */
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
/** page errors and console errors from the first load (a refused outside request's own line
    aside, counted in `refused`) */
function watch(p: Page) {
  const w = { pageErrors: [] as string[], consoleErrors: [] as string[] }
  p.on('pageerror', (e) => w.pageErrors.push(e.message))
  p.on('console', (m) => {
    const at = m.location().url
    const outside = /^https?:/.test(at) && !/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(at)
    if (m.type() === 'error' && !outside) w.consoleErrors.push(m.text())
  })
  return w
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
const chat = async (p: Page) => (await table<Row>(p, 'chat')).sort((a, b) => a.ts - b.ts)
/** the bodies stored after the owner's newest line `text` (by ts, ties included: a reply said
    in the same turn can share the millisecond, and a tie sorts by the random id) */
async function after(p: Page, text: string) {
  const rows = await chat(p)
  const own = rows.filter((m) => m.role === 'user' && m.body === text).at(-1)
  return own ? rows.filter((m) => m.id !== own.id && m.ts >= own.ts).map((m) => m.body ?? '') : []
}
/** the reply to `text` that matches `re`, once stored */
async function answer(p: Page, text: string, re: RegExp) {
  await expect
    .poll(async () => (await after(p, text)).some((x) => re.test(x)), {
      message: `"${text}" -> ${re}`,
    })
    .toBe(true)
  return (await after(p, text)).find((x) => re.test(x))!
}
const pottery = async (p: Page) =>
  (await table<Block>(p, 'blocks'))
    .filter((b) => b.title === 'pottery' && b.status !== 'removed')
    .sort((a, b) => a.dayKey.localeCompare(b.dayKey))
/** the pottery blocks by start, "19:30" -> how many */
const byTime = async (p: Page) =>
  (await pottery(p)).reduce<Record<string, number>>((n, b) => {
    const k = `${Math.floor(b.startMin / 60)}:${String(b.startMin % 60).padStart(2, '0')}`
    return { ...n, [k]: (n[k] ?? 0) + 1 }
  }, {})
const weekday = (dayKey: string) => new Date(`${dayKey}T12:00`).getDay()

async function say(page: Page, text: string) {
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(text)
  await box.press('Enter')
  await expect(page.locator('.mew-thinking')).toHaveCount(0, { timeout: 15_000 })
}
const chipIn = (r: Locator, label: string) => r.getByRole('button', { name: `choose ${label}` })

/** the daily series, made in the chat: one series id, every one at 19:30, today first (a
    Tuesday), and the receipt's count is what storage holds */
async function makeSeries(page: Page) {
  const made = await answer(page, SERIES, /pottery repeats .* — \d+ blocks through /)
  const n = Number(/ — (\d+) blocks through /.exec(made)![1])
  await expect
    .poll(async () => (await pottery(page)).length, { message: 'the receipt counts it' })
    .toBe(n)
  const all = await pottery(page)
  expect(n, 'a series, not one block').toBeGreaterThan(7)
  expect(new Set(all.map((b) => b.recurringBlockId)).size, 'one series').toBe(1)
  expect(await byTime(page)).toEqual({ '19:30': n })
  expect(weekday(all[0].dayKey), 'today, a Tuesday, first').toBe(2)
  expect(weekday(all[2].dayKey), 'the third is Thursday').toBe(4)
  return { n, today: all[0].dayKey, wed: all[1].dayKey, thu: all[2].dayKey }
}

test.describe('a keyless move on a series takes its scope word, and the receipt says what stayed (#338)', () => {
  test.describe.configure({ timeout: 90_000 })
  let refused: string[] = []
  let errs: ReturnType<typeof watch>
  test.beforeEach(async ({ context, page }) => {
    await tuesdayClock(context)
    refused = await localOnly(context)
    errs = watch(page)
    await boot(page, { at: '' })
    await say(page, SERIES)
  })
  test.afterEach(() => {
    expect(errs.pageErrors, 'page errors').toEqual([])
    expect(errs.consoleErrors, 'console errors').toEqual([])
    test
      .info()
      .annotations.push({ type: 'refused outside requests', description: String(refused.length) })
  })

  for (const words of ['this and following', 'from now on']) {
    test(`"move pottery on thursday to 20:30 ${words}": Thursday and every one after it; the earlier ones keep 19:30, and the receipt says so`, async ({
      page,
    }) => {
      const { n, today, wed, thu } = await makeSeries(page)
      const line = `move pottery on thursday to 20:30 ${words}`
      await say(page, line)
      await expect.poll(() => byTime(page)).toEqual({ '19:30': 2, '20:30': n - 2 })
      const at = async (day: string) =>
        (await pottery(page)).find((b) => b.dayKey === day)!.startMin
      expect([await at(today), await at(wed), await at(thu)]).toEqual([
        19.5 * 60,
        19.5 * 60,
        20.5 * 60,
      ])
      await answer(
        page,
        line,
        new RegExp(
          `^Moved — pottery to 20:30 from Thursday on: ${n - 2} blocks through [^;]+; the earlier ones keep 19:30\\.`
        )
      )
      /* the Week shows what the line says */
      await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Week' }).click()
      const blk = (day: string) =>
        page.locator(`.wk-grid .nxb-col[data-daykey="${day}"] .nxb-blk[aria-label^="pottery, "]`)
      await expect(blk(today)).toHaveAttribute('aria-label', /^pottery, 19:30 to /)
      await expect(blk(thu)).toHaveAttribute('aria-label', /^pottery, 20:30 to /)
    })
  }

  test('"move pottery to 20:30 across the whole series": every one, and the receipt counts them', async ({
    page,
  }) => {
    const { n } = await makeSeries(page)
    const line = 'move pottery to 20:30 across the whole series'
    await say(page, line)
    await expect.poll(() => byTime(page)).toEqual({ '20:30': n })
    await answer(
      page,
      line,
      new RegExp(`^Moved — pottery to 20:30 across the whole series: ${n} blocks through `)
    )
  })

  test('"move pottery on thursday to 20:30": Thursday alone, and the receipt says the rest keeps 19:30', async ({
    page,
  }) => {
    const { n, thu } = await makeSeries(page)
    const line = 'move pottery on thursday to 20:30'
    await say(page, line)
    await expect.poll(() => byTime(page)).toEqual({ '19:30': n - 1, '20:30': 1 })
    expect((await pottery(page)).find((b) => b.startMin === 20.5 * 60)!.dayKey).toBe(thu)
    await answer(page, line, / The rest of the series keeps 19:30\./)
  })

  test('"move pottery to 20:30 just this one": one block, and the receipt says the rest keeps 19:30', async ({
    page,
  }) => {
    const { n } = await makeSeries(page)
    const line = 'move pottery to 20:30 just this one'
    await say(page, line)
    await expect.poll(() => byTime(page)).toEqual({ '19:30': n - 1, '20:30': 1 })
    await answer(page, line, / The rest of the series keeps 19:30\./)
  })

  test('"move pottery to 20:30" on the series moves nothing and asks once; "the whole series" moves them all and asks no more', async ({
    page,
  }) => {
    const { n } = await makeSeries(page)
    const line = 'move pottery to 20:30'
    await say(page, line)
    await expect.poll(() => after(page, line), { message: 'the one ask' }).toContain(ASK)
    expect(await byTime(page), 'nothing moved on the ask').toEqual({ '19:30': n })
    const ask = page.locator('.session-scroll [data-msg]', { hasText: ASK }).last()
    for (const c of CHIPS) await expect(chipIn(ask, c), c).toBeEnabled()
    const askTs = (await chat(page)).find((m) => m.body === ASK)!.ts
    await chipIn(ask, 'the whole series').click()
    await expect.poll(() => byTime(page)).toEqual({ '20:30': n })
    const since = async () =>
      (await chat(page)).filter((m) => m.role === 'mew' && m.ts >= askTs).map((m) => m.body ?? '')
    await expect
      .poll(async () =>
        (await since()).some((x) => /^Moved — pottery to 20:30 across the whole series: /.test(x))
      )
      .toBe(true)
    expect(
      (await chat(page)).filter((m) => m.body === ASK),
      'asked once'
    ).toHaveLength(1)
  })

  test('"undo that" after the whole series, and after this and following, puts every one back at 19:30 in its one series', async ({
    page,
  }) => {
    const { n } = await makeSeries(page)
    await say(page, 'move pottery to 20:30 across the whole series')
    await expect.poll(() => byTime(page)).toEqual({ '20:30': n })
    await say(page, 'undo that')
    await expect.poll(() => byTime(page)).toEqual({ '19:30': n })
    await say(page, 'move pottery on thursday to 20:30 this and following')
    await expect.poll(() => byTime(page)).toEqual({ '19:30': 2, '20:30': n - 2 })
    await say(page, 'undo that')
    await expect.poll(() => byTime(page)).toEqual({ '19:30': n })
    expect(new Set((await pottery(page)).map((b) => b.recurringBlockId)).size, 'one series').toBe(1)
  })
})
