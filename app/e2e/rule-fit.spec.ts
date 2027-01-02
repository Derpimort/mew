/* Task 106 (#411), through the built app, keyless: a rule the owner changes is about the week in
   front of them, and Settings' meal row reads the rule they taught.
   (a) On a week of hour-long lunches, "remember that lunch between 12:00 and 13:00 for 30 min"
       is answered by its receipt, then "5 lunches this week sit outside that." with "fit them to
       it" and "leave them"; nothing moves yet. Focus on "fit them to it", then the pointer on it,
       draws each move on the Week: where each lunch would go and where it is, on its own day,
       and nothing on the days gone by. The tap fits each on its own day; one "undo that" takes
       the whole fit back.
   (b) After the same line, "plan thursday" (tomorrow, here) names Thursday's lunch with "fit it
       to the rule" and "leave it", in place of "already holds"; the tap fits Thursday's alone.
   (c) Settings' Lunch row reads the taught rule ("starts 12:00 – 13:00", "30 min", "as you told
       me"). A tap on its start moves the rule's window; the count of the lunches outside it shows
       under the row with "fit them to it" and "leave them", and chat says nothing. "leave them"
       empties the place and moves nothing; "what do you know about me?" then reads the new
       start, not the old.
   (d) Under the wider rule, a tap on the Lunch row's length (60 min to 30) counts the five under
       the row; "fit them to it" there fits each on its own day, its line takes the count's place
       and chat carries no line; leaving Settings takes the line with it; one "undo that" puts
       the five back.
   (e) An anchor with a length fixes the length too: under "dinner at 19:00 for 90 min", a tap on
       the Dinner row's length (90 min to 45) counts the five dinners that start on the rule's
       time but run 90 min, under the Dinner row and not under the console's rule; the tap there
       fits each to 19:00–19:45.
   (f) The memory console's save of the lunch rule counts the lunches outside it under that rule,
       not under the Lunch row, and chat says nothing; the tap there fits them as (a)'s does.

   The lunch week is state/__tests__/rule-fit-106.test.ts's own, so every lunch line asserted here
   is a line those rows assert: Wednesday 2026-12-30 at 09:40 (one clock for the page, running),
   a lunch every day of the week, an hour each, at 12:00 but Wednesday's at 13:30 and Friday's at
   15:30, under the owner's wider rule "lunch between 12:00 and 16:00 for 60 min" ((a)-(d)), or
   under the narrow rule itself, stored as the chat stores it ((f)). From now to the end of the
   week that is five lunches (Monday's and Tuesday's are gone by: ruleFit.ts:116, :129), and each
   of the five sits outside a 30-minute rule. (e)'s week is a dinner every day, 19:00–20:30, under
   an anchor at 19:00 for 90 min, give or take 15 (domain/__tests__/rule-fit-106.test.ts's "a
   90-minute dinner" row, on the Dinner row's own steps): each dinner starts on the rule's time,
   so only the rule's length can count it (ruleFit.ts:52-54); its line is that row's shape with
   ruleFitMove's words, not a line a row asserts.
   Each week is restored from this profile's own backup, its tables set to the fixture (as
   overfull-day-r4.spec.ts restores its week): the blocks, the one rule as a memory row, no chat,
   no inbox; the Fed-and-paced switch off for (a) and (b), as the rows have it, and on for
   (c)-(f), since the meal rows show only then (ui/pages/SettingsPage.tsx:1340); quiet hours over
   the clock, so no nudge and no day proposal posts mid-check (state/store.ts:7149, :7438).
   What MEW places by itself cannot touch the count: the fixtures hold no work, and no case adds
   a block, so no pacing Breather is tucked in (paceRest runs on a work add or a split); the meal
   scaffold places nothing, its meals and breathers are only offered in the day proposal
   (domain/dayProposal.ts's header), which quiet hours hold back.

   Every line and label is the head's own (e9921c89):
   - the receipt: state/executors.ts:3360 (offerRuleFit at :3359, under "Remembered — …"); the
     offer's line and chips: domain/ruleFit.ts:185 (the count's words, :156-159), :197-199, :210
     (chip ids "rule-fit-|lunch" and, for a day, "rule-fit-<day>|": store.ts:1258 RULE_FIT); the
     tap's line: ruleFit.ts:255, applied by store.ts:6232 (fitToRule, one snapshotForUndo);
     "undo that": executors.ts:4650-4651;
   - "plan thursday": executors.ts:550, :560 (the day's offer, said in place of "already holds");
   - the preview: ruleFit.ts's ghostOf('move', …) (domain/preview.ts:252, a "from" per move),
     drawn on hover or focus (ui/components/SessionLog.tsx:917) by ui/focus/WeekGhosts.tsx in each
     day's column (data-ghost = move / from, top = nxwY(start) + 1.5, nxwY = h / 24 * H);
   - the meal rows: SettingsPage.tsx:1169 (MealRow), :1192 (its line), domain/mealRule.ts:41, :43
     (the buttons' words), :18-19 (the starts a tap steps through: 12:00 -> 12:30, the width
     kept), :22-25 and :67-71 (the lengths a tap steps through: lunch 60 -> 30, dinner 90 -> 45);
   - the count in place: a save from a meal row or the console says nothing in chat and sets the
     count there (store.ts:12195-12207 saveStandingPref, executors.ts:3314-3319 offerRuleFit with
     a place). It shows under the meal row (SettingsPage.tsx:1194-1199) or under the console's
     rule (ui/components/MemoryConsole.tsx:509; the console's save, its words alone: :457-460),
     as a status holding the line and two buttons named by their labels (MemoryConsole.tsx:94-115).
     A tap answers it in place (store.ts:12208-12218): "fit them to it" puts fitToRule's line in
     the count's place, with no taps (store.ts:1262-1264); "leave them" empties it. Leaving
     Settings empties it (SettingsPage.tsx:191). fitToRule's runChange stores the move's receipt
     card as a chat row of role "tool" (store.ts:2918): logged here, not judged;
   - the recall: domain/console.ts:313 ("• you told me: <match> → <value>");
   - a chip's name in chat: SessionLog.tsx:915 ("choose X", "X — picked").

   Kept clear of five ways an unrun spec goes red on its own: every element waited for paints in
   that state (the chips while their row is live, the Week's ghosts while focus or the pointer is
   on the chip and the Week shows, the meal rows with the switch on and a taught rule, proved
   first, each count's status, which stays mounted under its row and is empty until it speaks);
   no row found by a speaker's mark (chat rows by their stored id, every chat line read from
   IndexedDB); no hidden span read (the ghosts are read by kind and place, not by their words; a
   count by its status's own words and its buttons' names); no storage poll across a navigation
   (one page load per case: the restore, Settings and the views are in-page); no element found
   by text another carries (chips inside their row or their status, by exact name; the Settings
   rows by their exact title; the console's rules by their data-match; each Week column by its
   day).

   Written while local runs were paused: CI's e2e job is its first run. */

import { readFile } from 'node:fs/promises'
import { test, expect, type BrowserContext, type Locator, type Page } from '@playwright/test'

interface Choice {
  id: string
  label: string
  picked?: boolean
}
interface Row {
  id: string
  role: string
  body?: string
  ts: number
  choices?: Choice[]
  tool?: { name?: string; verb?: string; target?: string }
}
interface Stored {
  id: string
  title: string
  dayKey: string
  startMin: number
  endMin: number
  status?: string
  [k: string]: unknown
}
type Week = Map<string, Stored>
/** a rule as memory keeps it */
interface Rule {
  id: string
  ts: number
  kind: 'preference'
  dayKey: string
  pref: {
    kind: string
    match: string
    value: string
    stated: string
    spec?: Record<string, unknown>
    source: 'stated'
  }
}
/** a case's week: its blocks, its one rule, and its blocks of `title` as placed */
interface Seed {
  blocks: Stored[]
  memory: Rule[]
  title: string
  placed: string[]
}

/* ── the week, as state/__tests__/rule-fit-106.test.ts builds it ─────────── */
const [MON, TUE, WED, THU, FRI, SAT, SUN] = [
  '2026-12-28',
  '2026-12-29',
  '2026-12-30', // today
  '2026-12-31',
  '2027-01-01',
  '2027-01-02',
  '2027-01-03',
]
const DAYS = [MON, TUE, WED, THU, FRI, SAT, SUN]
const h = (n: number) => n * 60
const lunch = (dayKey: string, startMin: number) => ({
  id: `lunch-${dayKey}`,
  title: 'Lunch',
  tag: 'private',
  dayKey,
  startMin,
  endMin: startMin + 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
})
const WEEK = () => [
  lunch(MON, h(12)),
  lunch(TUE, h(12)),
  lunch(WED, h(13.5)),
  lunch(THU, h(12)),
  lunch(FRI, h(15.5)),
  lunch(SAT, h(12)),
  lunch(SUN, h(12)),
]
/** the owner's lunch rule before the change, a day old */
const WIDE: Rule = {
  id: 'pref-lunch',
  ts: new Date(2026, 11, 29, 9, 40).getTime(),
  kind: 'preference',
  dayKey: TUE,
  pref: {
    kind: 'flex',
    match: 'lunch',
    value: '1h, starting between 12:00 and 16:00',
    stated: 'lunch between 12:00 and 16:00 for 60 min',
    spec: { t: 'flex', minMin: 60, maxMin: 60, earliestStartMin: h(12), latestStartMin: h(16) },
    source: 'stated',
  },
}
/** (f): the narrow rule itself, as the chat stores it ("Remembered — lunch 30 min, …") */
const NARROW_RULE: Rule = {
  ...WIDE,
  id: 'pref-lunch-narrow',
  pref: {
    kind: 'flex',
    match: 'lunch',
    value: '30 min, starting between 12:00 and 13:00',
    stated: 'lunch between 12:00 and 13:00 for 30 min',
    spec: { t: 'flex', minMin: 30, maxMin: 30, earliestStartMin: h(12), latestStartMin: h(13) },
    source: 'stated',
  },
}
/** (e): a dinner every day of the week, 19:00–20:30 */
const DINNERS = () =>
  DAYS.map((d) => ({ ...lunch(d, h(19)), id: `dinner-${d}`, title: 'Dinner', endMin: h(20.5) }))
/** (e): the owner's dinner anchor, a day old: 19:00 for 90 min, give or take 15 (its words are
    planPrefs.ts specValueText's) */
const DINNER_RULE: Rule = {
  ...WIDE,
  id: 'pref-dinner',
  pref: {
    kind: 'anchor',
    match: 'dinner',
    value: 'at 19:00 for 1.5h, give or take 15 min',
    stated: 'dinner at 19:00 for 90 min',
    spec: { t: 'anchor', atMin: h(19), toleranceMin: 15, durationMin: 90 },
    source: 'stated',
  },
}
const NOTE_RULE: Rule = {
  ...WIDE,
  id: 'pref-fitness-note',
  pref: {
    kind: 'budget',
    match: 'fitness',
    value: 'about three sessions a week',
    stated: 'fitness about three sessions a week',
    source: 'stated',
  },
}
const MEALS = ['lunch', 'dinner']

const NARROW = 'remember that lunch between 12:00 and 13:00 for 30 min'
const REMEMBERED = /^Remembered — lunch 30 min, starting between 12:00 and 13:00\./
const OFFER = '5 lunches this week sit outside that.'
const FIT = 'fit them to it'
const LEAVE = 'leave them'
const WEEK_CHIP = 'rule-fit-|lunch'
const FITTED =
  'Moved — 5 lunches inside your rule: today 13:00–13:30, tomorrow 12:00–12:30, Friday 13:00–13:30, Saturday 12:00–12:30, Sunday 12:00–12:30.'
const PLAN_THU = 'plan thursday'
const THU_CHIP = `rule-fit-${THU}|`
const THU_OFFER =
  "Tomorrow's lunch sits outside your rule for it (30 min, starting between 12:00 and 13:00). The rest of tomorrow holds what your rules and meals ask of it."
const THU_FIT = 'fit it to the rule'
const THU_LEAVE = 'leave it'
const THU_FITTED = 'Moved — lunch inside your rule: tomorrow 12:00–12:30.'
const ROW_SAYS =
  'When it starts and how long it holds, as you told me. A tap here changes that rule.'
const RECALL = 'what do you know about me?'
const RECALLED = '• you told me: lunch → 30 min, starting between 12:30 and 13:30'
const LEN_FITTED =
  'Moved — 5 lunches inside your rule: today 13:30–14:00, tomorrow 12:00–12:30, Friday 15:30–16:00, Saturday 12:00–12:30, Sunday 12:00–12:30.'
const DINNER_OFFER = '5 dinners this week sit outside that.'
const DINNER_FITTED =
  'Moved — 5 dinners inside your rule: today 19:00–19:45, tomorrow 19:00–19:45, Friday 19:00–19:45, Saturday 19:00–19:45, Sunday 19:00–19:45.'
const CONSOLE_WORDS = '30 min, starting between 12:00 and 13:00, away from my desk'

/** each lunch as "day start–end", in day order */
const fmt = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`
const AS_PLACED = [
  `${MON} 12:00–13:00`,
  `${TUE} 12:00–13:00`,
  `${WED} 13:30–14:30`,
  `${THU} 12:00–13:00`,
  `${FRI} 15:30–16:30`,
  `${SAT} 12:00–13:00`,
  `${SUN} 12:00–13:00`,
]
const NARROWED = [
  `${MON} 12:00–13:00`,
  `${TUE} 12:00–13:00`,
  `${WED} 13:00–13:30`,
  `${THU} 12:00–12:30`,
  `${FRI} 13:00–13:30`,
  `${SAT} 12:00–12:30`,
  `${SUN} 12:00–12:30`,
]
/** (d): each of the five keeps its start and takes 30 min (the rows' FITTED) */
const SHORTENED = [
  `${MON} 12:00–13:00`,
  `${TUE} 12:00–13:00`,
  `${WED} 13:30–14:00`,
  `${THU} 12:00–12:30`,
  `${FRI} 15:30–16:00`,
  `${SAT} 12:00–12:30`,
  `${SUN} 12:00–12:30`,
]
/** (e): each dinner as placed, and fitted: 19:00 kept, 45 min; the days gone by as they were */
const AT_DINNER = DAYS.map((d) => `${d} 19:00–20:30`)
const DINED = DAYS.map((d) => `${d} ${d < WED ? '19:00–20:30' : '19:00–19:45'}`)
/** the weeks a case restores */
const LUNCH_WEEK = (rule: Rule): Seed => ({
  blocks: WEEK(),
  memory: [rule],
  title: 'Lunch',
  placed: AS_PLACED,
})
const DINNER_WEEK = (): Seed => ({
  blocks: DINNERS(),
  memory: [DINNER_RULE],
  title: 'Dinner',
  placed: AT_DINNER,
})
/** a count in place that says nothing (its status is empty) */
const NOTHING = { body: '', taps: [] as string[] }
/** what the preview draws on each day: [kind, the start it is drawn at] */
const DRAWN: Record<string, [string, number][]> = {
  [MON]: [],
  [TUE]: [],
  [WED]: [
    ['from', h(13.5)],
    ['move', h(13)],
  ],
  [THU]: [
    ['from', h(12)],
    ['move', h(12)],
  ],
  [FRI]: [
    ['from', h(15.5)],
    ['move', h(13)],
  ],
  [SAT]: [
    ['from', h(12)],
    ['move', h(12)],
  ],
  [SUN]: [
    ['from', h(12)],
    ['move', h(12)],
  ],
}
const KINDS = Object.fromEntries(DAYS.map((d) => [d, DRAWN[d].map(([k]) => k).sort()]))
const NONE_DRAWN = Object.fromEntries(DAYS.map((d) => [d, [] as string[]]))

/* ── the page ─────────────────────────────────────────────────────────────── */
/** one clock for the page: Wednesday 2026-12-30 09:40 in the page's own time zone, running */
const oneClock = (context: BrowserContext) =>
  context.addInitScript({
    content: `(() => {
  const Real = Date
  const t0 = ${Date.now()}
  const at = new Real(2026, 11, 30, 9, 40, 0, 0)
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
/** every host but this machine is refused; what was asked for is kept */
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
/** page errors and console errors (a refused outside request's own line aside) */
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

/** a table of the profile's IndexedDB ("mew"), read-only; a read before the database exists
    fails rather than making it */
function table<T>(p: Page, name: 'chat' | 'blocks' | 'memory' | 'kv'): Promise<T[]> {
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
const settingsOf = async (p: Page) =>
  (await table<{ key: string; value?: Record<string, unknown> }>(p, 'kv')).find(
    (r) => r.key === 'settings'
  )?.value
/** the rows stored after the owner's newest line `text` (by ts, ties included) */
async function after(p: Page, text: string): Promise<Row[]> {
  const rows = await chat(p)
  const own = rows.filter((m) => m.role === 'user' && m.body === text).at(-1)
  return own ? rows.filter((m) => m.id !== own.id && m.ts >= own.ts) : []
}
/** MEW's lines after the owner's `text` */
const mewAfter = async (p: Page, text: string) =>
  (await after(p, text)).filter((m) => m.role === 'mew').map((m) => m.body ?? '')
/** MEW's line after the owner's `text` that matches `want`, once it is stored; all logged */
async function saidAfter(p: Page, text: string, want: RegExp, who: string) {
  let said: string[] = []
  await expect
    .poll(async () => (said = await mewAfter(p, text)).some((x) => want.test(x)), {
      message: `${who}: "${text}" is answered (${want})`,
    })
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
/** each block as what the owner sees of it: its id, day, span, title, status, tag, hold */
const shapes = (w: Week) =>
  [...w.values()]
    .map(
      (b) =>
        `${b.id} ${b.dayKey} ${fmt(b.startMin)}-${fmt(b.endMin)} "${b.title}" ${b.status} ${b.tag} ${b.protected}`
    )
    .sort()
/** the fields a write changed on each block, by id (logged, not judged) */
const touched = (was: Week, now: Week) =>
  [...now.values()].flatMap((b) => {
    const a = was.get(b.id)
    if (!a) return []
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])]
      .filter((k) => canon(a[k]) !== canon(b[k]))
      .sort()
    return keys.length ? [`${b.id}: ${keys.join(', ')}`] : []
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
/** the blocks titled `title` as "day start–end", in day order */
const spans = (w: Week, title: string) =>
  [...w.values()]
    .filter((b) => b.title === title)
    .sort((a, b) => a.dayKey.localeCompare(b.dayKey))
    .map((b) => `${b.dayKey} ${fmt(b.startMin)}–${fmt(b.endMin)}`)
const lunches = (w: Week) => spans(w, 'Lunch')
const dinners = (w: Week) => spans(w, 'Dinner')

async function say(page: Page, text: string) {
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(text)
  await box.press('Enter')
  await expect(page.locator('.mew-thinking')).toHaveCount(0, { timeout: 15_000 })
}
/** the stored row after the owner's `text` that carries the chip `chipId`, once it is there */
async function offerAfter(page: Page, text: string, chipId: string, who: string) {
  let offer: Row | undefined
  await expect
    .poll(
      async () =>
        (offer = (await after(page, text)).find((m) => m.choices?.some((c) => c.id === chipId)))
          ?.id ?? '',
      { message: `${who}: "${text}" is followed by the offer (chip ${chipId})`, timeout: 15_000 }
    )
    .not.toBe('')
  return offer!
}
/** the chat row of a stored message, by its id */
const rowOf = (page: Page, id: string) =>
  page.locator('.session-scroll').locator(`[data-msg="${id}"]`).last()
const chip = (page: Page, offer: Row, label: string) =>
  rowOf(page, offer.id).getByRole('button', { name: `choose ${label}`, exact: true })
const viewButton = (page: Page, name: 'Focus' | 'Week') =>
  page.getByRole('group', { name: 'View' }).getByRole('button', { name, exact: true })
/** a Settings row by its whole title (its .rt), never by a word its line also carries */
const settingsRow = (page: Page, title: RegExp) =>
  page.locator('.set-row').filter({ has: page.locator('.rt', { hasText: title }) })
const openSettings = (page: Page) =>
  page.getByRole('button', { name: 'settings', exact: true }).click()
const backToWeek = (page: Page) =>
  page.getByRole('button', { name: '← back to your week', exact: true }).click()
/** the memory console's rule for `match`, by its data-match */
const consoleRule = (page: Page, match: string) =>
  page.locator(`[data-card="memory"] .set-row[data-match="${match}"]`)
/** a count in place: its status's own words (its taps' names apart), and its taps by name */
const inPlace = (status: Locator) =>
  status.evaluate((e) => ({
    body: [...e.childNodes]
      .filter((n) => n.nodeType === Node.TEXT_NODE)
      .map((n) => n.textContent ?? '')
      .join(''),
    taps: [...e.querySelectorAll('button')].map((b) => b.textContent ?? ''),
  }))
/** the count shows under `where`: `body`, with "fit them to it" and "leave them" */
const countShown = (status: Locator, body: string, where: string) =>
  expect
    .poll(() => inPlace(status), {
      message: `APP: the count shows under ${where}, with its two taps`,
      timeout: 15_000,
    })
    .toEqual({ body, taps: [FIT, LEAVE] })
/** "fit them to it" in place: its line takes the count's place, and the taps go */
async function fitHere(status: Locator, line: string) {
  await status.getByRole('button', { name: FIT, exact: true }).click()
  await expect
    .poll(() => inPlace(status), {
      message: `APP: "${FIT}" puts its line in the count's place, with no taps`,
      timeout: 15_000,
    })
    .toEqual({ body: line, taps: [] })
}
/** the ids of the chat rows stored now */
const chatIds = async (p: Page) => new Set((await chat(p)).map((m) => m.id))
/** the chat rows stored since `seen`, as "role: words" (a tool row by its verb and target) */
const postedSince = async (p: Page, seen: Set<string>) =>
  (await chat(p))
    .filter((m) => !seen.has(m.id))
    .map((m) => `${m.role}: ${m.body || [m.tool?.verb, m.tool?.target].filter(Boolean).join(' ')}`)
/** `what` stores no line in chat; any row it stored (the fit's receipt card) is logged */
async function noLineSince(p: Page, seen: Set<string>, what: string) {
  const rows = await postedSince(p, seen)
  test.info().annotations.push({
    type: `chat rows stored since ${what}`,
    description: rows.join(' / ') || 'none',
  })
  expect(
    rows.filter((r) => !r.startsWith('tool: ')),
    `APP: ${what} stores no line in chat`
  ).toEqual([])
}

/** the app at the clock, past the first-start tour (the boot helper's countdown wait is not used:
    the week is replaced at once) */
async function start(page: Page) {
  await page.goto('/')
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.ob-scrim')).toBeVisible({ timeout: 15_000 })
  await page.getByRole('button', { name: 'Skip all' }).click()
  await expect(page.locator('.ob-scrim')).toHaveCount(0, { timeout: 5_000 })
  const today = await page.evaluate(() => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })
  expect(today, "SPEC: the page's clock is Wednesday 2026-12-30").toBe(WED)
}
/** this profile's own backup, its tables set to the fixture, restored over it in Settings */
async function restoreWeek(page: Page, sustenance: 'on' | 'off', seed = LUNCH_WEEK(WIDE)) {
  await openSettings(page)
  /* the title is written "Backup &amp; restore" in the JSX attribute; either reading is the row */
  const backup = settingsRow(page, /^Backup (&|&amp;) restore$/)
  await expect(backup, 'SPEC: one Backup & restore row').toHaveCount(1)
  const [dl] = await Promise.all([
    page.waitForEvent('download'),
    backup.getByRole('button', { name: 'download', exact: true }).click(),
  ])
  const own = JSON.parse(await readFile(await dl.path(), 'utf8')) as Record<string, unknown>
  const file = {
    ...own,
    blocks: seed.blocks,
    memory: seed.memory,
    captures: [],
    chat: [],
    settings: {
      ...(own.settings as object),
      sustenance,
      quietHours: { startMin: h(9), endMin: h(23) },
    },
  }
  await backup.locator('input[type="file"]').setInputFiles({
    name: 'mew-backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file)),
  })
  /* the rules read: a meal's, or one the seed brings (the note cases' fitness rule) */
  const ruled = [...MEALS, ...seed.memory.map((m) => m.pref.match)]
  await expect
    .poll(
      async () => [
        (await table<Stored>(page, 'blocks')).map((b) => b.id).sort(),
        (await table<{ id: string; kind?: string; pref?: { match?: string } }>(page, 'memory'))
          .filter((m) => m.kind === 'preference' && ruled.includes(m.pref?.match ?? ''))
          .map((m) => m.id)
          .sort(),
        (await chat(page)).some((m) => /^Restored/.test(m.body ?? '')),
        (await settingsOf(page))?.sustenance,
      ],
      {
        message:
          'SPEC: the fixture is the week: its blocks, its one rule, the Restored line, the switch',
      }
    )
    .toEqual([
      seed.blocks.map((b) => b.id).sort(),
      seed.memory.map((m) => m.id).sort(),
      true,
      sustenance,
    ])
  await backToWeek(page)
  /* keyless: no model key, and no local model */
  const v = await settingsOf(page)
  expect(
    [v?.anthropicKey ?? '', v?.openaiKey ?? '', v?.modelLocation ?? 'remote'],
    'SPEC: the profile is keyless (no key, no local model)'
  ).toEqual(['', '', 'remote'])
  const week = await settled(page)
  expect(spans(week, seed.title), 'SPEC: the fixture week, as placed').toEqual(seed.placed)
  expect(week.size, "SPEC: nothing but the fixture's blocks").toBe(seed.blocks.length)
  return week
}

/** what the Week draws on each day while the chip is pointed at: kind and place of each ghost */
function drawn(page: Page) {
  return page.evaluate((days) => {
    const out: Record<string, { kind: string; top: number; H: number }[]> = {}
    for (const d of days) {
      const col = document.querySelector(`.wk-grid .nxb-col[data-daykey="${d}"]`)
      out[d] = [...(col?.querySelectorAll<HTMLElement>('.wk-preview-ghost') ?? [])].map((el) => {
        const layer = (el.parentElement as HTMLElement).getBoundingClientRect()
        return {
          kind: el.dataset.ghost ?? '',
          top: el.getBoundingClientRect().top - layer.top,
          H: layer.height,
        }
      })
    }
    return out
  }, DAYS)
}
const kindsOf = (d: Awaited<ReturnType<typeof drawn>>) =>
  Object.fromEntries(DAYS.map((k) => [k, d[k].map((g) => g.kind).sort()]))
/** each ghost at the start the rule's tap gives it (a move) or the lunch has now (a from), by the
    grid's own scale: top = start / 24 h * H + 1.5, within 2 px */
function placedRight(d: Awaited<ReturnType<typeof drawn>>, how: string) {
  for (const day of DAYS)
    for (const [kind, start] of DRAWN[day]) {
      const g = d[day].find((x) => x.kind === kind)
      if (!g) continue
      const want = (start / (24 * 60)) * g.H + 1.5
      expect
        .soft(
          Math.abs(g.top - want),
          `APP (${how}): ${day}'s ${kind} ghost is drawn at ${fmt(start)} (top ${g.top.toFixed(1)} of ${g.H.toFixed(1)}, want ${want.toFixed(1)})`
        )
        .toBeLessThanOrEqual(2)
    }
}
/** the chip pointed at (`how`): each lunch's move and where it is now, on its own day, nothing on
    the days gone by; then each ghost's place. Soft for the pointer, so the tap still runs. */
async function pointedAt(page: Page, how: string, soft = false) {
  await (soft ? expect.configure({ soft: true }) : expect)
    .poll(async () => kindsOf(await drawn(page)), {
      message: `APP: ${how} on "${FIT}" draws each lunch's move and where it is now, on its own day; nothing on the days gone by`,
    })
    .toEqual(KINDS)
  placedRight(await drawn(page), how)
}
/** the picture goes: no ghost on any day (soft: it is not this task's claim) */
const pictureGone = (page: Page, why: string) =>
  expect
    .configure({ soft: true })
    .poll(async () => kindsOf(await drawn(page)), { message: `APP: ${why} takes the picture away` })
    .toEqual(NONE_DRAWN)
const blur = (el: Locator) => el.evaluate((e) => (e as HTMLElement).blur())

test.describe('PLANNER (task 106): a changed rule names the blocks outside it, keyless (#411)', () => {
  test.describe.configure({ timeout: 90_000 })
  let refused: string[] = []
  let errs: ReturnType<typeof watch>
  test.beforeEach(async ({ context, page }) => {
    await oneClock(context)
    refused = await localOnly(context)
    errs = watch(page)
    await start(page)
  })
  test.afterEach(() => {
    expect(errs.pageErrors, 'APP: page errors').toEqual([])
    expect(errs.consoleErrors, 'APP: console errors').toEqual([])
    expect(
      refused,
      'APP first: a keyless run asked a host other than this machine (read the URL)'
    ).toEqual([])
  })

  test(`(a) "${NARROW}": "${OFFER}", the moves drawn, the tap fits each on its day, one undo`, async ({
    page,
  }) => {
    const before = await restoreWeek(page, 'off')
    await say(page, NARROW)
    await saidAfter(page, NARROW, REMEMBERED, 'APP')
    const offer = await offerAfter(page, NARROW, WEEK_CHIP, 'APP')
    expect(offer.body, 'APP: the count of the lunches outside the rule').toBe(OFFER)
    expect(
      offer.choices!.map((c) => [c.label, !!c.picked]),
      'APP: the two chips, in order, none taken'
    ).toEqual([
      [FIT, false],
      [LEAVE, false],
    ])
    const fit = chip(page, offer, FIT)
    await expect(fit, `APP: "${FIT}" is live`).toBeEnabled()
    await expect(chip(page, offer, LEAVE), `APP: "${LEAVE}" is live`).toBeEnabled()
    const asked = await settled(page)
    expect(shapes(asked), 'APP: the rule and its offer move nothing').toEqual(shapes(before))
    expect(
      (await chat(page)).filter((m) => m.choices?.some((c) => c.id === WEEK_CHIP)).length,
      'APP: offered once'
    ).toBe(1)

    /* the picture on the Week: focus on the chip, then the pointer */
    await viewButton(page, 'Week').click()
    for (const d of DAYS)
      await expect(
        page.locator(`.wk-grid .nxb-col[data-daykey="${d}"]`),
        `SPEC: the Week shows ${d}`
      ).toHaveCount(1)
    await fit.focus()
    await pointedAt(page, 'focus')
    await blur(fit)
    await pictureGone(page, 'blur')
    if (await fit.isVisible()) {
      await fit.hover()
      await pointedAt(page, 'the pointer', true)
      await page.mouse.move(2, 2)
      await pictureGone(page, 'the pointer leaving')
    } else
      expect
        .soft(
          false,
          'SPEC: the chip is not on screen beside the Week, so no pointer could reach it'
        )
        .toBe(true)

    /* the tap */
    await fit.click()
    await expect
      .poll(
        async () => (await chat(page)).filter((m) => m.ts >= offer.ts && m.body === FITTED).length,
        { message: `APP: the tap is answered "${FITTED}"`, timeout: 15_000 }
      )
      .toBe(1)
    const done = await settled(page)
    expect(
      lunches(done),
      "APP: each fitted on its own day; Monday's and Tuesday's, gone by, as they were"
    ).toEqual(NARROWED)
    expect(
      [...done.values()].map((b) => `${b.id} ${b.dayKey}`).sort(),
      'APP: the same seven blocks, each on its own day'
    ).toEqual([...asked.values()].map((b) => `${b.id} ${b.dayKey}`).sort())
    test.info().annotations.push({
      type: 'what the fit wrote on each block',
      description: touched(asked, done).join(' / ') || 'nothing',
    })
    await expect(
      rowOf(page, offer.id).getByRole('button', { name: `${FIT} — picked`, exact: true }),
      'APP: the tapped chip reads picked, and is inert'
    ).toBeDisabled()

    /* one "undo that" takes the whole fit back */
    await say(page, 'undo that')
    await saidAfter(page, 'undo that', /^Undone\b/, 'APP')
    const undone = await settled(page)
    expect(lunches(undone), 'APP: one "undo that" puts all five back').toEqual(AS_PLACED)
    expect(shapes(undone), 'APP: ... every block as it was before the tap').toEqual(shapes(asked))
    test.info().annotations.push({
      type: 'fields that differ from before the tap, after the undo',
      description: touched(asked, undone).join(' / ') || 'none',
    })
  })

  test(`(b) "${PLAN_THU}" names Thursday's lunch outside the rule, with "${THU_FIT}"`, async ({
    page,
  }) => {
    const before = await restoreWeek(page, 'off')
    await say(page, NARROW)
    await offerAfter(page, NARROW, WEEK_CHIP, 'APP (as in the first case)')
    await say(page, PLAN_THU)
    const offer = await offerAfter(page, PLAN_THU, THU_CHIP, 'APP')
    expect(offer.body, "APP: Thursday's lunch, named with the rule's own words").toBe(THU_OFFER)
    expect(
      offer.choices!.map((c) => [c.label, !!c.picked]),
      'APP: the two chips, in order, none taken'
    ).toEqual([
      [THU_FIT, false],
      [THU_LEAVE, false],
    ])
    expect(
      (await mewAfter(page, PLAN_THU)).filter((b) => /already holds what your rules/.test(b)),
      'APP: "already holds" is not said of a day that does not'
    ).toEqual([])
    expect(shapes(await settled(page)), 'APP: the offer moves nothing').toEqual(shapes(before))
    const fit = chip(page, offer, THU_FIT)
    await expect(fit, `APP: "${THU_FIT}" is live`).toBeEnabled()
    await expect(chip(page, offer, THU_LEAVE), `APP: "${THU_LEAVE}" is live`).toBeEnabled()
    await fit.click()
    await expect
      .poll(
        async () =>
          (await chat(page)).filter((m) => m.ts >= offer.ts && m.body === THU_FITTED).length,
        { message: `APP: the tap is answered "${THU_FITTED}"`, timeout: 15_000 }
      )
      .toBe(1)
    expect(lunches(await settled(page)), "APP: Thursday's lunch alone is fitted").toEqual(
      AS_PLACED.map((l) => (l.startsWith(THU) ? `${THU} 12:00–12:30` : l))
    )
  })

  test(`(c) the Lunch row's start: the count under the row, "${LEAVE}", and "${RECALL}"`, async ({
    page,
  }) => {
    await restoreWeek(page, 'on')
    await say(page, NARROW)
    await saidAfter(page, NARROW, REMEMBERED, 'APP')
    /* the chat's own offer is in, so the planner chunk is too */
    await offerAfter(page, NARROW, WEEK_CHIP, 'APP (as in the first case)')
    const before = await settled(page)

    await openSettings(page)
    const row = settingsRow(page, /^Lunch$/)
    await expect(row, 'SPEC: one Lunch row (Fed and paced is on)').toHaveCount(1)
    await expect(row.locator('.rs'), "APP: the row says the rule is the owner's").toHaveText(
      ROW_SAYS
    )
    const starts = row.getByRole('button', { name: 'starts 12:00 – 13:00', exact: true })
    await expect(starts, 'APP: the row reads the taught start').toHaveCount(1)
    await expect(
      row.getByRole('button', { name: '30 min', exact: true }),
      'APP: the row reads the taught length'
    ).toHaveCount(1)
    const here = row.locator('.ru [role="status"]')
    await expect(here, 'APP: the row keeps a place for a count under it').toHaveCount(1)
    expect(await inPlace(here), 'APP: no count under the row before a tap').toEqual(NOTHING)

    /* a tap on the start: the next start, the window's width kept, and the count in place */
    const seen = await chatIds(page)
    await starts.click()
    await expect(
      row.getByRole('button', { name: 'starts 12:30 – 13:30', exact: true }),
      'APP: the tap moves the rule to the next start, its width kept'
    ).toHaveCount(1)
    await expect(
      row.getByRole('button', { name: '30 min', exact: true }),
      'APP: the length stays'
    ).toHaveCount(1)
    await countShown(here, OFFER, 'the Lunch row')
    expect(shapes(await settled(page)), 'APP: the tap and its count move nothing').toEqual(
      shapes(before)
    )
    expect(await postedSince(page, seen), "APP: the row's tap says nothing in chat").toEqual([])

    /* "leave them": the place empties, and nothing moves */
    await here.getByRole('button', { name: LEAVE, exact: true }).click()
    await expect
      .poll(() => inPlace(here), { message: `APP: "${LEAVE}" empties the place` })
      .toEqual(NOTHING)
    expect(shapes(await settled(page)), `APP: "${LEAVE}" moves nothing`).toEqual(shapes(before))
    expect(await postedSince(page, seen), `APP: nor does "${LEAVE}" say anything in chat`).toEqual(
      []
    )

    await backToWeek(page)
    await say(page, RECALL)
    const said = (await saidAfter(page, RECALL, /you told me: lunch → /, 'APP')).join('\n')
    expect(said, `APP: "${RECALL}" reads the new start`).toContain(RECALLED)
    expect(said, 'APP: ... and not the start before the tap').not.toContain(
      'starting between 12:00 and 13:00'
    )
  })

  test(`(d) the Lunch row's length: the count under the row, "${FIT}" there, one undo`, async ({
    page,
  }) => {
    await restoreWeek(page, 'on')
    await openSettings(page)
    const row = settingsRow(page, /^Lunch$/)
    await expect(row, 'SPEC: one Lunch row (Fed and paced is on)').toHaveCount(1)
    await expect(
      row.getByRole('button', { name: 'starts 12:00 – 16:00', exact: true }),
      "APP: the row reads the wider rule's start"
    ).toHaveCount(1)
    const length = row.getByRole('button', { name: '60 min', exact: true })
    await expect(length, "APP: the row reads the wider rule's length").toHaveCount(1)
    const here = row.locator('.ru [role="status"]')
    await expect(here, 'APP: the row keeps a place for a count under it').toHaveCount(1)
    expect(await inPlace(here), 'APP: no count under the row before a tap').toEqual(NOTHING)
    const before = await settled(page)

    /* a tap on the length: 60 min steps to 30, and the five are counted in place */
    const seen = await chatIds(page)
    await length.click()
    await expect(
      row.getByRole('button', { name: '30 min', exact: true }),
      'APP: the tap steps the length to 30 min'
    ).toHaveCount(1)
    await countShown(here, OFFER, 'the Lunch row')
    expect(shapes(await settled(page)), 'APP: the tap and its count move nothing').toEqual(
      shapes(before)
    )
    expect(await postedSince(page, seen), "APP: the row's tap says nothing in chat").toEqual([])

    /* "fit them to it" in place */
    await fitHere(here, LEN_FITTED)
    const done = await settled(page)
    expect(
      lunches(done),
      "APP: each keeps its start and takes 30 min, on its own day; Monday's and Tuesday's as they were"
    ).toEqual(SHORTENED)
    expect(
      [...done.values()].map((b) => `${b.id} ${b.dayKey}`).sort(),
      'APP: the same seven blocks, each on its own day'
    ).toEqual([...before.values()].map((b) => `${b.id} ${b.dayKey}`).sort())
    test.info().annotations.push({
      type: 'what the fit in place wrote on each block',
      description: touched(before, done).join(' / ') || 'nothing',
    })
    await noLineSince(page, seen, `"${FIT}" in place`)

    /* the line in place goes with the page */
    await backToWeek(page)
    await openSettings(page)
    await expect(
      row.getByRole('button', { name: '30 min', exact: true }),
      'SPEC: the Lunch row again, the rule as tapped'
    ).toHaveCount(1)
    expect(await inPlace(here), 'APP: leaving Settings took the line in place with it').toEqual(
      NOTHING
    )
    await backToWeek(page)

    /* one "undo that" takes the fit back */
    await say(page, 'undo that')
    await saidAfter(page, 'undo that', /^Undone\b/, 'APP')
    const undone = await settled(page)
    expect(lunches(undone), 'APP: one "undo that" puts all five back').toEqual(AS_PLACED)
    expect(shapes(undone), 'APP: ... every block as it was before the tap').toEqual(shapes(before))
  })

  test(`(e) an anchor's length is the rule's: "${DINNER_OFFER}" under the Dinner row`, async ({
    page,
  }) => {
    await restoreWeek(page, 'on', DINNER_WEEK())
    await openSettings(page)
    const row = settingsRow(page, /^Dinner$/)
    await expect(row, 'SPEC: one Dinner row (Fed and paced is on)').toHaveCount(1)
    await expect(row.locator('.rs'), "APP: the row says the rule is the owner's").toHaveText(
      ROW_SAYS
    )
    await expect(
      row.getByRole('button', { name: 'at 19:00', exact: true }),
      "APP: the row reads the anchor's time"
    ).toHaveCount(1)
    const length = row.getByRole('button', { name: '90 min', exact: true })
    await expect(length, "APP: the row reads the anchor's length").toHaveCount(1)
    const here = row.locator('.ru [role="status"]')
    await expect(here, 'APP: the row keeps a place for a count under it').toHaveCount(1)
    expect(await inPlace(here), 'APP: no count under the row before a tap').toEqual(NOTHING)
    const rule = consoleRule(page, 'dinner')
    await expect(rule, 'SPEC: the console lists the dinner rule once').toHaveCount(1)
    const before = await settled(page)

    /* a tap on the length: 90 min steps to 45; each dinner starts on the rule's time, so only
       the rule's length can count it */
    const seen = await chatIds(page)
    await length.click()
    await expect(
      row.getByRole('button', { name: '45 min', exact: true }),
      'APP: the tap steps the length to 45 min'
    ).toHaveCount(1)
    await expect(
      row.getByRole('button', { name: 'at 19:00', exact: true }),
      'APP: the time stays'
    ).toHaveCount(1)
    await countShown(here, DINNER_OFFER, 'the Dinner row')
    expect(
      await inPlace(rule.locator('[role="status"]')),
      "APP: the console's dinner rule shows no count for a tap on the Dinner row"
    ).toEqual(NOTHING)
    expect(shapes(await settled(page)), 'APP: the tap and its count move nothing').toEqual(
      shapes(before)
    )
    expect(await postedSince(page, seen), "APP: the row's tap says nothing in chat").toEqual([])

    /* "fit them to it" in place: each keeps 19:00 and takes the rule's 45 min */
    await fitHere(here, DINNER_FITTED)
    expect(
      dinners(await settled(page)),
      "APP: each dinner keeps 19:00 and takes the rule's 45 min; Monday's and Tuesday's as they were"
    ).toEqual(DINED)
    await noLineSince(page, seen, `"${FIT}" in place`)
  })

  test(`(f) the console's save of the lunch rule: "${OFFER}" under that rule, and "${FIT}"`, async ({
    page,
  }) => {
    await restoreWeek(page, 'on', LUNCH_WEEK(NARROW_RULE))
    await openSettings(page)
    const rule = consoleRule(page, 'lunch')
    await expect(rule, 'SPEC: the console lists the lunch rule once').toHaveCount(1)
    await expect(rule.locator('.rs'), "APP: the console reads the rule's words").toHaveText(
      NARROW_RULE.pref.value
    )
    const here = rule.locator('[role="status"]')
    await expect(here, 'APP: the rule keeps a place for a count under it').toHaveCount(1)
    expect(await inPlace(here), 'APP: no count under the rule before a save').toEqual(NOTHING)
    const lunchRow = settingsRow(page, /^Lunch$/)
    await expect(lunchRow, 'SPEC: one Lunch row (Fed and paced is on)').toHaveCount(1)
    const before = await settled(page)

    /* the console's own edit: new words, the rule's shape kept */
    const seen = await chatIds(page)
    await rule.getByRole('button', { name: 'edit', exact: true }).click()
    const words = rule.locator('input')
    await expect(words, 'SPEC: the rule opens for its words').toHaveCount(1)
    await words.fill(CONSOLE_WORDS)
    await rule.getByRole('button', { name: 'save', exact: true }).click()
    await expect(rule.locator('.rs'), 'APP: the console keeps the new words').toHaveText(
      CONSOLE_WORDS
    )
    await countShown(here, OFFER, "the console's lunch rule")
    expect(
      await inPlace(lunchRow.locator('.ru [role="status"]')),
      'APP: the Lunch row shows no count for a save from the console'
    ).toEqual(NOTHING)
    expect(shapes(await settled(page)), 'APP: the save and its count move nothing').toEqual(
      shapes(before)
    )
    expect(await postedSince(page, seen), "APP: the console's save says nothing in chat").toEqual(
      []
    )

    /* "fit them to it" in place: the same fit as the chat's tap in (a) */
    await fitHere(here, FITTED)
    expect(lunches(await settled(page)), 'APP: each fitted on its own day, as in (a)').toEqual(
      NARROWED
    )
    await noLineSince(page, seen, `"${FIT}" in place`)
  })

  for (const themeMode of ['carbon', 'white'] as const) {
    test(`a budget row whose words give no spec says it stays a note (${themeMode})`, async ({
      page,
    }, testInfo) => {
      await restoreWeek(page, 'on', LUNCH_WEEK(NOTE_RULE))
      await openSettings(page)
      await page.evaluate((themeMode) => window.__mewConfigure?.({ themeMode }), themeMode)
      if (themeMode === 'white') await expect(page.locator('.nx.sys.sys--light')).toHaveCount(1)
      const row = consoleRule(page, 'fitness')
      const status = row.locator('[role="status"]')
      await expect(status).toHaveCount(1)
      await expect(status).toHaveText(
        'I read no weekly budget in these words, so I keep them as a note.'
      )
      const shot = testInfo.outputPath(`rule-note-${themeMode}.png`)
      await page.screenshot({ path: shot })
      await testInfo.attach(shot, { contentType: 'image/png' })
    })
  }
})
