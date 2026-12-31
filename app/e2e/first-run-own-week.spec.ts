/* Task 87 (owner's decision), PART A: the first run is the owner's own week. Through the built app,
   keyless, on a fresh profile. This is the proof for the PR that merges: "later — an empty week",
   and the key card's true line. PART B (the PR held for the owner) is first-run-sample.spec.ts.
   (a) The key card, the first card after the tour, says what is true on the web build, which
       this runs: MEW works keyless now, a model is optional, and Settings connects one with a key
       of your own. It names no plan: each build's card names only what that build offers, and
       the Claude and ChatGPT plans are the desktop card's. It no longer says "test a key to
       continue", which reads as if a key is needed.
   (b) The last card's "later — an empty week", on the untouched seed:
       - the week holds no block, on disk and on the Week grid;
       - memory holds no row of a history: none with the demo's mark (domain/seedRow.ts) and none
         of the kinds the demo writes (state/seed.ts: completed, rolled, drift, rest kept or
         skipped);
       - once the chat has held still across two ticks (App.tsx:51, every 5 s), no line in it
         speaks of a past the owner does not have, and none names a block of the demo week;
       - Settings' memory card has no "seen N times" line and no "N/N finished there".

   Written UNRUN against the RC tip 8c58a8e (v2026.12-rc2), where it reads RED at its claims:
   - (a): the card's words (ui/components/OnboardingSteps.tsx:101-124) carry "test a key to
     continue", say "keyless" only in a button, say nothing of "optional", and do not say that
     Settings connects a model. They name no plan, so that one claim reads green there;
   - (b): the demo stays (store.ts:12045, dismissOnboarding, writes hasSeenOnboarding alone).
     Its blocks and history stay. The start's tick has posted the brief ("first up: Q3 deck …")
     and the right-size nudge ("your realistic best has been about …", nudges/library.ts:193).
     The memory card shows "seen N times" for the learn pass's next offer.

   The profile: Playwright's fresh context, so the first start seeds the demo week under the
   onboarding modal (store.ts:9607-9642). The clock: Wednesday 2026-12-30 09:40, running, on a
   shifted Date set by an init script; a SPEC line reads it to the minute. So the demo has days
   gone by, today and a heavy tomorrow, and quiet hours (18:30 to 8:30 by default) are over, so
   the start's brief and nudges post. Every host but this machine is refused.

   Premises read SPEC; claims read APP and are soft, so one run names every claim it misses. The
   history words below are each written where the tip writes them, so a red names its source. */

import { test, expect, type BrowserContext, type Locator, type Page } from '@playwright/test'

const WED = '2026-12-30'
const LATER = 'later — an empty week'
/** the kinds of row a history is made of: the ones the demo writes (state/seed.ts) */
const HISTORY_KINDS = ['completed', 'rolled', 'drift', 'rest_kept', 'rest_skipped']
/** the demo's mark on its rows (domain/seedRow.ts SEED_ROW) */
const SEED_ROW = 'seed-'
/** words that state a history as the owner's, each with where the tip writes it */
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
/** the demo week's own titles (state/seed.ts:28-72), the ones no other line carries */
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

const scrim = (page: Page) => page.locator('.ob-scrim')
/** the app at the clock, on its first start: the onboarding modal over the seeded demo week */
async function start(page: Page) {
  await page.goto('/')
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(scrim(page), 'SPEC: onboarding is open').toBeVisible({ timeout: 15_000 })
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
/** a card's words: all of them, or its own, without its buttons' names */
const words = (c: Locator, withButtons: boolean) =>
  c.evaluate((e, withButtons) => {
    const copy = e.cloneNode(true) as HTMLElement
    if (!withButtons) copy.querySelectorAll('button').forEach((b) => b.remove())
    return (copy.textContent ?? '').replace(/\s+/g, ' ').trim()
  }, withButtons)
/** the concept tour's three cards, each by its eyebrow, to its "Start": the next card is the
    key card */
async function toKeyCard(page: Page) {
  const c = card(page)
  for (const eyebrow of ['Focus dial', 'Week grid', 'Talk to schedule']) {
    await expect(c.locator('.ob-eyebrow'), `SPEC: the tour's "${eyebrow}" card`).toHaveText(eyebrow)
    await c.locator('.ob-nav .btn-primary').click()
  }
  await expect(c.locator('.ob-nav'), 'SPEC: the tour is done').toHaveCount(0)
  await expect(c, 'SPEC: the card after the tour is about a key or a model').toContainText(
    /\bkey\b|\bmodel\b/i
  )
  return c
}
const viewButton = (page: Page, name: 'Focus' | 'Week') =>
  page.getByRole('group', { name: 'View' }).getByRole('button', { name, exact: true })

test.describe('task 87 PART A: the first run is the owner’s own week, keyless', () => {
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

  test('(a) the key card says MEW works keyless now, and a model is optional', async ({ page }) => {
    const c = await toKeyCard(page)
    const all = await words(c, true)
    const own = await words(c, false)
    test.info().annotations.push({ type: 'the key card, word for word', description: all })
    expect
      .soft(
        all,
        'APP: the key card no longer says "test a key to continue" (it reads as if a key is needed)'
      )
      .not.toContain('test a key to continue')
    expect
      .soft(own, "APP: the key card says in its own words (not a button's) that MEW works keyless")
      .toMatch(/\bkeyless\b|\bwithout (?:a|any) key\b|\bno key\b/i)
    expect.soft(own, 'APP: the key card says a model is optional').toMatch(/\boptional\b/i)
    expect
      .soft(own, 'APP: the key card says Settings connects one with a key, as the web build does')
      .toMatch(/\bSettings\b[^.]*\ba key\b/i)
    expect
      .soft(all, "APP: ... and names no plan (the Claude and ChatGPT plans are the desktop card's)")
      .not.toMatch(/\b(?:Claude|ChatGPT) plan\b/i)
  })

  test(`(b) "${LATER}": no block, no history, no line about a past, no "seen N times"`, async ({
    page,
  }) => {
    const c = await toKeyCard(page)
    const keyLater = c.getByRole('button', { name: /^later\b|keyless/i })
    await expect(keyLater, "SPEC: the key card's way on without a key").toHaveCount(1)
    await keyLater.click()
    await expect(c.locator('.ob-eyebrow'), 'SPEC: the calendar card').toContainText(/calendar/i)
    await c.getByRole('button', { name: 'later — stay local-only', exact: true }).click()
    await expect(c.locator('.ob-eyebrow'), 'SPEC: the plan card').toContainText(/plan today/i)
    await c.getByRole('button', { name: LATER, exact: true }).click()
    await expect(scrim(page), 'SPEC: onboarding ends').toHaveCount(0, { timeout: 5_000 })

    /* the week, on disk */
    const blocks = await steady<Stored>(page, 'blocks', QUICK, 'the stored week')
    expect
      .soft(
        blocks.map((b) => `${b.dayKey} ${b.title}`).sort(),
        'APP: the week holds no block (the demo week went)'
      )
      .toEqual([])
    const memory = await steady<MemoryRow>(page, 'memory', QUICK, 'memory')
    expect
      .soft(
        byKind(memory.filter(isHistory)),
        "APP: memory holds no row of a history (the demo's three weeks went), by kind"
      )
      .toEqual({})

    /* the week, on the grid */
    await viewButton(page, 'Week').click()
    await expect(page.locator('.wk-grid'), 'SPEC: the Week is on screen').toBeVisible({
      timeout: 15_000,
    })
    await expect(
      page.locator(`.wk-grid .nxb-col[data-daykey="${WED}"]`),
      "SPEC: ... at this week (today's column)"
    ).toHaveCount(1)
    await expect
      .soft(page.locator('.wk-grid .nxb-blk'), 'APP: the Week grid draws no block')
      .toHaveCount(0, { timeout: 3_000 })

    /* the chat, once two ticks pass with nothing new: stored, and on screen */
    const rows = await steady<Row>(page, 'chat', TICKS, 'the chat, across two ticks')
    const said = rows
      .sort((a, b) => a.ts - b.ts)
      .filter((m) => m.role !== 'user')
      .map((m) => m.body ?? '')
    test.info().annotations.push({
      type: 'the chat after the last card, stored',
      description: said.map((l) => `"${l.replace(/\s+/g, ' ')}"`).join(' / ') || 'nothing',
    })
    const shown = ((await page.locator('.session-scroll').textContent()) ?? '').replace(/\s+/g, ' ')
    expect
      .soft(pastIn(said), 'APP: no chat line speaks of a past the owner does not have')
      .toEqual([])
    expect.soft(demoIn(said), 'APP: no chat line names a block of the demo week').toEqual([])
    expect
      .soft([...pastIn([shown]), ...demoIn([shown])], 'APP: ... nor does the chat on screen')
      .toEqual([])

    /* Settings: what MEW says it has picked up */
    await page.getByRole('button', { name: 'settings', exact: true }).click()
    const mem = page.locator('[data-card="memory"]')
    await expect(mem, 'SPEC: Settings shows its memory card').toHaveCount(1, { timeout: 15_000 })
    await expect(mem.locator('h2'), 'SPEC: ... with its title').not.toBeEmpty()
    const memWords = ((await mem.textContent()) ?? '').replace(/\s+/g, ' ')
    test.info().annotations.push({ type: "Settings' memory card", description: memWords })
    expect
      .soft(memWords.match(/seen \d+ times/gi) ?? [], 'APP: Settings has no "seen N times" line')
      .toEqual([])
    expect
      .soft(memWords.match(/\d+\/\d+ finished there/gi) ?? [], 'APP: ... nor "N/N finished there"')
      .toEqual([])
  })
})
