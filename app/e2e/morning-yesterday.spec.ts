/* Task 104, part 1's morning offer (PR #400): the morning knows yesterday. Its browser walk, on
   the built app, keyless. The store's rows are morning-yesterday.test.ts's; this reads the screen.

   The claims, named in each assertion's message (the PR body's "Part 1's morning offer"):
   C1  the brief names yesterday's open blocks: "from yesterday: two still open — …";
   C2  at the first tick after the brief, outside quiet hours, one message offers them: "Two from
       yesterday are still open: fitness and paperwork. Into today: …", with exactly two chips,
       "bring 2 from yesterday" and "leave them"; each drawn into today, from now on, inside the
       owner's hours (8:00–22:30), clear of each other;
   C3  nothing moves without the tap;
   C4  the tap lands each block where the offer drew it, and says so ("Moved — …");
   C5  one "undo that" puts both back where they were;
   C6  "leave them" changes nothing;
   C7  once a morning, across a restart: a restart offers nothing more;
   C8  a restart between the offer and the tap, the same morning: the chip is still live, and its
       tap lands each block where the offer drew it;
   C9  a restart into the next morning, then the tap: nothing changes, and MEW says so (its line
       ends "so everything stays as it is."); that morning's own offer names neither block (they
       are two days old);
   C10 quiet hours hold it: with the brief due and quiet hours on, no offer; once they end, the
       brief posts, and the offer comes after it.

   The profile (premises, each asserted and labelled SPEC): a first start on Tuesday 2027-01-12
   at 19:30, the tour skipped. The seed's Tuesday is done by then (seed.ts: a block of the first
   start's day whose end has passed is done). Two typed lines add yesterday's open blocks,
   "fitness" 20:00–20:30 and "paperwork" 21:30–22:00: 30 minutes each and an hour apart, so no
   work run reaches the 90 minutes that pacing answers. Then MEW closes (a same-origin blank
   page), the clock moves to the next morning, and MEW starts again: a restart on a new day, as
   the PR's rows make it. The blank page keeps the closing page's ticks off the new day.

   The clock: a shifted Date by init script on the context (one clock for every page of the
   profile), running; a night or a restart's jump moves the offset (morning-after.spec.ts), since
   page.clock holds the loading screen and a ?d= start rolls at its first tick. Every host but
   this machine is refused; 0 page errors, 0 console errors and 0 non-local requests asserted.
   Every step reads the DOM: the Week's [data-daykey] columns and their tiles' names (weekKeys.ts
   blockAriaLabel: "fitness, 20:00 to 20:30, held"), and the chat's rows and chips. Written while
   local runs were paused: CI's e2e job is its first run. */

import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test'

const OFFSET_KEY = '__e2eClockOffset'
const at = (d: number, h: number, m = 0, s = 0) => new Date(2027, 0, d, h, m, s).getTime()
const TUE_1930 = at(12, 19, 30) // the first start: the seed's Tuesday is done by 19:00
const WED_0840 = at(13, 8, 40) // past the brief (8:30) and the default quiet hours (to 8:30)
const WED_0900 = at(13, 9, 0) // past the brief, inside quiet hours that end at 10:00
const WED_0959_50 = at(13, 9, 59, 50)
const THU_0840 = at(14, 8, 40)
const TUE = '2027-01-12'
const WED = '2027-01-13'
const THU = '2027-01-14'

/* yesterday's open blocks, typed on Tuesday; each tile's name starts so */
const ADDS = ['block 30m for fitness today at 8pm', 'block 30m for paperwork today at 9:30pm']
const FITNESS = 'fitness, 20:00 to 20:30'
const PAPERWORK = 'paperwork, 21:30 to 22:00'
const NAMES = ['fitness', 'paperwork']

/* the words (dayProposal.ts yesterdayOffer, store.ts runYesterdayOfferPass and pickChoice) */
const OFFER_HEAD = /Two from yesterday are still open: fitness and paperwork\. Into today: /i
const BRING = 'bring 2 from yesterday'
const LEAVE = 'leave them'
/* a chip that no longer describes the week ends its line so (store.ts pickChoice: the stale
   tap's line; #94's "That choice was offered on …" line) */
const SAYS_SO = /so everything stays as it is\./i
const UNDONE = /Undone — put (fitness and paperwork|paperwork and fitness) back where they were/i
const PLANNABLE = { from: 8 * 60, to: 22 * 60 + 30 } // types.ts DEFAULT_PLANNABLE_HOURS

/** the in-page hooks this spec uses; typed here, so global.d.ts stays as is */
interface Hooks {
  __mewHydrated?: () => boolean
  __mewConfigure?: (patch: Record<string, unknown>) => void
}

/** One Date for every page of the profile: `startAt` from the first load on, real time after
    (week-follows-store.spec.ts). A page with no storage keeps its own. */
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

/** The page's clock jumps to `to` (morning-after.spec.ts) */
async function jumpTo(page: Page, to: number) {
  await page.evaluate(
    ({ key, to }) =>
      localStorage.setItem(key, String(Number(localStorage.getItem(key)) + (to - Date.now()))),
    { key: OFFSET_KEY, to }
  )
}

/** (SPEC premise) the page's clock reads `to`, give or take `slackMs` */
async function clockAt(page: Page, to: number, slackMs: number, when: string) {
  const lag = (await page.evaluate(() => Date.now())) - to
  expect(
    lag >= 0 && lag < slackMs,
    `(SPEC premise) ${when}: the page clock is there (lag ${lag} ms)`
  ).toBe(true)
}

/** every host but this machine is refused (what was asked for is kept); a same-origin blank
    page to close MEW on (series-fill-line.spec.ts); the shifted clock from Tuesday 19:30 */
async function profile(context: BrowserContext) {
  const refused: string[] = []
  await context.route('**/*', (route) => {
    const { hostname } = new URL(route.request().url())
    if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]')
      return route.continue()
    refused.push(route.request().url())
    return route.abort('blockedbyclient')
  })
  await context.route('**/__blank', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>blank</title>' })
  )
  await shiftedClock(context, TUE_1930)
  return refused
}

/** page errors and console errors, from the first load */
function watch(p: Page) {
  const w = { pageErrors: [] as string[], consoleErrors: [] as string[] }
  p.on('pageerror', (e) => w.pageErrors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') w.consoleErrors.push(m.text())
  })
  return w
}

function clean(when: string, w: ReturnType<typeof watch>, refused: string[]) {
  expect(w.pageErrors, `${when}: page errors`).toEqual([])
  expect(w.consoleErrors, `${when}: console errors`).toEqual([])
  expect(refused, 'requests to any host but this machine').toEqual([])
}

/** what a test notes for the reader of its report, beside the assertions */
const note = (type: string, description: string) =>
  test.info().annotations.push({ type, description })

/* ── starts ─────────────────────────────────────────────────────────────── */

/** Focus's now panel paints in every state (NowPanel: running, gap or clear), the loader is
    gone, no tour is open, and the store is hydrated */
async function started(page: Page) {
  await expect(page.getByRole('region', { name: 'Current time slot' })).toBeVisible({
    timeout: 15_000,
  })
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.ob-scrim')).toHaveCount(0)
  await page.waitForFunction(() => (window as unknown as Hooks).__mewHydrated?.() === true)
}

/** MEW closes (the blank page), the clock moves to `to`, and MEW starts again on the Week */
async function restartAt(page: Page, to: number) {
  await page.goto('/__blank')
  await jumpTo(page, to)
  await page.goto('/')
  await started(page)
  await clockAt(page, to, 60_000, 'the restart')
  await weekShown(page)
}

/** Tuesday 19:30, the first start: the tour skipped, the Week shown, yesterday's two blocks
    typed in, open. `configure`: settings set before the lines (a premise of its test). */
async function tuesday(page: Page, configure?: Record<string, unknown>) {
  await page.goto('/')
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.ob-scrim')).toBeVisible({ timeout: 15_000 })
  await page.getByRole('button', { name: 'Skip all' }).click()
  await started(page)
  if (configure)
    await page.evaluate((patch) => (window as unknown as Hooks).__mewConfigure?.(patch), configure)
  await weekShown(page)
  for (const line of ADDS) await say(page, line)
  await expect(
    tile(page, TUE, FITNESS),
    '(SPEC premise) Tuesday holds fitness at 20:00'
  ).toHaveCount(1, { timeout: 15_000 })
  await expect(tile(page, TUE, PAPERWORK), '(SPEC premise) and paperwork at 21:30').toHaveCount(1, {
    timeout: 15_000,
  })
  const others = (await labels(page, TUE)).filter(
    (l) => !NAMES.some((n) => l.toLowerCase().startsWith(`${n}, `)) && !/, done(,|$)/.test(l)
  )
  expect(others, "(SPEC premise) every other Tuesday tile is done (the seed's day)").toEqual([])
  /* the two lines' writes are IndexedDB's, after the screen: they land before MEW closes */
  await page.waitForTimeout(1_000)
}

/* ── the Week, read from the DOM ─────────────────────────────────────────── */

const columns = (page: Page) => page.locator('.wk-grid > .nxb-col')
const column = (page: Page, day: string) =>
  page.locator(`.wk-grid > .nxb-col[data-daykey="${day}"]`)
/** the tile in `day`'s column whose name starts with `label` (any case: the typed title's) */
const tile = (page: Page, day: string, label: string) =>
  column(page, day).locator(`.nxb-blk[aria-label^="${label}" i]`)
/** the tile named `name` (fitness, paperwork) in `day`'s column, at any time */
const named = (page: Page, day: string, name: string) => tile(page, day, `${name}, `)
/** every tile's name in `day`'s column */
const labels = (page: Page, day: string) =>
  column(page, day)
    .locator('.nxb-blk')
    .evaluateAll((els) => els.map((el) => el.getAttribute('aria-label') ?? ''))

async function weekShown(page: Page) {
  await page.locator('.seg2 button', { hasText: 'Week' }).click()
  await expect(columns(page)).toHaveCount(7)
}

/** both blocks where Tuesday left them, and neither in `elsewhere`'s columns */
async function stillTuesday(page: Page, when: string, elsewhere: string[]) {
  await expect(tile(page, TUE, FITNESS), `${when}: fitness stays on Tuesday`).toHaveCount(1)
  await expect(tile(page, TUE, PAPERWORK), `${when}: paperwork stays on Tuesday`).toHaveCount(1)
  for (const day of elsewhere)
    for (const n of NAMES)
      await expect(named(page, day, n), `${when}: no ${n} in ${day}'s column`).toHaveCount(0)
}

/* ── the chat ───────────────────────────────────────────────────────────── */

const rows = (page: Page) => page.locator('.session-scroll [data-msg]')
/** offer rows: those carrying a "bring N from yesterday" chip, live or picked (its text stays) */
const offerRows = (page: Page) =>
  rows(page).filter({
    has: page.locator('.chip-choices button', { hasText: /bring \d+ from yesterday/ }),
  })
const rowById = (page: Page, id: string) => page.locator(`.session-scroll [data-msg="${id}"]`)
const chipIn = (row: Locator, label: string) =>
  row.getByRole('button', { name: `choose ${label}`, exact: true })
const pickedIn = (row: Locator, label: string) =>
  row.getByRole('button', { name: `${label} — picked`, exact: true })
/** the morning briefs (nudge cards; cardCase lowercases their bodies) */
const briefs = (page: Page) => page.locator('.tui-nudge', { hasText: 'nudge/morning-brief' })

async function say(page: Page, line: string) {
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(line)
  await box.press('Enter')
}

/** the chat's row ids, in order */
const rowIds = (page: Page) =>
  rows(page).evaluateAll((els) => els.map((el) => el.getAttribute('data-msg') ?? ''))
/** each row's id and text, in order */
const rowTexts = (page: Page) =>
  rows(page).evaluateAll((els) =>
    els.map((el) => ({ id: el.getAttribute('data-msg') ?? '', text: el.textContent ?? '' }))
  )
/** the texts of the rows after row `id` */
async function textsAfter(page: Page, id: string) {
  const all = await rowTexts(page)
  return all.slice(all.findIndex((r) => r.id === id) + 1).map((r) => r.text)
}

const minOf = (t: string) => Number(t.split(':')[0]) * 60 + Number(t.split(':')[1])
interface Drawn {
  name: string
  from: string
  to: string
}

/** The one offer this morning, read: its row's id and what it draws into today. C2 and C3 are
    asserted here, once it shows. */
async function theOffer(page: Page, nowMin: number): Promise<{ id: string; drawn: Drawn[] }> {
  const offer = offerRows(page)
  await expect(offer, 'C2 (one offer, after the brief): one message offers them').toHaveCount(1, {
    timeout: 45_000,
  })
  await expect(offer, 'C2: its words').toContainText(OFFER_HEAD)
  await expect(
    offer.locator('.chip-choices button'),
    'C2: two chips, the tap and "leave them"'
  ).toHaveCount(2)
  await expect(chipIn(offer, BRING), `C2: "${BRING}"`).toBeEnabled()
  await expect(chipIn(offer, LEAVE), `C2: "${LEAVE}"`).toBeEnabled()
  const id = (await offer.getAttribute('data-msg')) ?? ''
  const text = (await offer.textContent()) ?? ''
  note('offer', text)
  const into = text.match(/Into today: (.*?)\. /)?.[1] ?? ''
  const drawn = into.split(' · ').map((part) => {
    const m = part.match(/^(.+) (\d{1,2}:\d\d)–(\d{1,2}:\d\d)$/)
    return m ? { name: m[1], from: m[2], to: m[3] } : { name: part, from: '', to: '' }
  })
  expect(
    drawn.map((d) => d.name.toLowerCase()),
    'C2: "Into today" draws each of the two, in the order named'
  ).toEqual(NAMES)
  for (const d of drawn) {
    const [s, e] = [minOf(d.from), minOf(d.to)]
    expect(e - s, `C2: ${d.name} is drawn at its length (30 min)`).toBe(30)
    expect(s, `C2: ${d.name} is drawn from now on`).toBeGreaterThanOrEqual(nowMin)
    expect(s, `C2: ${d.name} is drawn inside the owner's hours`).toBeGreaterThanOrEqual(
      PLANNABLE.from
    )
    expect(e, `C2: ${d.name} is drawn inside the owner's hours`).toBeLessThanOrEqual(PLANNABLE.to)
  }
  const [a, b] = drawn.map((d) => [minOf(d.from), minOf(d.to)])
  expect(a[1] <= b[0] || b[1] <= a[0], 'C2: the two are drawn clear of each other').toBe(true)
  /* C3: a tick on, nothing has moved */
  await page.waitForTimeout(6_000)
  await stillTuesday(page, 'C3 (nothing moves without the tap)', [WED])
  return { id, drawn }
}

/** C4: each block sits today where the offer drew it, and the move's line says so */
async function landedAsDrawn(page: Page, drawn: Drawn[], when: string) {
  for (const d of drawn) {
    await expect(
      tile(page, WED, `${d.name}, ${d.from} to ${d.to}`),
      `${when}: ${d.name} sits today at ${d.from}–${d.to}, as drawn`
    ).toHaveCount(1, { timeout: 15_000 })
    await expect(named(page, TUE, d.name), `${when}: ${d.name} has left Tuesday`).toHaveCount(0)
    await expect(
      rows(page).filter({
        hasText: new RegExp(`Moved — ${d.name} now lives today at ${d.from}`, 'i'),
      }),
      `${when}: the move says ${d.name} lives today at ${d.from}`
    ).toHaveCount(1)
  }
}

/* ── the cases ──────────────────────────────────────────────────────────── */

test.describe("task 104: the morning offers yesterday's open blocks", () => {
  test('the brief names them; one offer; nothing moves before the tap; the tap lands each as drawn; one undo puts both back', async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000)
    const refused = await profile(context)
    const w = watch(page)
    await tuesday(page)
    await restartAt(page, WED_0840)
    await stillTuesday(page, '(SPEC premise) after the restart, before the morning', [WED])

    await expect(
      briefs(page).filter({ hasText: /from yesterday: two still open — fitness and paperwork/i }),
      'C1 (the brief names them)'
    ).toHaveCount(1, { timeout: 45_000 })
    const { id, drawn } = await theOffer(page, 8 * 60 + 40)

    /* the tap */
    const offer = rowById(page, id)
    await chipIn(offer, BRING).click()
    await landedAsDrawn(page, drawn, 'C4 (the tap lands each as drawn)')
    await expect(pickedIn(offer, BRING), 'C4: the chip is taken').toHaveCount(1)

    /* one undo */
    await say(page, 'undo that')
    await expect(rows(page).filter({ hasText: UNDONE }), 'C5 (one undo): MEW says so').toHaveCount(
      1,
      { timeout: 15_000 }
    )
    await stillTuesday(page, 'C5 (one undo puts both back)', [WED])

    await expect(offerRows(page), 'C7 (once a morning): no second offer').toHaveCount(1)
    clean('the offer, its tap and its undo', w, refused)
  })

  test('"leave them" changes nothing', async ({ page, context }) => {
    test.setTimeout(120_000)
    const refused = await profile(context)
    const w = watch(page)
    await tuesday(page)
    await restartAt(page, WED_0840)
    const { id } = await theOffer(page, 8 * 60 + 40)
    const before = { tue: await labels(page, TUE), wed: await labels(page, WED) }

    const offer = rowById(page, id)
    const seen = (await textsAfter(page, id)).length
    await chipIn(offer, LEAVE).click()
    await expect(pickedIn(offer, LEAVE), 'C6: the chip is taken').toHaveCount(1)
    await expect(chipIn(offer, BRING), 'C6: the tap is spent').toBeDisabled()
    /* the chip speaks its reply as the owner's line (store.ts pickChoice: speak); whatever MEW
       answers is in a tick on (noted, not asserted), and then the week is read */
    await expect
      .poll(async () => (await textsAfter(page, id)).length, {
        message: "(SPEC premise) the chip's line is in",
        timeout: 15_000,
      })
      .toBeGreaterThanOrEqual(seen + 1)
    await page.waitForTimeout(6_000)
    note('after "leave them"', (await textsAfter(page, id)).slice(seen).join(' | '))
    expect(await labels(page, TUE), "C6 (nothing changes): Tuesday's tiles as they were").toEqual(
      before.tue
    )
    expect(await labels(page, WED), "C6: today's tiles as they were").toEqual(before.wed)

    await expect(offerRows(page), 'C7 (once a morning): no second offer').toHaveCount(1)
    clean('"leave them"', w, refused)
  })

  test('a restart between the offer and the tap, the same morning: no second offer, and the tap lands each as drawn', async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000)
    const refused = await profile(context)
    const w = watch(page)
    await tuesday(page)
    await restartAt(page, WED_0840)
    const { id, drawn } = await theOffer(page, 8 * 60 + 40)

    /* MEW closes and starts again, the same morning, a little later: a reload */
    await page.reload()
    await started(page)
    await weekShown(page)
    const offer = rowById(page, id)
    await expect(offer, '(SPEC premise) the offer is in the chat after the restart').toHaveCount(1)
    await expect(
      chipIn(offer, BRING),
      'C8 (a restart between): the chip is still live'
    ).toBeEnabled()
    await stillTuesday(page, 'C3 (nothing moves without the tap), across the restart', [WED])
    await page.waitForTimeout(11_000) // two ticks
    await expect(
      offerRows(page),
      'C7 (once a morning, across a restart): no second offer'
    ).toHaveCount(1)

    await chipIn(offer, BRING).click()
    await landedAsDrawn(page, drawn, 'C8 (a restart between): the tap lands each as drawn')
    clean('a restart between the offer and the tap', w, refused)
  })

  test('a restart into the next morning, then the tap: nothing changes, and MEW says so', async ({
    page,
    context,
  }) => {
    test.setTimeout(150_000)
    const refused = await profile(context)
    const w = watch(page)
    await tuesday(page)
    await restartAt(page, WED_0840)
    const { id } = await theOffer(page, 8 * 60 + 40)

    await restartAt(page, THU_0840)
    const offer = rowById(page, id)
    await expect(offer, "(SPEC premise) Wednesday's offer is in the chat on Thursday").toHaveCount(
      1
    )
    /* choices.ts choicesActive: only a newer owner line spends a chip, and none was said */
    await expect(chipIn(offer, BRING), "(SPEC premise) Wednesday's chip is live").toBeEnabled()
    await stillTuesday(page, '(SPEC premise) Thursday, before the tap', [WED, THU])
    const seen = (await textsAfter(page, id)).length
    await chipIn(offer, BRING).click()
    const said = async () => (await textsAfter(page, id)).slice(seen).filter((t) => SAYS_SO.test(t))
    await expect
      .poll(async () => (await said()).length, {
        message: 'C9 (the next morning): MEW says so',
        timeout: 15_000,
      })
      .toBe(1)
    note('the next morning, the tap', (await said())[0])
    await page.waitForTimeout(6_000)
    await stillTuesday(page, 'C9: nothing changes', [WED, THU])

    /* Thursday's own offer reads Wednesday (the seed's Wednesday is open); Tuesday's blocks are
       two days old */
    const theirs = async () =>
      (await rowTexts(page)).filter((r) => r.id !== id && /bring \d+ from yesterday/.test(r.text))
    await expect
      .poll(async () => (await theirs()).length, {
        message: "C9: Thursday's own offer comes",
        timeout: 45_000,
      })
      .toBe(1)
    const thursday = (await theirs())[0].text
    note("Thursday's offer", thursday)
    for (const n of NAMES)
      expect(thursday, `C9: Thursday's offer does not name ${n}`).not.toMatch(
        new RegExp(`\\b${n}\\b`, 'i')
      )
    clean('a restart into the next morning', w, refused)
  })

  test('quiet hours hold it: due but quiet, no offer; once they end, the brief, then the offer', async ({
    page,
    context,
  }) => {
    test.setTimeout(150_000)
    const refused = await profile(context)
    const w = watch(page)
    /* quiet hours 18:30–10:00, so the brief (8:30) is due inside them */
    await tuesday(page, { quietHours: { startMin: 18 * 60 + 30, endMin: 10 * 60 } })
    await restartAt(page, WED_0900)
    const briefsBefore = await briefs(page).count()
    note('briefs in the chat at the restart', String(briefsBefore))

    await page.waitForTimeout(16_000) // three ticks, the brief due and quiet hours on
    await expect(offerRows(page), 'C10 (quiet hours hold it): no offer at 9:00').toHaveCount(0)
    await expect(briefs(page), 'C10: and the brief waits with them').toHaveCount(briefsBefore)
    await stillTuesday(page, 'C10 (nothing moves)', [WED])

    /* quiet hours end at 10:00 */
    await jumpTo(page, WED_0959_50)
    await clockAt(page, WED_0959_50, 5_000, '9:59:50')
    const { id } = await theOffer(page, 10 * 60)
    await expect(briefs(page), 'C10: the brief posts once they end').toHaveCount(briefsBefore + 1)
    const order = await rowIds(page)
    const brief = (await briefs(page).last().getAttribute('data-msg')) ?? ''
    expect(order.indexOf(brief), 'C10: the brief comes first, then the offer').toBeLessThan(
      order.indexOf(id)
    )
    clean('quiet hours', w, refused)
  })
})
