/* Task 204 (#371, PERF 25), browser rows: the tool executors ride their own chunk
   (state/executors.ts), which the start asks for at idle once the week is on screen; a line or a
   tap that needs it before it has arrived waits for that one load, then acts.
   (1) the first paint asks nothing of it: the page names no executors chunk, the week paints
       while it is held, and the idle start asks for it once, after the first paint and after the
       week's stage is in;
   (2) a typed line sent before it arrives waits, and a second line typed meanwhile queues behind
       it; once it lands, each acts once, in the order typed;
   (3) two picks tapped before it arrives wait; once it lands, the first applies once and the
       second finds the picker settled (no double act, no lost tap);
   (4) a pick tapped while it is cut off says the tap's reload line with its chip and keeps the
       picker open; after the chip the same pick applies once (the line's own case is
       executors-chunk.spec.ts);
   (5) a second tab opened while the writer's line waits follows: it takes no tap or key through
       the wait, and the writer's line acts once when the chunk lands;
   (6) the seat moves to another tab while a line waits: once the chunk lands the line acts on
       nothing, and the tab follows and takes no key.
   A following tab's start asks for no executors (hydrate stops for a follower before its idle
   start), so a follower has no wait of its own: (5) and (6) are the waits a following tab meets.

   The picker rows reach a cold chunk with a picker on screen the way an owner does: the
   braindump's picker (plan-picker.spec.ts's line) is made with the chunk in, then the page
   reloads, and the next start's load is held or cut off.

   Seeds proved first: the seeded week is in at the shifted clock, and holds nothing a test
   places. Shifted Date by init script (Wednesday 2027-01-13, 09:40, running, one clock for every
   page of the profile), every non-local host blocked, neutral names; 0 page errors, 0 console
   errors and 0 non-local requests asserted (the cut-off case leaves out only the errors that
   name the chunk it cuts). Written by ui-tester-view while local runs were paused: CI's e2e job
   is its first run. */

import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test'
import { showSample } from './helpers'

const OFFSET_KEY = '__e2eClockOffset'
const WED_0940 = new Date(2027, 0, 13, 9, 40).getTime() // a Wednesday
const TODAY = '2027-01-13'
/* every request for the chunk, the loader's fresh-URL retry included (executors-chunk.spec.ts) */
const EXECUTORS_CHUNK = /\/assets\/executors-[\w-]+\.js/
/* lazy-load rule 7: the line says what stays and that a reload brings it */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i
/* NOT_LOADED.executorsTap as the card shows it: a nudge card reads in card case (lower case,
   with paths and MEW as written: ui/components/cardCase.ts), so the line is matched without
   case, as executors-chunk.spec.ts matches its own */
const TAP_LINE =
  /^that step is one reload away: reloading mew brings it, and the choice stays here for the same tap\.$/i
/* two lines the keyless floor places (executors-chunk.spec.ts, core-flows.spec.ts) */
const TWO = 'add fitness at 7am and paperwork at 3pm'
const ONE = 'block 1h for the investor memo today'
const LINES_PLACE = /fitness|paperwork|investor memo/i
/* four unpinned items: the keyless floor offers the picker (plan-picker.spec.ts) */
const BRAINDUMP = 'block the investor memo, block budget review, block a gym session, block errands'
const PLAN_PLACES = /investor memo|budget review|gym session|errands/i

/** the in-page hooks this spec uses; typed here, so global.d.ts stays as is */
interface Hooks {
  __mewHydrated?: () => boolean
  __mewConfigure?: (patch: Record<string, unknown>) => void
}
interface Row {
  [field: string]: unknown
}
interface StoredScenario {
  id: string
  picked?: boolean
  places: { title: string }[]
}

/** One Date for every page of the profile: `startAt` from the first load on, real time after
    (morning-after.spec.ts, on the context). A page with no storage keeps its own. */
async function shiftedClock(context: BrowserContext, startAt: number) {
  await context.addInitScript(
    ({ key, at }) => {
      try {
        const Real = Date
        if (localStorage.getItem(key) == null) localStorage.setItem(key, String(at - Real.now()))
        const offset = () => Number(localStorage.getItem(key))
        class Shifted extends Real {
          constructor(...args: [] | [string | number | Date]) {
            if (args.length) super(...args)
            else super(Real.now() + offset())
          }
          static now() {
            return Real.now() + offset()
          }
        }
        window.Date = Shifted as DateConstructor
      } catch {
        /* a page with no storage keeps the real Date */
      }
    },
    { key: OFFSET_KEY, at: startAt }
  )
}

/** every host but this machine is refused (what was asked for is kept), on the shifted clock */
async function profile(context: BrowserContext) {
  const refused: string[] = []
  await context.route('**/*', (route) => {
    const { hostname } = new URL(route.request().url())
    if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]')
      return route.continue()
    refused.push(route.request().url())
    return route.abort('blockedbyclient')
  })
  await shiftedClock(context, WED_0940)
  return refused
}

/** The executors' chunk on one page: let through, held (asked, and answered only at `release`),
    or cut off as offline. Every request for it is counted. A page route, so it is asked before
    the profile's. */
interface Gate {
  mode: 'through' | 'hold' | 'cut'
  asked: number
  held: Route[]
}
async function chunkGate(page: Page, mode: Gate['mode']): Promise<Gate> {
  const gate: Gate = { mode, asked: 0, held: [] }
  await page.route(EXECUTORS_CHUNK, (route) => {
    gate.asked++
    if (gate.mode === 'cut') return route.abort('internetdisconnected')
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

/** page errors and console errors, from the first load; `cut` leaves out what names a chunk the
    test cuts on purpose */
function watch(p: Page, cut?: RegExp) {
  const w = { pageErrors: [] as string[], consoleErrors: [] as string[] }
  const named = (text: string, url = '') => !!cut && (cut.test(text) || cut.test(url))
  p.on('pageerror', (e) => {
    if (!named(`${e.message}\n${e.stack ?? ''}`)) w.pageErrors.push(e.message)
  })
  p.on('console', (m) => {
    if (m.type() === 'error' && !named(m.text(), m.location().url)) w.consoleErrors.push(m.text())
  })
  return w
}

/** a table of this profile's copy, read straight from IndexedDB (close-journal.spec.ts) */
const stored = (p: Page, table: string) =>
  p.evaluate(
    (t) =>
      new Promise<Row[]>((done, fail) => {
        const open = indexedDB.open('mew')
        open.onerror = () => fail(open.error)
        open.onsuccess = () => {
          const db = open.result
          const all = db.transaction(t, 'readonly').objectStore(t).getAll()
          all.onerror = () => fail(all.error)
          all.onsuccess = () => {
            db.close()
            done(all.result as Row[])
          }
        }
      }),
    table
  )

/** the stored blocks' titles, lower case, that `which` names */
const titles = async (p: Page, which: RegExp) =>
  (await stored(p, 'blocks'))
    .map((b) => String(b.title).trim().toLowerCase())
    .filter((t) => which.test(t))
    .sort()

/** how many of `list` `which` names */
const count = (list: string[], which: RegExp) => list.filter((t) => which.test(t)).length

/** the stored blocks' ids */
const blockIds = async (p: Page) => new Set((await stored(p, 'blocks')).map((b) => String(b.id)))

/** the stored week, one line a row, in id order (status left out: the clock runs) */
const weekRows = async (p: Page) =>
  (await stored(p, 'blocks'))
    .map((b) => [b.id, b.dayKey, b.startMin, b.endMin, b.title].join(' | '))
    .sort()

/** the stored chat, oldest first */
const chatRows = async (p: Page) =>
  (await stored(p, 'chat')).sort((a, b) => Number(a.ts) - Number(b.ts))

/** the stored picker: the one chat row that carries scenarios */
async function storedPicker(p: Page): Promise<StoredScenario[]> {
  const rows = (await stored(p, 'chat')).filter((m) => Array.isArray(m.scenarios))
  expect(rows, '(precondition) the chat stores one picker').toHaveLength(1)
  return (rows[0]?.scenarios ?? []) as StoredScenario[]
}

/** a start of this profile: the week is in and the store hydrated */
async function started(p: Page) {
  await expect(p.locator('.nx-stage')).toBeVisible({ timeout: 15_000 })
  await expect(p.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await p.waitForFunction(() => (window as unknown as Hooks).__mewHydrated?.() === true)
}

/** the built app's first start at the shifted clock, past onboarding, quiet hours over the clock */
async function open(page: Page) {
  await page.goto('/')
  await expect(page.locator('.nx-stage')).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.ob-scrim')).toBeVisible({ timeout: 15_000 })
  await page.getByRole('button', { name: 'Skip all' }).click()
  await expect(page.locator('.ob-scrim')).toHaveCount(0, { timeout: 5_000 })
  await showSample(page) // task 87: "Skip all" leaves an empty week; this spec works in the sample
  await page.waitForFunction(() => (window as unknown as Hooks).__mewHydrated?.() === true)
  await page.evaluate(() =>
    (window as unknown as Hooks).__mewConfigure?.({
      quietHours: { startMin: 9 * 60, endMin: 23 * 60 },
    })
  )
}

/** the seed, proved: the seeded week is stored at the shifted clock, and holds nothing `places`
    names (so whatever the test finds placed, the test placed) */
async function seedProved(page: Page, places: RegExp) {
  await expect
    .poll(
      async () =>
        (await stored(page, 'blocks')).some(
          (b) =>
            b.title === 'Q3 deck — deep work' &&
            b.dayKey === TODAY &&
            b.startMin === 540 &&
            b.endMin === 690
        ),
      { message: '(precondition) the seeded week is stored, Q3 deck 09:00–11:30 today' }
    )
    .toBe(true)
  expect(
    await titles(page, places),
    '(precondition) the seed holds nothing this test places'
  ).toEqual([])
}

async function say(page: Page, line: string) {
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(line)
  await box.press('Enter')
}

const log = (page: Page) => page.locator('.session-scroll .log')
const reloadOffer = (page: Page) => page.locator('.tui-nudge', { hasText: 'nudge/reload' })
const cards = (page: Page) => page.locator('.scn-card')
const pick = (page: Page, i: number) =>
  cards(page)
    .nth(i)
    .getByRole('button', { name: /^pick / })
const picked = (page: Page) => page.locator('.scn-card button', { hasText: /picked/ })

/** the braindump's picker, made with the chunk in; the week holds none of its blocks yet.
    Gives the stored blocks' ids from before any pick. */
async function pickerMade(page: Page): Promise<Set<string>> {
  await say(page, BRAINDUMP)
  await expect(cards(page).first(), '(precondition) the braindump posts the picker').toBeVisible({
    timeout: 15_000,
  })
  expect(
    await cards(page).count(),
    '(precondition) two or more plan options'
  ).toBeGreaterThanOrEqual(2)
  await expect(page.locator('.mew-thinking')).toHaveCount(0, { timeout: 15_000 })
  await expect(picked(page), '(precondition) nothing picked yet').toHaveCount(0)
  /* a reload waits for no write: the picker is on disk before the test reloads */
  await expect
    .poll(async () => (await stored(page, 'chat')).some((m) => Array.isArray(m.scenarios)), {
      message: '(precondition) the picker is stored',
    })
    .toBe(true)
  expect(
    await titles(page, PLAN_PLACES),
    "(precondition) the week holds none of the options' blocks"
  ).toEqual([])
  return blockIds(page)
}

/** The picker as stored once the first card's pick applied: that pick alone; and of the blocks
    added since `before`, the ones an option names are the first option's, each once (a seeded
    block that shares a title, such as Gym, is older than `before`, so it is left out). */
async function firstPickApplied(page: Page, before: Set<string>) {
  const options = await storedPicker(page)
  expect(
    options.filter((o) => o.picked).map((o) => o.id),
    "the stored picker holds one pick, the first card's"
  ).toEqual([options[0]?.id])
  const want = (options[0]?.places ?? []).map((p) => p.title.trim().toLowerCase()).sort()
  const named = new Set(options.flatMap((o) => o.places.map((p) => p.title.trim().toLowerCase())))
  const got = (await stored(page, 'blocks'))
    .filter((b) => !before.has(String(b.id)))
    .map((b) => String(b.title).trim().toLowerCase())
    .filter((t) => named.has(t))
    .sort()
  expect(want.length, '(precondition) the first option places something').toBeGreaterThan(0)
  expect(got, "the week gains the first option's blocks, each once").toEqual(want)
}

/** what a test placed since `before`, by the options' names: nothing yet */
async function nothingPlacedSince(page: Page, before: Set<string>, at: string) {
  const options = await storedPicker(page)
  const named = new Set(options.flatMap((o) => o.places.map((p) => p.title.trim().toLowerCase())))
  const added = (await stored(page, 'blocks'))
    .filter((b) => !before.has(String(b.id)))
    .map((b) => String(b.title).trim().toLowerCase())
    .filter((t) => named.has(t))
  expect(added, `${at}: nothing is placed`).toEqual([])
}

function clean(at: string, w: ReturnType<typeof watch>, refused: string[]) {
  expect(w.pageErrors, `${at}: page errors`).toEqual([])
  expect(w.consoleErrors, `${at}: console errors`).toEqual([])
  expect(refused, 'requests to any host but this machine').toEqual([])
}

test.describe("task 204: the tool executors' chunk, waited for (#371)", () => {
  test.setTimeout(120_000)

  test('the first paint asks nothing of the chunk: the week paints while it is held, and the idle start asks for it once, after', async ({
    page,
    context,
  }) => {
    const refused = await profile(context)
    /* when the week's stage first enters the page, on the page's own clock */
    await context.addInitScript(() => {
      const w = window as unknown as { __stageAt?: number }
      const look = new MutationObserver(() => {
        if (w.__stageAt == null && document.querySelector('.nx-stage')) {
          w.__stageAt = performance.now()
          look.disconnect()
        }
      })
      look.observe(document, { childList: true, subtree: true })
    })
    const w = watch(page)
    const gate = await chunkGate(page, 'hold')

    const html = await (await page.request.get('/')).text()
    expect(html, 'the page names no executors chunk (no script, no modulepreload)').not.toMatch(
      EXECUTORS_CHUNK
    )

    await open(page)
    await seedProved(page, LINES_PLACE)
    await expect(page.locator('.nx-count'), 'the dial paints with the chunk held').toBeVisible()
    await expect
      .poll(() => gate.asked, { timeout: 10_000, message: 'the idle start asks for the chunk' })
      .toBeGreaterThanOrEqual(1)
    expect(gate.held.length, 'every ask so far is held').toBe(gate.asked)

    await release(gate)
    const read = () =>
      page.evaluate((source) => {
        const chunk = new RegExp(source)
        const fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null
        const starts = performance
          .getEntriesByType('resource')
          .filter((e) => chunk.test(e.name))
          .map((e) => e.startTime)
        const stageAt = (window as unknown as { __stageAt?: number }).__stageAt ?? null
        return { fcp, stageAt, chunk: starts.length ? Math.min(...starts) : null }
      }, EXECUTORS_CHUNK.source)
    await expect
      .poll(async () => (await read()).chunk, {
        message: '(precondition) the chunk arrives once let through, with its timing',
      })
      .not.toBeNull()
    const t = await read()
    test.info().annotations.push({
      type: 'timing (ms from the page start)',
      description: `first contentful paint ${t.fcp?.toFixed(0)}, the week's stage in ${t.stageAt?.toFixed(0)}, the chunk asked ${t.chunk?.toFixed(0)}`,
    })
    expect(t.fcp, '(precondition) the browser reports the first contentful paint').not.toBeNull()
    expect(t.stageAt, "(precondition) the week's stage was seen arriving").not.toBeNull()
    expect(t.chunk ?? -1, 'the chunk is asked for after the first paint').toBeGreaterThanOrEqual(
      t.fcp ?? Infinity
    )
    expect(
      t.chunk ?? -1,
      "the chunk is asked for once the week's stage is in"
    ).toBeGreaterThanOrEqual(t.stageAt ?? Infinity)

    /* one start, one load */
    await page.waitForTimeout(2_000)
    expect(gate.asked, 'the start asks for the chunk once').toBe(1)
    clean('the start', w, refused)
  })

  test('a line sent before the chunk arrives waits, and a line typed meanwhile queues behind it: once it lands, each acts once, in order', async ({
    page,
    context,
  }) => {
    const refused = await profile(context)
    const w = watch(page)
    const gate = await chunkGate(page, 'hold')
    await open(page)
    await seedProved(page, LINES_PLACE)
    await expect
      .poll(() => gate.asked, {
        timeout: 10_000,
        message: '(precondition) the start asked for the chunk, and it is held',
      })
      .toBeGreaterThanOrEqual(1)

    /* the first line waits; the second is taken and queues behind it */
    await say(page, TWO)
    await expect(
      log(page).getByText(TWO, { exact: true }),
      'the first line is in the chat'
    ).toHaveCount(1)
    await say(page, ONE)
    await expect(
      page.getByLabel('compose message to MEW'),
      'the second line is taken from the composer'
    ).toHaveValue('')
    await page.waitForTimeout(1_500)
    await expect(
      log(page).getByText(/held for/i),
      'nothing acts while the chunk is held'
    ).toHaveCount(0)
    await expect(reloadOffer(page), 'a held chunk is a wait: no reload line').toHaveCount(0)
    expect(await titles(page, LINES_PLACE), 'nothing is placed while the chunk is held').toEqual([])

    /* the chunk lands: each line acts once, the first one first */
    await release(gate)
    await expect(log(page).getByText(/held for fitness/i)).toHaveCount(1, { timeout: 15_000 })
    await expect(log(page).getByText(/held for paperwork/i)).toHaveCount(1)
    await expect(log(page).getByText(/held for .*investor memo/i)).toHaveCount(1, {
      timeout: 15_000,
    })
    await expect(page.locator('.mew-thinking')).toHaveCount(0, { timeout: 15_000 })
    await page.waitForTimeout(1_500) // a second act would have landed by now
    await expect(log(page).getByText(/held for fitness/i), 'fitness is said once').toHaveCount(1)
    await expect(
      log(page).getByText(/held for .*investor memo/i),
      'the memo is said once'
    ).toHaveCount(1)
    const placed = await titles(page, LINES_PLACE)
    expect(count(placed, /fitness/), 'fitness is placed once').toBe(1)
    expect(count(placed, /paperwork/), 'paperwork is placed once').toBe(1)
    expect(count(placed, /investor memo/), 'the memo is placed once').toBe(1)

    const chat = await chatRows(page)
    const asked = (body: string) => chat.filter((m) => m.role === 'user' && m.body === body)
    expect(asked(TWO), 'the first line is stored once').toHaveLength(1)
    expect(asked(ONE), 'the second line is stored once').toHaveLength(1)
    const firstAnswer = chat.findIndex(
      (m) => m.role === 'mew' && /held for (fitness|paperwork)/i.test(String(m.body))
    )
    const secondAsk = chat.findIndex((m) => m.role === 'user' && m.body === ONE)
    expect(firstAnswer, "the first line's answer is stored").toBeGreaterThan(-1)
    expect(
      secondAsk,
      "the second line goes as its own turn, after the first one's answer"
    ).toBeGreaterThan(firstAnswer)
    expect(gate.asked, "the turn waited on the start's load: one fetch").toBe(1)
    await expect(reloadOffer(page)).toHaveCount(0)
    clean('the lines', w, refused)
  })

  test('picks tapped before the chunk arrives wait: once it lands, the first pick applies once and the second finds the picker settled', async ({
    page,
    context,
  }) => {
    const refused = await profile(context)
    const w = watch(page)
    const gate = await chunkGate(page, 'through')
    await open(page)
    await seedProved(page, PLAN_PLACES)
    const ids = await pickerMade(page)

    /* the next start, its load held; the picker is still open */
    gate.mode = 'hold'
    const before = gate.asked
    await page.reload()
    await started(page)
    await expect
      .poll(() => gate.asked, {
        timeout: 10_000,
        message: '(precondition) the start asked for the chunk, and it is held',
      })
      .toBeGreaterThan(before)
    await expect(pick(page, 0), '(precondition) the picker is open after the reload').toBeEnabled()
    await expect(pick(page, 1)).toBeEnabled()

    /* two taps while it is held: neither acts yet, neither is lost */
    await pick(page, 0).click()
    await pick(page, 1).click()
    await page.waitForTimeout(1_500)
    await expect(picked(page), 'nothing applies while the chunk is held').toHaveCount(0)
    await nothingPlacedSince(page, ids, 'the chunk held')
    await expect(reloadOffer(page), 'a held chunk is a wait: no reload line').toHaveCount(0)

    /* the chunk lands: the first tap applies, the second finds the picker settled */
    await release(gate)
    await expect(
      cards(page)
        .nth(0)
        .getByRole('button', { name: /— picked$/ }),
      'the first pick applies'
    ).toBeVisible({ timeout: 15_000 })
    await page.waitForTimeout(1_500) // a second apply would have landed by now
    await expect(picked(page), 'one pick applies').toHaveCount(1)
    for (const b of await page.locator('.scn-card button').all())
      await expect(b, 'the picker settles').toBeDisabled()
    await firstPickApplied(page, ids)
    expect(gate.asked - before, 'this start fetched the chunk once').toBe(1)
    clean('the picks', w, refused)
  })

  test("a pick tapped with the chunk cut off says the tap's reload line with its chip and keeps the picker open; after the chip the same pick applies once", async ({
    page,
    context,
  }) => {
    const refused = await profile(context)
    const w = watch(page, EXECUTORS_CHUNK)
    const gate = await chunkGate(page, 'through')
    await open(page)
    await seedProved(page, PLAN_PLACES)
    const ids = await pickerMade(page)

    /* the next start, its load cut off: it says nothing, and the picker is still open */
    gate.mode = 'cut'
    const before = gate.asked
    await page.reload()
    await started(page)
    await expect
      .poll(() => gate.asked, {
        timeout: 10_000,
        message: '(precondition) the start asked for the chunk, and it was cut off',
      })
      .toBeGreaterThan(before)
    await expect(reloadOffer(page), "the start's cut-off load says nothing").toHaveCount(0)
    await expect(pick(page, 0), '(precondition) the picker is open after the reload').toBeEnabled()

    /* the tap: one reload line with its chip; the picker stays open; nothing placed */
    const atTap = gate.asked
    await pick(page, 0).click()
    await expect(reloadOffer(page)).toHaveCount(1, { timeout: 10_000 })
    const line = reloadOffer(page).locator('p')
    await expect(line).toHaveText(TAP_LINE)
    expect(await line.textContent()).not.toMatch(NEGATION)
    await expect(reloadOffer(page).getByRole('button', { name: 'reload MEW' })).toBeVisible()
    expect(gate.asked, 'the tap asked for the chunk again').toBeGreaterThan(atTap)
    await expect(pick(page, 0), 'the picker stays open for the same tap').toBeEnabled()
    await expect(picked(page)).toHaveCount(0)
    await nothingPlacedSince(page, ids, 'the cut-off tap')
    expect(
      (await storedPicker(page)).filter((o) => o.picked),
      'the stored picker holds no pick'
    ).toEqual([])

    /* the way back: the route let through, the chip saves and reloads, the start fetches the
       chunk once, and the same pick applies once */
    gate.mode = 'through'
    const atChip = gate.asked
    const loaded = page.waitForEvent('load')
    await reloadOffer(page).getByRole('button', { name: 'reload MEW' }).click()
    await loaded
    await started(page)
    await expect(reloadOffer(page)).toContainText('✓ reload MEW')
    await expect
      .poll(() => gate.asked, { message: 'the start fetches the chunk once' })
      .toBe(atChip + 1)
    await expect(pick(page, 0), 'the same pick, after the reload').toBeEnabled()
    await pick(page, 0).click()
    await expect(
      cards(page)
        .nth(0)
        .getByRole('button', { name: /— picked$/ })
    ).toBeVisible({
      timeout: 15_000,
    })
    await page.waitForTimeout(1_500)
    await expect(picked(page), 'one pick applies').toHaveCount(1)
    await firstPickApplied(page, ids)
    await expect(reloadOffer(page), 'no second reload line').toHaveCount(1)
    clean('the cut-off pick', w, refused)
  })

  test("a second tab opened while the writer's line waits follows: it takes no tap or key through the wait, and the line acts once when the chunk lands", async ({
    page,
    context,
  }) => {
    const refused = await profile(context)
    const wa = watch(page)
    const gate = await chunkGate(page, 'hold')
    await open(page)
    await seedProved(page, LINES_PLACE)
    await expect
      .poll(() => gate.asked, {
        timeout: 10_000,
        message: '(precondition) the start asked for the chunk, and it is held',
      })
      .toBeGreaterThanOrEqual(1)
    await say(page, TWO)
    await expect(log(page).getByText(TWO, { exact: true })).toHaveCount(1)

    /* a second tab of the profile follows */
    const b = await context.newPage()
    const wb = watch(b)
    const gateB = await chunkGate(b, 'through')
    await b.goto('/')
    await expect(b.locator('.follower-line'), 'the second tab follows').toBeVisible({
      timeout: 15_000,
    })
    await expect(b.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })

    /* through the wait: the second tab takes no tap, typed key or Ctrl+K */
    await b.getByRole('button', { name: 'settings', exact: true }).click()
    await expect(b.locator('.seg2'), 'a tap on settings stays on the week').toBeVisible()
    const box = b.getByLabel('compose message to MEW')
    await box.click()
    await box.focus()
    await b.keyboard.type(ONE)
    await b.keyboard.press('Enter')
    await expect(box, 'typing writes nothing').toHaveValue('')
    await b.keyboard.press('ControlOrMeta+k')
    await expect(b.getByRole('dialog'), 'Ctrl+K opens nothing').toHaveCount(0)
    await expect(log(page).getByText(/held for/i), "the writer's line still waits").toHaveCount(0)

    /* the chunk lands: the writer's line acts once; the follower wrote nothing */
    await release(gate)
    await expect(log(page).getByText(/held for fitness/i)).toHaveCount(1, { timeout: 15_000 })
    await expect(log(page).getByText(/held for paperwork/i)).toHaveCount(1)
    await expect(page.locator('.mew-thinking')).toHaveCount(0, { timeout: 15_000 })
    await page.waitForTimeout(1_500)
    const placed = await titles(page, LINES_PLACE)
    expect(count(placed, /fitness/), 'fitness is placed once').toBe(1)
    expect(count(placed, /paperwork/), 'paperwork is placed once').toBe(1)
    expect(count(placed, /investor memo/), "the follower's typed line placed nothing").toBe(0)
    expect(
      (await chatRows(page)).filter((m) => m.role === 'user' && m.body === ONE),
      "the follower's typing is stored nowhere"
    ).toEqual([])
    await expect(b.locator('.follower-line'), 'the second tab still follows').toBeVisible()
    await expect(page.locator('.follower-line'), 'the first tab still writes').toHaveCount(0)
    test.info().annotations.push({
      type: "the follower's asks for the chunk",
      description: String(gateB.asked),
    })
    expect(gate.asked, "the writer's turn waited on its start's load: one fetch").toBe(1)
    clean('the writer', wa, refused)
    clean('the follower', wb, refused)
  })

  test('the seat moves to another tab while a line waits for the chunk: once it lands, the line acts on nothing, and the tab follows and takes no key', async ({
    page,
    context,
  }) => {
    const refused = await profile(context)
    const wa = watch(page)
    const gate = await chunkGate(page, 'hold')
    await open(page)
    await seedProved(page, LINES_PLACE)
    await expect
      .poll(() => gate.asked, {
        timeout: 10_000,
        message: '(precondition) the start asked for the chunk, and it is held',
      })
      .toBeGreaterThanOrEqual(1)
    const weekBefore = await weekRows(page)

    await say(page, TWO)
    await expect(log(page).getByText(TWO, { exact: true })).toHaveCount(1)

    /* another tab opens, follows, and takes the seat: this tab follows */
    const b = await context.newPage()
    const wb = watch(b)
    await b.goto('/')
    await expect(b.locator('.follower-line')).toBeVisible({ timeout: 15_000 })
    await expect(b.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
    await b.getByRole('button', { name: 'use MEW here' }).click()
    await expect(b.locator('.follower-line')).toHaveCount(0, { timeout: 15_000 })
    await expect(page.locator('.follower-line'), 'the first tab follows').toBeVisible({
      timeout: 15_000,
    })
    await expect(log(page).getByText(/held for/i), 'the line has not acted').toHaveCount(0)

    /* the chunk lands in the first tab: its line acts on nothing */
    await release(gate)
    await expect(page.locator('.mew-thinking'), 'the waiting turn ends').toHaveCount(0, {
      timeout: 15_000,
    })
    await page.waitForTimeout(1_500)
    await expect(log(page).getByText(/held for/i), 'the following tab places nothing').toHaveCount(
      0
    )
    await expect(
      log(b).getByText(/held for/i),
      'nothing is placed for it in the writer'
    ).toHaveCount(0)
    await expect(reloadOffer(page), 'the chunk arrived: no reload line').toHaveCount(0)
    expect(await weekRows(b), 'the stored week is the week from before the line').toEqual(
      weekBefore
    )
    const sent = (await chatRows(b)).filter((m) => m.role === 'user' && m.body === TWO)
    test
      .info()
      .annotations.push({ type: 'the line, stored', description: `${sent.length} time(s)` })
    expect(sent.length, 'the line is stored once at most').toBeLessThanOrEqual(1)

    /* the following tab takes no key; the writer stays the writer */
    const box = page.getByLabel('compose message to MEW')
    await box.click()
    await box.focus()
    await page.keyboard.type(ONE)
    await page.keyboard.press('Enter')
    await expect(box, 'typing writes nothing').toHaveValue('')
    await page.waitForTimeout(1_000)
    expect(await titles(b, LINES_PLACE), 'nothing is placed').toEqual([])
    await expect(page.locator('.follower-line')).toBeVisible()
    await expect(b.locator('.follower-line')).toHaveCount(0)
    expect(gate.asked, "the first tab fetched the chunk once (its start's load)").toBe(1)
    clean('the tab that followed', wa, refused)
    clean('the tab that took the seat', wb, refused)
  })
})
