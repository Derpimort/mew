/* Task 101 (#337), round 4's rows through the built app, keyless: a regression spec. The week is
   state/__tests__/overfull-day.test.ts's own (a neutral week shaped like the scenario walk's:
   meetings 9:00-12:00, a work stop at 16:45, hours 5:30-22:00, the owner's rules as preference
   rows), restored from a backup this profile downloads and then holds those rows; the clock is
   that file's NOW, Monday June 8 2026 at 08:30, one clock for the page. What the store rows do
   by a call, this does by the screen: the inbox piece is placed by the loose threads' "place",
   a placed copy is started and marked done on its card, chips are tapped where they show.
   Every non-local host is refused. Written by ui-tester-drag while local runs were paused: CI's
   e2e job is its first run. */

import { readFile } from 'node:fs/promises'
import { test, expect, type BrowserContext, type Page } from '@playwright/test'

interface Choice {
  id: string
  label: string
  lasting?: boolean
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
  startedAt?: number
}
interface Capture {
  id: string
  status?: string
}

/* ── the week, as overfull-day.test.ts builds it ─────────────────────────── */
const at = (h: number, m = 0) => h * 60 + m
const HOURS = { startMin: at(5, 30), endMin: at(22) }
const [MON, TUE, WED, THU, FRI, SAT, SUN] = [8, 9, 10, 11, 12, 13, 14].map(
  (d) => `2026-06-${String(d).padStart(2, '0')}`
)
const NOW_MS = new Date(2026, 5, 8, 8, 30).getTime()
type Over = Record<string, unknown>
let n = 0
const block = (title: string, startMin: number, endMin: number, over: Over = {}) => {
  const id = `b${n++}`
  return {
    id,
    title,
    tag: 'work',
    dayKey: TUE,
    startMin,
    endMin,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
    ...(over.external ? { external: { calId: 'c', eventId: `ev-${id}` } } : {}),
  }
}
const cal: Over = { external: true }
const rule = (kind: string, match: string, spec: Over) => ({
  kind,
  match,
  value: match,
  stated: match,
  spec,
  source: 'stated',
})
const said = (kind: string, match: string, value: string) => ({
  kind,
  match,
  value,
  stated: `${match} ${value}`,
})
const RULES = [
  rule('priority', 'fitness', { t: 'priority', rank: 1 }),
  rule('priority', 'paperwork', { t: 'priority', rank: 2 }),
  rule('priority', 'work', { t: 'priority', rank: 3 }),
  rule('priority', 'personal time', { t: 'priority', rank: 4 }),
  said('time-default', 'work stop', 'starts 16:45'),
  said('time-default', 'work', 'starts 08:20'),
  said('time-default', 'fitness', 'starts 05:45'),
  said('duration-default', 'fitness', '60m'),
  said('time-default', 'paperwork', 'starts 20:30'),
  rule('flex', 'gaming', {
    t: 'flex',
    minMin: 45,
    maxMin: 45,
    earliestStartMin: at(16, 45),
    latestStartMin: at(18),
    skippable: true,
  }),
  rule('flex', 'lunch', {
    t: 'flex',
    minMin: 45,
    maxMin: 60,
    earliestStartMin: at(11),
    latestStartMin: at(13, 30),
  }),
  rule('flex', 'personal time', {
    t: 'flex',
    minMin: 60,
    maxMin: 90,
    earliestStartMin: at(6, 45),
    latestStartMin: at(7, 15),
  }),
  rule('flex', 'evening float', {
    t: 'flex',
    minMin: 45,
    maxMin: 45,
    earliestStartMin: at(20, 30),
    latestStartMin: at(21, 15),
  }),
]
const memoryOf = (rules: unknown[]) =>
  rules.map((pref, i) => ({
    id: `p${i}`,
    ts: NOW_MS - 60_000 + i,
    kind: 'preference',
    dayKey: MON,
    pref,
  }))
type Own = [string, number, number, Over?]
const dayOf = (dayKey: string, own: Own[]) =>
  (
    [
      ['Fitness', at(5, 45), at(6, 45), { tag: 'health' }],
      ['Personal time', at(6, 45), at(8, 15), { tag: 'private' }],
      ['Dinner', at(18, 30), at(19, 30), { tag: 'private' }],
      ['partner time', at(19, 30), at(20, 30), { tag: 'private' }],
      ['Evening float', at(20, 30), at(21, 15), { tag: 'private' }],
      ...own,
    ] as Own[]
  ).map(([title, s, e, over]) => block(title, s, e, { dayKey, ...over }))
const WORKDAY: Own[] = [
  ['team sync', at(9), at(12), cal],
  ['Lunch', at(12), at(13), { tag: 'private' }],
  ['Breather', at(13), at(13, 15), { tag: 'rest' }],
  ['Gaming', at(16, 45), at(17, 30), { tag: 'private' }],
]
const WEEK = () => [
  ...dayOf(MON, WORKDAY),
  ...dayOf(TUE, WORKDAY),
  ...dayOf(WED, [
    ['team sync', at(9), at(13, 30), cal],
    ['Lunch', at(13, 30), at(14, 30), { tag: 'private' }],
    ['Breather', at(14, 30), at(14, 45), { tag: 'rest' }],
    ['Gaming', at(16, 45), at(17, 30), { tag: 'private' }],
  ]),
  ...dayOf(THU, [
    ...WORKDAY.slice(0, 3),
    ['team sync', at(16, 30), at(17, 30), cal],
    ['Gaming', at(17, 30), at(18, 15), { tag: 'private' }],
  ]),
  ...dayOf(FRI, WORKDAY),
  ...dayOf(SAT, [
    ['paperwork', at(9), at(11)],
    ['Lunch', at(11), at(12), { tag: 'private' }],
    ['Breather', at(12), at(12, 15), { tag: 'rest' }],
    ['partner time', at(12, 30), at(15, 30), { tag: 'private' }],
    ['Gaming', at(16, 45), at(17, 30), { tag: 'private' }],
  ]),
  ...dayOf(SUN, [
    ['Lunch', at(11), at(12), { tag: 'private' }],
    ['Gaming', at(16, 45), at(17, 30), { tag: 'private' }],
  ]),
]
/* "a piece that yields is never deleted": Friday with journaling and reading, ranked 4 and 5 */
const PIECES: Own[] = [
  ['journaling', at(13), at(13, 30), { tag: 'private' }],
  ['reading', at(15), at(15, 30), { tag: 'private' }],
]
const piecesWeek = () => [
  ...WEEK().filter((b) => b.dayKey !== FRI),
  ...dayOf(FRI, [
    ['team sync', at(9), at(11), cal],
    ['Lunch', at(12), at(12, 45), { tag: 'private' }],
    ['Gaming', at(16, 45), at(17, 30), { tag: 'private' }],
    ...PIECES,
  ]),
]
const RANKED = [
  ...RULES,
  rule('priority', 'journaling', { t: 'priority', rank: 4 }),
  rule('priority', 'reading', { t: 'priority', rank: 5 }),
]
/* every day held by calendar events but Friday's hour of reading: no other option is real */
const fullWeeks = () =>
  Array.from({ length: 21 }, (_, i) => {
    const d = new Date(2026, 5, 8 + i)
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    return k === FRI
      ? [
          block('Workshop', 0, at(15), { dayKey: k, ...cal }),
          block('reading', at(15), at(16), { dayKey: k, tag: 'private' }),
          block('Workshop', at(16), 24 * 60, { dayKey: k, ...cal }),
        ]
      : [block('Workshop', 0, 24 * 60, { dayKey: k, ...cal })]
  }).flat()
type Fixture = { blocks: ReturnType<typeof block>[]; rules: unknown[] }

/* ── the page ─────────────────────────────────────────────────────────────── */
/** one clock for the page: Monday June 8 2026 08:30 local, running (no `?t=`) */
const mondayClock = (context: BrowserContext) =>
  context.addInitScript({
    content: `(() => {
  const Real = Date
  const t0 = ${Date.now()}
  const at = new Real(2026, 5, 8, 8, 30, 0, 0)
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
function table<T>(p: Page, name: 'chat' | 'blocks' | 'captures' | 'memory'): Promise<T[]> {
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
const inbox = async (p: Page) =>
  (await table<Capture>(p, 'captures')).filter((c) => (c.status ?? 'open') === 'open')
/** every block as it stands: id, place, title, status */
const shape = async (p: Page) =>
  (await blocks(p))
    .map((b) => `${b.id}|${b.dayKey}|${b.startMin}|${b.endMin}|${b.title}|${b.status}`)
    .sort()
const hm = (min: number) => `${Math.floor(min / 60) % 24}:${String(min % 60).padStart(2, '0')}`
const DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
/** dayInWords for this week: "today", else the weekday */
const dayWords = (key: string) => (key === MON ? 'today' : DOW[new Date(`${key}T12:00`).getDay()])

/** the app at the fixed clock, past onboarding (no running block is needed: the boot helper's
    countdown wait is not used here) */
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
    memory: memoryOf(fx.rules),
    captures: [],
    chat: [],
    settings: {
      ...(own.settings as object),
      sustenance: 'off',
      plannableHours: HOURS,
    },
  }
  await backup.locator('input[type="file"]').setInputFiles({
    name: 'mew-backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file)),
  })
  await page.getByText('back to your week').first().click()
  const ids = new Set(fx.blocks.map((b) => b.id))
  const rules = new Set(file.memory.map((m) => m.id))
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
/** the stored row that offers the choice `pick`, and that choice */
async function offering(page: Page, pick: (c: Choice) => boolean) {
  const row = (await chat(page)).filter((m) => m.choices?.some(pick)).at(-1)
  expect(row, 'a row offers it').toBeDefined()
  return { row: row!, choice: row!.choices!.find(pick)! }
}
/** tap a chip where it shows: the row by its id, the chip by its label */
async function tap(page: Page, rowId: string, label: string) {
  await view(page, 'Focus')
  await page
    .locator(`.session-scroll [data-msg="${rowId}"]`)
    .getByRole('button', { name: `choose ${label}` })
    .click()
}
/** the reply's own way back (id yield-back, lasting) */
const wayBack = (page: Page) => offering(page, (c) => c.id === 'yield-back' && !!c.lasting)
/** the yielding reply's line for budget review, and its other option */
async function reviewAsk(page: Page) {
  const ask = (await chat(page)).find((m) => (m.body ?? '').startsWith('budget review is held'))
  expect(ask, 'the line for budget review').toBeDefined()
  return ask!
}
/** the MEW rows a step added */
async function added(page: Page, step: () => Promise<unknown>) {
  const before = new Set((await chat(page)).map((m) => m.id))
  await step()
  return async () => (await chat(page)).filter((m) => !before.has(m.id) && m.role !== 'user')
}
/** reading, placed from the inbox by the loose threads' "place" after it yielded */
async function placedFromInbox(page: Page) {
  await restoreWith(page, { blocks: piecesWeek(), rules: RANKED })
  const reading = (await blocks(page)).find((b) => b.title === 'reading')!
  await say(page, 'plan friday: budget review 2h')
  await reviewAsk(page)
  await expect
    .poll(async () => (await inbox(page)).length, { message: 'reading waits in the inbox' })
    .toBe(1)
  await view(page, 'Focus')
  await page.locator('button.frail').click()
  await page
    .locator('.tbox .trow', { hasText: 'reading' })
    .filter({ hasText: 'captured' })
    .getByRole('button', { name: 'place' })
    .click()
  await expect
    .poll(
      async () =>
        (await blocks(page)).filter((b) => b.title === 'reading' && b.id !== reading.id).length,
      {
        message: 'the inbox piece is placed',
      }
    )
    .toBe(1)
  const copy = (await blocks(page)).find((b) => b.title === 'reading' && b.id !== reading.id)!
  return { reading, copy }
}
/** the placed copy's card in the Week, then its buttons in turn (a card closes after an action,
    but not on Remove, whose confirm is in the same card) */
async function onCard(page: Page, copy: Block, ...buttons: RegExp[]) {
  await view(page, 'Week')
  await page
    .locator(`.wk-grid .nxb-col[data-daykey="${copy.dayKey}"] .nxb-blk[aria-label^="reading, "]`)
    .click()
  for (const b of buttons) await page.locator('.nx-card button', { hasText: b }).first().click()
}
/** the copy waits later today, so its card offers "Start now" (round 4's own example: today 13:15) */
const laterToday = (copy: Block) =>
  expect(`${copy.dayKey} ${copy.startMin > at(8, 40)}`, 'the copy is placed later today').toBe(
    `${MON} true`
  )
/** "Start now" on the copy's card: it starts (startedAt) and moves to now */
async function startCopy(page: Page, copy: Block) {
  laterToday(copy)
  await onCard(page, copy, /^Start now$/)
  await expect
    .poll(async () => (await blocks(page)).find((b) => b.id === copy.id)?.startedAt ?? null, {
      message: 'started',
    })
    .not.toBeNull()
  return (await blocks(page)).find((b) => b.id === copy.id)!
}
const readings = async (p: Page) => (await blocks(p)).filter((b) => /^reading/.test(b.title))

test.describe('#337 round 4: a piece that yields comes back as one block, and every bend is said', () => {
  test.describe.configure({ timeout: 120_000 })
  let refused: string[] = []
  let errs: ReturnType<typeof watch>
  /** row (f) cuts the planner chunk: its aborted loads may log their own lines */
  let chunkCut = false
  test.beforeEach(async ({ context, page }) => {
    chunkCut = false
    await mondayClock(context)
    refused = await localOnly(context)
    errs = watch(page)
  })
  test.afterEach(() => {
    expect(errs.pageErrors, 'page errors').toEqual([])
    const own = chunkCut
      ? errs.consoleErrors.filter((x) => !/^Failed to load resource/.test(x))
      : errs.consoleErrors
    expect(own, 'console errors').toEqual([])
    test
      .info()
      .annotations.push({ type: 'refused outside requests', description: String(refused.length) })
  })

  test('m1: placed from the inbox since, its way back moves that block back as the piece: one block, and the line says from where', async ({
    page,
  }) => {
    await start(page)
    const { reading, copy } = await placedFromInbox(page)
    const where = `${dayWords(copy.dayKey)} ${hm(copy.startMin)}`
    const { row, choice } = await wayBack(page)
    const rows = await added(page, () => tap(page, row.id, choice.label))
    await expect
      .poll(async () =>
        (await readings(page)).map((b) => `${b.id} ${b.dayKey} ${hm(b.startMin)}-${hm(b.endMin)}`)
      )
      .toEqual([`${reading.id} ${FRI} 15:00-15:30`])
    expect(
      (await table<Capture>(page, 'captures')).some((c) => c.id === `rested-${reading.id}`)
    ).toBe(false)
    await expect
      .poll(async () => (await rows()).map((m) => m.body))
      .toContain(
        `reading moves back from ${where} to Friday 15:00–15:30. reading shares 15:00–15:30 with budget review.`
      )
  })

  test('m1: placed, then started on its card: the way back says where it is and changes nothing, with its line alone', async ({
    page,
  }) => {
    await start(page)
    const { copy } = await placedFromInbox(page)
    const now = await startCopy(page, copy)
    const before = await shape(page)
    const { row, choice } = await wayBack(page)
    const rows = await added(page, () => tap(page, row.id, choice.label))
    await expect
      .poll(async () => (await rows()).map((m) => m.body))
      .toEqual([
        `reading is on the week at ${dayWords(now.dayKey)} ${hm(now.startMin)}–${hm(now.endMin)}, as you changed it, so it stays there.`,
      ])
    await page.waitForTimeout(800)
    expect(await shape(page), 'nothing moved').toEqual(before)
    expect((await rows()).length, 'the line alone, no receipt card').toBe(1)
  })

  test('m1: placed, started, then done: the way back says it is done where it is and changes nothing', async ({
    page,
  }) => {
    await start(page)
    const { copy } = await placedFromInbox(page)
    const started = await startCopy(page, copy)
    await onCard(page, started, /^Done — a mew$/)
    await expect
      .poll(async () => (await blocks(page)).find((b) => b.id === copy.id)!.status)
      .toBe('done')
    const done = (await blocks(page)).find((b) => b.id === copy.id)!
    const before = await shape(page)
    const { row, choice } = await wayBack(page)
    const rows = await added(page, () => tap(page, row.id, choice.label))
    await expect
      .poll(async () => (await rows()).map((m) => m.body))
      .toEqual([
        `reading is done at ${dayWords(done.dayKey)} ${hm(done.startMin)}–${hm(done.endMin)}, so it stays there.`,
      ])
    await page.waitForTimeout(800)
    expect(await shape(page), 'nothing moved').toEqual(before)
  })

  test('m1: placed, then taken off the week on its card: the way back says it came off and stays off', async ({
    page,
  }) => {
    await start(page)
    const { copy } = await placedFromInbox(page)
    await onCard(page, copy, /^Remove$/, /^Remove\?$/)
    await page.keyboard.press('Escape')
    await expect
      .poll(async () => (await blocks(page)).some((b) => b.id === copy.id), {
        message: 'taken off',
      })
      .toBe(false)
    const before = await shape(page)
    const { row, choice } = await wayBack(page)
    const rows = await added(page, () => tap(page, row.id, choice.label))
    await expect
      .poll(async () => (await rows()).map((m) => m.body))
      .toEqual(['reading came off the week since, so it stays off.'])
    await page.waitForTimeout(800)
    expect(await shape(page), 'nothing moved').toEqual(before)
  })

  test('m1: the other option after the piece was placed from the inbox moves that block back too: one block', async ({
    page,
  }) => {
    await start(page)
    const { reading, copy } = await placedFromInbox(page)
    const where = `${dayWords(copy.dayKey)} ${hm(copy.startMin)}`
    const ask = await reviewAsk(page)
    const alt = ask.choices!.find((c) => c.id === 'alt')!
    expect(alt, 'the other option').toBeDefined()
    const rows = await added(page, () => tap(page, ask.id, alt.label))
    await expect
      .poll(async () => (await readings(page)).map((b) => `${b.id} ${b.dayKey} ${hm(b.startMin)}`))
      .toEqual([`${reading.id} ${FRI} 15:00`])
    const moved = new RegExp(
      `^Moved — budget review now lives .*\\. reading moves back from ${where} to Friday 15:00–15:30\\.$`
    )
    await expect.poll(async () => (await rows()).some((m) => moved.test(m.body ?? ''))).toBe(true)
  })

  test('(d) the line that says the piece gave its time comes before its way back, on screen', async ({
    page,
  }) => {
    await start(page)
    await restoreWith(page, { blocks: piecesWeek(), rules: RANKED })
    await say(page, 'plan friday: budget review 2h')
    const ask = await reviewAsk(page)
    expect(ask.body).toContain('reading gives it 15:00–15:30')
    const { row } = await wayBack(page)
    await view(page, 'Focus')
    const order = await page
      .locator('.session-scroll [data-msg]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-msg')))
    expect(order.indexOf(row.id), 'the way back is on screen').toBeGreaterThan(-1)
    expect(order.indexOf(row.id)).toBeGreaterThan(order.indexOf(ask.id))
  })

  test('m2: "undo that" after a yielding reply takes it all back, and the way back then says it is stale', async ({
    page,
  }) => {
    await start(page)
    await restoreWith(page, { blocks: piecesWeek(), rules: RANKED })
    const before = await shape(page)
    await say(page, 'plan friday: budget review 2h')
    await reviewAsk(page)
    await expect.poll(async () => (await inbox(page)).length).toBe(1)
    await say(page, 'undo that')
    await expect.poll(() => shape(page), { message: 'the week as it was' }).toEqual(before)
    await expect
      .poll(async () => (await inbox(page)).length, { message: 'the inbox empty' })
      .toBe(0)
    const { row, choice } = await wayBack(page)
    const rows = await added(page, () => tap(page, row.id, choice.label))
    await expect
      .poll(async () =>
        (await rows()).some((m) =>
          /^That way back was for the week as it stood then/.test(m.body ?? '')
        )
      )
      .toBe(true)
    expect(await shape(page)).toEqual(before)
  })

  test('(e) with no other option, the way back is its own lasting chip after a later line, and its receipt names the day', async ({
    page,
  }) => {
    await start(page)
    await restoreWith(page, {
      blocks: fullWeeks(),
      rules: [...RULES, rule('priority', 'reading', { t: 'priority', rank: 5 })],
    })
    const reading = (await blocks(page)).find((b) => b.title === 'reading')!
    await say(page, 'plan friday: budget review 1h')
    await expect
      .poll(async () =>
        (await blocks(page))
          .filter((b) => b.title === 'budget review')
          .map((b) => `${b.dayKey} ${hm(b.startMin)}-${hm(b.endMin)}`)
      )
      .toEqual([`${FRI} 15:00-16:00`])
    expect(
      (await chat(page)).some((m) => m.choices?.some((c) => c.id === 'alt')),
      'no other option'
    ).toBe(false)
    const { row, choice } = await wayBack(page)
    expect(row.body).toBe(
      'Putting reading back returns it to Friday 15:00–16:00 and takes it out of your inbox; it then shares 15:00–16:00 with budget review.'
    )
    expect(choice.label).toBe('put reading back')
    await say(page, 'how are my budgets?')
    const rows = await added(page, () => tap(page, row.id, choice.label))
    await expect
      .poll(async () => (await blocks(page)).find((b) => b.id === reading.id))
      .toMatchObject({ dayKey: FRI, startMin: at(15), endMin: at(16) })
    await expect.poll(async () => (await inbox(page)).length).toBe(0)
    await expect
      .poll(async () => (await rows()).map((m) => m.body))
      .toContain(
        'Back as it was — reading Friday 15:00–16:00. reading shares 15:00–16:00 with budget review.'
      )
  })

  test("(a) the late chip's receipt says its bends, as its offer did", async ({ page }) => {
    await start(page)
    await restoreWith(page, { blocks: WEEK(), rules: RULES })
    await say(page, 'plan friday: report 2h, budget review 2h, client follow-ups 2h')
    const ask = await reviewAsk(page)
    const alt = ask.choices!.find((c) => c.id === 'alt')!
    expect(alt, 'the late chip').toBeDefined()
    const rows = await added(page, () => tap(page, ask.id, alt.label))
    const late =
      /^Moved — budget review now lives Friday at 21:15 — runs 1h 15m past your usual 22:00; after your 16:45 stop\./
    await expect.poll(async () => (await rows()).some((m) => late.test(m.body ?? ''))).toBe(true)
  })

  test("(b) a range past midnight counts the whole stretch past the day's end, once", async ({
    page,
  }) => {
    await start(page)
    await restoreWith(page, { blocks: WEEK(), rules: RULES })
    const ask = 'block budget review from 21:00 to 0:30 friday'
    const rows = await added(page, () => say(page, ask))
    await expect
      .poll(async () =>
        (await rows()).some((m) => (m.body ?? '').includes('is held for budget review'))
      )
      .toBe(true)
    const line = (await rows()).find((m) =>
      (m.body ?? '').includes('is held for budget review')
    )!.body!
    expect(line).toContain('runs 2h 30m past your usual 22:00')
    expect(line.match(/past your usual/g)).toHaveLength(1)
  })

  test('(f) with the planner chunk cut off, a work stop taught as a plain time still says its bend', async ({
    page,
  }) => {
    chunkCut = true
    let cut = 0
    await page.route(/\/assets\/dayProposal-[^/]*\.js/, (route) => {
      cut++
      return route.abort('internetdisconnected')
    })
    await start(page)
    await restoreWith(page, {
      blocks: [],
      rules: [said('time-default', 'work stop', 'starts 16:45')],
    })
    const rows = await added(page, () => say(page, 'block report at 17:00 friday'))
    await expect
      .poll(async () => (await rows()).some((m) => /report/.test(m.body ?? '')))
      .toBe(true)
    expect((await rows()).find((m) => /report/.test(m.body ?? ''))!.body).toContain(
      'after your 16:45 stop'
    )
    expect(cut, 'the planner chunk was asked for and cut').toBeGreaterThan(0)
  })
})
