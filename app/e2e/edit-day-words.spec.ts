/* Task 136 (#374), the review's browser rows, through the built app, keyless. An edit or a
   move reads the day it names, and only that:
   - "next <weekday>" names a day an edit never pins, so it stays in the name: with one
     pottery this Thursday and one on the Friday after this one, a rename, a length, a span and
     a move said of "pottery next friday" change nothing (the soonest, Thursday's, took them
     before the fix);
   - a possessive today's or tomorrow's names that day: "rename tomorrow's sketch to doodle"
     renames Wednesday's alone, and "move today's sketch to 15:00" moves today's alone, each
     then offering the two wider scopes;
   - a pronoun keeps the day said with it: "it" pointed at today's sketch (a tap on its row),
     "rename it on friday to doodle" renames Friday's alone and offers the scopes; "it" pointed
     at a one-off on Thursday (the block just added), "move it on friday to 8:00" changes
     nothing and says the day it is on;
   - a scope chip tapped before the tool executors' chunk is in (the page reloaded, that load
     held) waits for it, then applies once; a second chip tapped during the wait does nothing;
   - "undo that" after a tap takes back the tap and nothing else;
   - a tap on an occurrence changed since (Friday's, made longer on the Week with Alt+ArrowDown)
     says so and changes nothing.
   Each change is read from IndexedDB: every stored block before and after, byte for byte.

   The series is made in the chat ("repeat sketch every weekday at 19:30"), as
   series-edit-day.spec.ts makes its own, on the same clock: a Tuesday at 09:40, so Wednesday
   is tomorrow, Friday three days on, and the Friday after this one ten. The seed holds a
   Stretch, a Walk and two reviews, so this spec's names are its own (sketch, doodle, pottery)
   and no seed block shares one. 19:30 is clear of the seed on every weekday, and so are
   today's 15:00, Thursday's and the next Friday's 14:00-15:00, and Friday's 19:30 to 20:15.
   Not today's 12:00: "sketch" is in no word list, so it is work (domain/parseWords.ts:52), and
   the plan that makes the series paces each day of this week it lands on (executors.ts:826,
   :1016, :1488). Today's seed runs work from 9:00 to 12:00 (state/seed.ts:32-33), over the 90
   min cap, so that plan tucks a 15 min Breather in at 12:00 (domain/scheduler.ts:71, :446).
   Pacing has no setting (sustenance off would not stop it), and a move does not pace (paceRest's
   callers: executors.ts:1488, :2979, :3087). 15:00 to 16:00 stays clear: Reply to Sam ends at
   15:00, and the Walk starts at 16:00.

   Every line and label below is the head's own (7f55b47):
   - the day phrases: domain/parse.ts:273 (removeDayPin) and :316 (editDayPin), read by a
     pronoun's length edit (:1343), the resize (:1404), the rename (:1838), the length and span
     edits (:1860, :1878) and the move (:2067, :2078);
   - a pinned edit's receipt: state/executors.ts:3408 (", just this one"; " on <Weekday>",
     " today"); a pinned move's: store.ts:8310 (dayInWords) + domain/seriesWords.ts:82
     (restKeepsLine);
   - the offer: seriesWords.ts:142 (body), :144-145 (the two labels), posted by
     executors.ts:462 (offerWiderScope) for an edit (:3397) and a move (:2103);
   - "it" with a day: executors.ts:1668 (resolveTarget), :1692-1708 (that day's occurrence of its
     series, or the line "<name> is on <Weekday>, so everything stays as it is. Name the block
     on <Weekday> and I'll take it from there."); "it" set by a single-block add,
     executors.ts:1566, and by a tap on a day row, ui/focus/FocusView.tsx:104 ->
     ui/components/FocusOrbit.tsx:373 (the dial's card, BlockCard.tsx:91, its "close" :96);
   - a tap before the chunk is in: store.ts:10381 (pickChoice waits before the chip is spent)
     and :8808 (tapOnceIn), then :10481 -> executors.ts:495 (pickWiderScope: the label as the
     owner's line);
   - a changed occurrence: seriesWords.ts:152 (scopeStale), said by executors.ts:511; the Week's
     Alt+ArrowDown: ui/components/weekKeys.ts:68-73 (15 min, :19) through store.ts:11838
     (dragMove, its line :11898), the tile named by weekKeys.ts:230 (blockAriaLabel; a typed
     block is held, so the name ends ", held", :239), in its day's column
     (ui/components/WeekColumns.tsx:475, data-daykey);
   - "undo that": executors.ts:4739-4740 ("Undone." or "Undone — …");
   - the series line: executors.ts:1032; chip names: ui/components/SessionLog.tsx:911 ("choose
     X", "X — picked"); a day row's name: ui/focus/DayRow.tsx:72 ("<title>, <range>"); the
     executors' chunk, as executors-wait.spec.ts names it.

   Kept clear of five ways an unrun spec goes red on its own: no wait on an element that may
   not paint (chips are found in the offer's own row, by its stored id, and asserted by role,
   enabled or disabled; ".mew-thinking" is only waited to be gone); no locator anchored on a
   row's text (rows by data-msg, every line read from IndexedDB); no hidden span read; no
   storage poll across the one reload (each poll runs on one page load); no element found by
   text that another carries (the day row by its name's head, "sketch, ", and the Week tile in
   Friday's column by its name's head, "doodle, 19:30 to <end>", each proved to be the only one;
   the view switch by its group and exact name).

   Written while local runs were paused: CI's e2e job is its first run. */

import { test, expect, type BrowserContext, type Page, type Route } from '@playwright/test'
import { boot } from './helpers'

interface Choice {
  id: string
  label: string
  reply?: string
  picked?: boolean
}
interface Row {
  id: string
  role: string
  body?: string
  ts: number
  choices?: Choice[]
  nudgeType?: string
}
interface Stored {
  id: string
  title: string
  dayKey: string
  startMin: number
  endMin: number
  status?: string
  recurringBlockId?: string
  [k: string]: unknown
}
type Week = Map<string, Stored>
/** the in-page hook this spec reads (state/store.ts), typed here */
interface Hooks {
  __mewHydrated?: () => boolean
}

const NAME = 'sketch'
const NEW = 'doodle'
const ONE_OFF = 'pottery'
const SERIES = `repeat ${NAME} every weekday at 19:30`
const ON_FRIDAY = `rename ${NAME} on friday to ${NEW}`
const AFTER = 'this & the ones after'
const WHOLE = 'the whole series'
/* the ask an edit with no day makes on a series (#343, task 161): a pinned one never does */
const OLD_ASK = `"${NAME}" repeats — which do you mean?`
const AT_1400 = 14 * 60
const AT_1500 = 15 * 60
const AT_1930 = 19 * 60 + 30
/* every request for the tool executors' chunk, a retry's fresh URL included */
const EXECUTORS_CHUNK = /\/assets\/executors-[\w-]+\.js/
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/** One clock, running: this week's Tuesday at 09:40 (the next one when today is past it), in
    the page's own time zone, for every page of the context, reloads included. No `?t=`. As
    series-edit-day.spec.ts sets it. */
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

/** The executors' chunk on this page: let through, or held (asked, and answered only at
    `release`). Every request for it is counted. A page route, so it is asked before the
    context's. */
interface Gate {
  mode: 'through' | 'hold'
  asked: number
  held: Route[]
}
async function chunkGate(page: Page): Promise<Gate> {
  const gate: Gate = { mode: 'through', asked: 0, held: [] }
  await page.route(EXECUTORS_CHUNK, (route) => {
    gate.asked++
    if (gate.mode === 'hold') {
      gate.held.push(route)
      return
    }
    return route.continue()
  })
  return gate
}
/** the held requests go on, and later ones pass */
async function release(gate: Gate) {
  gate.mode = 'through'
  for (const route of gate.held.splice(0)) await route.continue()
}

/** a table of the profile's IndexedDB ("mew"), read-only, as stored; a read before the
    database exists fails rather than making it */
function table<T>(p: Page, name: 'chat' | 'blocks' | 'kv'): Promise<T[]> {
  return p.evaluate(
    (name) =>
      new Promise<unknown[]>((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onupgradeneeded = () => req.transaction?.abort()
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
const settings = async (p: Page) =>
  (await table<{ key: string; value?: Record<string, unknown> }>(p, 'kv')).find(
    (r) => r.key === 'settings'
  )?.value
/** the rows stored after the owner's newest line `text` (by ts, ties included: a reply said
    in the same turn can share the millisecond, and a tie sorts by the random id) */
async function after(p: Page, text: string): Promise<Row[]> {
  const rows = await chat(p)
  const own = rows.filter((m) => m.role === 'user' && m.body === text).at(-1)
  return own ? rows.filter((m) => m.id !== own.id && m.ts >= own.ts) : []
}
/** What a change could ask or offer, other than the row `except`: the old scope ask, a chips
    message with a scope label, or a which-one ask ("the 19:30 (Friday)"). Any other chips
    message MEW posts on its own is logged, not judged. */
const SCOPE_LABELS = ['just this one', AFTER, WHOLE]
function asks(rows: Row[], except?: string) {
  const asked = (m: Row) =>
    m.body === OLD_ASK ||
    !!m.choices?.some((c) => SCOPE_LABELS.includes(c.label) || /^the \d{1,2}:\d{2}\b/.test(c.label))
  for (const m of rows.filter((m) => m.id !== except && m.choices?.length && !asked(m)))
    test.info().annotations.push({
      type: 'another chips message (not judged)',
      description: `${m.body} [${m.choices!.map((c) => c.label).join(' | ')}]`,
    })
  return rows.filter((m) => m.id !== except && asked(m)).map((m) => m.body)
}
/** MEW's line `line`, stored after the owner's `text` */
async function answered(p: Page, text: string, line: string, who: string) {
  await expect
    .poll(async () => (await after(p, text)).map((m) => m.body ?? ''), {
      message: `${who}: "${text}" is answered "${line}"`,
    })
    .toContain(line)
}
/** MEW's own lines after the owner's `text`, once one matches `want`; logged */
async function saidAfter(p: Page, text: string, want: RegExp, who: string) {
  let said: string[] = []
  await expect
    .poll(
      async () =>
        (said = (await after(p, text)).filter((m) => m.role === 'mew').map((m) => m.body ?? ''))
          .length > 0 && said.some((x) => want.test(x)),
      { message: `${who}: "${text}" is answered (${want})` }
    )
    .toBe(true)
  test.info().annotations.push({ type: `MEW, after "${text}"`, description: said.join(' / ') })
  return said
}

/** a block as a sorted-key string, so two reads compare byte for byte */
const canon = (v: unknown) =>
  JSON.stringify(v, (_k, x) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b)))
      : x
  )
const hm = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`
const shape = (b: Stored) =>
  `${b.dayKey} ${hm(b.startMin)}-${hm(b.endMin)} "${b.title}" ${b.status ?? ''}`
const weekday = (dayKey: string) => new Date(`${dayKey}T12:00`).getDay()
const addDays = (dayKey: string, n: number) => {
  const d = new Date(`${dayKey}T12:00`)
  d.setDate(d.getDate() + n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
/** today in the page, on its shifted clock */
const todayOf = (p: Page) =>
  p.evaluate(() => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })

/** every stored block, once two reads 400 ms apart agree */
async function settled(p: Page): Promise<Week> {
  let last = ''
  let rows: Stored[] = []
  await expect
    .poll(
      async () => {
        rows = await table<Stored>(p, 'blocks')
        const now = canon([...rows].sort((a, b) => a.id.localeCompare(b.id)))
        const same = now === last
        last = now
        return same
      },
      { message: 'SPEC: the stored week holds still', intervals: [400], timeout: 15_000 }
    )
    .toBe(true)
  return new Map(rows.map((b) => [b.id, b]))
}
/** what differs between two reads: blocks added, gone, and the fields changed on each */
function changes(before: Week, now: Week) {
  const keys = (a: Stored, b: Stored) =>
    [...new Set([...Object.keys(a), ...Object.keys(b)])]
      .filter((k) => canon(a[k]) !== canon(b[k]))
      .sort()
  return {
    added: [...now.keys()].filter((id) => !before.has(id)).map((id) => shape(now.get(id)!)),
    gone: [...before.keys()].filter((id) => !now.has(id)).map((id) => shape(before.get(id)!)),
    changed: [...now.values()]
      .filter((b) => before.has(b.id) && canon(before.get(b.id)) !== canon(b))
      .map((b) => ({ id: b.id, keys: keys(before.get(b.id)!, b) })),
  }
}
const NONE = { added: [], gone: [], changed: [] }
/** every way `now` differs from what a scope should leave: the series' blocks as `want`
    makes them (day, times, title, status), every other block byte for byte as it was, and
    none come or gone */
function offScope(before: Week, now: Week, ids: Set<string>, want: (b: Stored) => Partial<Stored>) {
  const off: string[] = []
  for (const id of new Set([...before.keys(), ...now.keys()])) {
    const was = before.get(id)
    const is = now.get(id)
    if (!was || !is) off.push(`${was ? 'gone' : 'added'}: ${shape((was ?? is)!)}`)
    else if (!ids.has(id)) {
      if (canon(was) !== canon(is))
        off.push(`not the series, changed: ${shape(was)} -> ${shape(is)}`)
    } else if (shape({ ...was, ...want(was) }) !== shape(is))
      off.push(`series: wanted ${shape({ ...was, ...want(was) })}, stored ${shape(is)}`)
  }
  return off
}

async function say(page: Page, text: string) {
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(text)
  await box.press('Enter')
  await expect(page.locator('.mew-thinking')).toHaveCount(0, { timeout: 15_000 })
}
/** the chat row of a stored message, by its id */
const rowOf = (page: Page, id: string) =>
  page.locator('.session-scroll').locator(`[data-msg="${id}"]`).last()
const chip = (page: Page, offer: Row, label: string) =>
  rowOf(page, offer.id).getByRole('button', { name: `choose ${label}`, exact: true })
const viewButton = (page: Page, name: 'Focus' | 'Week') =>
  page.getByRole('group', { name: 'View' }).getByRole('button', { name, exact: true })

/** keyless: no model key, and no local model (a local one is on this machine, which the
    route lets through) */
async function keyless(page: Page) {
  await expect
    .poll(
      async () => {
        const v = await settings(page)
        return v
          ? [v.anthropicKey ?? '', v.openaiKey ?? '', v.modelLocation ?? 'remote']
          : 'no settings stored yet'
      },
      { message: 'SPEC: the profile is keyless (no key, no local model)' }
    )
    .toEqual(['', '', 'remote'])
}

/** the stored blocks named pottery, as "<day> <start>-<end>", sorted */
const potteries = async (p: Page) =>
  (await table<Stored>(p, 'blocks'))
    .filter((b) => b.title === ONE_OFF)
    .map((b) => `${b.dayKey} ${hm(b.startMin)}-${hm(b.endMin)}`)
    .sort()

/** The weekday series, made in the chat, and the seed around it, proved before any change:
    keyless; one series id; the receipt's count is what storage holds; every one at 19:30,
    open and on a weekday; today, a Tuesday, first; one on Wednesday and one on Friday;
    nothing else named sketch or doodle; today's 15:00 and Friday's 19:30 to 20:15 clear.
    Returns the week as stored, held still. */
async function makeSeries(page: Page) {
  await keyless(page)
  await say(page, SERIES)
  let made = ''
  await expect
    .poll(
      async () =>
        (made =
          (await after(page, SERIES))
            .map((m) => m.body ?? '')
            .find((x) => /sketch repeats .* — \d+ blocks through /.test(x)) ?? ''),
      { message: 'SPEC: the series line (executors.ts:1032)' }
    )
    .not.toBe('')
  const n = Number(/ — (\d+) blocks through /.exec(made)![1])
  await expect
    .poll(
      async () =>
        (await table<Stored>(page, 'blocks')).filter((b) => b.title === NAME && b.recurringBlockId)
          .length,
      { message: 'SPEC: the receipt counts it' }
    )
    .toBe(n)
  const before = await settled(page)
  const all = [...before.values()]
    .filter((b) => b.title === NAME && b.recurringBlockId)
    .sort((a, b) => a.dayKey.localeCompare(b.dayKey))
  const sid = all[0].recurringBlockId!
  expect(all.length, 'SPEC: a series, not one block').toBeGreaterThan(20)
  expect(new Set(all.map((b) => b.recurringBlockId)).size, 'SPEC: one series').toBe(1)
  expect(
    all.filter((b) => b.startMin !== AT_1930 || b.status !== 'open').map(shape),
    'SPEC: every one open at 19:30'
  ).toEqual([])
  const len = all[0].endMin - all[0].startMin
  expect(new Set(all.map((b) => b.endMin - b.startMin)), 'SPEC: one length').toEqual(new Set([len]))
  expect(
    all.filter((b) => weekday(b.dayKey) === 0 || weekday(b.dayKey) === 6).map(shape),
    'SPEC: weekdays only'
  ).toEqual([])
  const today = all[0].dayKey
  expect(weekday(today), 'SPEC: today, a Tuesday, first').toBe(2)
  const wed = addDays(today, 1)
  const fri = addDays(today, 3)
  const ids = new Set(all.map((b) => b.id))
  const on = (day: string) => all.filter((b) => b.dayKey === day)
  for (const [day, what] of [
    [today, 'today'],
    [wed, 'Wednesday'],
    [fri, 'Friday'],
  ])
    expect(on(day).length, `SPEC: one sketch of the series ${what}`).toBe(1)
  expect(
    [...before.values()].filter((b) => !ids.has(b.id) && /sketch|doodle/i.test(b.title)).map(shape),
    'SPEC: no other block is named sketch or doodle'
  ).toEqual([])
  /* where a case moves or stretches one: clear, so its receipt carries no overlap note (today's
     15:00, not 12:00, where the series' own plan tucked a Breather: see the header) */
  const clear = (day: string, from: number, to: number, own: string) =>
    [...before.values()]
      .filter((b) => b.dayKey === day && b.id !== own && b.startMin < to && from < b.endMin)
      .map(shape)
  const todayId = on(today)[0].id
  const friId = on(fri)[0].id
  expect(clear(today, AT_1500, AT_1500 + len, todayId), "SPEC: today's 15:00 is clear").toEqual([])
  expect(
    clear(fri, AT_1930, AT_1930 + len + 15, friId),
    "SPEC: Friday's 19:30 is clear for 15 min more"
  ).toEqual([])
  /* Friday on: Friday and every later one (today, Wednesday and Thursday are earlier) */
  const fromFri = all.filter((b) => b.dayKey >= fri).length
  expect(fromFri, 'SPEC: three earlier ones (today, Wednesday, Thursday)').toBe(n - 3)
  return { n, sid, ids, len, today, fri, todayId, wedId: on(wed)[0].id, friId, fromFri, before }
}
const nameReceipt = (len: number, day: string) =>
  `Updated — ${NEW} ${day} is now ${hm(AT_1930)}–${hm(AT_1930 + len)} (${len} min), just this one.`
const nameOffer = (n: number) =>
  `The other ${n - 1} ${NAME} blocks keep their name. The same for more of them?`

/** The offer after a pinned change: stored once, its body as given, the two chips in order,
    and no other scope ask; on screen, the two chips by name, live. */
async function offered(page: Page, line: string, body: string) {
  let offer: Row | undefined
  await expect
    .poll(async () => (offer = (await after(page, line)).find((m) => m.body === body))?.id ?? '', {
      message: `APP: "${line}" is followed by the offer "${body}"`,
    })
    .not.toBe('')
  /* once: a second offer, or the old ask, would have landed by now */
  await page.waitForTimeout(1_000)
  const rows = await chat(page)
  expect(rows.filter((m) => m.body === body).length, 'APP: the offer is made once').toBe(1)
  expect(
    asks(await after(page, line), offer!.id),
    'APP: a pinned change asks no scope question and offers no other scope'
  ).toEqual([])
  const stored = rows.find((m) => m.id === offer!.id)!
  expect(
    stored.choices?.map((c) => [c.label, !!c.picked]),
    'APP: the two wider scopes, in order, none taken'
  ).toEqual([
    [AFTER, false],
    [WHOLE, false],
  ])
  await expect(
    rowOf(page, stored.id).getByRole('button'),
    'APP: two chips on the offer'
  ).toHaveCount(2)
  for (const label of [AFTER, WHOLE])
    await expect(chip(page, stored, label), `APP: "${label}" is live`).toBeEnabled()
  return stored
}

/** A tap on the offer's chip `label`: its receipt, said once, and the offer spent: both
    chips inert, a second tap on either reaching nothing. Returns the week after the tap. */
async function tapOnce(page: Page, offer: Row, label: string, receipt: string) {
  await chip(page, offer, label).click()
  await answered(page, label, receipt, 'APP')
  const done = await settled(page)
  const other = label === AFTER ? WHOLE : AFTER
  const picked = rowOf(page, offer.id).getByRole('button', {
    name: `${label} — picked`,
    exact: true,
  })
  await expect(picked, 'APP: the tapped chip reads picked, and is inert').toBeDisabled()
  await expect(
    chip(page, offer, other),
    'APP: the other chip is inert once one is taken'
  ).toBeDisabled()
  /* a second tap on either: a disabled button takes no click */
  await picked.click({ force: true })
  await chip(page, offer, other).click({ force: true })
  await page.waitForTimeout(1_000)
  expect(changes(done, await settled(page)), 'APP: a second tap changes nothing').toEqual(NONE)
  const rows = await chat(page)
  expect(
    rows.filter((m) => m.role === 'user' && m.body === label).length,
    "APP: one owner line for the tap (pickWiderScope says the label as the owner's)"
  ).toBe(1)
  expect(rows.filter((m) => m.body === receipt).length, 'APP: the receipt is said once').toBe(1)
  return done
}

/** the stored offer's chips, as [label, picked] */
const picks = async (page: Page, offer: Row) =>
  (await chat(page)).find((m) => m.id === offer.id)?.choices?.map((c) => [c.label, !!c.picked])

test.describe('an edit or a move reads the day it names, and nothing more, keyless (#374)', () => {
  test.describe.configure({ timeout: 90_000 })
  let refused: string[] = []
  let errs: ReturnType<typeof watch>
  let t0 = 0
  test.beforeEach(async ({ context, page }) => {
    t0 = Date.now()
    await tuesdayClock(context)
    refused = await localOnly(context)
    errs = watch(page)
    await boot(page, { at: '' })
  })
  test.afterEach(() => {
    test.info().annotations.push({ type: 'elapsed ms', description: String(Date.now() - t0) })
    expect(errs.pageErrors, 'APP: page errors').toEqual([])
    expect(errs.consoleErrors, 'APP: console errors').toEqual([])
    expect(
      refused,
      'APP first: a keyless run asked a host other than this machine (read the URL)'
    ).toEqual([])
  })

  test('"next friday" stays in the name: a rename, a length, a span and a move of "pottery next friday" change nothing', async ({
    page,
  }) => {
    await keyless(page)
    const today = await todayOf(page)
    expect(weekday(today), 'SPEC: the clock is a Tuesday').toBe(2)
    const thu = addDays(today, 2)
    const nextFri = addDays(today, 10)
    /* this Thursday's, then the Friday after this one's, said by its date */
    await say(page, `add ${ONE_OFF} on thursday 14-15`)
    await expect
      .poll(() => potteries(page), { message: "SPEC: this Thursday's pottery, 14:00-15:00" })
      .toEqual([`${thu} ${hm(AT_1400)}-${hm(AT_1500)}`])
    await say(
      page,
      `add ${ONE_OFF} on ${MONTHS[Number(nextFri.slice(5, 7)) - 1]} ${Number(nextFri.slice(8, 10))} 14-15`
    )
    await expect
      .poll(() => potteries(page), {
        message: 'SPEC: and one on the Friday after this one, 14:00-15:00',
      })
      .toEqual([`${thu} ${hm(AT_1400)}-${hm(AT_1500)}`, `${nextFri} ${hm(AT_1400)}-${hm(AT_1500)}`])
    const before = await settled(page)
    expect(
      [...before.values()].filter((b) => b.title === ONE_OFF && b.recurringBlockId).map(shape),
      'SPEC: two one-offs, no series'
    ).toEqual([])
    for (const line of [
      `rename ${ONE_OFF} next friday to ceramics`,
      `make ${ONE_OFF} next friday 45 min`,
      `${ONE_OFF} next friday should be 8-9`,
      `move ${ONE_OFF} next friday to 8:00`,
    ]) {
      await say(page, line)
      const said = await saidAfter(page, line, /./, 'APP')
      expect(
        said.filter((x) => /^(Updated|Moved) —/.test(x)),
        `APP: "${line}" is answered with no change made (before the fix, Thursday's took it)`
      ).toEqual([])
      await page.waitForTimeout(1_000)
      expect(
        changes(before, await settled(page)),
        `APP: after "${line}", both potteries keep their name, day, time and length, and nothing else moved`
      ).toEqual(NONE)
      /* an ask here is no change, so it is logged, not judged (the fix claims the shapes) */
      const asked = asks(await after(page, line))
      if (asked.length)
        test.info().annotations.push({
          type: `asked, after "${line}" (not judged)`,
          description: asked.join(' / '),
        })
    }
  })

  test(`"rename tomorrow's ${NAME} to ${NEW}": Wednesday's alone, then the offer`, async ({
    page,
  }) => {
    const s = await makeSeries(page)
    const line = `rename tomorrow's ${NAME} to ${NEW}`
    await say(page, line)
    await answered(page, line, nameReceipt(s.len, 'on Wednesday'), 'APP')
    await offered(page, line, nameOffer(s.n))
    const mid = await settled(page)
    expect(
      changes(s.before, mid),
      `APP: Wednesday's ${NAME} alone, its name alone (not "'s ${NEW}")`
    ).toEqual({ ...NONE, changed: [{ id: s.wedId, keys: ['title'] }] })
    expect(mid.get(s.wedId)!.title).toBe(NEW)
  })

  test(`"move today's ${NAME} to 15:00": today's alone, then the offer`, async ({ page }) => {
    const s = await makeSeries(page)
    const line = `move today's ${NAME} to 15:00`
    await say(page, line)
    /* the receipt's head: "today's" read as the day, not the name. What follows it (a note on
       what 15:00 sits next to, the rest line once the planner chunk is in) is logged */
    const said = await saidAfter(page, line, /^Moved — /, 'APP')
    expect(
      said.filter((x) => /^Moved — /.test(x)),
      `APP: one move, of today's ${NAME}, said as "${NAME}" (not "today's ${NAME}")`
    ).toEqual([expect.stringMatching(new RegExp(`^Moved — ${NAME} now lives today at 15:00\\b`))])
    await offered(
      page,
      line,
      `The other ${s.n - 1} ${NAME} blocks keep their time. The same for more of them?`
    )
    const mid = await settled(page)
    expect(changes(s.before, mid), `APP: today's ${NAME} alone, its times alone`).toEqual({
      ...NONE,
      changed: [{ id: s.todayId, keys: ['endMin', 'startMin'] }],
    })
    expect(shape(mid.get(s.todayId)!)).toBe(
      shape({ ...s.before.get(s.todayId)!, startMin: AT_1500, endMin: AT_1500 + s.len })
    )
  })

  test(`"it" keeps its day: pointed at today's ${NAME}, "rename it on friday to ${NEW}" renames Friday's alone, then the offer`, async ({
    page,
  }) => {
    const s = await makeSeries(page)
    /* the owner points: a tap on today's row opens its card, and makes it "it" */
    const row = page.locator(`.focus-row-hit[aria-label^="${NAME}, "]`)
    await expect(row, `SPEC: one row of today is ${NAME}`).toHaveCount(1)
    await row.click()
    const card = page.locator('.nx-card.center')
    await expect(card, `SPEC: the tap opens today's ${NAME} card`).toHaveCount(1)
    await card.getByRole('button', { name: 'close', exact: true }).click()
    await expect(card, 'SPEC: the card closes').toHaveCount(0)
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    expect(changes(s.before, await settled(page)), 'SPEC: the tap changes nothing').toEqual(NONE)
    const line = `rename it on friday to ${NEW}`
    await say(page, line)
    await answered(page, line, nameReceipt(s.len, 'on Friday'), 'APP')
    await offered(page, line, nameOffer(s.n))
    expect(
      changes(s.before, await settled(page)),
      `APP: Friday's ${NAME} alone, its name alone; today's, which "it" points at, keeps its own`
    ).toEqual({ ...NONE, changed: [{ id: s.friId, keys: ['title'] }] })
  })

  test('"it" keeps its day: pointed at a one-off on Thursday, "move it on friday to 8:00" says the day it is on and changes nothing', async ({
    page,
  }) => {
    await keyless(page)
    const today = await todayOf(page)
    expect(weekday(today), 'SPEC: the clock is a Tuesday').toBe(2)
    /* a block just added is "it" */
    await say(page, `add ${ONE_OFF} on thursday 14-15`)
    await expect
      .poll(() => potteries(page), { message: "SPEC: this Thursday's pottery, 14:00-15:00" })
      .toEqual([`${addDays(today, 2)} ${hm(AT_1400)}-${hm(AT_1500)}`])
    const before = await settled(page)
    const line = 'move it on friday to 8:00'
    await say(page, line)
    await answered(
      page,
      line,
      `${ONE_OFF} is on Thursday, so everything stays as it is. Name the block on Friday and I'll take it from there.`,
      'APP'
    )
    await page.waitForTimeout(1_000)
    expect(changes(before, await settled(page)), 'APP: the week stays').toEqual(NONE)
    expect(asks(await after(page, line)), 'APP: nothing is asked or offered').toEqual([])
    expect(
      (await after(page, line)).filter((m) => /^Moved —/.test(m.body ?? '')).length,
      'APP: no move is said'
    ).toBe(0)
  })

  test(`a chip tapped before the executors' chunk is in waits for it, then applies once; a second chip tapped in the wait does nothing`, async ({
    page,
  }) => {
    test.setTimeout(120_000)
    const gate = await chunkGate(page)
    const s = await makeSeries(page)
    await say(page, ON_FRIDAY)
    await answered(page, ON_FRIDAY, nameReceipt(s.len, 'on Friday'), 'APP')
    const offer = await offered(page, ON_FRIDAY, nameOffer(s.n))
    const mid = await settled(page)
    /* a reload waits for no write: the tour's answer, the offer and the rename are stored */
    await expect
      .poll(async () => (await settings(page))?.hasSeenOnboarding, {
        message: "SPEC: the tour's answer is stored before the reload",
      })
      .toBe(true)

    /* the next start, its load of the chunk held */
    gate.mode = 'hold'
    const asked = gate.asked
    await page.reload()
    await expect(page.locator('.nx-stage')).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
    await page.waitForFunction(() => (window as unknown as Hooks).__mewHydrated?.() === true)
    await expect(page.locator('.ob-scrim'), 'SPEC: a returning profile: no tour').toHaveCount(0)
    await expect
      .poll(() => gate.asked, {
        timeout: 10_000,
        message: 'SPEC: this start asked for the chunk, and it is held',
      })
      .toBeGreaterThan(asked)
    for (const label of [WHOLE, AFTER])
      await expect(
        chip(page, offer, label),
        `SPEC: "${label}" is live after the reload`
      ).toBeEnabled()

    /* two taps while the chunk is held: neither acts yet */
    await chip(page, offer, WHOLE).click()
    await chip(page, offer, AFTER).click()
    await page.waitForTimeout(1_500)
    expect(
      changes(mid, await settled(page)),
      'APP: nothing applies while the chunk is held'
    ).toEqual(NONE)
    const waiting = (await chat(page)).filter((m) => m.ts > offer.ts)
    expect(
      waiting.filter((m) => m.role === 'user').map((m) => m.body),
      'APP: no owner line yet: the tap waits before it is said'
    ).toEqual([])
    expect(
      waiting.filter((m) => m.nudgeType === 'reload').map((m) => m.body),
      'APP: a held chunk is a wait, not a reload line'
    ).toEqual([])
    expect(await picks(page, offer), 'APP: no chip is spent while the tap waits').toEqual([
      [AFTER, false],
      [WHOLE, false],
    ])

    /* the chunk lands: the first tap applies, the second finds the offer spent */
    await release(gate)
    await answered(page, WHOLE, `Updated — ${NEW} across the whole series (${s.n} blocks).`, 'APP')
    await page.waitForTimeout(1_500) // a second apply would have landed by now
    const done = await settled(page)
    expect(
      offScope(s.before, done, s.ids, () => ({ title: NEW })),
      'APP: every one of the series renamed; nothing else'
    ).toEqual([])
    expect(
      new Set([...s.ids].map((id) => done.get(id)!.recurringBlockId)),
      'APP: still one series (the second tap split nothing off)'
    ).toEqual(new Set([s.sid]))
    const rows = (await chat(page)).filter((m) => m.ts > offer.ts)
    expect(
      rows.filter((m) => m.role === 'user').map((m) => m.body),
      'APP: one owner line, the first tap'
    ).toEqual([WHOLE])
    expect(
      rows.filter((m) => /^Updated —/.test(m.body ?? '')).map((m) => m.body),
      'APP: one receipt'
    ).toEqual([`Updated — ${NEW} across the whole series (${s.n} blocks).`])
    expect(await picks(page, offer), 'APP: the first tap is the one spent').toEqual([
      [AFTER, false],
      [WHOLE, true],
    ])
    for (const label of [WHOLE, AFTER])
      await expect(
        rowOf(page, offer.id).getByRole('button', { name: new RegExp(label) }),
        `APP: "${label}" is inert`
      ).toBeDisabled()
    expect(gate.asked - asked, 'APP: this start fetched the chunk once').toBe(1)
  })

  test(`"undo that" after "${AFTER}" takes back the tap alone`, async ({ page }) => {
    const s = await makeSeries(page)
    await say(page, ON_FRIDAY)
    await answered(page, ON_FRIDAY, nameReceipt(s.len, 'on Friday'), 'APP')
    const offer = await offered(page, ON_FRIDAY, nameOffer(s.n))
    const mid = await settled(page)
    const done = await tapOnce(
      page,
      offer,
      AFTER,
      `Updated — ${NEW} from Friday on (${s.fromFri} blocks); the earlier ones keep their old shape.`
    )
    expect(
      offScope(s.before, done, s.ids, (b) => ({ title: b.dayKey >= s.fri ? NEW : NAME })),
      'APP: (before the undo) Friday on renamed, the earlier ones keep sketch'
    ).toEqual([])
    await say(page, 'undo that')
    await saidAfter(page, 'undo that', /^Undone\b/, 'APP')
    await page.waitForTimeout(1_000)
    expect(
      changes(mid, await settled(page)),
      "APP: the week is as the pinned rename left it: the tap is taken back (names and the split), Friday's rename stays"
    ).toEqual(NONE)
  })

  test("a tap on an occurrence changed since says so and changes nothing (Friday's, made longer on the Week)", async ({
    page,
  }) => {
    const s = await makeSeries(page)
    await say(page, ON_FRIDAY)
    await answered(page, ON_FRIDAY, nameReceipt(s.len, 'on Friday'), 'APP')
    const offer = await offered(page, ON_FRIDAY, nameOffer(s.n))
    const mid = await settled(page)

    /* on the Week, Friday's doodle gets 15 min longer from the keyboard: no owner line */
    await viewButton(page, 'Week').click()
    /* in Friday's column, by its name's head: a typed block is held, so the name ends ", held" */
    const tile = page.locator(
      `.wk-grid .nxb-col[data-daykey="${s.fri}"] .nxb-blk[aria-label^="${NEW}, ${hm(AT_1930)} to ${hm(AT_1930 + s.len)}"]`
    )
    await expect(tile, `SPEC: Friday's ${NEW} on the Week, once`).toHaveCount(1)
    await tile.focus()
    await page.keyboard.press('Alt+ArrowDown')
    const end = AT_1930 + s.len + 15
    await expect
      .poll(
        async () => (await table<Stored>(page, 'blocks')).find((b) => b.id === s.friId)?.endMin,
        { message: `SPEC: Alt+ArrowDown makes Friday's ${NEW} 15 min longer` }
      )
      .toBe(end)
    /* its line's head (an overlap note or a way back may follow, by store.ts:11898) */
    const resizedLine = `Resized — ${NEW} now runs ${hm(AT_1930)}–${hm(end)} (${s.len + 15} min)`
    await expect
      .poll(
        async () =>
          (await chat(page)).filter(
            (m) => m.role === 'mew' && (m.body ?? '').startsWith(resizedLine)
          ).length,
        { message: `SPEC: the Week says "${resizedLine}…"` }
      )
      .toBe(1)
    const resized = await settled(page)
    const moved = changes(mid, resized)
    expect(
      [moved.added, moved.gone, moved.changed.map((c) => c.id)],
      "SPEC: the resize changes Friday's alone"
    ).toEqual([[], [], [s.friId]])
    expect(shape(resized.get(s.friId)!), 'SPEC: ... its end alone').toBe(
      shape({ ...mid.get(s.friId)!, endMin: end })
    )

    /* back on Focus, the offer is still live (a resize is no owner line), and its tap says so */
    await viewButton(page, 'Focus').click()
    await expect(page.locator('.nx-stage')).toBeVisible()
    await expect(chip(page, offer, WHOLE), 'APP: the offer is still live').toBeEnabled()
    await chip(page, offer, WHOLE).click()
    const stale = `Friday's ${NEW} has changed since, so everything stays as it is.`
    await answered(page, WHOLE, stale, 'APP')
    await page.waitForTimeout(1_000)
    expect(changes(resized, await settled(page)), 'APP: the week stays').toEqual(NONE)
    const rows = (await chat(page)).filter((m) => m.ts > offer.ts)
    expect(
      rows.filter((m) => m.role === 'user').map((m) => m.body),
      'APP: one owner line, the tap'
    ).toEqual([WHOLE])
    expect(rows.filter((m) => m.body === stale).length, 'APP: said once').toBe(1)
    expect(
      rows.filter((m) => /^Updated —/.test(m.body ?? '')).map((m) => m.body),
      'APP: no change is said'
    ).toEqual([])
    for (const label of [WHOLE, AFTER])
      await expect(
        rowOf(page, offer.id).getByRole('button', { name: new RegExp(label) }),
        `APP: "${label}" is inert after the tap`
      ).toBeDisabled()
  })
})
