/* Task 86: a rule said in plain talk, keyless, is kept as the rule its documented form makes. The
   store's rows are keyless-rules-86.test.ts's; this drives the six sentences through the built app,
   keyless, in order, on the seeded week, and reads them back in the memory console.

   The clock: Monday 2026-09-14 at 09:40, on a shifted Date set by an init script, running from
   there (no `?d=`: a `?d=` URL rolls the day at the first tick). Monday, so the weekly series the
   fifth sentence makes has its Tuesday in the week on screen. Every host but this one is refused.
   Written while local runs were paused: CI's e2e job is its first run. */

import { test, expect, type BrowserContext, type Page } from '@playwright/test'
import { boot } from './helpers'

const TUE = '2026-09-15'

const A = 'fitness is my top priority, then paperwork, then work'
const B = 'lunch is 45 minutes, any time between 11:00 and 13:30'
const C = 'I stop work at 16:45'
const D = 'fitness 3 times a week, 40 min'
const E = 'team sync tuesdays 10:00'
const F = 'paperwork after partner time'

/* the receipts (rules.ts runIntent 'remember' and 'priorities', executors.ts execRemember and
   execPlan's weekly branch): what was kept, and the way back */
const SAID: [string, RegExp][] = [
  [A, /^Priorities set.* "Undo that" puts them back as they were\.$/],
  [B, /^Remembered — .*11:00.*13:30.* "undo that" takes it back\.$/],
  [C, /^Remembered — .*16:45.* "undo that" takes it back\.$/],
  [
    D,
    /^Remembered — fitness about 3 sessions a week, 40 min a session\..*"undo that" takes both back\.$/,
  ],
  [
    E,
    /team sync repeats each Tuesday at 10:00 for 1h, the length a weekly block takes when none is said[\s\S]*"undo that" takes the series back\./,
  ],
  [F, /^Remembered — .*partner time.* "undo that" takes it back\.$/],
]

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

test('task 86: six rules said in plain talk, keyless, are kept as rules and shown in the console', async ({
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

  /* each sentence in order: its receipt, and no "When should it live?" (the inbox's ask) */
  for (const [text, receipt] of SAID) {
    await say(page, text)
    await expect
      .poll(async () => (await after(page, text)).some((x) => receipt.test(x)), {
        message: `"${text}" → ${receipt}`,
      })
      .toBe(true)
    const lines = await after(page, text)
    expect(
      lines.filter((x) => /When should it live/.test(x)),
      `"${text}" goes to no inbox`
    ).toEqual([])
  }
  expect(
    (await table<{ id: string }>(page, 'captures')).length,
    'the inbox holds what it held'
  ).toBe(inbox)

  /* e is blocks, not a rule: the series' Tuesday in this week, 10:00 to 11:00 */
  const sync = (await table<Block>(page, 'blocks')).filter(
    (b) => b.title.toLowerCase() === 'team sync' && b.dayKey === TUE
  )
  expect(
    sync.map((b) => [b.startMin, b.endMin]),
    'team sync on Tuesday at 10:00 for 1h'
  ).toEqual([[600, 660]])

  /* "what are my rules" reads them back by kind, each as the console words
     it (task 107) */
  await say(page, 'what are my rules')
  for (const line of [
    'Flexible pieces: lunch → 45 min, starting between 11:00 and 13:30',
    'Fixed times: work stop → starts 16:45',
  ]) {
    await expect
      .poll(async () => (await after(page, 'what are my rules')).some((x) => x.includes(line)), {
        message: `"what are my rules" says ${line}`,
      })
      .toBe(true)
  }

  /* the memory console: each rule's row, in the owner's words */
  await page.getByRole('button', { name: 'settings', exact: true }).click()
  const card = page.locator('[data-card="memory"]')
  await expect(card).toHaveCount(1, { timeout: 15_000 })
  const rows = (match: string, stated: string) =>
    card.locator(`[data-claim="stated"][data-match="${match}"]`, {
      hasText: `you told me: "${stated}"`,
    })
  for (const match of ['fitness', 'paperwork', 'work'])
    await expect(rows(match, A), `${match} ranked from "${A}"`).toHaveCount(1)
  await expect(rows('lunch', B), 'the flexible lunch').toHaveCount(1)
  await expect(rows('lunch', B).locator('.rs')).toContainText('11:00')
  await expect(rows('work stop', C), 'the work stop').toHaveCount(1)
  await expect(rows('work stop', C).locator('.rs')).toContainText('16:45')
  await expect(rows('fitness', D), 'the budget and the length, two rows').toHaveCount(2)
  await expect(rows('paperwork', F), 'the ordering').toHaveCount(1)
  await expect(rows('paperwork', F).locator('.rs')).toContainText('partner time')
  await expect(
    card.locator('[data-claim="stated"]', { hasText: E }),
    'the series is blocks, no rule'
  ).toHaveCount(0)

  expect(pageErrors, 'page errors').toEqual([])
  expect(consoleErrors, 'console errors').toEqual([])
  expect(refused, 'requests to another host').toEqual([])
})
