/* Task 169 (#346), through the built app, keyless: "plan <a budget> this week" is the budget's
   own ask. The PR body's browser rows: a floor still short gets its missing time across the
   days left (the receipt names each block, the Week shows them, one block now is one tap away
   with what it would do stored on its chip); the tap, then "undo that"; a cap says its ledger
   line and keeps the week, with one block now beside it; a name with no budget is one block
   today; two budgets in one line each under its own name, sharing no time, one undo; "another"
   names the budget. The week and rules are state/__tests__/budget-week-169.test.ts's own (1h of
   paperwork done, gym's sessions, 12h of work; "at least 3h of paperwork a week", "at most 20h
   of work a week", "at least 3 gym sessions a week" as preference rows), restored from a
   backup this profile downloads itself; the clock is that file's NOW, Tuesday June 9 2026 at
   08:00, one clock for the page, running; hours 9:00-18:00. Every non-local host is refused,
   0 page errors and 0 console errors after each case. Written by ui-tester-drag while local
   runs were paused: CI's e2e job is its first run. */

import { readFile } from 'node:fs/promises'
import { test, expect, type BrowserContext, type Page } from '@playwright/test'

interface Ghost {
  kind: 'add' | 'remove' | string
  title?: string
  dayKey?: string
  startMin: number
  endMin: number
  blockId?: string
}
interface Choice {
  id: string
  label: string
  preview?: { ghosts: Ghost[] }
}
interface Row {
  id: string
  role: string
  body?: string
  ts: number
  choices?: Choice[]
}
interface Block {
  id: string
  title: string
  dayKey: string
  startMin: number
  endMin: number
  status?: string
}

/* ── the week, as budget-week-169.test.ts builds it ──────────────────────── */
const [MON, TUE, WED, THU, FRI, SUN] = [8, 9, 10, 11, 12, 14].map(
  (d) => `2026-06-${String(d).padStart(2, '0')}`
)
const HOURS = { startMin: 9 * 60, endMin: 18 * 60 }
const NOW_MS = new Date(2026, 5, 9, 8, 0).getTime()
let n = 0
const rule = (match: string, spec: Record<string, unknown>) => ({
  id: `pref-${n}`,
  ts: NOW_MS - 86_400_000 + n++,
  kind: 'preference',
  dayKey: MON,
  pref: { kind: 'budget', match, value: match, stated: match, spec, source: 'stated' },
})
const RULES = () => [
  rule('paperwork', { t: 'budget', unit: 'min', floor: 180 }),
  rule('work', { t: 'budget', unit: 'min', cap: 20 * 60 }),
  rule('gym', { t: 'budget', unit: 'count', floor: 3 }),
]
const block = (
  title: string,
  dayKey: string,
  h: number,
  hours: number,
  over: Record<string, unknown> = {}
) => ({
  id: `b-${title.replace(/\s+/g, '-').toLowerCase()}-${dayKey}-${h}`,
  title,
  tag: 'private',
  dayKey,
  startMin: h * 60,
  endMin: (h + hours) * 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
  ...over,
})
/* 1h of paperwork done; the gym's three sessions are on the week; 12h of work */
const WEEK = () => [
  block('paperwork', MON, 10, 1, { status: 'done' }),
  block('Gym', MON, 7, 1, { tag: 'health', status: 'done' }),
  block('Gym', WED, 7, 1, { tag: 'health' }),
  block('Gym', FRI, 7, 1, { tag: 'health' }),
  ...[TUE, WED, THU].map((d) => block('Feature build', d, 13, 4, { tag: 'work' })),
]
/* round 3: 1h of paperwork done and one gym session done: both floors still short */
const SHORT = () => [
  block('paperwork', MON, 10, 1, { status: 'done' }),
  block('Gym', MON, 7, 1, { tag: 'health', status: 'done' }),
  ...[TUE, WED, THU].map((d) => block('Feature build', d, 13, 4, { tag: 'work' })),
]
type Fixture = { blocks: ReturnType<typeof block>[]; rules: ReturnType<typeof rule>[] }

/** One clock, running, for every page of the context: the unit file's NOW, Tuesday June 9 2026
    at 08:00, in the page's own time zone. No `?t=`. */
const tuesdayEight = (context: BrowserContext) =>
  context.addInitScript({
    content: `(() => {
  const Real = Date
  const t0 = Real.now()
  const at = new Real(2026, 5, 9, 8, 0, 0, 0)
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
    const where = m.location().url
    const outside =
      /^https?:/.test(where) && !/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(where)
    if (m.type() === 'error' && !outside) w.consoleErrors.push(m.text())
  })
  return w
}

/** a table of the profile's IndexedDB ("mew"), read-only, as stored */
function table<T>(p: Page, name: 'chat' | 'blocks' | 'memory'): Promise<T[]> {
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
const blocks = (p: Page) => table<Block>(p, 'blocks')
/** the open blocks titled `title` (any case), by day and start */
const open = async (p: Page, title: string) =>
  (await blocks(p))
    .filter((b) => b.title.toLowerCase() === title && (b.status ?? 'open') === 'open')
    .sort((a, b) => a.dayKey.localeCompare(b.dayKey) || a.startMin - b.startMin)
/** the week as the unit file reads it: title, day, span, status */
const week = async (p: Page) =>
  (await blocks(p))
    .map((b) => `${b.title}|${b.dayKey}|${b.startMin}-${b.endMin}|${b.status}`)
    .sort()
const minutes = (bs: Block[]) => bs.reduce((s, b) => s + b.endMin - b.startMin, 0)
const hm = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`
const DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
/** dayInWords for this week: "today", else the weekday */
const dayWords = (key: string) => (key === TUE ? 'today' : DOW[new Date(`${key}T12:00`).getDay()])
const span = (b: { dayKey: string; startMin: number; endMin: number }) =>
  `${dayWords(b.dayKey)} ${hm(b.startMin)}–${hm(b.endMin)}`

/** the MEW rows stored after the owner's newest line `text` (by ts, ties included) */
async function after(p: Page, text: string) {
  const rows = await chat(p)
  const own = rows.filter((m) => m.role === 'user' && m.body === text).at(-1)
  return own ? rows.filter((m) => m.id !== own.id && m.ts >= own.ts && m.role !== 'user') : []
}
/** the reply to `text` whose body `pick` takes, once stored */
async function reply(p: Page, text: string, pick: (body: string) => boolean, what: string) {
  await expect
    .poll(async () => (await after(p, text)).some((m) => pick(m.body ?? '')), { message: what })
    .toBe(true)
  return (await after(p, text)).find((m) => pick(m.body ?? ''))!
}
/** the row under the reply to `text` that offers one block now, and its chip's stored add */
async function oneNow(p: Page, text: string) {
  await expect
    .poll(
      async () =>
        (await after(p, text)).some((m) => m.choices?.some((c) => c.label === 'one block now')),
      {
        message: 'one block now is offered',
      }
    )
    .toBe(true)
  const offer = (await after(p, text)).find((m) =>
    m.choices?.some((c) => c.label === 'one block now')
  )!
  const chip = offer.choices!.find((c) => c.label === 'one block now')!
  const add = chip.preview?.ghosts.find((g) => g.kind === 'add')
  expect(add, 'the chip stores the block it would add').toBeDefined()
  return { offer, chip, add: add! }
}

/** the app at the fixed clock, past onboarding (the fixture has no block running at 08:00, so
    the boot helper's countdown wait is not used) */
async function start(page: Page) {
  await page.goto('/')
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.ob-scrim')).toBeVisible({ timeout: 15_000 })
  await page.getByRole('button', { name: 'Skip all' }).click()
  await expect(page.locator('.ob-scrim')).toHaveCount(0, { timeout: 5_000 })
}
/** this profile's own backup, its tables set to the fixture, restored over it */
async function restoreWith(page: Page, fx: Fixture) {
  await page.getByRole('button', { name: 'settings', exact: true }).click()
  const backup = page.locator('.set-row', { hasText: 'Backup' })
  const [dl] = await Promise.all([
    page.waitForEvent('download'),
    backup.getByRole('button', { name: /^download$/i }).click(),
  ])
  const own = JSON.parse(await readFile(await dl.path(), 'utf8')) as Record<string, unknown>
  const file = {
    ...own,
    blocks: fx.blocks,
    memory: fx.rules,
    captures: [],
    chat: [],
    settings: { ...(own.settings as object), sustenance: 'off', plannableHours: HOURS },
  }
  await backup.locator('input[type="file"]').setInputFiles({
    name: 'mew-backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file)),
  })
  await page.getByText('back to your week').first().click()
  const ids = new Set(fx.blocks.map((b) => b.id))
  const rules = new Set(fx.rules.map((m) => m.id))
  await expect
    .poll(
      async () =>
        [
          (await blocks(page)).filter((b) => ids.has(b.id)).length,
          (await table<{ id: string }>(page, 'memory')).filter((m) => rules.has(m.id)).length,
          (await chat(page)).some((m) => /^Restored/.test(m.body ?? '')),
        ].join(' '),
      { message: 'the fixture is the week: its blocks, its rules, and the Restored line' }
    )
    .toBe(`${ids.size} ${rules.size} true`)
  /* the fixture's own blocks alone: the seed's are gone */
  expect((await blocks(page)).length, 'the week is the fixture').toBe(ids.size)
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
/** tap a chip where it shows: the row by its id, the chip by its label */
async function tap(page: Page, rowId: string, label: string) {
  await view(page, 'Focus')
  await page
    .locator(`.session-scroll [data-msg="${rowId}"]`)
    .getByRole('button', { name: `choose ${label}` })
    .click()
}

test.describe('"plan <a budget> this week" is the budget\'s own ask (#346)', () => {
  test.describe.configure({ timeout: 90_000 })
  let refused: string[] = []
  let errs: ReturnType<typeof watch>
  test.beforeEach(async ({ context, page }) => {
    await tuesdayEight(context)
    refused = await localOnly(context)
    errs = watch(page)
    await start(page)
  })
  test.afterEach(() => {
    expect(errs.pageErrors, 'page errors').toEqual([])
    expect(errs.consoleErrors, 'console errors').toEqual([])
    test
      .info()
      .annotations.push({ type: 'refused outside requests', description: String(refused.length) })
  })

  const ASK = 'plan paperwork this week'

  test('a floor still short: the missing 2h lands across the days left, the receipt names each block, the Week shows them, and one block now is one tap away', async ({
    page,
  }) => {
    await restoreWith(page, { blocks: WEEK(), rules: RULES() })
    await say(page, ASK)
    await expect
      .poll(async () => (await open(page, 'paperwork')).length, { message: 'two pieces' })
      .toBe(2)
    const pieces = await open(page, 'paperwork')
    expect(new Set(pieces.map((b) => b.dayKey)).size, 'a day each').toBe(2)
    expect(
      pieces.every((b) => b.dayKey >= TUE && b.dayKey <= SUN),
      'inside this week'
    ).toBe(true)
    expect(
      pieces.every((b) => b.startMin >= HOURS.startMin && b.endMin <= HOURS.endMin),
      'inside the hours'
    ).toBe(true)
    expect(minutes(pieces), 'the missing 2h').toBe(120)
    expect(
      (await blocks(page)).some((b) => /this week/i.test(b.title)),
      'no title says "this week"'
    ).toBe(false)
    const receipt = await reply(page, ASK, (x) => x.startsWith('Done — '), 'the receipt')
    expect(receipt.body).toBe(
      `Done — ${pieces.map((b) => `${span(b)} is held for paperwork`).join(', ')}. With these two, paperwork reaches your 3h floor this week. "undo that" takes all of it back.`
    )
    /* the other option, stored with what it would do: one block today, the two pieces gone */
    const { offer, add, chip } = await oneNow(page, ASK)
    expect(add).toMatchObject({ title: 'paperwork', dayKey: TUE })
    expect(add.endMin - add.startMin).toBe(60)
    expect(
      chip
        .preview!.ghosts.filter((g) => g.kind === 'remove')
        .map((g) => g.blockId)
        .sort()
    ).toEqual(pieces.map((b) => b.id).sort())
    expect(offer.body).toBe(
      `One block now is the other option: paperwork today ${hm(add.startMin)}–${hm(add.endMin)}, in place of these two.`
    )
    await view(page, 'Focus')
    await expect(
      page
        .locator(`.session-scroll [data-msg="${offer.id}"]`)
        .getByRole('button', { name: 'choose one block now' })
    ).toBeEnabled()
    /* the Week shows each piece where the receipt says */
    await view(page, 'Week')
    for (const b of pieces)
      await expect(
        page.locator(
          `.wk-grid .nxb-col[data-daykey="${b.dayKey}"] .nxb-blk[aria-label^="paperwork, ${hm(b.startMin)} to ${hm(b.endMin)}"]`
        ),
        span(b)
      ).toHaveCount(1)
  })

  test('"undo that" right after it takes all of it back', async ({ page }) => {
    await restoreWith(page, { blocks: WEEK(), rules: RULES() })
    const before = await week(page)
    await say(page, ASK)
    await expect.poll(async () => (await open(page, 'paperwork')).length).toBe(2)
    await say(page, 'undo that')
    await expect.poll(() => week(page), { message: 'the week as it was' }).toEqual(before)
  })

  test('the tap: one block today in place of the two, the line says where the floor stands, and "undo that" brings the two back', async ({
    page,
  }) => {
    await restoreWith(page, { blocks: WEEK(), rules: RULES() })
    await say(page, ASK)
    await expect.poll(async () => (await open(page, 'paperwork')).length).toBe(2)
    const planned = await week(page)
    const { offer, add } = await oneNow(page, ASK)
    const before = new Set((await chat(page)).map((m) => m.id))
    await tap(page, offer.id, 'one block now')
    await expect
      .poll(async () =>
        (await open(page, 'paperwork')).map((b) => `${b.dayKey} ${b.startMin}-${b.endMin}`)
      )
      .toEqual([`${TUE} ${add.startMin}-${add.endMin}`])
    const line = `Paperwork is one block now, today ${hm(add.startMin)}–${hm(add.endMin)}; the two blocks placed for the week are taken back, and "undo that" returns them. Paperwork: 2h planned this week, 1h done — 1h more reaches your 3h floor, about 10 min a day over the six days left.`
    await expect
      .poll(async () =>
        (await chat(page)).filter((m) => !before.has(m.id) && m.role !== 'user').map((m) => m.body)
      )
      .toContain(line)
    await say(page, 'undo that')
    await expect.poll(() => week(page), { message: "the week's two pieces back" }).toEqual(planned)
  })

  test('a cap: the ledger line, the week as it is, and one block now one tap away; its tap holds one block, and "undo that" takes it back', async ({
    page,
  }) => {
    await restoreWith(page, { blocks: WEEK(), rules: RULES() })
    const before = await week(page)
    const ask = 'plan work this week'
    await say(page, ask)
    await reply(
      page,
      ask,
      (x) => x === 'Work: 12h planned this week — within your cap of 20h.',
      'the ledger line'
    )
    expect(await week(page), 'the week as it is').toEqual(before)
    const { offer, add } = await oneNow(page, ask)
    const at = `today ${hm(add.startMin)}–${hm(add.endMin)}`
    expect(offer.body).toBe(`One block now is one tap away: work ${at}.`)
    const seen = new Set((await chat(page)).map((m) => m.id))
    await tap(page, offer.id, 'one block now')
    await expect
      .poll(async () => (await open(page, 'work')).map((b) => `${b.dayKey} ${b.startMin}`))
      .toEqual([`${TUE} ${add.startMin}`])
    await expect
      .poll(async () =>
        (await chat(page)).filter((m) => !seen.has(m.id) && m.role !== 'user').map((m) => m.body)
      )
      .toContain(`Work is held ${at}; "undo that" takes it back.`)
    await say(page, 'undo that')
    await expect.poll(() => week(page), { message: 'the week as it was' }).toEqual(before)
  })

  test('a name that is no budget keeps today\'s path: one block today, titled without "this week"', async ({
    page,
  }) => {
    await restoreWith(page, { blocks: WEEK(), rules: RULES() })
    const ask = 'plan reading this week'
    await say(page, ask)
    await reply(
      page,
      ask,
      (x) => x === 'Done — today 9:00–10:00 is held for reading.',
      'the receipt'
    )
    expect(
      (await open(page, 'reading')).map((b) => `${b.dayKey} ${b.startMin}-${b.endMin}`)
    ).toEqual([`${TUE} 540-600`])
    expect(
      (await blocks(page)).some((b) => /this week/i.test(b.title)),
      'no title says "this week"'
    ).toBe(false)
  })

  test('"plan paperwork and gym this week": each budget under its own name, sharing no time, and "undo that" takes all of it back', async ({
    page,
  }) => {
    await restoreWith(page, { blocks: SHORT(), rules: RULES() })
    const before = await week(page)
    await say(page, 'plan paperwork and gym this week')
    await expect
      .poll(async () => (await open(page, 'gym')).length, { message: "gym's two sessions" })
      .toBe(2)
    await expect
      .poll(async () => minutes(await open(page, 'paperwork')), { message: "paperwork's 2h" })
      .toBe(120)
    expect(
      (await blocks(page)).filter((b) => /\band\b/i.test(b.title)),
      'no title with "and"'
    ).toEqual([])
    const gym = await open(page, 'gym')
    expect(
      gym.every((b) => b.dayKey > MON && b.dayKey <= SUN),
      'inside this week'
    ).toBe(true)
    const mine = [...(await open(page, 'paperwork')), ...gym]
    for (const a of mine)
      for (const b of mine)
        if (a.id !== b.id && a.dayKey === b.dayKey)
          expect(
            a.endMin <= b.startMin || b.endMin <= a.startMin,
            `${a.title} ${span(a)} / ${b.title} ${span(b)}`
          ).toBe(true)
    await say(page, 'undo that')
    await expect.poll(() => week(page), { message: 'the week as it was' }).toEqual(before)
  })

  test('"plan another gym this week" plans gym\'s sessions, titled gym', async ({ page }) => {
    await restoreWith(page, { blocks: SHORT(), rules: RULES() })
    await say(page, 'plan another gym this week')
    await expect
      .poll(async () => (await open(page, 'gym')).length, { message: "gym's two sessions" })
      .toBe(2)
    expect(
      (await blocks(page)).some((b) => /another/i.test(b.title)),
      'no title says "another"'
    ).toBe(false)
  })
})
