/* PR #352 (task 78): "undo that" takes back exactly what the action did. Its browser walk, the rows the
   web build reaches with no model key: the tip walk's check-off after a change, the carry-over tap
   (6224), and M12 (a completion names its block, and an un-complete takes back that block's own, on
   disk too). The store's rows are undo-exact.test.ts's; these drive the same steps through the built
   app, keyless, on the seeded week, and read the profile's IndexedDB after a reload for "on disk".

   The clock: Wednesday 2026-09-16 at 09:40, on a shifted Date set by an init script, running from
   there; the carry-over row moves it to 18:10 the same day (the half hour of wind-down before the
   default quiet hours at 18:30, when close-the-loop speaks) and reloads. No `?d=`: a `?d=` URL rolls
   the day at the first tick. The seed anchors to 09:40: today's blocks are all open, and Monday 14's
   Sprint planning (9:00–10:00), Feature work (10:00–13:00) and Run (17:00–18:00) are done with
   completion rows that name no block (the seed writes none), at their end times. Every host but this
   one is refused. Written by ui-tester-putback while local runs were paused: CI's e2e job is its
   first run.

   Two rows added at ec83c58 (written at 409c8a0), the round's browser gate:
   - m7, clear_blocks' scope: a keyed turn (web-offers.spec's stand-in Anthropic wire, answered in the
     page's own routes: no key exists and nothing leaves it) whose model calls clear_blocks with no
     scope clears nothing, and the tool tells the model which scopes there are. Named, "today" takes
     today's open blocks and leaves today's mew, and "undo that" puts back exactly what the clear
     took, the mew and its completion untouched, on disk too.
   - M10, the adoption receipt's "keep what I had": not walked here (test.fixme). The receipt comes
     only from the brain's reconcile, over gbrain's MCP wire, and no stand-in this file could pin
     unrun reaches it; the row's comment says what it takes. */

import { test, expect, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { boot } from './helpers'
import {
  finish,
  start,
  textTurn,
  toolUse,
  type Ev,
} from '../src/adapters/model/__tests__/anthropicSse'

const MON = '2026-09-14'
const WED = '2026-09-16'
const H = (h: number, m = 0) => h * 60 + m

/* the words, exact (store.ts at 264f877: reopenedLine, the undo reply's status clauses,
   close-loop:roll, the typed done) */
const todayReceipt = (base: string, time: string, n: string) =>
  `${base} (today ${time}) is open again: ${n} mew${n === 'one' ? '' : 's'} today; say "undo that" and it's done again.`
const pastReceipt = (base: string, day: string, time: string) =>
  `${base} (${day} ${time}) is open again, and its mew is off ${day}'s count; say "undo that" and it's done again.`
const DONE_Q3 = /^That's a mew — one today/
const UNDONE_Q3_OPEN = /^Undone — Q3 deck is open again, still at 9:00/
const UNDONE_Q3_DONE = /^Undone — Q3 deck is done again, still at 9:00/
/* m7, at ec83c58: what clear_blocks tells the model for a scope it cannot read (tools.ts:1043),
   and the head of execClear's line for a named one (store.ts:11593) */
const WHICH_TO_CLEAR =
  'Say which to clear: today, tomorrow, the rest of this week or everything upcoming.'
const clearedToday = (n: number) =>
  `Cleared — ${n} open block${n === 1 ? '' : 's'} today removed. Your mews stay counted`

interface Row {
  id: string
  role: string
  body?: string
  ts: number
  nudgeType?: string
  payload?: Record<string, string | number>
}
interface Block {
  id: string
  title: string
  dayKey: string
  startMin: number
  endMin: number
  status: string
  /** a synced calendar event's copy: a clear leaves it (week.ts clearSweep) */
  external?: boolean
}
interface MemoryRow {
  id: string
  kind: string
  dayKey?: string
  ts: number
  blockId?: string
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
/** the bodies stored after the owner's newest line `text` (ties by ts included) */
async function after(p: Page, text: string) {
  const rows = await chat(p)
  const own = rows.filter((m) => m.role === 'user' && m.body === text).at(-1)
  return own ? rows.filter((m) => m.id !== own.id && m.ts >= own.ts).map((m) => m.body ?? '') : []
}
const blocks = (p: Page) => table<Block>(p, 'blocks')
/** one block by title and day */
async function block(p: Page, title: string, day: string) {
  const b = (await blocks(p)).filter((x) => x.title === title && x.dayKey === day)
  expect(b, `one "${title}" on ${day}`).toHaveLength(1)
  return b[0]
}
async function statusOf(p: Page, title: string, day: string) {
  const b = (await blocks(p)).filter((x) => x.title === title && x.dayKey === day)
  return b.length === 1 ? b[0].status : `${b.length} blocks`
}
/** the store writes a block a moment after its line can show, so a status is polled */
const status = (p: Page, title: string, day: string, want: string) =>
  expect.poll(() => statusOf(p, title, day), { message: `${title} on ${day}` }).toBe(want)
/** every block, as a sorted list of "id|title|day|start|end|status" */
const week = async (p: Page) =>
  (await blocks(p))
    .map((b) => `${b.id}|${b.title}|${b.dayKey}|${b.startMin}|${b.endMin}|${b.status}`)
    .sort()
/** memory rows of one kind, as "id|day|ts|blockId", sorted */
const rows = async (p: Page, kind: 'completed' | 'rolled', day?: string) =>
  (await table<MemoryRow>(p, 'memory'))
    .filter((m) => m.kind === kind && (day == null || m.dayKey === day))
    .map((m) => `${m.id}|${m.dayKey}|${m.ts}|${m.blockId ?? '-'}`)
    .sort()
const completionsOf = async (p: Page, blockId: string) =>
  (await table<MemoryRow>(p, 'memory')).filter(
    (m) => m.kind === 'completed' && m.blockId === blockId
  )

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
  return refused
}
/** Wednesday 2026-09-16 09:40 in the page's own time zone when the test starts, and running; every
    load of the context reads the same clock. `globalThis.__e2eShiftMs` (set by a later init script,
    read at every call) moves it on for the loads after it */
const wednesday = (context: BrowserContext) =>
  context.addInitScript({
    content: `(() => {
  const Real = Date
  const t0 = ${Date.now()}
  const at = new Real(2026, 8, 16, 9, 40, 0, 0)
  const now = () => Real.now() + (at.getTime() - t0) + (globalThis.__e2eShiftMs ?? 0)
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
const clock = (p: Page) =>
  p.evaluate(() => {
    const d = new Date()
    return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()]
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
/** the app is back once Focus's now panel paints (App renders it only after hydration; it
 *  paints NOW or NEXT alike) and the loader is gone. Not .nx-count: that countdown paints only
 *  while an open block holds the now, and a case can reload with today's 9:00 block done */
async function reload(page: Page) {
  await page.reload()
  await expect(page.getByRole('region', { name: 'Current time slot' })).toBeVisible({
    timeout: 15_000,
  })
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
}
/** today's Focus card for `title` (the row's label starts "<title>,"), and a tap on `label` */
async function tapCard(page: Page, title: string, label: string) {
  await page
    .locator('button', { hasText: /^Focus$/ })
    .first()
    .click()
  await page.locator(`.focus-row-hit[aria-label^="${title},"]`).first().click()
  const card: Locator = page.locator('.nx-card.center').first()
  await expect(card).toBeVisible()
  await card
    .locator('button', { hasText: new RegExp(`^${label}$`) })
    .first()
    .click()
}

type WirePart = { type: string; text?: string; tool_use_id?: string; content?: unknown }
type Wire = { messages?: { role: string; content: string | WirePart[] }[] }
const sse = (events: Ev[]) =>
  events.map((e) => `event: ${String(e.type)}\ndata: ${JSON.stringify(e)}\n\n`).join('')
/** The stand-in model on the Anthropic wire (web-offers.spec's, answered in this context's own
    routes, ahead of the refusal of other hosts, so nothing leaves the page). Each owner turn in
    `script`, in order, is answered with its one tool call; a request that carries a tool's result
    gets a short line and the turn ends there; anything else gets the same short line and moves
    nothing on. A step is matched on the owner's words in the request's last message, so a call
    the app makes on its own never takes the next step. Returns what each tool told the model,
    by the call's id, as that part of the request reads (JSON) */
async function standInModel(
  page: Page,
  script: { says: string; call: [id: string, name: string, input: unknown] }[]
) {
  const told = new Map<string, string>()
  const steps = [...script]
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': '*',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
  }
  await page.context().route('https://api.anthropic.com/**', (route) => {
    const req = route.request()
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    if (req.method() !== 'POST' || !/\/v1\/messages/.test(req.url()))
      return route.fulfill({
        status: 200,
        headers: { ...cors, 'content-type': 'application/json' },
        body: JSON.stringify({ data: [] }),
      })
    const last = ((req.postDataJSON() ?? {}) as Wire).messages?.at(-1)
    const parts: WirePart[] =
      typeof last?.content === 'string'
        ? [{ type: 'text', text: last.content }]
        : (last?.content ?? [])
    for (const p of parts)
      if (p.type === 'tool_result' && p.tool_use_id) told.set(p.tool_use_id, JSON.stringify(p))
    const owner = parts
      .filter((p) => p.type === 'text')
      .map((p) => p.text ?? '')
      .join('\n')
    const step =
      !parts.some((p) => p.type === 'tool_result') && steps[0] && owner.includes(steps[0].says)
        ? steps.shift()!
        : null
    return route.fulfill({
      status: 200,
      headers: { ...cors, 'content-type': 'text/event-stream' },
      body: sse(
        step
          ? [start(), ...toolUse(0, ...step.call), ...finish('tool_use')]
          : textTurn('Here is where that stands.')
      ),
    })
  })
  return told
}
/** the key route, at the stand-in (web-offers.spec's settings, with web research off where it
    defaults on, types.ts:974): a turn that has not searched makes its changes itself
    (webGate.ts's header), and with research off none can */
const keyed = (page: Page) =>
  page.evaluate(() =>
    window.__mewConfigure?.({
      modelLocation: 'remote',
      remoteProvider: 'anthropic',
      modelAccess: 'key',
      anthropicKey: 'stand-in-key',
      anthropicModel: 'claude-sonnet-5',
      webResearch: 'off',
    })
  )

test.describe('#352: "undo that" takes back exactly what the action did (the browser walk)', () => {
  test.describe.configure({ timeout: 120_000 })
  let errs: ReturnType<typeof watch>
  let refused: string[]
  test.beforeEach(async ({ context, page }) => {
    refused = await localOnly(context)
    await wednesday(context)
    errs = watch(page)
    await boot(page, { at: '' })
    expect((await clock(page)).slice(0, 4), 'the clock took: Wednesday 2026-09-16, 9:xx').toEqual([
      2026, 9, 16, 9,
    ])
    /* the seed as this file reads it, once it is on disk */
    await expect
      .poll(async () => (await blocks(page)).filter((b) => b.title === 'Run').length, {
        message: 'the seeded week is stored',
      })
      .toBe(2)
    for (const t of ['Q3 deck — deep work', 'Team standup', 'Reply to Sam'])
      await status(page, t, WED, 'open')
    expect(await rows(page, 'completed', WED)).toEqual([])
    const monday = (await table<MemoryRow>(page, 'memory')).filter(
      (m) => m.kind === 'completed' && m.dayKey === MON
    )
    expect(monday, "Monday's three seeded completions").toHaveLength(3)
    expect(
      monday.filter((m) => m.blockId),
      'the seed writes rows that name no block'
    ).toEqual([])
  })
  test.afterEach(() => {
    expect(errs.pageErrors, 'page errors').toEqual([])
    expect(errs.consoleErrors, 'console errors').toEqual([])
    expect(refused, 'requests to another host').toEqual([])
  })

  test('the tip walk: after a move, a check-off on the card is a change of its own: "undo that" takes back the check-off and its mew (in memory and on disk), and the move stays', async ({
    page,
  }) => {
    await say(page, 'move team standup to 15:30')
    await expect
      .poll(async () => (await block(page, 'Team standup', WED)).startMin, {
        message: 'Team standup moved',
      })
      .toBe(H(15, 30))
    const q3 = await block(page, 'Q3 deck — deep work', WED)

    await tapCard(page, 'Q3 deck', 'Done — a mew')
    await expect.poll(async () => (await said(page, DONE_Q3)).length).toBe(1)
    await status(page, 'Q3 deck — deep work', WED, 'done')
    await expect
      .poll(async () => (await completionsOf(page, q3.id)).length, {
        message: 'the completion names its block',
      })
      .toBe(1)

    await answer(page, 'undo that', UNDONE_Q3_OPEN)
    await status(page, 'Q3 deck — deep work', WED, 'open')
    await expect.poll(() => rows(page, 'completed', WED)).toEqual([])
    expect((await block(page, 'Team standup', WED)).startMin, 'the move stays').toBe(H(15, 30))

    await reload(page)
    await status(page, 'Q3 deck — deep work', WED, 'open')
    expect(await rows(page, 'completed', WED), 'on disk: no completion today').toEqual([])
    const standup = await block(page, 'Team standup', WED)
    expect([standup.startMin, standup.endMin], 'on disk: the move stays').toEqual([
      H(15, 30),
      H(16),
    ])
  })

  test('6224, the carry-over tap: close-the-loop\'s roll ("Held — … lives …") is a change of its own, so "undo that" puts the week back as it was before the tap, with no rolled row left (in memory and on disk)', async ({
    page,
    context,
  }) => {
    /* 18:10 the same Wednesday: the wind-down half hour before quiet hours (18:30), with today's
       blocks still open from the 09:40 seed */
    await context.addInitScript({
      content: `globalThis.__e2eShiftMs = ${(H(18, 10) - H(9, 40)) * 60_000}`,
    })
    await reload(page)
    expect((await clock(page)).slice(0, 4), 'the clock moved on: 18:xx').toEqual([2026, 9, 16, 18])

    const offer = page
      .locator('.session-scroll .tui-nudge', { hasText: /isn.t done — shall it live/i })
      .last()
    await expect(offer, 'close-the-loop speaks').toBeVisible({ timeout: 30_000 })
    const nudge = (await chat(page)).filter((m) => m.nudgeType === 'close-loop').at(-1)!
    const pay: Record<string, string | number> = nudge.payload ?? {}
    const { blockId, toDayKey, toStartMin } = pay
    const target = (await blocks(page)).find((b) => b.id === String(blockId))!
    expect(target, 'the offer names a block of today').toBeDefined()
    expect([target.dayKey, target.status]).toEqual([WED, 'open'])
    const base = target.title.split('—')[0].trim()
    const weekBefore = await week(page)
    const rolledBefore = await rows(page, 'rolled')

    await offer.locator('.tui-acts button.pri').click()
    await expect
      .poll(async () => (await said(page, new RegExp(`^Held — ${base} lives `))).length, {
        message: 'the carry-over line',
      })
      .toBe(1)
    await expect
      .poll(async () => (await blocks(page)).find((b) => b.id === target.id)?.status)
      .toBe('rolled')
    const landed = (await blocks(page)).filter(
      (b) => b.title === target.title && b.dayKey === String(toDayKey) && b.status === 'open'
    )
    expect(
      landed.map((b) => b.startMin),
      'it lives where the offer said'
    ).toEqual([Number(toStartMin)])
    await expect.poll(async () => (await rows(page, 'rolled')).length).toBe(rolledBefore.length + 1)

    await answer(page, 'undo that', /^Undone — /)
    await expect
      .poll(() => week(page), { message: 'the week as before the tap' })
      .toEqual(weekBefore)
    await expect
      .poll(() => rows(page, 'rolled'), { message: 'no rolled row of the tap stays' })
      .toEqual(rolledBefore)

    await reload(page)
    expect(await week(page), 'on disk: the week as before the tap').toEqual(weekBefore)
    expect(await rows(page, 'rolled'), 'on disk: no rolled row of the tap').toEqual(rolledBefore)
  })

  test("M12: of two same-length blocks done today, reopening one takes back its own completion and keeps the other's (by block id, in memory and on disk)", async ({
    page,
  }) => {
    const standup = await block(page, 'Team standup', WED)
    const sam = await block(page, 'Reply to Sam', WED)
    expect(standup.endMin - standup.startMin, 'the same length').toBe(sam.endMin - sam.startMin)
    await answer(page, 'done with team standup', /^Marked Team standup done/)
    await answer(page, 'done with reply to sam', /^Marked Reply to Sam done/)
    await expect.poll(async () => (await completionsOf(page, standup.id)).length).toBe(1)
    await expect.poll(async () => (await completionsOf(page, sam.id)).length).toBe(1)
    const standupRow = (await completionsOf(page, standup.id))[0]

    await answer(page, 'reopen reply to sam', todayReceipt('Reply to Sam', '14:30', 'one'))
    await status(page, 'Reply to Sam', WED, 'open')
    await expect.poll(async () => (await completionsOf(page, sam.id)).length).toBe(0)
    expect((await completionsOf(page, standup.id)).map((m) => m.id)).toEqual([standupRow.id])
    expect(await rows(page, 'completed', WED)).toHaveLength(1)

    await reload(page)
    expect((await completionsOf(page, sam.id)).length, 'on disk: its own is gone').toBe(0)
    expect(
      (await completionsOf(page, standup.id)).map((m) => m.id),
      "on disk: the other's stays"
    ).toEqual([standupRow.id])
    await status(page, 'Team standup', WED, 'done')
    await status(page, 'Reply to Sam', WED, 'open')
  })

  test("M12, rows that name no block (the seed's): reopening Monday's Run takes back the row of its own check-off moment, never Sprint planning's of the same length and day (in memory and on disk)", async ({
    page,
  }) => {
    const run = await block(page, 'Run', MON)
    const sprint = await block(page, 'Sprint planning', MON)
    expect(run.endMin - run.startMin, 'the same length').toBe(sprint.endMin - sprint.startMin)
    const monday = (await table<MemoryRow>(page, 'memory')).filter(
      (m) => m.kind === 'completed' && m.dayKey === MON
    )
    /* the seed's check-off moment, in the page's own time zone (seed.ts tsAt) */
    const at18 = await page.evaluate(() => new Date(2026, 8, 14, 18, 0, 0, 0).getTime())
    const runRow = monday.find((m) => m.ts === at18)
    expect(runRow, "Run's row, at its end (18:00)").toBeDefined()
    const keep = monday.filter((m) => m.id !== runRow!.id).map((m) => m.id)
    expect(keep).toHaveLength(2)

    await answer(page, 'reopen run on monday', pastReceipt('Run', 'Monday', '17:00'))
    await status(page, 'Run', MON, 'open')
    await status(page, 'Sprint planning', MON, 'done')
    const left = async () =>
      (await table<MemoryRow>(page, 'memory'))
        .filter((m) => m.kind === 'completed' && m.dayKey === MON)
        .map((m) => m.id)
        .sort()
    await expect.poll(left, { message: "Run's own row went" }).toEqual([...keep].sort())

    await reload(page)
    expect(await left(), 'on disk: the same two rows').toEqual([...keep].sort())
    await status(page, 'Run', MON, 'open')
    await status(page, 'Sprint planning', MON, 'done')
  })

  test('M12 and the re-put: Done then Open again takes the completion off; "undo that" puts the same row back, on disk too; Open again once more leaves none on disk', async ({
    page,
  }) => {
    const q3 = await block(page, 'Q3 deck — deep work', WED)
    await tapCard(page, 'Q3 deck', 'Done — a mew')
    await expect.poll(async () => (await completionsOf(page, q3.id)).length).toBe(1)
    const row = (await completionsOf(page, q3.id))[0]

    await tapCard(page, 'Q3 deck', 'Open again')
    await expect
      .poll(async () => (await said(page, todayReceipt('Q3 deck', '9:00', 'zero'))).length)
      .toBe(1)
    await expect.poll(async () => (await completionsOf(page, q3.id)).length).toBe(0)

    await answer(page, 'undo that', UNDONE_Q3_DONE)
    await status(page, 'Q3 deck — deep work', WED, 'done')
    await expect
      .poll(async () => (await completionsOf(page, q3.id)).map((m) => [m.id, m.ts]))
      .toEqual([[row.id, row.ts]])

    await reload(page)
    expect(
      (await completionsOf(page, q3.id)).map((m) => [m.id, m.ts]),
      'on disk: the same row is back'
    ).toEqual([[row.id, row.ts]])
    await status(page, 'Q3 deck — deep work', WED, 'done')

    await tapCard(page, 'Q3 deck', 'Open again')
    await expect.poll(async () => (await completionsOf(page, q3.id)).length).toBe(0)
    await reload(page)
    expect(await rows(page, 'completed', WED), 'on disk: no completion today').toEqual([])
    await status(page, 'Q3 deck — deep work', WED, 'open')
  })

  test('m7 and the clear\'s reach: a clear_blocks with no scope clears nothing and tells the model which there are; "clear today" takes today\'s open blocks and leaves its mew; "undo that" puts back exactly what the clear took, the mew and its completion untouched (on disk too)', async ({
    page,
  }) => {
    /* keyless first: a mew on today, as M12's row makes it */
    const standup = await block(page, 'Team standup', WED)
    await answer(page, 'done with team standup', /^Marked Team standup done/)
    await status(page, 'Team standup', WED, 'done')
    await expect.poll(async () => (await completionsOf(page, standup.id)).length).toBe(1)
    const mew = (await completionsOf(page, standup.id))[0]
    const completedBefore = await rows(page, 'completed')

    /* then the key route. "clear today", not a bare "today": a line typed as a live chip reads
       is that chip's tap (store.ts:12877) */
    const told = await standInModel(page, [
      { says: 'clear it', call: ['toolu_clear_1', 'clear_blocks', {}] },
      { says: 'clear today', call: ['toolu_clear_2', 'clear_blocks', { scope: 'today' }] },
      { says: 'undo that', call: ['toolu_undo', 'undo_last_action', {}] },
    ])
    await keyed(page)
    const before = await week(page)
    const swept = (await blocks(page)).filter(
      (b) => b.dayKey === WED && b.status === 'open' && !b.external
    )
    expect(swept.length, "today's open blocks, MEW's own: more than one").toBeGreaterThan(1)

    /* m7: no scope, nothing cleared, and the tool's answer names the four */
    await say(page, 'clear it')
    await expect
      .poll(() => told.get('toolu_clear_1') ?? '', { message: "clear_blocks' answer to the model" })
      .toContain(WHICH_TO_CLEAR)
    expect(await week(page), 'm7: nothing cleared').toEqual(before)

    /* named: today's open blocks go; the mew and every other day stay */
    await say(page, 'clear today')
    await expect
      .poll(() => told.get('toolu_clear_2') ?? '', { message: "the clear's own line" })
      .toContain(clearedToday(swept.length))
    const gone = new Set(swept.map((b) => b.id))
    await expect
      .poll(() => week(page), { message: "today's open blocks gone, the rest as they were" })
      .toEqual(before.filter((row) => !gone.has(row.split('|')[0])))
    await status(page, 'Team standup', WED, 'done')

    /* "undo that": exactly what the clear took comes back, and nothing else moves */
    await say(page, 'undo that')
    await expect.poll(() => week(page), { message: 'the week as before the clear' }).toEqual(before)
    expect(await rows(page, 'completed'), "the completions as before, the mew's too").toEqual(
      completedBefore
    )
    expect((await completionsOf(page, standup.id)).map((m) => m.id)).toEqual([mew.id])

    await reload(page)
    expect(await week(page), 'on disk: the week as before the clear').toEqual(before)
    expect(await rows(page, 'completed'), 'on disk: the completions as before').toEqual(
      completedBefore
    )
  })

  /* M10, the adoption receipt's own way back. NOT WALKED: the receipt is posted only by the brain's
     reconcile (brainOutbox.ts:1192 and :1719, through store.ts adoptBrainRecords at :15071), and on
     the web that reconcile reads gbrain over MCP JSON-RPC (gbrainHttp.ts: POST /mcp behind a bearer
     key, an initialize handshake and its Mcp-Session-Id, tools/call, a feed read a minute behind its
     cursor). It adopts a page only where the record is newer than this device's side (planMigrate,
     the page's hash, slugOfRef by device id). No __mew* seam reaches adoptBrainRecords. A stand-in
     gbrain that answers all of that is more than an unrun spec can pin; brain-reconcile.test.ts's
     six M10 rows hold it at the store. It walks once there is a stand-in gbrain run locally, or a
     scenario seam beside __mewSimulatePull that hands adoptBrainRecords one batch (an app change).
     The walk, with its words at ec83c58:
     1. a rule of the owner's own on the device (a keyless "remember …"), and then a change of the
        owner's (move Team standup to 15:30), its undo pending;
     2. the brain holds that rule's page, newer; the reconcile adopts it, and one line reads
        `From your brain: <what changed>. I plan with that from now on, and one tap keeps what I had.`
        (brainOutbox.ts:133) with one chip, "keep what I had" (store.ts:15105);
     3. "undo that" takes back the move and leaves the brain's rule: the owner's own pending undo
        stays theirs (store.ts:11637 reaches the adoption only with none pending);
     4. the chip: "Kept what I had: I plan with it again, and your brain gets it back as the newest
        edit." (store.ts:8000); the device's rule row is back and the adopted row gone, in memory
        and, after a reload, on disk;
     5. on a second run, a reload before the chip: no undo reaches across a start, so the tap reads
        "That way back was for your rules as they stood then, so they stay as they are now."
        (store.ts:13479) and the rules stay. */
  test.fixme('M10: the adoption receipt\'s "keep what I had" puts back what the device had, once, and leaves the owner\'s own undo theirs', async () => {
    /* not walked: see the comment above */
  })
})
