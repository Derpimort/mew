/* Task 83 (PR #390): "place it" keeps the planner rules, and "X before Y" is placed. Its browser
   walk, on the built app, keyless. The store's rows are order-inbox-83.test.ts's; this reads the
   screen.

   The claims, named in each assertion's message, labelled APP:
   A1  the inbox's offer for a capture keeps an order the owner taught in chat ("paperwork comes
       after walk"): it moves to today's first fitting slot after the walk (17:00), and its line
       says why ("after walk, as you prefer");
   A2  and not where the rule forbids: no offer before the walk ends, where the same capture, with
       no rule, was offered;
   A3  the Inbox page's "place at 17:00" puts it there on the week, after the walk, which keeps
       its time;
   B1  with the rule taught first, MEW's own inbox offer in chat says the same ("Free 30 min at
       17:00 today — after walk, as you prefer. Drop “paperwork” in?"), and it is the only one;
   B2  its "place it" puts paperwork at 17:00–17:30 today, after the walk;
   C1  "yoga comes before walk" taught in chat, then "plan yoga on friday": yoga lands on Friday
       ahead of the walk, in the last slot that ends as the walk starts (15:00–16:00), and the
       walk keeps 16:00–17:30;
   C2  the receipt says why: "— before walk, as you prefer".

   The profile (premises, each asserted and labelled SPEC): a first start on Tuesday 2027-01-12 at
   10:00, the tour skipped. The seed's Tuesday holds a walk 16:00–17:00 with free time after it
   (17:00–18:00, before the 18:00 rest); its Friday holds a walk 16:00–17:30 with 12:00–16:00
   free; neither day holds paperwork or yoga. Rules are taught in plain talk ("remember that X
   comes after Y" makes an order rule, parse.ts parsePref), and captures are made on the Inbox
   page. Test A turns the energy fit off (Settings' own switch) so the floor's offer with no rule
   is the soonest clear slot; a ruled offer reads no energy either way (inbox.ts fitOffers).

   The clock: a shifted Date by init script on the context, running from Tuesday 10:00
   (morning-after.spec.ts); it is read back before any step. Every host but this machine is
   refused; 0 page errors, 0 console errors and 0 non-local requests asserted. Every step reads
   the DOM: the Week's [data-daykey] columns and their tiles' names (weekKeys.ts blockAriaLabel,
   "Walk, 16:00 to 17:00, held"), the Inbox page's rows, and the chat's rows. Written while local
   runs were paused: CI's e2e job is its first run. */

import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { showSample } from './helpers'

const OFFSET_KEY = '__e2eClockOffset'
const TUE_1000 = new Date(2027, 0, 12, 10, 0).getTime()
const TODAY = '2027-01-12' // a Tuesday
const FRI = '2027-01-15'

/* the seed's walks (seed.ts planFor: day 0 and day 3) */
const WALK_TODAY = 'Walk, 16:00 to 17:00'
const WALK_FRI = 'Walk, 16:00 to 17:30'
const WALK_TODAY_END = 17 * 60
const WALK_FRI_START = 16 * 60

/* the words (parse.ts parsePref, executors.ts execRemember, plannerTerms.ts orderKeptText,
   inbox.ts offerBody) */
const PAPERWORK_AFTER = 'remember that paperwork comes after walk'
const YOGA_BEFORE = 'remember that yoga comes before walk'
const KEPT_AFTER = 'after walk, as you prefer'
const KEPT_BEFORE = '— before walk, as you prefer'
const FLOOR_WHY = 'the soonest clear 30 min'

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

/** (SPEC premise) the page's clock reads `to`, give or take `slackMs` */
async function clockAt(page: Page, to: number, slackMs: number, when: string) {
  const lag = (await page.evaluate(() => Date.now())) - to
  expect(
    lag >= 0 && lag < slackMs,
    `(SPEC premise) ${when}: the page clock is there (lag ${lag} ms)`
  ).toBe(true)
}

/** every host but this machine is refused (what was asked for is kept); the shifted clock */
async function profile(context: BrowserContext) {
  const refused: string[] = []
  await context.route('**/*', (route) => {
    const { hostname } = new URL(route.request().url())
    if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]')
      return route.continue()
    refused.push(route.request().url())
    return route.abort('blockedbyclient')
  })
  await shiftedClock(context, TUE_1000)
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

/* ── the start ──────────────────────────────────────────────────────────── */

/** Tuesday 10:00, the first start: the tour skipped, the store hydrated, the clock read back,
    the Week shown. `configure`: settings set before anything else (a premise of its test). */
async function firstStart(page: Page, configure?: Record<string, unknown>) {
  await page.goto('/')
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.ob-scrim')).toBeVisible({ timeout: 15_000 })
  await page.getByRole('button', { name: 'Skip all' }).click()
  await expect(page.locator('.ob-scrim')).toHaveCount(0)
  await showSample(page) // task 87: "Skip all" leaves an empty week; this spec works in the sample
  await expect(page.getByRole('region', { name: 'Current time slot' })).toBeVisible({
    timeout: 15_000,
  })
  await page.waitForFunction(() => (window as unknown as Hooks).__mewHydrated?.() === true)
  await clockAt(page, TUE_1000, 60_000, 'the first start')
  if (configure)
    await page.evaluate((patch) => (window as unknown as Hooks).__mewConfigure?.(patch), configure)
  await weekShown(page)
}

/* ── the Week, read from the DOM ─────────────────────────────────────────── */

const column = (page: Page, day: string) =>
  page.locator(`.wk-grid > .nxb-col[data-daykey="${day}"]`)
/** the tile in `day`'s column whose name starts with `label` (any case: the typed title's) */
const tile = (page: Page, day: string, label: string) =>
  column(page, day).locator(`.nxb-blk[aria-label^="${label}" i]`)
/** every tile in the week named `name`, at any time */
const anywhere = (page: Page, name: string) =>
  page.locator(`.wk-grid > .nxb-col .nxb-blk[aria-label^="${name}, " i]`)
/** every tile's name in `day`'s column */
const labels = (page: Page, day: string) =>
  column(page, day)
    .locator('.nxb-blk')
    .evaluateAll((els) => els.map((el) => el.getAttribute('aria-label') ?? ''))

async function weekShown(page: Page) {
  await page.locator('.seg2 button', { hasText: 'Week' }).click()
  await expect(page.locator('.wk-grid > .nxb-col')).toHaveCount(7)
}

/* ── the chat ───────────────────────────────────────────────────────────── */

const rows = (page: Page) => page.locator('.session-scroll [data-msg]')
/** MEW's inbox offers in chat (nudge cards; cardCase lowercases their bodies) */
const inboxNudges = (page: Page) => page.locator('.tui-nudge', { hasText: 'nudge/inbox-offer' })

async function say(page: Page, line: string) {
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(line)
  await box.press('Enter')
}

/** a rule taught in plain talk, and MEW's "Remembered — …" for it (a premise) */
async function teach(page: Page, line: string, said: RegExp) {
  await say(page, line)
  await expect(
    rows(page).filter({ hasText: said }),
    `(SPEC premise) "${line}" is remembered as a rule`
  ).toHaveCount(1, { timeout: 15_000 })
}

/* ── the Inbox page ─────────────────────────────────────────────────────── */

async function openInbox(page: Page) {
  await page.locator('button.navlink', { hasText: /^inbox/ }).click()
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible({
    timeout: 15_000,
  })
}

async function backToWeek(page: Page) {
  await page.getByRole('button', { name: 'back to the week', exact: true }).click()
  await expect(page.getByLabel('compose message to MEW')).toBeVisible({ timeout: 15_000 })
  await weekShown(page)
}

const inboxRow = (page: Page, title: string) =>
  page
    .locator('li.inbox-item')
    .filter({ has: page.locator('.inbox-item-title', { hasText: new RegExp(`^${title}$`) }) })

/** a capture made on the Inbox page, waiting there (a premise) */
async function captureOnInbox(page: Page, title: string) {
  await page.getByLabel('Capture an intent').fill(title)
  await page.getByRole('button', { name: 'add', exact: true }).click()
  await expect(inboxRow(page, title), `(SPEC premise) ${title} waits in the inbox`).toHaveCount(1)
}

interface Offer {
  day: string
  startMin: number
  start: string
  why: string
}
const minOf = (t: string) => Number(t.split(':')[0]) * 60 + Number(t.split(':')[1])

/** the offer the Inbox page shows for `title` ("today · 12:00 · 30m", and its why), or null */
async function offerOn(page: Page, title: string): Promise<Offer | null> {
  const row = inboxRow(page, title)
  const when = row.locator('.inbox-offer-when:not(.inbox-offer-none)')
  if ((await when.count()) !== 1) return null
  const text = ((await when.textContent()) ?? '').replace(/\s+/g, ' ').trim()
  const m = text.match(/^(.+?) · (\d{1,2}:\d\d) · (.+)$/)
  if (!m) return null
  const why = ((await row.locator('.inbox-offer-why').textContent()) ?? '').trim()
  return { day: m[1], startMin: minOf(m[2]), start: m[2], why }
}

/* ── the cases ──────────────────────────────────────────────────────────── */

test.describe('task 83: "place it" keeps the planner rules, and "X before Y" is placed', () => {
  test('the Inbox page: a taught order moves the offer after Y, never before it, and "place at" lands it there', async ({
    page,
    context,
  }) => {
    test.setTimeout(90_000)
    const refused = await profile(context)
    const w = watch(page)
    /* the floor's offer, with no rule, is then the soonest clear slot (no energy read) */
    await firstStart(page, { energyFit: 'off' })
    await expect(tile(page, TODAY, WALK_TODAY), '(SPEC premise) the walk is today').toHaveCount(1)
    await expect(anywhere(page, 'paperwork'), '(SPEC premise) no paperwork yet').toHaveCount(0)

    /* with no rule: the floor's offer */
    await openInbox(page)
    await captureOnInbox(page, 'paperwork')
    await expect
      .poll(() => offerOn(page, 'paperwork'), {
        message: '(SPEC premise) with no rule, paperwork is offered',
        timeout: 15_000,
      })
      .not.toBeNull()
    const plain = (await offerOn(page, 'paperwork'))!
    note('with no rule', JSON.stringify(plain))
    expect(plain.day, '(SPEC premise) with no rule, the offer is today').toBe('today')
    expect(plain.why, '(SPEC premise) with no rule, the floor offers the soonest clear slot').toBe(
      FLOOR_WHY
    )
    expect(
      plain.startMin + 30,
      '(SPEC premise) with no rule, the offer ends before the walk starts (where the rule will forbid it)'
    ).toBeLessThanOrEqual(16 * 60)

    /* the rule, in plain talk */
    await backToWeek(page)
    await teach(page, PAPERWORK_AFTER, /Remembered — paperwork after walk/i)

    /* with the rule: the offer keeps the order */
    await openInbox(page)
    await expect
      .poll(async () => (await offerOn(page, 'paperwork'))?.why ?? '', {
        message: 'A1 (APP): the offer says why — after walk, as you prefer',
        timeout: 15_000,
      })
      .toBe(KEPT_AFTER)
    const ruled = (await offerOn(page, 'paperwork'))!
    note('with the rule', JSON.stringify(ruled))
    expect(ruled.day, 'A1 (APP): the offer is still today').toBe('today')
    expect(
      ruled.startMin,
      'A2 (APP): no offer before the walk ends (the rule forbids it)'
    ).toBeGreaterThanOrEqual(WALK_TODAY_END)
    expect(ruled.start, "A1 (APP): today's first fitting slot after the walk").toBe('17:00')

    /* "place at 17:00" */
    await inboxRow(page, 'paperwork')
      .getByRole('button', { name: `place at ${ruled.start}`, exact: true })
      .click()
    await expect(inboxRow(page, 'paperwork'), 'A3 (APP): it leaves the inbox').toHaveCount(0)
    await backToWeek(page)
    await expect(
      tile(page, TODAY, 'paperwork, 17:00 to 17:30'),
      'A3 (APP): paperwork sits today at 17:00–17:30, after the walk'
    ).toHaveCount(1, { timeout: 15_000 })
    await expect(anywhere(page, 'paperwork'), 'A2 (APP): and nowhere else').toHaveCount(1)
    await expect(tile(page, TODAY, WALK_TODAY), 'A3 (APP): the walk keeps its time').toHaveCount(1)
    note('today after the place', (await labels(page, TODAY)).join(' | '))
    clean('the Inbox page', w, refused)
  })

  test('MEW\'s own inbox offer in chat keeps the order, and its "place it" lands it there', async ({
    page,
    context,
  }) => {
    test.setTimeout(90_000)
    const refused = await profile(context)
    const w = watch(page)
    await firstStart(page)
    await expect(tile(page, TODAY, WALK_TODAY), '(SPEC premise) the walk is today').toHaveCount(1)
    await teach(page, PAPERWORK_AFTER, /Remembered — paperwork after walk/i)
    await expect(inboxNudges(page), '(SPEC premise) no inbox offer in chat yet').toHaveCount(0)

    await openInbox(page)
    await captureOnInbox(page, 'paperwork')
    await backToWeek(page)

    /* the inbox pass rides each tick after the first (store.ts runInboxOfferPass) */
    const offer = inboxNudges(page)
    await expect(offer, 'B1 (APP): MEW offers a slot for paperwork in chat').toHaveCount(1, {
      timeout: 30_000,
    })
    const body = ((await offer.textContent()) ?? '').replace(/\s+/g, ' ')
    note('the offer', body)
    const m = body.match(
      /free 30 min at (\d{1,2}:\d\d) today — after walk, as you prefer\. drop “paperwork” in\?/i
    )
    expect(
      m,
      'B1 (APP): "Free 30 min at … today — after walk, as you prefer. Drop “paperwork” in?"'
    ).not.toBeNull()
    expect(minOf(m![1]), 'B1 (APP): not before the walk ends').toBeGreaterThanOrEqual(
      WALK_TODAY_END
    )
    expect(m![1], "B1 (APP): today's first fitting slot after the walk").toBe('17:00')

    await offer.getByRole('button', { name: 'place it', exact: true }).click()
    await expect(
      tile(page, TODAY, 'paperwork, 17:00 to 17:30'),
      'B2 (APP): paperwork sits today at 17:00–17:30, after the walk'
    ).toHaveCount(1, { timeout: 15_000 })
    await expect(anywhere(page, 'paperwork'), 'B2 (APP): and nowhere else').toHaveCount(1)
    await expect(tile(page, TODAY, WALK_TODAY), 'B2 (APP): the walk keeps its time').toHaveCount(1)
    await expect(inboxNudges(page), 'B1 (APP): one offer, no second').toHaveCount(1)
    clean('the chat offer', w, refused)
  })

  test('"X before Y": "plan yoga on friday" lands yoga ahead of the walk, ending as it starts, and says why', async ({
    page,
    context,
  }) => {
    test.setTimeout(90_000)
    const refused = await profile(context)
    const w = watch(page)
    await firstStart(page)
    await expect(tile(page, FRI, WALK_FRI), "(SPEC premise) Friday's walk").toHaveCount(1)
    await expect(anywhere(page, 'yoga'), '(SPEC premise) no yoga yet').toHaveCount(0)
    note('Friday before', (await labels(page, FRI)).join(' | '))

    await teach(page, YOGA_BEFORE, /Remembered — yoga before walk/i)
    await say(page, 'plan yoga on friday')

    const receipt = rows(page).filter({ hasText: /is held for yoga/i })
    await expect(receipt, 'C1 (APP): MEW places yoga and says where').toHaveCount(1, {
      timeout: 15_000,
    })
    const said = ((await receipt.textContent()) ?? '').replace(/\s+/g, ' ')
    note('the receipt', said)
    expect(said, 'C2 (APP): the receipt says why').toContain(KEPT_BEFORE)
    const span = said.match(/(\d{1,2}:\d\d)–(\d{1,2}:\d\d) is held for yoga/i)
    expect(span, 'C2 (APP): the receipt names the span').not.toBeNull()
    expect(minOf(span![2]), 'C1 (APP): yoga ends by the time the walk starts').toBeLessThanOrEqual(
      WALK_FRI_START
    )
    expect(
      `${span![1]}–${span![2]}`,
      'C1 (APP): the last fitting slot, ending as the walk starts'
    ).toBe('15:00–16:00')

    await expect(
      tile(page, FRI, 'yoga, 15:00 to 16:00'),
      'C1 (APP): yoga sits on Friday at 15:00–16:00, ahead of the walk'
    ).toHaveCount(1, { timeout: 15_000 })
    await expect(anywhere(page, 'yoga'), 'C1 (APP): one yoga, on Friday').toHaveCount(1)
    await expect(tile(page, FRI, WALK_FRI), 'C1 (APP): the walk keeps 16:00–17:30').toHaveCount(1)
    note('Friday after', (await labels(page, FRI)).join(' | '))
    clean('"X before Y"', w, refused)
  })
})
