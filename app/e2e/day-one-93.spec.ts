/* Task 93: three first-day sentences, keyless, on a fresh profile: "fitness at 6pm" places fitness
   today at 18:00, a bare "done" names it and leaves it open (it has not started), and "make it
   4pm" moves that block to 16:00. The store's rows are day-one-93.test.ts's and
   day-one-93b.test.ts's; this drives the same lines through the built app. Those rows start
   from an empty week; a fresh profile here starts on the sample week, which holds 16:00 (the
   Walk) and 18:00, so both times land over held time and the receipts may carry its notes.

   The clock: Monday 2026-09-14 at 09:40, on a shifted Date set by an init script, running from
   there (no `?d=`: a `?d=` URL rolls the day at the first tick). Every host but this one is
   refused. Written while local runs were paused: CI's e2e job is its first run. */

import { test, expect, type BrowserContext, type Page } from '@playwright/test'
import { boot } from './helpers'

const TODAY = '2026-09-14'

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
  endMin: number
  status: string
}

/** a table of the profile's IndexedDB ("mew"), read-only, as stored */
function table<T>(p: Page, name: 'chat' | 'blocks' | 'captures'): Promise<T[]> {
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
/** the bodies stored after the owner's newest line `text` (a reply said in the same turn can carry
    the same ts) */
async function after(p: Page, text: string) {
  const rows = (await table<Row>(p, 'chat')).sort((a, b) => a.ts - b.ts)
  const own = rows.filter((m) => m.role === 'user' && m.body === text).at(-1)
  return own ? rows.filter((m) => m.id !== own.id && m.ts >= own.ts).map((m) => m.body ?? '') : []
}
async function say(page: Page, text: string) {
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(text)
  await box.press('Enter')
  await expect(page.locator('.mew-thinking')).toHaveCount(0, { timeout: 15_000 })
}
/** today's fitness blocks: [id, start, status] */
async function fitness(p: Page) {
  return (await table<Block>(p, 'blocks'))
    .filter((b) => b.title.toLowerCase() === 'fitness' && b.dayKey === TODAY)
    .map((b) => [b.id, b.startMin, b.status] as const)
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
  return refused
}
/** Monday 2026-09-14 09:40 in the page's own time zone when the test starts, and running */
const monday = (context: BrowserContext) =>
  context.addInitScript({
    content: `(() => {
  const Real = Date
  const t0 = ${Date.now()}
  const at = new Real(2026, 8, 14, 9, 40, 0, 0)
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

test('task 93: "fitness at 6pm", then "done", then "make it 4pm", keyless on a fresh profile', async ({
  context,
  page,
}) => {
  test.setTimeout(90_000)
  const refused = await localOnly(context)
  await monday(context)
  const pageErrors: string[] = []
  const consoleErrors: string[] = []
  page.on('pageerror', (e) => pageErrors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text())
  })
  await boot(page, { at: '' })
  expect(
    await page.evaluate(() => {
      const d = new Date()
      return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours()]
    }),
    "the clock took: Monday 2026-09-14, 9 o'clock"
  ).toEqual([2026, 9, 14, 9])
  const inbox = (await table<{ id: string }>(page, 'captures')).length

  /* 1. the block, today at 18:00 */
  await say(page, 'fitness at 6pm')
  await expect
    .poll(async () => (await fitness(page)).filter(([, start]) => start === 18 * 60).length, {
      message: '"fitness at 6pm" holds fitness today at 18:00',
    })
    .toBe(1)
  const [[id]] = (await fitness(page)).filter(([, start]) => start === 18 * 60)

  /* 2. a bare "done" names it, and it stays open: it starts at 18:00 */
  await say(page, 'done')
  await expect
    .poll(async () => (await after(page, 'done')).some((x) => /starts at 18:00/.test(x)), {
      message: '"done" says when fitness starts',
    })
    .toBe(true)
  expect(
    (await fitness(page)).find(([b]) => b === id),
    'fitness is still open at 18:00'
  ).toEqual([id, 18 * 60, 'open'])

  /* 3. "make it 4pm" moves that block to 16:00, the same day */
  await say(page, 'make it 4pm')
  await expect
    .poll(async () => (await fitness(page)).find(([b]) => b === id)?.[1], {
      message: '"make it 4pm" moves fitness to 16:00',
    })
    .toBe(16 * 60)
  /* the move's own receipt, not any later line that names 16:00 (the Walk is there) */
  await expect
    .poll(
      async () =>
        (await after(page, 'make it 4pm')).some((x) =>
          /^Moved — fitness now lives today at 16:00/i.test(x)
        ),
      { message: 'the receipt says fitness now lives today at 16:00' }
    )
    .toBe(true)

  /* nothing went to the inbox, and no line asked where one should live */
  for (const text of ['fitness at 6pm', 'done', 'make it 4pm'])
    expect(
      (await after(page, text)).filter((x) => /When should it live/.test(x)),
      `"${text}" goes to no inbox`
    ).toEqual([])
  expect(
    (await table<{ id: string }>(page, 'captures')).length,
    'the inbox holds what it held'
  ).toBe(inbox)

  expect(pageErrors, 'page errors').toEqual([])
  expect(consoleErrors, 'console errors').toEqual([])
  expect(refused, 'requests to another host').toEqual([])
})
