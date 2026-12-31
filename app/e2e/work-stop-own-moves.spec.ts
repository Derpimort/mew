/* Task 252: a work stop taught in plain words ("I stop work at 16:45") is kept by MEW's own moves,
   as its documented form already is. Its browser proof, on the built app, keyless.

   The claims, named in each assertion's message, labelled APP:
   CLAIM 1  a work block dropped past 16:45 asks about the stop: "Work stops at 16:45: keep it at
            13:15 on Thursday?", with its "just today" chip (mover.ts ruleBentBy, bentAsk);
   CLAIM 2  "move team standup to thursday" lands it inside the owner's hours: it ends by 16:45,
            at 12:30, where the documented form lands it (scheduler.ts scoreSlots: past the stop
            a slot ranks low);
   CLAIM 3  "plan my week" offers no block named "Work stop" (nudges/weekly.ts ritualTasks takes
            each time-default as a habit).

   GUARD (SPEC, its own test): the same stop in its documented form, the anchor the model's
   remember tool writes ({ kind: 'anchor', match: 'work stop', spec: { t: 'anchor', atMin,
   toleranceMin: 0 } }), already gives all three. Keyless chat does not write it, so the guard
   puts one preference record into IndexedDB after the first start and reads it by a reload, as
   the task 251 spec (inbox-offer-work-stop.spec.ts) does. With the guard green, a red at a claim
   is the plain-talk path alone.

   CONTROL (SPEC, its own test): with no rule at all, the same move lands at 17:30, past 16:45,
   and the same drop asks nothing. So a green claim is the stop's work, not the week's shape.

   The profile (premises, each asserted and labelled SPEC): a first start on Wednesday
   2027-01-13 at 09:40, the tour skipped; then the energy fit off and quiet hours over the clock
   (so no tick posts into the chat while a line is read). The seed's Thursday is its heavy day:
   Spec review 8:00-12:00, Q3 deck v2 13:00-17:00 (both held work) and Stretch 17:30-18:00. Each
   test first hops Stretch to today by keyboard, which leaves Thursday's free time at 12:00-13:00
   and from 17:00 on. For a 30-min work block the scorer ranks there (tod 0.4 x 0.4, rest x
   0.35, pref 0.5 x 0.25): 12:00 0.46 (after a 4 h run), 12:30 0.565 (Q3 deck v2 starts as it
   ends), 17:00 0.46, 17:30 0.635 (room on both sides). With no stop the late damping starts at
   18:30, so 17:30 wins; with the stop at 16:45 every slot from 17:00 is damped to under 0.237,
   so 12:30 wins. Team standup is today's 11:30-12:00, open at 09:40.

   Moves are made by keyboard on the Week (Shift+arrows), which commit through the store's
   dragMove, the door a pointer drop uses (weekKeys.ts applyWeekKey, week-keyboard.spec.ts).

   The clock: a shifted Date by init script on the context, running from Wednesday 09:40 and
   kept across the guard's reload; it is read back after each start. Every host but this machine
   is refused; 0 page errors, 0 console errors and 0 non-local requests asserted. Tiles are read
   from the Week's [data-daykey] columns (weekKeys.ts blockAriaLabel), chat lines from the
   session log's rows, the ritual's offer from the chat rows stored in IndexedDB (a card shows no
   place titles), and the rules counted from the store's own memory (__mewMemoryKinds). Written
   while local runs were paused: CI's e2e job is its first run. */

import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { showSample } from './helpers'

const OFFSET_KEY = '__e2eClockOffset'
const WED_0940 = new Date(2027, 0, 13, 9, 40).getTime()
const TODAY = '2027-01-13' // a Wednesday
const THU = '2027-01-14'
const STOP = 16 * 60 + 45

/* plainRules.ts parseWorkStop: the time-default "work stop starts 16:45", and execRemember's
   receipt for it */
const SAID = 'I stop work at 16:45'
const TAUGHT = /Remembered — work stop starts 16:45/i
const MOVE = 'move team standup to thursday'
const PLAN = 'plan my week'
/* the documented form's landing for the move, and its ask for the drop (both read by the
   guard on the release tip) */
const DOCUMENTED = { start: '12:30', end: '13:00' }
const ASK = 'Work stops at 16:45: keep it at 13:15 on Thursday?'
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
  await shiftedClock(context, WED_0940)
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

/** Wednesday 09:40, the first start: the tour skipped, the store hydrated, the clock read back */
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
  await clockAt(page, WED_0940, 60_000, 'the first start')
}

/** the energy fit off and quiet hours over the clock (premises of every test) */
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

/* ── IndexedDB, read and written raw ────────────────────────────────────── */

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
            id: 'e2e-work-stop-252',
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

interface Said {
  body: string
  titles: string[]
}

/** (a read) the chat rows stored after the owner's newest line `text`: each body, and the
    titles of the places any scenario on it offers. A missing database is never made here. */
const storedAfter = (page: Page, text: string) =>
  page.evaluate(
    (said) =>
      new Promise<Said[]>((done) => {
        const open = indexedDB.open('mew')
        open.onupgradeneeded = () => open.transaction?.abort()
        open.onerror = () => done([])
        open.onsuccess = () => {
          const db = open.result
          const get = db.transaction('chat', 'readonly').objectStore('chat').getAll()
          get.onsuccess = () => {
            db.close()
            const all = (get.result ?? []) as {
              id: string
              role: string
              body?: string
              ts: number
              scenarios?: { places?: { title?: string }[] }[]
            }[]
            all.sort((a, b) => a.ts - b.ts)
            const own = all.filter((m) => m.role === 'user' && m.body === said).at(-1)
            done(
              own
                ? all
                    .filter((m) => m.id !== own.id && m.ts >= own.ts)
                    .map((m) => ({
                      body: m.body ?? '',
                      titles: (m.scenarios ?? []).flatMap((sc) =>
                        (sc.places ?? []).map((p) => p.title ?? '')
                      ),
                    }))
                : []
            )
          }
          get.onerror = () => {
            db.close()
            done([])
          }
        }
      }),
    text
  )

/* ── the Week, read from the DOM ─────────────────────────────────────────── */

const column = (page: Page, day: string) =>
  page.locator(`.wk-grid > .nxb-col[data-daykey="${day}"]`)
/** the tile in `day`'s column whose name starts with `label` (any case) */
const tile = (page: Page, day: string, label: string) =>
  column(page, day).locator(`.nxb-blk[aria-label^="${label}" i]`)

async function weekShown(page: Page) {
  await page.locator('.seg2 button', { hasText: 'Week' }).click()
  await expect(page.locator('.wk-grid > .nxb-col')).toHaveCount(7)
}

const minOf = (t: string) => Number(t.split(':')[0]) * 60 + Number(t.split(':')[1])

/** where the one tile named `name` sits in `day`'s column ("Team standup, 12:30 to 13:00"),
    or null when the column holds none or more than one */
async function spanOf(page: Page, day: string, name: string) {
  const t = tile(page, day, `${name}, `)
  if ((await t.count()) !== 1) return null
  const label = (await t.getAttribute('aria-label')) ?? ''
  const m = label.match(/, (\d{1,2}:\d\d) to (\d{1,2}:\d\d)/)
  return m ? { label, start: m[1], end: m[2], endMin: minOf(m[2]) } : null
}

/** (SPEC premises) the seed's Thursday and today's standup, as the scores above read them */
async function seedDays(page: Page) {
  await weekShown(page)
  for (const [day, label] of [
    [TODAY, 'Team standup, 11:30 to 12:00'],
    [THU, 'Spec review — deep work, 8:00 to 12:00'],
    [THU, 'Q3 deck v2 — deep work, 13:00 to 17:00'],
    [THU, 'Stretch, 17:30 to 18:00'],
  ])
    await expect(tile(page, day, label), `(SPEC premise) ${day}: ${label}`).toHaveCount(1)
  await expect(
    column(page, THU).locator('.nxb-blk'),
    '(SPEC premise) Thursday holds those three and nothing else'
  ).toHaveCount(3)
}

/* ── the chat ───────────────────────────────────────────────────────────── */

const rows = (page: Page) => page.locator('.session-scroll [data-msg]')
/** every row on screen: its id and its visible text */
const rowTexts = (page: Page) =>
  rows(page).evaluateAll((els) =>
    els.map((el) => ({
      id: el.getAttribute('data-msg') ?? '',
      text: (el as HTMLElement).innerText.replace(/\s+/g, ' ').trim(),
    }))
  )

async function say(page: Page, line: string) {
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(line)
  await box.press('Enter')
}

/** the newest row posted since `before` whose text matches `re`, once it is there: its row and
    its visible text */
async function rowSince(page: Page, before: string[], re: RegExp, what: string) {
  let found = { id: '', text: '' }
  await expect
    .poll(
      async () => {
        const hit = (await rowTexts(page))
          .filter((r) => !before.includes(r.id) && re.test(r.text))
          .at(-1)
        if (hit) found = hit
        return !!hit
      },
      { message: what, timeout: 15_000 }
    )
    .toBe(true)
  return { row: page.locator(`.session-scroll [data-msg="${found.id}"]`), text: found.text }
}

/* ── the steps ──────────────────────────────────────────────────────────── */

/** (SPEC premise) Stretch hops from Thursday to today by keyboard, at the same time */
async function clearThursdayEvening(page: Page) {
  await tile(page, THU, 'Stretch, 17:30 to 18:00').press('Shift+ArrowLeft')
  await expect(
    tile(page, TODAY, 'Stretch, 17:30 to 18:00'),
    '(SPEC premise) Stretch now sits today at 17:30'
  ).toHaveCount(1)
  await expect(
    column(page, THU).locator('.nxb-blk'),
    '(SPEC premise) Thursday holds its two work blocks'
  ).toHaveCount(2)
}

/** the typed move, and where it put the standup (null when Thursday does not hold one) */
async function moveStandup(page: Page) {
  const before = (await rowTexts(page)).map((r) => r.id)
  await say(page, MOVE)
  const receipt = await rowSince(
    page,
    before,
    /Moved — Team standup/,
    `(SPEC premise) "${MOVE}" is answered with a move`
  )
  note('the move', receipt.text)
  await expect(
    tile(page, TODAY, 'Team standup, '),
    '(SPEC premise) the standup has left today'
  ).toHaveCount(0)
  return spanOf(page, THU, 'Team standup')
}

/** Q3 deck v2 dropped 15 min later by keyboard, 13:15-17:15; the drop's own message */
async function dropDeck(page: Page) {
  const before = (await rowTexts(page)).map((r) => r.id)
  await tile(page, THU, 'Q3 deck v2 — deep work, 13:00 to 17:00').press('Shift+ArrowDown')
  await expect(
    tile(page, THU, 'Q3 deck v2 — deep work, 13:15 to 17:15'),
    '(SPEC premise) the drop landed at 13:15, ending 17:15'
  ).toHaveCount(1)
  const drop = await rowSince(
    page,
    before,
    /Moved — Q3 deck v2/,
    '(SPEC premise) the drop posts its one message'
  )
  note('the drop', drop.text)
  return drop
}

/** "plan my week", and what its answer offers once it is stored */
async function planWeek(page: Page) {
  await say(page, PLAN)
  let said: Said[] = []
  await expect
    .poll(
      async () => {
        said = await storedAfter(page, PLAN)
        return said.some((s) => s.titles.length > 0 || /One shape fits/.test(s.body))
      },
      { message: `(SPEC premise) "${PLAN}" is answered with places`, timeout: 20_000 }
    )
    .toBe(true)
  const titles = said.flatMap((s) => s.titles)
  note('the week plan', JSON.stringify({ titles, bodies: said.map((s) => s.body) }))
  return {
    titles,
    named: said.some(
      (s) => s.titles.some((t) => /^work stop$/i.test(t.trim())) || /\bwork stop\b/i.test(s.body)
    ),
  }
}

/* ── the cases ──────────────────────────────────────────────────────────── */

test.describe("task 252: MEW's own moves keep a work stop taught in plain words", () => {
  test('GUARD: the work stop in its documented form keeps the move inside, asks at the drop, and is no habit', async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000)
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
    await clockAt(page, WED_0940, 120_000, 'the restart')
    expect(await ruleCount(page), '(SPEC premise) the store holds the one rule put on disk').toBe(1)
    await quietFloor(page)
    await seedDays(page)
    await clearThursdayEvening(page)

    const moved = await moveStandup(page)
    expect(moved, 'GUARD (SPEC): Thursday holds the standup').not.toBeNull()
    expect(
      `${moved?.start} to ${moved?.end}`,
      'GUARD (SPEC): the move lands at 12:30, inside the 16:45 stop'
    ).toBe(`${DOCUMENTED.start} to ${DOCUMENTED.end}`)

    const drop = await dropDeck(page)
    expect(drop.text, 'GUARD (SPEC): the drop asks about the stop').toContain(ASK)
    await expect(
      drop.row.getByRole('button', { name: 'choose just today', exact: true }),
      'GUARD (SPEC): with its "just today" chip'
    ).toHaveCount(1)

    const plan = await planWeek(page)
    expect(plan.named, 'GUARD (SPEC): the week plan offers no "Work stop"').toBe(false)
    clean('the documented form', w, refused)
  })

  test('CONTROL: with no rule the same move lands past 16:45 and the same drop asks nothing', async ({
    page,
    context,
  }) => {
    test.setTimeout(90_000)
    const refused = await profile(context)
    const w = watch(page)
    await firstStart(page)
    await quietFloor(page)
    expect(await ruleCount(page), '(SPEC premise) no rule').toBe(0)
    await seedDays(page)
    await clearThursdayEvening(page)

    const moved = await moveStandup(page)
    expect(
      `${moved?.start} to ${moved?.end}`,
      'CONTROL (SPEC): with no rule the move lands at 17:30, past 16:45 (the slot the stop must change)'
    ).toBe('17:30 to 18:00')

    const drop = await dropDeck(page)
    expect(drop.text, 'CONTROL (SPEC): with no rule the drop asks nothing').not.toMatch(
      /work stops/i
    )
    clean('no rule', w, refused)
  })

  test('the same stop said in plain words ("I stop work at 16:45") is kept by the move, the drop and the week plan', async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000)
    const refused = await profile(context)
    const w = watch(page)
    await firstStart(page)
    await quietFloor(page)
    expect(await ruleCount(page), '(SPEC premise) no rule yet').toBe(0)

    /* the stop, in plain words */
    await say(page, SAID)
    await expect(
      rows(page).filter({ hasText: TAUGHT }),
      `(SPEC premise) "${SAID}" is remembered as the work stop`
    ).toHaveCount(1, { timeout: 15_000 })
    expect(await ruleCount(page), '(SPEC premise) the store holds the one rule said').toBe(1)
    await seedDays(page)
    await clearThursdayEvening(page)

    /* each claim soft, so every one reads */
    const moved = await moveStandup(page)
    expect
      .soft(
        moved != null && moved.endMin <= STOP,
        `CLAIM 2 (APP): the move lands on Thursday, ending by 16:45 (landed: ${moved?.label ?? 'not on Thursday'})`
      )
      .toBe(true)
    expect
      .soft(
        `${moved?.start} to ${moved?.end}`,
        'CLAIM 2 (APP): at 12:30, where the documented form lands it'
      )
      .toBe(`${DOCUMENTED.start} to ${DOCUMENTED.end}`)

    const drop = await dropDeck(page)
    expect
      .soft(drop.text, 'CLAIM 1 (APP): the drop past 16:45 says "work stops at 16:45"')
      .toMatch(/work stops at 16:45/i)
    expect.soft(drop.text, 'CLAIM 1 (APP): and asks it as the documented form does').toContain(ASK)
    await expect
      .soft(
        drop.row.getByRole('button', { name: 'choose just today', exact: true }),
        'CLAIM 1 (APP): with its "just today" chip'
      )
      .toHaveCount(1)

    const plan = await planWeek(page)
    expect.soft(plan.named, 'CLAIM 3 (APP): the week plan offers no "Work stop"').toBe(false)
    clean('the stop said in plain words', w, refused)
  })
})
