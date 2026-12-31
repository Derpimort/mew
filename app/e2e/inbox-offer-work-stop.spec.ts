/* Task 251: a work stop taught in plain words is kept by the inbox's "place it" offer, as a typed
   ask keeps it. Its browser proof, on the built app, keyless.

   The claims, named in each assertion's message, labelled APP:
   CLAIM 1  after "I stop work at 16:45" is said in chat, the Inbox page's offer for a work
            capture no longer runs past 16:45. Today has no room that ends by then, so it goes to
            the nearest day with room: Wednesday at 12:30, the offer the documented form gives;
   CLAIM 2  and its line says why: "the nearest day with room; the free time today runs past your
            16:45 stop".

   GUARD (SPEC, its own test): the same stop in its documented form already gives that offer and
   that line. That form is the anchor the model's remember tool writes and order-inbox-83.test.ts
   seeds ({ kind: 'anchor', match: 'work stop', spec: { t: 'anchor', atMin, toleranceMin: 0 } }).
   Keyless chat does not write it, so the guard puts one preference record into IndexedDB after
   the first start and reads it by a reload, as keys-doors.spec.ts puts its rule. With the guard
   green, a red at a claim is the plain-talk path alone.

   The profile (premises, each asserted and labelled SPEC): a first start on Tuesday 2027-01-12
   at 16:20, the tour skipped; then the energy fit off (so the offer with no rule is the floor's
   soonest clear slot) and quiet hours over the clock (so no tick posts an offer in chat while
   the rule is said). The seed's Tuesday holds a walk 16:00–17:00 and rest 18:00–19:00, so the
   floor's soonest clear 30 min today is after the walk, past 16:45; its Wednesday holds
   12:00–13:00 free between two held work blocks. The capture is "expense report", made on the
   Inbox page: a work item (fitOffers' tag when none is given) that no rule names.

   The clock: a shifted Date by init script on the context, running from Tuesday 16:20
   (morning-after.spec.ts); it is read back after each start. Every host but this machine is
   refused; 0 page errors, 0 console errors and 0 non-local requests asserted. The offers are
   read from the Inbox page's rows (InboxView.tsx), the tiles from the Week's [data-daykey]
   columns (weekKeys.ts blockAriaLabel), and the rules counted from the store's own memory
   (__mewMemoryKinds). Written while local runs were paused: CI's e2e job is its first run. */

import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { showSample } from './helpers'

const OFFSET_KEY = '__e2eClockOffset'
const TUE_1620 = new Date(2027, 0, 12, 16, 20).getTime()
const TODAY = '2027-01-12' // a Tuesday
const WED = '2027-01-13'
const STOP = 16 * 60 + 45

const ITEM = 'expense report'
/* plainRules.ts parseWorkStop: the record "remember that work stop is always at 16:45" writes,
   and execRemember's receipt for it */
const SAID = 'I stop work at 16:45'
const TAUGHT = /Remembered — work stop starts 16:45/i
/* inbox.ts reasonFor: the floor's line with no rule */
const FLOOR_WHY = 'the soonest clear 30 min'
/* the documented form's offer (inbox.ts fitOffers through placement.ts placementTiers: no fit
   today ends by the stop; Wednesday's top slot is 12:30, scored over 12:00 by its rest) */
const NEAREST = {
  day: 'Wednesday',
  start: '12:30',
  why: 'the nearest day with room; the free time today runs past your 16:45 stop',
}
/* the work stop in its documented form (order-inbox-83.test.ts WORK_STOP, at 16:45) */
const STOP_ANCHOR = {
  kind: 'anchor',
  match: 'work stop',
  value: 'starts 16:45',
  stated: 'work stop starts 16:45',
  source: 'stated',
  spec: { t: 'anchor', atMin: STOP, toleranceMin: 0 },
}

/** the in-page hooks this spec uses; typed here, so global.d.ts stays as is */
interface Hooks {
  __mewHydrated?: () => boolean
  __mewConfigure?: (patch: Record<string, unknown>) => void
  __mewMemoryKinds?: () => { kind: string; dayKey: string }[]
}

/** One Date for every page of the profile: `startAt` from the first load on, real time after.
    A page with no storage keeps its own. */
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
  await shiftedClock(context, TUE_1620)
  return refused
}

/** page errors and console errors, from the first load (a reload keeps the listeners) */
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

/* ── the starts ─────────────────────────────────────────────────────────── */

/** Tuesday 16:20, the first start: the tour skipped, the store hydrated, the clock read back */
async function firstStart(page: Page) {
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
  await clockAt(page, TUE_1620, 60_000, 'the first start')
}

/** the energy fit off and quiet hours over the clock (premises of both tests) */
async function quietFloor(page: Page) {
  const patch = { energyFit: 'off', quietHours: { startMin: 9 * 60, endMin: 23 * 60 } }
  await page.evaluate((p) => (window as unknown as Hooks).__mewConfigure?.(p), patch)
}

/** how many standing rules the store holds (preference events in its memory) */
const ruleCount = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as Hooks).__mewMemoryKinds?.().filter((e) => e.kind === 'preference')
        .length ?? -1
  )

/* ── IndexedDB, read and written raw (the guard's rule) ─────────────────── */

/** (a read) the first start's writes are on disk: the tour's answer and the seeded walk. A
    missing database is never made here (curtain-features.spec.ts tourSaved). */
const firstStartStored = (page: Page) =>
  page.evaluate(
    ({ today }) =>
      new Promise<{ tour: boolean; walk: boolean }>((done) => {
        const open = indexedDB.open('mew')
        open.onupgradeneeded = () => open.transaction?.abort()
        open.onerror = () => done({ tour: false, walk: false })
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction(['kv', 'blocks'], 'readonly')
          const kv = tx.objectStore('kv').get('settings')
          const blocks = tx.objectStore('blocks').getAll()
          tx.oncomplete = () => {
            db.close()
            const settings = kv.result as { value?: { hasSeenOnboarding?: boolean } } | undefined
            const rows = (blocks.result ?? []) as {
              title?: string
              dayKey?: string
              startMin?: number
              endMin?: number
            }[]
            done({
              tour: !!settings?.value?.hasSeenOnboarding,
              walk: rows.some(
                (b) =>
                  b.title === 'Walk' &&
                  b.dayKey === today &&
                  b.startMin === 16 * 60 &&
                  b.endMin === 17 * 60
              ),
            })
          }
          tx.onerror = () => {
            db.close()
            done({ tour: false, walk: false })
          }
        }
      }),
    { today: TODAY }
  )

/** the work stop in its documented form, stated before: one preference record put into
    IndexedDB at the page's clock (keys-doors.spec.ts seedRule) */
async function seedStopAnchor(page: Page) {
  await page.evaluate(
    ({ pref, dayKey }) =>
      new Promise<void>((done, fail) => {
        const open = indexedDB.open('mew')
        open.onupgradeneeded = () => open.transaction?.abort()
        open.onerror = () => fail(open.error)
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction('memory', 'readwrite')
          tx.objectStore('memory').put({
            id: 'e2e-work-stop-251',
            ts: Date.now() - 60_000,
            kind: 'preference',
            dayKey,
            pref,
          })
          tx.oncomplete = () => {
            db.close()
            done()
          }
          tx.onerror = () => fail(tx.error)
        }
      }),
    { pref: STOP_ANCHOR, dayKey: TODAY }
  )
}

/* ── the Week, read from the DOM ─────────────────────────────────────────── */

const column = (page: Page, day: string) =>
  page.locator(`.wk-grid > .nxb-col[data-daykey="${day}"]`)
/** the tile in `day`'s column whose name starts with `label` (any case) */
const tile = (page: Page, day: string, label: string) =>
  column(page, day).locator(`.nxb-blk[aria-label^="${label}" i]`)
/** every tile in the week named `name`, at any time */
const anywhere = (page: Page, name: string) =>
  page.locator(`.wk-grid > .nxb-col .nxb-blk[aria-label^="${name}, " i]`)

async function weekShown(page: Page) {
  await page.locator('.seg2 button', { hasText: 'Week' }).click()
  await expect(page.locator('.wk-grid > .nxb-col')).toHaveCount(7)
}

/** (SPEC premises) the seed's days the offers are worked from, and no capture placed yet */
async function seedDays(page: Page) {
  await weekShown(page)
  for (const [day, label] of [
    [TODAY, 'Walk, 16:00 to 17:00'],
    [TODAY, 'Rest — earned, 18:00 to 19:00'],
    [WED, 'Spec review — deep work, 8:00 to 12:00'],
    [WED, 'Q3 deck v2 — deep work, 13:00 to 17:00'],
  ])
    await expect(tile(page, day, label), `(SPEC premise) ${day}: ${label}`).toHaveCount(1)
  await expect(anywhere(page, ITEM), `(SPEC premise) no ${ITEM} on the week`).toHaveCount(0)
}

/* ── the chat ───────────────────────────────────────────────────────────── */

const rows = (page: Page) => page.locator('.session-scroll [data-msg]')

async function say(page: Page, line: string) {
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(line)
  await box.press('Enter')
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
  length: string
  why: string
}
const minOf = (t: string) => Number(t.split(':')[0]) * 60 + Number(t.split(':')[1])

/** the offer the Inbox page shows for `title` ("today · 17:00 · 30m", and its why), or null */
async function offerOn(page: Page, title: string): Promise<Offer | null> {
  const row = inboxRow(page, title)
  const when = row.locator('.inbox-offer-when:not(.inbox-offer-none)')
  if ((await when.count()) !== 1) return null
  const text = ((await when.textContent()) ?? '').replace(/\s+/g, ' ').trim()
  const m = text.match(/^(.+?) · (\d{1,2}:\d\d) · (.+)$/)
  if (!m) return null
  const why = ((await row.locator('.inbox-offer-why').textContent()) ?? '').trim()
  return { day: m[1], startMin: minOf(m[2]), start: m[2], length: m[3], why }
}

/** the capture's offer, once the page shows one (`label` names the step for its message) */
async function offered(page: Page, label: string): Promise<Offer> {
  await expect
    .poll(() => offerOn(page, ITEM), { message: `${label}: ${ITEM} is offered a slot` })
    .not.toBeNull()
  return (await offerOn(page, ITEM))!
}

/* ── the cases ──────────────────────────────────────────────────────────── */

test.describe('task 251: the inbox offer keeps a work stop taught in plain words', () => {
  test('GUARD: the work stop in its documented form moves a work capture to the nearest day with room, and says why', async ({
    page,
    context,
  }) => {
    test.setTimeout(90_000)
    const refused = await profile(context)
    const w = watch(page)
    await firstStart(page)

    /* the rule, stated before: put on disk once the first start's own writes are there, then
       read by a reload */
    await expect
      .poll(() => firstStartStored(page), {
        message: "(SPEC premise) the tour's answer and the seeded week are on disk",
        timeout: 10_000,
      })
      .toEqual({ tour: true, walk: true })
    await seedStopAnchor(page)
    await page.reload()
    await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
    await page.waitForFunction(() => (window as unknown as Hooks).__mewHydrated?.() === true)
    await expect(page.locator('.ob-scrim'), '(SPEC premise) the tour stays answered').toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Current time slot' })).toBeVisible({
      timeout: 15_000,
    })
    await clockAt(page, TUE_1620, 120_000, 'the restart')
    expect(await ruleCount(page), '(SPEC premise) the store holds the one rule put on disk').toBe(1)
    await quietFloor(page)
    await seedDays(page)

    await openInbox(page)
    await captureOnInbox(page, ITEM)
    const offer = await offered(page, 'GUARD (SPEC)')
    note('the documented form', JSON.stringify(offer))
    expect(
      offer.startMin + 30,
      'GUARD (SPEC): the offer ends by the 16:45 stop'
    ).toBeLessThanOrEqual(STOP)
    expect(
      `${offer.day} ${offer.start} · ${offer.length}`,
      'GUARD (SPEC): the nearest day with room, Wednesday at 12:30'
    ).toBe(`${NEAREST.day} ${NEAREST.start} · 30m`)
    expect(offer.why, 'GUARD (SPEC): its line says why').toBe(NEAREST.why)
    clean('the documented form', w, refused)
  })

  test('the same stop said in plain words ("I stop work at 16:45") moves the offer the same way', async ({
    page,
    context,
  }) => {
    test.setTimeout(90_000)
    const refused = await profile(context)
    const w = watch(page)
    await firstStart(page)
    await quietFloor(page)
    await seedDays(page)
    expect(await ruleCount(page), '(SPEC premise) no rule yet').toBe(0)

    /* with no rule: the floor's offer runs past 16:45 today */
    await openInbox(page)
    await captureOnInbox(page, ITEM)
    const plain = await offered(page, '(SPEC premise) with no rule')
    note('with no rule', JSON.stringify(plain))
    expect(plain.day, '(SPEC premise) with no rule, the offer is today').toBe('today')
    expect(plain.why, '(SPEC premise) with no rule, the floor offers the soonest clear slot').toBe(
      FLOOR_WHY
    )
    expect(
      plain.startMin + 30,
      '(SPEC premise) with no rule, the offer runs past 16:45 (where the stop will forbid it)'
    ).toBeGreaterThan(STOP)

    /* the stop, in plain words */
    await backToWeek(page)
    await say(page, SAID)
    await expect(
      rows(page).filter({ hasText: TAUGHT }),
      `(SPEC premise) "${SAID}" is remembered as the work stop`
    ).toHaveCount(1, { timeout: 15_000 })
    expect(await ruleCount(page), '(SPEC premise) the store holds the one rule said').toBe(1)

    /* with the stop: the offer keeps it (each claim soft, so every one reads) */
    await openInbox(page)
    const ruled = await offered(page, 'CLAIM 1 (APP)')
    note('with the stop said', JSON.stringify(ruled))
    expect
      .soft(
        ruled.day !== 'today' || ruled.startMin + 30 <= STOP,
        `CLAIM 1 (APP): no offer runs past 16:45 today (offered: ${ruled.day} ${ruled.start})`
      )
      .toBe(true)
    expect
      .soft(
        `${ruled.day} ${ruled.start} · ${ruled.length}`,
        'CLAIM 1 (APP): it goes to the nearest day with room, as the documented form offers'
      )
      .toBe(`${NEAREST.day} ${NEAREST.start} · 30m`)
    expect.soft(ruled.why, 'CLAIM 2 (APP): its line says why').toBe(NEAREST.why)
    clean('the stop said in plain words', w, refused)
  })
})
