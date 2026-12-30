/* Task 136 (#374), through the built app, keyless: an edit names its block's day, and on a
   series that day is one occurrence. "rename stretch on friday to yoga" and "move stretch on
   friday to 8:00" change Friday's stretch alone (a raw read of every stored block before and
   after); one chips message then offers "this & the ones after" and "the whole series", and
   each tap does exactly that scope, once. A day with no stretch says so on both verbs and
   changes nothing. The keyless floor reads the same sentences: no model key and no local
   model, no request leaves the machine, and a chip's own sentence, typed, does what its tap
   does.

   The series is made in the chat ("repeat stretch every weekday at 19:30"), as
   series-move-scope.spec.ts makes its own, on the same clock: a Tuesday at 09:40 (the seed
   has a block running then), so Friday is three days on and Saturday, four, holds no
   stretch. The seed's own "Stretch" is Wednesday's at 17:30, outside the series: a
   same-named block on another day that every case leaves as it was. 19:30 is clear of the
   seed on every day, and so is Friday from 8:00 to its 9:00 block.

   Every line and label below is the head's own (c9d1d4a):
   - the receipt of a pinned edit: state/store.ts:10255 (execEdit; ", just this one");
   - a pinned move: store.ts:8881 (moveResolved) + domain/seriesWords.ts:82 (restKeepsLine);
   - the offer: seriesWords.ts:142 (body), :144-145 (the two labels), posted by
     store.ts:5532 (offerWiderScope);
   - a tap: store.ts:5559 (pickWiderScope: the label as the owner's line), then
     store.ts:10104-10106 (applyEditScope) or seriesWords.ts:64-78 (scopeMoveLine);
   - the chips' sentences: store.ts:10035 (editReissue), :5545 (the move's), :1062 (dayPin),
     :9979 (scopeWord);
   - a day with no such block: store.ts:8362 (resolvePrecise, "to change" / "to move");
   - the old scope ask a pinned edit must not make: store.ts:9990 (offerRecurringScope);
   - the series line: store.ts:7371; chip names: ui/components/SessionLog.tsx:884 ("choose
     X", "X — picked"); the composer: SessionLog.tsx:1092.

   Kept clear of four ways an unrun spec goes red on its own: no wait on an element that may
   not paint (the chips are found by the offer's stored id and asserted by role, enabled or
   disabled; ".mew-thinking" is only waited to be gone); no locator anchored on a row's text
   (a row starts with the speaker's mark: rows are found by data-msg, and every line is read
   from IndexedDB); no hidden span read (a chip by its accessible name); no navigation after
   the boot, so no storage poll crosses one.

   Written while local runs were paused: CI's e2e job is its first run. */

import { test, expect, type BrowserContext, type Page } from '@playwright/test'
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

const SERIES = 'repeat stretch every weekday at 19:30'
const RENAME = 'rename stretch on friday to yoga'
const MOVE = 'move stretch on friday to 8:00'
const AFTER = 'this & the ones after'
const WHOLE = 'the whole series'
/* the ask an edit with no day makes on a series (#343, task 161): a pinned one never does */
const OLD_ASK = '"stretch" repeats — which do you mean?'
const AT_1930 = 19 * 60 + 30
const AT_0800 = 8 * 60

/** One clock, running: this week's Tuesday at 09:40 (the next one when today is past it), in
    the page's own time zone, for every page of the context. No `?t=`. As
    series-move-scope.spec.ts sets it. */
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
/** the rows stored after the owner's newest line `text` (by ts, ties included: a reply said
    in the same turn can share the millisecond, and a tie sorts by the random id) */
async function after(p: Page, text: string): Promise<Row[]> {
  const rows = await chat(p)
  const own = rows.filter((m) => m.role === 'user' && m.body === text).at(-1)
  return own ? rows.filter((m) => m.id !== own.id && m.ts >= own.ts) : []
}
/** What a change on the series could ask or offer, other than the row `except`: the old scope
    ask, a chips message with a scope label, or a which-one ask ("the 19:30 (Friday)",
    resolvePrecise). Any other chips message MEW posts on its own is logged, not judged. */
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
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "Jan 4", or "Jan 4, 2028" in another year than today's (domain/time.ts fmtShortDateFrom) */
const shortFrom = (k: string, today: string) =>
  `${MON[Number(k.slice(5, 7)) - 1]} ${Number(k.slice(8, 10))}${k.slice(0, 4) === today.slice(0, 4) ? '' : `, ${k.slice(0, 4)}`}`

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

/** The weekday series, made in the chat, and the seed around it, proved before any edit:
    keyless; one series id; the receipt's count is what storage holds; every one at 19:30,
    open and on a weekday; today, a Tuesday, first; exactly one on this Friday; nothing named
    stretch on Saturday. Returns the week as stored, held still. */
async function makeSeries(page: Page) {
  /* keyless: no model key, and no local model (a local one is on this machine, which the
     route lets through) */
  await expect
    .poll(
      async () => {
        const v = (await table<{ key: string; value?: Record<string, unknown> }>(page, 'kv')).find(
          (r) => r.key === 'settings'
        )?.value
        return v
          ? [v.anthropicKey ?? '', v.openaiKey ?? '', v.modelLocation ?? 'remote']
          : 'no settings stored yet'
      },
      { message: 'SPEC: the profile is keyless (no key, no local model)' }
    )
    .toEqual(['', '', 'remote'])
  await say(page, SERIES)
  let made = ''
  await expect
    .poll(
      async () =>
        (made =
          (await after(page, SERIES))
            .map((m) => m.body ?? '')
            .find((x) => /stretch repeats .* — \d+ blocks through /.test(x)) ?? ''),
      { message: 'SPEC: the series line (store.ts:7371)' }
    )
    .not.toBe('')
  const n = Number(/ — (\d+) blocks through /.exec(made)![1])
  const stretches = async () =>
    (await table<Stored>(page, 'blocks')).filter((b) => b.title === 'stretch' && b.recurringBlockId)
  await expect
    .poll(async () => (await stretches()).length, { message: 'SPEC: the receipt counts it' })
    .toBe(n)
  const before = await settled(page)
  const all = [...before.values()]
    .filter((b) => b.title === 'stretch' && b.recurringBlockId)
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
  const fri = addDays(today, 3)
  const sat = addDays(today, 4)
  const onFri = all.filter((b) => b.dayKey === fri)
  expect(onFri.length, 'SPEC: one stretch of the series on this Friday').toBe(1)
  expect(
    [...before.values()].filter((b) => b.dayKey === fri && /stretch/i.test(b.title)).length,
    'SPEC: no other stretch on Friday'
  ).toBe(1)
  expect(
    [...before.values()].filter((b) => b.dayKey === sat && /stretch/i.test(b.title)).map(shape),
    'SPEC: nothing named stretch on Saturday'
  ).toEqual([])
  /* the move's receipt carries no overlap note only while Friday's 8:00 is clear */
  expect(
    [...before.values()]
      .filter(
        (b) =>
          b.dayKey === fri &&
          b.id !== onFri[0].id &&
          b.startMin < AT_0800 + len &&
          AT_0800 < b.endMin
      )
      .map(shape),
    "SPEC: Friday's 8:00 is clear"
  ).toEqual([])
  /* the seed's own Stretch, logged: a same-named block outside the series, which every
     case below leaves byte for byte as it was */
  const seedOwn = [...before.values()].filter((b) => b.title === 'Stretch')
  test.info().annotations.push({
    type: "the seed's own Stretch",
    description: seedOwn
      .map((b) => `${shape(b)} series=${b.recurringBlockId ?? 'none'}`)
      .join('; '),
  })
  const ids = new Set(all.map((b) => b.id))
  const last = all.at(-1)!.dayKey
  /* Friday on: Friday and every later one (today, Wednesday and Thursday are earlier) */
  const fromFri = all.filter((b) => b.dayKey >= fri).length
  expect(fromFri, 'SPEC: three earlier ones (today, Wednesday, Thursday)').toBe(n - 3)
  return { n, sid, ids, len, today, fri, friId: onFri[0].id, fromFri, last, before }
}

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
  const row = rowOf(page, stored.id)
  await expect(row.getByRole('button'), 'APP: two chips on the offer').toHaveCount(2)
  for (const label of [AFTER, WHOLE])
    await expect(
      row.getByRole('button', { name: `choose ${label}`, exact: true }),
      `APP: "${label}" is live`
    ).toBeEnabled()
  return stored
}

/** A tap on the offer's chip `label`: its receipt, said once, and the offer spent: both
    chips inert, a second tap on either reaching nothing. Returns the week after the tap. */
async function tapOnce(page: Page, offer: Row, label: string, receipt: string) {
  const row = rowOf(page, offer.id)
  await row.getByRole('button', { name: `choose ${label}`, exact: true }).click()
  await answered(page, label, receipt, 'APP')
  const done = await settled(page)
  const other = label === AFTER ? WHOLE : AFTER
  const picked = row.getByRole('button', { name: `${label} — picked`, exact: true })
  await expect(picked, 'APP: the tapped chip reads picked, and is inert').toBeDisabled()
  await expect(
    row.getByRole('button', { name: `choose ${other}`, exact: true }),
    'APP: the other chip is inert once one is taken'
  ).toBeDisabled()
  /* a second tap on either: a disabled button takes no click */
  await picked.click({ force: true })
  await row.getByRole('button', { name: `choose ${other}`, exact: true }).click({ force: true })
  await page.waitForTimeout(1_000)
  expect(changes(done, await settled(page)), 'APP: a second tap changes nothing').toEqual(NONE)
  const rows = await chat(page)
  expect(
    rows.filter((m) => m.role === 'user' && m.body === label).length,
    "APP: one owner line for the tap (pickWiderScope says the label as the owner's)"
  ).toBe(1)
  expect(rows.filter((m) => m.body === receipt).length, 'APP: the receipt is said once').toBe(1)
  expect(
    rows.find((m) => m.id === offer.id)?.choices?.map((c) => [c.label, !!c.picked]),
    'APP: the stored offer marks the tapped chip alone'
  ).toEqual([
    [AFTER, label === AFTER],
    [WHOLE, label === WHOLE],
  ])
  return done
}

test.describe('an edit on a series knows its day and offers its scope, keyless (#374)', () => {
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

  test(`"${RENAME}": Friday's alone, then one offer; "${AFTER}" renames Friday on, once`, async ({
    page,
  }) => {
    const s = await makeSeries(page)
    await say(page, RENAME)
    await answered(
      page,
      RENAME,
      `Updated — yoga on Friday is now ${hm(AT_1930)}–${hm(AT_1930 + s.len)} (${s.len} min), just this one.`,
      'APP'
    )
    const offer = await offered(
      page,
      RENAME,
      `The other ${s.n - 1} stretch blocks keep their name. The same for more of them?`
    )
    const mid = await settled(page)
    expect(changes(s.before, mid), "APP: Friday's stretch alone, its name alone").toEqual({
      ...NONE,
      changed: [{ id: s.friId, keys: ['title'] }],
    })
    expect(mid.get(s.friId)!.title).toBe('yoga')
    const done = await tapOnce(
      page,
      offer,
      AFTER,
      `Updated — yoga from Friday on (${s.fromFri} blocks); the earlier ones keep their old shape.`
    )
    expect(
      offScope(s.before, done, s.ids, (b) => ({ title: b.dayKey >= s.fri ? 'yoga' : 'stretch' })),
      'APP: Friday and every later one renamed; today, Wednesday and Thursday keep stretch; nothing else'
    ).toEqual([])
    /* the split (applyEditScope): Friday on is a series of its own, the earlier ones keep theirs */
    const series = (fromFri: boolean) =>
      new Set(
        [...s.ids]
          .map((id) => done.get(id)!)
          .filter((b) => (fromFri ? b.dayKey >= s.fri : b.dayKey < s.fri))
          .map((b) => b.recurringBlockId)
      )
    expect([...series(false)], 'APP: the earlier ones keep the series').toEqual([s.sid])
    expect(series(true).size, 'APP: Friday on is one series').toBe(1)
    expect(series(true).has(s.sid), 'APP: ... a new one').toBe(false)
  })

  test(`"${RENAME}", then "${WHOLE}": every one renamed, once`, async ({ page }) => {
    const s = await makeSeries(page)
    await say(page, RENAME)
    const offer = await offered(
      page,
      RENAME,
      `The other ${s.n - 1} stretch blocks keep their name. The same for more of them?`
    )
    const done = await tapOnce(
      page,
      offer,
      WHOLE,
      `Updated — yoga across the whole series (${s.n} blocks).`
    )
    expect(
      offScope(s.before, done, s.ids, () => ({ title: 'yoga' })),
      'APP: every one of the series renamed; nothing else'
    ).toEqual([])
    expect(
      new Set([...s.ids].map((id) => done.get(id)!.recurringBlockId)),
      'APP: still one series'
    ).toEqual(new Set([s.sid]))
  })

  test(`"${MOVE}": Friday's alone, then one offer; "${AFTER}" moves Friday on, once`, async ({
    page,
  }) => {
    const s = await makeSeries(page)
    await say(page, MOVE)
    await answered(
      page,
      MOVE,
      `Moved — stretch now lives Friday at ${hm(AT_0800)}. The rest of the series keeps ${hm(AT_1930)}.`,
      'APP (the rest line alone missing: SPEC first, the planner chunk was still out)'
    )
    const offer = await offered(
      page,
      MOVE,
      `The other ${s.n - 1} stretch blocks keep their time. The same for more of them?`
    )
    const mid = await settled(page)
    expect(changes(s.before, mid), "APP: Friday's stretch alone, its times alone").toEqual({
      ...NONE,
      changed: [{ id: s.friId, keys: ['endMin', 'startMin'] }],
    })
    expect(shape(mid.get(s.friId)!)).toBe(
      shape({ ...s.before.get(s.friId)!, startMin: AT_0800, endMin: AT_0800 + s.len })
    )
    const done = await tapOnce(
      page,
      offer,
      AFTER,
      `Moved — stretch to ${hm(AT_0800)} from Friday on: ${s.fromFri} blocks through ${shortFrom(s.last, s.today)}; the earlier ones keep ${hm(AT_1930)}.`
    )
    expect(
      offScope(s.before, done, s.ids, (b) =>
        b.dayKey >= s.fri ? { startMin: AT_0800, endMin: AT_0800 + s.len } : {}
      ),
      'APP: Friday and every later one at 8:00; today, Wednesday and Thursday keep 19:30; nothing else'
    ).toEqual([])
  })

  test(`"${MOVE}", then "${WHOLE}": every one moved, once`, async ({ page }) => {
    const s = await makeSeries(page)
    await say(page, MOVE)
    const offer = await offered(
      page,
      MOVE,
      `The other ${s.n - 1} stretch blocks keep their time. The same for more of them?`
    )
    const done = await tapOnce(
      page,
      offer,
      WHOLE,
      `Moved — stretch to ${hm(AT_0800)} across the whole series: ${s.n} blocks through ${shortFrom(s.last, s.today)}.`
    )
    /* today's too, though 8:00 has gone by at 09:40: the owner said the whole series. Its
       status is read as stored, so a block MEW closes on its own would show here */
    expect(
      offScope(s.before, done, s.ids, () => ({ startMin: AT_0800, endMin: AT_0800 + s.len })),
      'APP: every one of the series at 8:00; nothing else'
    ).toEqual([])
  })

  test('a day with no stretch ("on saturday") says so on both verbs and changes nothing', async ({
    page,
  }) => {
    const s = await makeSeries(page)
    const rename = 'rename stretch on saturday to yoga'
    const move = 'move stretch on saturday to 8:00'
    await say(page, rename)
    await answered(
      page,
      rename,
      `I'm looking for "stretch" on Saturday to change — say it the way it reads on the week?`,
      'APP'
    )
    await say(page, move)
    await answered(
      page,
      move,
      `I'm looking for "stretch" on Saturday to move — say it the way it reads on the week?`,
      'APP'
    )
    await page.waitForTimeout(1_000)
    expect(changes(s.before, await settled(page)), 'APP: nothing changes').toEqual(NONE)
    expect(asks(await after(page, rename)), 'APP: no offer and no which-one ask').toEqual([])
  })

  test(`the keyless floor reads a chip's sentence: "${AFTER}" on the rename, typed, does what its tap does`, async ({
    page,
  }) => {
    const s = await makeSeries(page)
    await say(page, RENAME)
    const offer = await offered(
      page,
      RENAME,
      `The other ${s.n - 1} stretch blocks keep their name. The same for more of them?`
    )
    /* the sentence the chip stands for names its block's day as well as its time
       (editReissue, dayPin, scopeWord) */
    const typed = offer.choices!.find((c) => c.label === AFTER)!.reply!
    expect(typed, "APP: the chip's sentence").toBe(
      `rename yoga on friday at ${hm(AT_1930)} to yoga this and following`
    )
    await say(page, typed)
    await answered(
      page,
      typed,
      `Updated — yoga from Friday on (${s.fromFri} blocks); the earlier ones keep their old shape.`,
      'APP'
    )
    const done = await settled(page)
    expect(
      offScope(s.before, done, s.ids, (b) => ({ title: b.dayKey >= s.fri ? 'yoga' : 'stretch' })),
      'APP: the same as the tap: Friday on renamed, the earlier ones keep stretch; nothing else'
    ).toEqual([])
    expect(
      asks(await after(page, typed)),
      'APP: a sentence with its scope is offered nothing more'
    ).toEqual([])
    /* the typed line spends the offer */
    for (const label of [AFTER, WHOLE])
      await expect(
        rowOf(page, offer.id).getByRole('button', { name: `choose ${label}`, exact: true }),
        `APP: "${label}" is inert after the owner's next line`
      ).toBeDisabled()
  })

  test(`the keyless floor reads a chip's sentence: "${WHOLE}" on the move, typed, does what its tap does`, async ({
    page,
  }) => {
    const s = await makeSeries(page)
    await say(page, MOVE)
    const offer = await offered(
      page,
      MOVE,
      `The other ${s.n - 1} stretch blocks keep their time. The same for more of them?`
    )
    const typed = offer.choices!.find((c) => c.label === WHOLE)!.reply!
    expect(typed, "APP: the chip's sentence").toBe(
      `move stretch on friday at ${hm(AT_0800)} to ${hm(AT_0800)} across the whole series`
    )
    await say(page, typed)
    await answered(
      page,
      typed,
      `Moved — stretch to ${hm(AT_0800)} across the whole series: ${s.n} blocks through ${shortFrom(s.last, s.today)}.`,
      'APP'
    )
    const done = await settled(page)
    expect(
      offScope(s.before, done, s.ids, () => ({ startMin: AT_0800, endMin: AT_0800 + s.len })),
      'APP: the same as the tap: every one at 8:00; nothing else'
    ).toEqual([])
    expect(
      asks(await after(page, typed)),
      'APP: a sentence with its scope is offered nothing more'
    ).toEqual([])
  })
})
