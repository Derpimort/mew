/* PR #345 (task 88), round 1's browser rows: A (a Done's next-up offer settles once the Done is taken back)
   and B (a reopen reaches this week's past days: by name, by day, by time and day, "the one at 9"; the
   pointers "it" and "them"). The store's rows are done-reversible.test.ts's (A) and (B) blocks; these
   drive the same lines through the built app, keyless, on the seeded week.

   The clock: Wednesday 2026-09-16 at 09:40, on a shifted Date set by an init script, running from
   there. No `?d=`: a `?d=` URL rolls the day at the first tick, which runs the midnight pass. The
   seed anchors to that "now": Monday 14 and Tuesday 15 each hold Sprint planning 9:00 (done),
   Feature work — deep work 10:00 (done), Code review 14:00 (rolled) and Run 17:00 (done); today
   holds Q3 deck — deep work 9:00–11:30 (the live block, open), Team standup 11:30–12:00, Reply to
   Sam 14:30–15:00 and three more. Every host but this one is refused. Written by ui-tester-putback
   while local runs were paused: CI's e2e job is its first run. */

import { test, expect, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { boot } from './helpers'

const MON = '2026-09-14'
const TUE = '2026-09-15'
const WED = '2026-09-16'
const H = (h: number, m = 0) => h * 60 + m

/* the words, exact (store.ts at 092db46: reopenedLine, askWhichReopen, pickDoneByPin, execUncomplete,
   retireDoneOffers, the undo reply's status clauses) */
const todayReceipt = (base: string, time: string, n: string) =>
  `${base} (today ${time}) is open again: ${n} mew${n === 'one' ? '' : 's'} today; say "undo that" and it's done again.`
const pastReceipt = (base: string, day: string, time: string) =>
  `${base} (${day} ${time}) is open again, and its mew is off ${day}'s count; say "undo that" and it's done again.`
const SPRINT_ASK =
  'two "sprint planning" blocks are done this week — Tuesday 9:00 or Monday 9:00? Which one?'
const AT_NINE_ASK =
  'two done blocks at 9:00 this week — Sprint planning Tuesday or Sprint planning Monday? Which one?'
const MONDAY_ASK =
  'three done blocks on Monday — Sprint planning 9:00, Feature work 10:00, or Run 17:00? Which one?'
const NONE_AT_14 =
  "I'm looking for a done block at 14:00 this week — name it, and I'll open it again."
const STANDUP_OPEN = 'Team standup is open already, so everything stays as it is.'
const WHICH_BLOCKS = "Which blocks do you mean? Tap one, or name it, and I'll take it from there."
const DONE_Q3 = /^That's a mew — one today/
/** the settled offer: resolved 'for when Q3 deck was done', shown through cardCase (lower case) */
const SETTLED_AS = 'for when Q3 deck was done'
const SETTLED_SHOWN = /✓\s*for when q3 deck was done/
const STALE_TAP = /^That offer was for when/

interface Row {
  id: string
  role: string
  body?: string
  ts: number
  nudgeType?: string
  resolved?: string
}
interface Block {
  id: string
  title: string
  dayKey: string
  startMin: number
  endMin: number
  status: string
}
interface MemoryRow {
  id: string
  kind: string
  dayKey?: string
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
const said = async (p: Page, body: string | RegExp) =>
  (await chat(p)).filter((m) =>
    typeof body === 'string' ? m.body === body : body.test(m.body ?? '')
  )
/** the bodies stored after the owner's newest line `text` (ties by ts included: a reply said in the
    same turn can carry the same ts) */
async function after(p: Page, text: string) {
  const rows = await chat(p)
  const own = rows.filter((m) => m.role === 'user' && m.body === text).at(-1)
  return own ? rows.filter((m) => m.id !== own.id && m.ts >= own.ts).map((m) => m.body ?? '') : []
}
/** one block by title and day */
async function block(p: Page, title: string, day: string) {
  const b = (await table<Block>(p, 'blocks')).filter((x) => x.title === title && x.dayKey === day)
  expect(b, `one "${title}" on ${day}`).toHaveLength(1)
  return b[0]
}
/** a block's status as stored ("<n> blocks" when the title and day do not name one) */
async function statusOf(p: Page, title: string, day: string) {
  const b = (await table<Block>(p, 'blocks')).filter((x) => x.title === title && x.dayKey === day)
  return b.length === 1 ? b[0].status : `${b.length} blocks`
}
/** the store writes a block a moment after its line can show, so a status is polled */
const status = (p: Page, title: string, day: string, want: string) =>
  expect.poll(() => statusOf(p, title, day), { message: `${title} on ${day}` }).toBe(want)
/** every block of the week, as a sorted list of "id|day|start|end|status" (what a "nothing changes"
    row compares) */
const week = async (p: Page) =>
  (await table<Block>(p, 'blocks'))
    .filter((b) => b.dayKey >= MON && b.dayKey <= '2026-09-20')
    .map((b) => `${b.id}|${b.title}|${b.dayKey}|${b.startMin}|${b.endMin}|${b.status}`)
    .sort()
/** the completion rows of a day, as stored (a day's mews count these) */
const mewsOf = async (p: Page, day: string) =>
  (await table<MemoryRow>(p, 'memory')).filter((m) => m.kind === 'completed' && m.dayKey === day)
    .length
const mews = (p: Page, day: string, want: number) =>
  expect.poll(() => mewsOf(p, day), { message: `the mews of ${day}` }).toBe(want)

/** page errors, console errors, and every request to a host other than this one (refused) */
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
  return refused
}
/** Wednesday 2026-09-16 09:40 in the page's own time zone when the test starts, and running; every
    load of the context (a reload included) reads the same clock */
const wednesday = (context: BrowserContext) =>
  context.addInitScript({
    content: `(() => {
  const Real = Date
  const t0 = ${Date.now()}
  const at = new Real(2026, 8, 16, 9, 40, 0, 0)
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

async function say(page: Page, text: string) {
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(text)
  await box.press('Enter')
  await expect(page.locator('.mew-thinking')).toHaveCount(0, { timeout: 15_000 })
}
/** `text` typed, and `reply` among the lines after it */
async function answer(page: Page, text: string, reply: string | RegExp) {
  await say(page, text)
  await expect
    .poll(
      async () =>
        (await after(page, text)).some((x) =>
          typeof reply === 'string' ? x === reply : reply.test(x)
        ),
      { message: `"${text}" → ${reply}` }
    )
    .toBe(true)
}
const lineWith = (p: Page, text: string): Locator =>
  p.locator('.session-scroll [data-msg]', { hasText: text }).last()
const chipIn = (r: Locator, label: string) => r.getByRole('button', { name: `choose ${label}` })
/** the newest line `ask`, its chip `label` tapped: the line the chip sends, and `reply` after it */
async function tapChip(page: Page, ask: string, label: string, sends: string, reply: string) {
  const row = lineWith(page, ask)
  await expect(chipIn(row, label)).toBeEnabled()
  await chipIn(row, label).click()
  await expect
    .poll(async () => (await after(page, sends)).includes(reply), {
      message: `the chip "${label}" sends "${sends}" → ${reply}`,
    })
    .toBe(true)
}

async function reload(page: Page) {
  await page.reload()
  await expect(page.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
}
/** today's Focus card for `title` (the row's label starts "<title>,") */
async function focusCard(page: Page, title: string) {
  await page
    .locator('button', { hasText: /^Focus$/ })
    .first()
    .click()
  await page.locator(`.focus-row-hit[aria-label^="${title},"]`).first().click()
  const card = page.locator('.nx-card.center').first()
  await expect(card).toBeVisible()
  return card
}
async function tapCard(page: Page, title: string, label: string) {
  const card = await focusCard(page, title)
  await card
    .locator('button', { hasText: new RegExp(`^${label}$`) })
    .first()
    .click()
}
/** today's blocks, where they sit: "id|start|end" (a placed break or a pulled block shows here) */
const todaySlots = async (p: Page) =>
  (await table<Block>(p, 'blocks'))
    .filter((b) => b.dayKey === WED && b.status !== 'removed')
    .map((b) => `${b.id}|${b.title}|${b.startMin}|${b.endMin}`)
    .sort()
/** Done on Q3 deck's card: the celebration, then the next-up offer ("N minutes reclaimed … pull it
    in"), live. The offer's row, and today's slots from before the Done. */
async function doneOnQ3(page: Page) {
  const slots = await todaySlots(page)
  await tapCard(page, 'Q3 deck', 'Done — a mew')
  await expect
    .poll(async () => (await said(page, DONE_Q3)).length, { message: 'the celebration' })
    .toBe(1)
  const offer = page.locator('.session-scroll .tui-nudge', { hasText: /minutes reclaimed/i }).last()
  await expect(offer.locator('.tui-acts button', { hasText: /^pull it in$/i })).toBeVisible()
  await status(page, 'Q3 deck — deep work', WED, 'done')
  await mews(page, WED, 1)
  return { offer, slots }
}
/** the offer settled: its card reads "✓ for when q3 deck was done", it shows no button, and it is
    stored so; Team standup is where the seed put it; today's blocks sit as before the Done (no break
    placed, nothing pulled) */
async function settled(page: Page, offer: Locator, slots: string[]) {
  const id = (await offer.getAttribute('data-msg'))!
  await expect(offer.locator('.ok')).toHaveText(SETTLED_SHOWN)
  await expect(offer.locator('.tui-acts button')).toHaveCount(0)
  const row = (await chat(page)).find((m) => m.id === id)
  expect(row?.nudgeType, 'the offer is the next-up nudge').toBe('next-up')
  expect(row?.resolved, 'the offer is stored as settled').toBe(SETTLED_AS)
  const standup = await block(page, 'Team standup', WED)
  expect([standup.startMin, standup.endMin, standup.status]).toEqual([H(11, 30), H(12), 'open'])
  expect(await todaySlots(page), 'today sits as before the Done: no break, nothing pulled').toEqual(
    slots
  )
  expect(await said(page, /^Started — /), 'nothing pulled in').toHaveLength(0)
  expect(await said(page, STALE_TAP)).toHaveLength(0)
}

test.describe('#345: done is reversible (round 1: A and B, the pointers, "the one at 9")', () => {
  test.describe.configure({ timeout: 90_000 })
  let errs: ReturnType<typeof watch>
  let refused: string[]
  test.beforeEach(async ({ context, page }) => {
    refused = await localOnly(context)
    await wednesday(context)
    errs = watch(page)
    await boot(page, { at: '' })
    expect(
      await page.evaluate(() => {
        const d = new Date()
        return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours()]
      }),
      "the clock took: Wednesday 2026-09-16, 9 o'clock"
    ).toEqual([2026, 9, 16, 9])
    /* the seed as this file reads it, once it is on disk */
    await expect
      .poll(
        async () => (await table<Block>(page, 'blocks')).filter((b) => b.title === 'Run').length,
        {
          message: 'the seeded week is stored',
        }
      )
      .toBe(2)
    for (const day of [MON, TUE]) {
      await status(page, 'Sprint planning', day, 'done')
      await status(page, 'Feature work — deep work', day, 'done')
      await status(page, 'Code review', day, 'rolled')
      await status(page, 'Run', day, 'done')
      await mews(page, day, 3)
    }
    await status(page, 'Q3 deck — deep work', WED, 'open')
    await status(page, 'Reply to Sam', WED, 'open')
    await mews(page, WED, 0)
  })
  test.afterEach(() => {
    expect(errs.pageErrors, 'page errors').toEqual([])
    expect(errs.consoleErrors, 'console errors').toEqual([])
    expect(refused, 'requests to another host').toEqual([])
  })

  /* ── A ─────────────────────────────────────────────────────────────────────────────────── */

  test('A1: Open again after a Done settles its next-up offer ("✓ for when q3 deck was done", no buttons), and Team standup stays at 11:30; a reload keeps it so', async ({
    page,
  }) => {
    const { offer, slots } = await doneOnQ3(page)
    await tapCard(page, 'Q3 deck', 'Open again')
    await expect
      .poll(async () => (await said(page, todayReceipt('Q3 deck', '9:00', 'zero'))).length)
      .toBe(1)
    await status(page, 'Q3 deck — deep work', WED, 'open')
    await mews(page, WED, 0)
    await settled(page, offer, slots)
    await reload(page)
    const again = page
      .locator('.session-scroll .tui-nudge', { hasText: /minutes reclaimed/i })
      .last()
    await settled(page, again, slots)
    await status(page, 'Q3 deck — deep work', WED, 'open')
  })

  test('A2: "undo that" after a Done settles its next-up offer the same way', async ({ page }) => {
    const { offer, slots } = await doneOnQ3(page)
    await answer(page, 'undo that', /^Undone — Q3 deck is open again, still at 9:00/)
    await status(page, 'Q3 deck — deep work', WED, 'open')
    await mews(page, WED, 0)
    await settled(page, offer, slots)
  })

  test('A3 (control): while the block stays done, the offer acts as before: "pull it in" starts Team standup now', async ({
    page,
  }) => {
    const { offer } = await doneOnQ3(page)
    await offer.locator('.tui-acts button', { hasText: /^pull it in$/i }).click()
    await expect
      .poll(async () => (await block(page, 'Team standup', WED)).startMin, {
        message: 'Team standup moved up',
      })
      .toBeLessThan(H(11, 30))
    await expect.poll(async () => (await said(page, /^Started — Team standup/)).length).toBe(1)
    await status(page, 'Q3 deck — deep work', WED, 'done')
    expect(await said(page, STALE_TAP)).toHaveLength(0)
    await expect(offer.locator('.tui-acts button')).toHaveCount(0)
  })

  /* ── B: by name, by day ────────────────────────────────────────────────────────────────── */

  test('B1: "reopen sprint planning" (done Monday and Tuesday) asks which by day; the Monday chip opens Monday\'s only; "undo that" makes it done again', async ({
    page,
  }) => {
    await answer(page, 'reopen sprint planning', SPRINT_ASK)
    const ask = lineWith(page, SPRINT_ASK)
    await expect(chipIn(ask, 'Tuesday 9:00')).toBeEnabled()
    await expect(chipIn(ask, 'Monday 9:00')).toBeEnabled()
    await tapChip(
      page,
      SPRINT_ASK,
      'Monday 9:00',
      'reopen sprint planning on Monday at 9:00',
      pastReceipt('Sprint planning', 'Monday', '9:00')
    )
    await status(page, 'Sprint planning', MON, 'open')
    await status(page, 'Sprint planning', TUE, 'done')
    await mews(page, MON, 2)
    await mews(page, TUE, 3)
    await mews(page, WED, 0)

    await answer(page, 'undo that', /^Undone — Sprint planning is done again, still at 9:00/)
    await status(page, 'Sprint planning', MON, 'done')
    await mews(page, MON, 3)
    const before = await week(page)
    await reload(page)
    expect(await week(page), 'a reload keeps the week').toEqual(before)
  })

  test('B2: a day in the line picks it directly: "reopen sprint planning on monday", "reopen tuesday\'s sprint planning"', async ({
    page,
  }) => {
    await answer(
      page,
      'reopen sprint planning on monday',
      pastReceipt('Sprint planning', 'Monday', '9:00')
    )
    expect(await said(page, SPRINT_ASK), 'no ask').toHaveLength(0)
    await status(page, 'Sprint planning', MON, 'open')
    await status(page, 'Sprint planning', TUE, 'done')
    await mews(page, MON, 2)

    await answer(
      page,
      "reopen tuesday's sprint planning",
      pastReceipt('Sprint planning', 'Tuesday', '9:00')
    )
    expect(await said(page, SPRINT_ASK), 'no ask').toHaveLength(0)
    await status(page, 'Sprint planning', TUE, 'open')
    await mews(page, TUE, 2)
    await mews(page, WED, 0)
  })

  /* ── B: by time and day ("the one at 9") ───────────────────────────────────────────────── */

  test('B3: "the one at 9" describes, while "it" points to Reply to Sam: it asks between the two done 9:00 blocks (also "the 9am one", "that one at 9am"); the Monday chip opens Monday\'s; Reply to Sam stays done', async ({
    page,
  }) => {
    await answer(page, 'done with reply to sam', /^Marked Reply to Sam done/)
    await status(page, 'Reply to Sam', WED, 'done')
    for (const t of ['reopen the one at 9', 'reopen the 9am one', 'reopen that one at 9am']) {
      await answer(page, t, AT_NINE_ASK)
      await status(page, 'Reply to Sam', WED, 'done')
      await status(page, 'Sprint planning', MON, 'done')
      await status(page, 'Sprint planning', TUE, 'done')
    }
    const ask = lineWith(page, AT_NINE_ASK)
    await expect(chipIn(ask, 'Sprint planning Tuesday')).toBeEnabled()
    await tapChip(
      page,
      AT_NINE_ASK,
      'Sprint planning Monday',
      'reopen Sprint planning on Monday at 9:00',
      pastReceipt('Sprint planning', 'Monday', '9:00')
    )
    await status(page, 'Sprint planning', MON, 'open')
    await status(page, 'Sprint planning', TUE, 'done')
    await status(page, 'Reply to Sam', WED, 'done')
    await mews(page, WED, 1)
  })

  test('B4: "reopen the one on monday" asks among Monday\'s three done blocks; the Run chip opens Run; "not done with the thing on tuesday at 17:00" opens Tuesday\'s Run directly', async ({
    page,
  }) => {
    await answer(page, 'reopen the one on monday', MONDAY_ASK)
    const ask = lineWith(page, MONDAY_ASK)
    await expect(chipIn(ask, 'Sprint planning 9:00')).toBeEnabled()
    await expect(chipIn(ask, 'Feature work 10:00')).toBeEnabled()
    await tapChip(
      page,
      MONDAY_ASK,
      'Run 17:00',
      'reopen Run on Monday at 17:00',
      pastReceipt('Run', 'Monday', '17:00')
    )
    await status(page, 'Run', MON, 'open')
    await status(page, 'Sprint planning', MON, 'done')
    await status(page, 'Feature work — deep work', MON, 'done')
    await status(page, 'Run', TUE, 'done')
    await mews(page, MON, 2)

    await answer(
      page,
      'not done with the thing on tuesday at 17:00',
      pastReceipt('Run', 'Tuesday', '17:00')
    )
    await status(page, 'Run', TUE, 'open')
    await mews(page, TUE, 2)
  })

  test('B5: no done block there: "reopen the block at 14:00" (Code review is rolled) asks for the name; "reopen the one at 11:30" says Team standup is open already; the week stays as it is', async ({
    page,
  }) => {
    const before = await week(page)
    await answer(page, 'reopen the block at 14:00', NONE_AT_14)
    await status(page, 'Code review', MON, 'rolled')
    await status(page, 'Code review', TUE, 'rolled')
    await answer(page, 'reopen the one at 11:30', STANDUP_OPEN)
    await page.waitForTimeout(500)
    expect(await week(page), 'no block changed').toEqual(before)
    expect(await said(page, / is open again/), 'no receipt').toHaveLength(0)
  })

  /* ── the pointers ──────────────────────────────────────────────────────────────────────── */

  test('P1: "reopen it" and "reopen it at 9" after "done with reply to sam" open Reply to Sam (the pointer\'s block; the time does not move it)', async ({
    page,
  }) => {
    await answer(page, 'done with reply to sam', /^Marked Reply to Sam done/)
    await answer(page, 'reopen it', todayReceipt('Reply to Sam', '14:30', 'zero'))
    await status(page, 'Reply to Sam', WED, 'open')
    await mews(page, WED, 0)

    await answer(page, 'done with reply to sam', /^Marked Reply to Sam done/)
    await answer(page, 'reopen it at 9', todayReceipt('Reply to Sam', '14:30', 'zero'))
    const sam = await block(page, 'Reply to Sam', WED)
    expect([sam.startMin, sam.endMin, sam.status]).toEqual([H(14, 30), H(15), 'open'])
    await status(page, 'Sprint planning', MON, 'done')
    await status(page, 'Sprint planning', TUE, 'done')
    expect(await said(page, AT_NINE_ASK), 'no ask').toHaveLength(0)
  })

  test('P2: with two done today, "reopen them", "not done with these" and "mark those as not done" ask which; both stay done', async ({
    page,
  }) => {
    await answer(page, 'done with reply to sam', /^Marked Reply to Sam done/)
    await answer(page, 'done with team standup', /^Marked Team standup done/)
    await mews(page, WED, 2)
    const before = await week(page)
    for (const t of ['reopen them', 'not done with these', 'mark those as not done']) {
      await answer(page, t, WHICH_BLOCKS)
      await page.waitForTimeout(500)
      expect(await week(page), `"${t}" changes no block`).toEqual(before)
    }
    await status(page, 'Reply to Sam', WED, 'done')
    await status(page, 'Team standup', WED, 'done')
    await mews(page, WED, 2)
    expect(await said(page, / is open again/), 'no receipt').toHaveLength(0)
  })
})
