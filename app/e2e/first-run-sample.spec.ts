/* Task 87 (owner's decision), PART B: every way onboarding ends starts from the owner's own week,
   and the demo is a marked sample a tap away. Through the built app, keyless, on a fresh profile.
   This is the proof for the PR held for the owner's yes, stacked on PART A
   (first-run-own-week.spec.ts, the PR that merges).
   (a) "plan my day →" on the last card plans the braindump into an empty week. Before it lands,
       whether MEW shows the picker or says the one shape that fits, the week holds no block of
       the demo and memory no row of a history. With the picker, once the pick lands, the week
       holds the braindump's blocks alone; then "show a sample week", typed over that week of the
       owner's own, does what its chip does: MEW says the week holds the owner's own plans, and it
       adds no block and no row of a history.
   (b) "Skip all", and (c) Esc, also start from the empty week: MEW says the week is the owner's
       and open, with one live chip, "show a sample week"; no block on disk or on the Week grid,
       no row of a history; and once two ticks pass, no chat line speaks of a past the owner does
       not have, and none names a block of the demo week. In (b), the owner then captures one
       thing on the Inbox page and comes back; the chip is still live, and its tap answers that
       the week holds the owner's own plans, and adds no block.
   (d) After "later — an empty week", the same line and its one live chip. Its tap brings the
       sample back (the same seed: its "Q3 deck — deep work" today), and each of its blocks on the
       Week says it is a sample, in its words or its name. While it is shown, Settings reads its
       history in some line ("seen N times", "finished there"), each such line sits under the
       sample mark (in a card marked in its title, or below a section label that carries the
       mark), and no title or label under the mark, nor any row label there, says "your". Then one
       chip, "clear the sample", takes it all in one tap: no block, no row of a history, nothing
       on the grid, and, once two ticks pass, no chat line of a past or of the demo week.
   (e) GUARD, two ways: a profile with one block of the owner's own is never cleared. It is ended
       by "Skip all", and by "later — an empty week". The demo week, the owner's block and
       memory's history all stay, row for row.

   Written UNRUN against the RC tip 8c58a8e (v2026.12-rc2):
   - (a), (b), (c) read RED at their claims: the demo stays, since dismissOnboarding
     (store.ts:12045) writes hasSeenOnboarding alone. (a)'s typed "show a sample week" reads red
     at the owner's-plans line (the floor's week list answers it) and green at the rest; (b) stops
     at its hard live-chip line, after the Inbox: the tip offers no chip;
   - (d) reads RED at the open-week line (soft) and stops at its first hard line: the tip offers
     no "show a sample week";
   - (e) reads GREEN on the tip, by design: the tip clears nothing, and the fix must keep it so.

   The profile: Playwright's fresh context, so the first start seeds the demo week under the
   onboarding modal (store.ts:9607-9642). For (e), MEW is then closed (a same-origin blank page),
   one block of the owner's own is written into its week, and MEW opens again, onboarding still
   unseen. That block is "Paperwork", Friday 14:00–15:00, beside the demo's Friday. The clock:
   Wednesday 2026-12-30 09:40, running, on a shifted Date set by an init script; a SPEC line reads
   it to the minute. Every host but this machine is refused.

   Premises read SPEC; claims read APP and are soft, so one run names every claim it misses. A
   chip is found by its name in chat, "choose <label>" (ui/components/SessionLog.tsx:915), or
   by its bare label. */

import { test, expect, type BrowserContext, type Page } from '@playwright/test'

const WED = '2026-12-30'
const FRI = '2027-01-01'
const LATER = 'later — an empty week'
const SHOW = 'show a sample week'
const CLEAR = 'clear the sample'
/** the braindump the plan card holds (ui/components/OnboardingSteps.tsx:224-225) */
const DUMP = /launch plan|quarterly goals|coffee chat|personal errands/i
/** a block the demo seeds today (state/seed.ts:32) */
const DEMO_TODAY = 'Q3 deck — deep work'
/** the kinds of row a history is made of: the ones the demo writes (state/seed.ts) */
const HISTORY_KINDS = ['completed', 'rolled', 'drift', 'rest_kept', 'rest_skipped']
/** the demo's mark on its rows (domain/seedRow.ts SEED_ROW) */
const SEED_ROW = 'seed-'
/** MEW's first line after onboarding: the week is the owner's, and open */
const WEEK_OPEN = /\bweek is all yours\b.*\bopen\b/i
/** the braindump answered without a picker: the one shape that fits (state/executors.ts) */
const ONE_SHAPE = /One shape fits —/
/** MEW's answer to the sample asked for once the week holds the owner's own: it stays as it is
    (review B3: the line names what of theirs is here, a plan or an inbox item) */
const OWN_WEEK = /\bmade this week yours\b.*\bso it stays just as it is\b/i
/** (b): one thing of the owner's own, captured on the Inbox page */
const ITEM = 'Water the plants'
/** words that state a history as the owner's, each with where the tip writes it (as PART A) */
const HISTORY_WORDS: [RegExp, string][] = [
  [/realistic/i, 'nudges/library.ts:193 (right-size), :538 (fresh start)'],
  [/rolled forward/i, 'nudges/library.ts:591 (break it smaller), insights.ts:212'],
  [/you(?:'|’)ve been blocking/i, 'learn.ts:132 (the learn offer)'],
  [/finished there/i, 'nudges/brief.ts:132, insights.ts:204, console.ts:179'],
  [/usually hold/i, 'nudges/brief.ts:91'],
  [/keep winning/i, 'nudges/brief.ts:132'],
  [/\btimes (?:now|running|this month)\b/i, 'nudges/library.ts:484, :566, :591'],
  [/slipped two days running/i, 'nudges/library.ts:388'],
  [/heavy carry-over/i, 'nudges/library.ts:661'],
]
/** the demo week's own titles (state/seed.ts:28-72), the ones no other line carries (as PART A) */
const DEMO_TITLES = [
  'Q3 deck',
  'Team standup',
  'Lunch, away from screen',
  'Reply to Sam',
  'Rest — earned',
  'Spec review',
  'Roadmap draft',
  '1:1 with Dana',
  'Inbox sweep',
  'Groceries',
  'Rest — a whole one',
  'Sprint planning',
  'Feature work',
  'Code review',
]
/** (e): one block of the owner's own, as the store writes a block (state/seed.ts:97-109) */
const OWN = {
  id: 'own-paperwork',
  title: 'Paperwork',
  tag: 'work',
  dayKey: FRI,
  startMin: 14 * 60,
  endMin: 15 * 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
}

interface Row {
  id: string
  role: string
  body?: string
  ts: number
}
interface Stored {
  id: string
  title: string
  dayKey: string
  startMin: number
  endMin: number
  placedBy?: string
}
interface MemoryRow {
  id: string
  kind: string
  dayKey: string
}
type Table = 'chat' | 'blocks' | 'memory' | 'kv' | 'captures'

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
/** every host but this machine is refused; what was asked for is kept. A same-origin blank page
    stands where MEW is closed. */
async function localOnly(context: BrowserContext) {
  const refused: string[] = []
  await context.route(
    (url) => url.hostname !== 'localhost' && url.hostname !== '127.0.0.1',
    (route) => {
      refused.push(route.request().url())
      return route.abort()
    }
  )
  await context.route('**/__blank', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>blank</title>' })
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
function table<T>(p: Page, name: Table): Promise<T[]> {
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
/** rows as one string, by id, so two reads compare byte for byte */
const canon = (rows: { id: string }[]) =>
  JSON.stringify([...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)))
/** two reads 600 ms apart: the store writes a change just after it shows it */
const QUICK = { gapMs: 600, reads: 2 }
/** three reads 5.5 s apart: two of the app's 5 s ticks pass with nothing new */
const TICKS = { gapMs: 5_500, reads: 3 }
/** a table once its last `reads` reads, `gapMs` apart, agree */
async function steady<T extends { id: string }>(
  p: Page,
  name: Table,
  how: { gapMs: number; reads: number },
  what: string
): Promise<T[]> {
  const seen: string[] = []
  let rows: T[] = []
  await expect
    .poll(
      async () => {
        rows = await table<T>(p, name)
        seen.push(canon(rows))
        const tail = seen.slice(-how.reads)
        return tail.length === how.reads && tail.every((s) => s === tail[0])
      },
      { message: `SPEC: ${what} holds still`, intervals: [how.gapMs], timeout: 60_000 }
    )
    .toBe(true)
  return rows
}
/** a row of a history: the demo's mark, or a kind a history is made of */
const isHistory = (e: MemoryRow) => e.id.startsWith(SEED_ROW) || HISTORY_KINDS.includes(e.kind)
/** how many rows of each kind */
const byKind = (rows: MemoryRow[]) =>
  rows.reduce<Record<string, number>>((n, e) => ({ ...n, [e.kind]: (n[e.kind] ?? 0) + 1 }), {})
/** a few words either side of `at` in `s` */
const near = (s: string, at: number) => s.slice(Math.max(0, at - 50), at + 70).replace(/\s+/g, ' ')
/** each history word in `lines`, with the line around it and where the tip writes it */
const pastIn = (lines: string[]) =>
  lines.flatMap((l) =>
    HISTORY_WORDS.flatMap(([re, from]) => {
      const m = re.exec(l)
      return m ? [`"…${near(l, m.index)}…" (${from})`] : []
    })
  )
/** each demo title in `lines`, with the line around it */
const demoIn = (lines: string[]) =>
  lines.flatMap((l) =>
    DEMO_TITLES.flatMap((t) => {
      const at = l.toLowerCase().indexOf(t.toLowerCase())
      return at < 0 ? [] : [`"${t}" in "…${near(l, at)}…"`]
    })
  )
/** the blocks the owner or the demo put in the week (not the ones MEW placed itself), by id */
const ids = (blocks: Stored[]) =>
  blocks
    .filter((b) => !b.placedBy)
    .map((b) => b.id)
    .sort()
/** the rows of a history, by id */
const historyIds = (rows: MemoryRow[]) =>
  rows
    .filter(isHistory)
    .map((e) => e.id)
    .sort()
/** MEW's "Done — …" is stored */
const doneSaid = async (p: Page) =>
  (await chat(p)).some((m) => m.role === 'mew' && /^Done — /.test(m.body ?? ''))
/** `text`, said by the owner, is stored, with a line of MEW's after it */
const answered = async (p: Page, text: string) => {
  const rows = await chat(p)
  const at = rows.findIndex((m) => m.role === 'user' && m.body === text)
  return at >= 0 && rows.slice(at + 1).some((m) => m.role !== 'user')
}

const scrim = (page: Page) => page.locator('.ob-scrim')
/** MEW open at the clock, past its loading curtain, with the onboarding modal up */
async function open(page: Page, why: string) {
  await page.goto('/')
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(scrim(page), `SPEC: ${why}`).toBeVisible({ timeout: 15_000 })
}
/** the app at the clock, on its first start: the onboarding modal over the seeded demo week */
async function start(page: Page) {
  await open(page, 'onboarding is open')
  const clock = await page.evaluate(() => {
    const d = new Date()
    return {
      day: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
      lagMs: d.getTime() - new Date(2026, 11, 30, 9, 40).getTime(),
    }
  })
  expect(clock.day, "SPEC: the page's clock is Wednesday 2026-12-30").toBe(WED)
  expect(
    clock.lagMs >= 0 && clock.lagMs < 60_000,
    `SPEC: ... at 09:40, set under a minute ago (lag ${clock.lagMs} ms)`
  ).toBe(true)
  await expect
    .poll(async () => (await settingsOf(page))?.seedPrint ?? '', {
      message: 'SPEC: the first start seeded the demo week (its print is kept, seedPrint.ts)',
      timeout: 15_000,
    })
    .not.toBe('')
  const v = await settingsOf(page)
  expect(
    [v?.anthropicKey ?? '', v?.openaiKey ?? '', v?.modelLocation ?? 'remote', v?.hasSeenOnboarding],
    'SPEC: keyless (no key, no local model), and onboarding not seen yet'
  ).toEqual(['', '', 'remote', false])
  expect(
    (await chat(page)).filter((m) => m.role === 'user'),
    "SPEC: the seed is untouched: no line of the owner's"
  ).toEqual([])
  expect(await table(page, 'captures'), 'SPEC: ... and no capture').toEqual([])
}

const card = (page: Page) => page.locator('.ob-card')
/** the tour's three cards, then "later" on the key card and on the calendar card: the plan card */
async function toPlanCard(page: Page) {
  const c = card(page)
  for (const eyebrow of ['Focus dial', 'Week grid', 'Talk to schedule']) {
    await expect(c.locator('.ob-eyebrow'), `SPEC: the tour's "${eyebrow}" card`).toHaveText(eyebrow)
    await c.locator('.ob-nav .btn-primary').click()
  }
  await expect(c.locator('.ob-nav'), 'SPEC: the tour is done').toHaveCount(0)
  const keyLater = c.getByRole('button', { name: /^later\b|keyless/i })
  await expect(keyLater, "SPEC: the key card's way on without a key").toHaveCount(1)
  await keyLater.click()
  await expect(c.locator('.ob-eyebrow'), 'SPEC: the calendar card').toContainText(/calendar/i)
  await c.getByRole('button', { name: 'later — stay local-only', exact: true }).click()
  await expect(c.locator('.ob-eyebrow'), 'SPEC: the plan card').toContainText(/plan today/i)
  return c
}
const viewButton = (page: Page, name: 'Focus' | 'Week') =>
  page.getByRole('group', { name: 'View' }).getByRole('button', { name, exact: true })
/** the Week on screen, at this week */
async function onWeek(page: Page) {
  await viewButton(page, 'Week').click()
  await expect(page.locator('.wk-grid'), 'SPEC: the Week is on screen').toBeVisible({
    timeout: 15_000,
  })
  await expect(
    page.locator(`.wk-grid .nxb-col[data-daykey="${WED}"]`),
    "SPEC: ... at this week (today's column)"
  ).toHaveCount(1)
}
const tiles = (page: Page) => page.locator('.wk-grid .nxb-blk')
/** a live chip's name in chat: "choose <label>", or the label alone */
const chipName = (label: string) => new RegExp(`^(choose )?${label}$`, 'i')
const chip = (page: Page, label: string) =>
  page.locator('.session-scroll').getByRole('button', { name: chipName(label) })
/** after `how`: no block on disk, no row of a history, nothing on the Week grid */
async function emptyWeek(page: Page, how: string) {
  const blocks = await steady<Stored>(page, 'blocks', QUICK, 'the stored week')
  const left = blocks.map((b) => `${b.dayKey} ${b.title}`).sort()
  expect.soft(left, `APP: after ${how}, the week holds no block`).toEqual([])
  const memory = await steady<MemoryRow>(page, 'memory', QUICK, 'memory')
  const history = byKind(memory.filter(isHistory))
  expect.soft(history, `APP: after ${how}, memory holds no row of a history, by kind`).toEqual({})
  await onWeek(page)
  await expect
    .soft(tiles(page), `APP: after ${how}, the Week grid draws no block`)
    .toHaveCount(0, { timeout: 3_000 })
}
/** a line typed in the chat, and sent */
async function say(page: Page, text: string) {
  const box = page.getByLabel('compose message to MEW')
  await box.fill(text)
  await box.press('Enter')
}
/** after `how`: MEW says the week is the owner's and open, with one chip, the sample */
async function openWeekLine(page: Page, how: string) {
  const line = page.locator('.session-scroll [data-msg]').filter({ hasText: WEEK_OPEN })
  await expect
    .soft(line, `APP: after ${how}, MEW says the week is the owner's and open`)
    .toHaveCount(1, { timeout: 5_000 })
  const chips = await line
    .locator('.chip-choices button:not([disabled])')
    .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? e.textContent ?? ''))
  expect.soft(chips, `APP: ... with one live chip, "${SHOW}"`).toEqual([`choose ${SHOW}`])
}
/** after `how`, once two ticks pass with nothing new: no chat line, stored or on screen, speaks
    of a past the owner does not have, and none names a block of the demo week */
async function noPast(page: Page, how: string) {
  const rows = await steady<Row>(page, 'chat', TICKS, 'the chat, across two ticks')
  const said = rows
    .sort((a, b) => a.ts - b.ts)
    .filter((m) => m.role !== 'user')
    .map((m) => m.body ?? '')
  test.info().annotations.push({
    type: `the chat after ${how}, stored`,
    description: said.map((l) => `"${l.replace(/\s+/g, ' ')}"`).join(' / ') || 'nothing',
  })
  const shown = ((await page.locator('.session-scroll').textContent()) ?? '').replace(/\s+/g, ' ')
  expect
    .soft(pastIn(said), `APP: after ${how}, no chat line speaks of a past the owner does not have`)
    .toEqual([])
  expect.soft(demoIn(said), 'APP: ... and none names a block of the demo week').toEqual([])
  expect
    .soft([...pastIn([shown]), ...demoIn([shown])], 'APP: ... nor does the chat on screen')
    .toEqual([])
}
/** each Settings line that reads a history ("seen N times", "finished there"), and whether it
    sits under the sample mark: in a card marked in its title, or below the nearest section
    label before its row, when that label carries the mark */
const historyLines = (page: Page) =>
  page.locator('.set-card').evaluateAll((cards) => {
    const read = /seen \d+ times|finished there/i
    const says = (e: Element) => read.test(e.textContent ?? '')
    return cards.flatMap((card) => {
      const whole = !!card.querySelector(':scope > h2 .sample-mark')
      const lines = [...card.querySelectorAll('*')].filter(
        (e) => says(e) && ![...e.children].some(says)
      )
      return lines.map((e) => {
        let row: Element = e
        while (row.parentElement && row.parentElement !== card) row = row.parentElement
        let label = row.previousElementSibling
        while (label && !label.matches('div.mono')) label = label.previousElementSibling
        const marked = whole || !!label?.querySelector('.sample-mark')
        return { text: (e.textContent ?? '').replace(/\s+/g, ' ').trim(), marked }
      })
    })
  })
/** the Settings labels under the sample mark that say "your": a marked card's title and its
    rows' labels, and a marked section label with the labels of the rows below it, up to the next
    section label. A row's label is its .rt line, or the noticed card's mono label. */
const markedYour = (page: Page) =>
  page.locator('.set-card').evaluateAll((cards) =>
    cards.flatMap((card) => {
      const kids = [...card.children]
      const isRow = (e: Element) => e.matches('[data-claim], .set-row')
      const labelOf = (row: Element) => row.querySelector('.rt, .mono')
      const said: (Element | null)[] = []
      const h2 = card.querySelector(':scope > h2')
      if (h2?.querySelector('.sample-mark')) said.push(h2, ...kids.filter(isRow).map(labelOf))
      kids.forEach((label, i) => {
        if (!label.matches('div.mono') || !label.querySelector('.sample-mark')) return
        said.push(label)
        for (const e of kids.slice(i + 1)) {
          if (e.matches('div.mono')) break
          if (isRow(e)) said.push(labelOf(e))
        }
      })
      return said
        .map((e) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim())
        .filter((s) => /\byour\b/i.test(s))
    })
  )
/** with MEW closed (a same-origin blank page): one block of the owner's own, into its week */
async function addOwnBlock(page: Page) {
  await page.goto('/__blank')
  await page.evaluate(
    (own) =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onupgradeneeded = () => req.transaction?.abort()
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const tx = db.transaction('blocks', 'readwrite')
          tx.objectStore('blocks').put(own)
          tx.oncomplete = () => {
            db.close()
            resolve()
          }
          tx.onerror = () => {
            db.close()
            reject(tx.error)
          }
        }
      }),
    OWN
  )
}

test.describe('task 87 PART B: every end starts empty; the demo is a marked sample', () => {
  test.describe.configure({ timeout: 120_000 })
  let refused: string[] = []
  let errs: ReturnType<typeof watch>
  test.beforeEach(async ({ context, page }) => {
    await oneClock(context)
    refused = await localOnly(context)
    errs = watch(page)
    await start(page)
  })
  test.afterEach(() => {
    expect(errs.pageErrors, 'SPEC: no page error').toEqual([])
    expect(errs.consoleErrors, 'SPEC: no console error').toEqual([])
    expect(refused, 'SPEC: no request left this machine (read the URL)').toEqual([])
  })

  test('(a) "plan my day →" plans the braindump into an empty week', async ({ page }) => {
    const c = await toPlanCard(page)
    await expect(c.getByLabel('your first braindump'), 'SPEC: the braindump').toHaveValue(DUMP)
    await c.getByRole('button', { name: 'plan my day →', exact: true }).click()
    await expect(scrim(page), 'SPEC: onboarding ends').toHaveCount(0, { timeout: 5_000 })
    const ways = page.locator('.scn-card')
    const oneShape = page.locator('.session-scroll [data-msg]').filter({ hasText: ONE_SHAPE })
    await expect
      .poll(async () => (await ways.count()) + (await oneShape.count()), {
        message: 'SPEC: MEW answers the braindump: the picker shows its ways, or one shape fits',
        timeout: 15_000,
      })
      .toBeGreaterThan(0)
    await expect(page.locator('.mew-thinking'), 'SPEC: the turn ends').toHaveCount(0, {
      timeout: 15_000,
    })

    /* before the braindump lands, whichever way MEW answered: the demo went */
    const waiting = await steady<Stored>(page, 'blocks', QUICK, 'the stored week, before a pick')
    const before = waiting
      .filter((b) => !b.placedBy && !DUMP.test(b.title))
      .map((b) => `${b.dayKey} ${b.title}`)
      .sort()
    expect
      .soft(before, 'APP: before the braindump lands, the week holds no block of the demo')
      .toEqual([])
    const memory = await steady<MemoryRow>(page, 'memory', QUICK, 'memory')
    expect
      .soft(byKind(memory.filter(isHistory)), 'APP: memory holds no row of a history, by kind')
      .toEqual({})
    if ((await ways.count()) === 0) {
      await expect(oneShape, 'SPEC: no picker: MEW names the one shape that fits').toHaveCount(1)
      test.info().annotations.push({
        type: 'NOT READ: the after-pick claims and g2 (one shape fit)',
        description: 'no picker: the braindump waits for the owner’s word',
      })
      return
    }

    /* with the picker: the pick lands the braindump alone */
    expect(await ways.count(), 'SPEC: the picker shows two or more ways').toBeGreaterThanOrEqual(2)
    await page.locator('.scn-card button').first().click()
    await expect
      .poll(() => doneSaid(page), {
        message: 'SPEC: the pick is answered "Done — …"',
        timeout: 15_000,
      })
      .toBe(true)

    const stored = await steady<Stored>(page, 'blocks', QUICK, 'the stored week')
    const blocks = stored.filter((b) => !b.placedBy)
    const week = blocks.map((b) => `${b.dayKey} ${b.title}`).sort()
    test.info().annotations.push({
      type: 'the week after the pick',
      description: week.join(' / ') || 'nothing',
    })
    expect(
      blocks.filter((b) => DUMP.test(b.title)).length,
      'SPEC: the braindump landed (two or more of its four)'
    ).toBeGreaterThanOrEqual(2)
    const demo = blocks.filter((b) => !DUMP.test(b.title)).map((b) => `${b.dayKey} ${b.title}`)
    expect
      .soft(demo.sort(), 'APP: the week holds the braindump alone: no block of the demo')
      .toEqual([])
    const history = await steady<MemoryRow>(page, 'memory', QUICK, 'memory')
    expect
      .soft(byKind(history.filter(isHistory)), 'APP: ... and memory no row of a history, by kind')
      .toEqual({})

    /* the sample, typed for over a week of the owner's own: it stays away */
    await say(page, SHOW)
    await expect
      .poll(() => answered(page, SHOW), {
        message: `SPEC: "${SHOW}", typed, is answered`,
        timeout: 15_000,
      })
      .toBe(true)
    await expect(page.locator('.mew-thinking'), 'SPEC: ... and the turn ends').toHaveCount(0, {
      timeout: 15_000,
    })
    const said = await chat(page)
    const at = said.findIndex((m) => m.role === 'user' && m.body === SHOW)
    const answer = said
      .slice(at + 1)
      .filter((m) => m.role !== 'user')
      .map((m) => (m.body ?? '').replace(/\s+/g, ' '))
      .join(' / ')
    test.info().annotations.push({
      type: `MEW's lines after "${SHOW}", typed`,
      description: answer || 'nothing',
    })
    expect
      .soft(
        answer,
        "APP: typed, it does what its chip does: MEW names the owner's own plan, and the week stays"
      )
      .toMatch(OWN_WEEK)
    const asked = await steady<Stored>(page, 'blocks', QUICK, 'the stored week')
    expect
      .soft(ids(asked), `APP: "${SHOW}", typed over the owner's own week, adds no block`)
      .toEqual(ids(stored))
    const rows = await steady<MemoryRow>(page, 'memory', QUICK, 'memory')
    expect
      .soft(byKind(rows.filter(isHistory)), "APP: ... and no row of the sample's history")
      .toEqual({})
  })

  test('(b) "Skip all" starts from the empty week', async ({ page }) => {
    await card(page).getByRole('button', { name: 'Skip all', exact: true }).click()
    await expect(scrim(page), 'SPEC: onboarding ends').toHaveCount(0, { timeout: 5_000 })
    await openWeekLine(page, '"Skip all"')
    await emptyWeek(page, '"Skip all"')
    await noPast(page, '"Skip all"')

    /* the sample, tapped for once the profile holds one thing of the owner's own (an inbox
       item, which says nothing in chat, so the open-week chip stays live): the week stays */
    await page.getByRole('button', { name: /^inbox\b/ }).click()
    const box = page.getByLabel('Capture an intent')
    await box.fill(ITEM)
    await box.press('Enter')
    await expect
      .poll(async () => (await table<{ title: string }>(page, 'captures')).map((c) => c.title), {
        message: `SPEC: "${ITEM}" waits in the inbox, stored`,
        timeout: 10_000,
      })
      .toEqual([ITEM])
    await page.getByRole('button', { name: 'back to the week', exact: true }).click()
    const live = page
      .locator('.session-scroll [data-msg]')
      .filter({ hasText: WEEK_OPEN })
      .locator('.chip-choices button:not([disabled])')
    await expect(live, `APP: the open-week chip, "${SHOW}", is still live`).toHaveCount(1, {
      timeout: 15_000,
    })
    const before = await steady<Stored>(page, 'blocks', QUICK, 'the stored week')
    await live.click()
    await expect
      .soft(
        page.locator('.session-scroll [data-msg]').filter({ hasText: OWN_WEEK }),
        "APP: MEW names the owner's own inbox item, so the week stays as it is"
      )
      .toHaveCount(1, { timeout: 15_000 })
    const after = await steady<Stored>(page, 'blocks', QUICK, 'the stored week')
    expect.soft(ids(after), `APP: ... and "${SHOW}" adds no block`).toEqual(ids(before))
  })

  test('(c) Esc starts from the empty week', async ({ page }) => {
    await expect(card(page).locator('.ob-eyebrow'), "SPEC: the tour's first card").toHaveText(
      'Focus dial'
    )
    await page.keyboard.press('Escape')
    await expect(scrim(page), 'SPEC: onboarding ends').toHaveCount(0, { timeout: 5_000 })
    await openWeekLine(page, 'Esc')
    await emptyWeek(page, 'Esc')
    await noPast(page, 'Esc')
  })

  test(`(d) "${SHOW}" brings the sample back marked; "${CLEAR}" takes it in one tap`, async ({
    page,
  }) => {
    const c = await toPlanCard(page)
    await c.getByRole('button', { name: LATER, exact: true }).click()
    await expect(scrim(page), 'SPEC: onboarding ends').toHaveCount(0, { timeout: 5_000 })
    await openWeekLine(page, `"${LATER}"`)
    const left = await steady<Stored>(page, 'blocks', QUICK, 'the stored week')
    test.info().annotations.push({
      type: `blocks stored after "${LATER}"`,
      description: String(left.length),
    })

    /* the sample, a tap away */
    const show = chip(page, SHOW)
    await expect(show, `APP: MEW offers "${SHOW}" in chat`).toHaveCount(1, { timeout: 15_000 })
    await show.click()
    const sample = await steady<Stored>(page, 'blocks', QUICK, 'the stored week')
    expect.soft(sample.length, 'APP: the sample week is back').toBeGreaterThan(0)
    expect
      .soft(
        sample.map((b) => b.title),
        `APP: ... the same seed (today's "${DEMO_TODAY}")`
      )
      .toContain(DEMO_TODAY)
    await onWeek(page)
    await expect
      .poll(() => tiles(page).count(), { message: 'APP: the Week draws the sample' })
      .toBeGreaterThan(0)
    const named = await tiles(page).evaluateAll((els) =>
      els.map((e) => `${e.getAttribute('aria-label') ?? ''} | ${e.textContent ?? ''}`)
    )
    const unmarked = named.filter((said) => !/\bsample\b/i.test(said))
    expect
      .soft(unmarked, 'APP: each block on the Week says it is a sample (in its words or its name)')
      .toEqual([])

    /* Settings, while it is shown: each line that reads its history says whose it is */
    await page.getByRole('button', { name: 'settings', exact: true }).click()
    const mem = page.locator('[data-card="memory"]')
    await expect(mem, 'SPEC: Settings shows its memory card').toHaveCount(1, { timeout: 15_000 })
    await expect(mem.locator('h2'), 'SPEC: ... with its title').not.toBeEmpty()
    const lines = await historyLines(page)
    test.info().annotations.push({
      type: "Settings' lines that read a history, with the sample shown",
      description:
        lines.map((l) => `${l.marked ? 'marked' : 'UNMARKED'}: "${l.text}"`).join(' / ') || 'none',
    })
    expect(lines.length, "SPEC: some Settings line reads the sample's history").toBeGreaterThan(0)
    expect
      .soft(
        lines.filter((l) => !l.marked).map((l) => l.text),
        'APP: with the sample shown, each Settings line of its history sits under its mark'
      )
      .toEqual([])
    expect
      .soft(await markedYour(page), 'APP: ... and no title or label under the mark says "your"')
      .toEqual([])
    await page.getByRole('button', { name: /back to your week/ }).click()
    await expect(
      page.locator('.session-scroll'),
      'SPEC: back on the week, its chat on screen'
    ).toBeVisible({ timeout: 15_000 })

    /* gone in one tap */
    const clear = chip(page, CLEAR)
    await expect(clear, `APP: ... with "${CLEAR}" in chat`).toHaveCount(1, { timeout: 15_000 })
    await clear.click()
    await emptyWeek(page, `"${CLEAR}", one tap`)
    await noPast(page, `"${CLEAR}"`)
  })

  for (const end of ['Skip all', LATER]) {
    test(`(e) GUARD: with one block of the owner's own, "${end}" clears nothing`, async ({
      page,
    }) => {
      const seeded = await steady<Stored>(page, 'blocks', QUICK, 'the seeded week')
      expect(seeded.length, 'SPEC: the first start seeded the demo week').toBeGreaterThan(0)
      await addOwnBlock(page)
      await open(page, 'onboarding is open again (not seen yet)')
      const mine = await steady<Stored>(page, 'blocks', QUICK, 'the stored week')
      expect(ids(mine), "SPEC: the week is the demo's and one block of the owner's").toEqual(
        [...ids(seeded), OWN.id].sort()
      )
      const history = await steady<MemoryRow>(page, 'memory', QUICK, 'memory')
      expect(historyIds(history).length, "SPEC: memory holds the demo's history").toBeGreaterThan(0)

      const ender =
        end === LATER
          ? (await toPlanCard(page)).getByRole('button', { name: LATER, exact: true })
          : card(page).getByRole('button', { name: end, exact: true })
      await ender.click()
      await expect(scrim(page), 'SPEC: onboarding ends').toHaveCount(0, { timeout: 5_000 })

      const after = await steady<Stored>(page, 'blocks', QUICK, 'the stored week')
      expect
        .soft(ids(after), "APP: nothing is cleared: the demo week and the owner's block stay")
        .toEqual(ids(mine))
      const kept = await steady<MemoryRow>(page, 'memory', QUICK, 'memory')
      expect
        .soft(historyIds(kept), "APP: ... and memory's history stays, row for row")
        .toEqual(historyIds(history))
      await onWeek(page)
      await expect
        .soft(
          page.locator(`.wk-grid .nxb-col[data-daykey="${FRI}"] .nxb-blk[aria-label*="Paperwork"]`),
          "APP: the owner's block is on the Week, on its Friday"
        )
        .toHaveCount(1)
    })
  }
})
