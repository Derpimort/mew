/* Task 156, the Week follows the store (PERF 13, #322): the grid's days and tiles are memoised
   (WeekColumns: `keys` on the anchor's day, `byDay` on the blocks), so every change the store
   makes has to reach the screen through those memos. Each step below reads the DOM, never the
   store:
   (1) a keyboard move across days (Shift+→, the dragMove door) lands the tile in its new
       [data-daykey] column and takes it out of the old one; "undo that" puts it back;
   (2) a Settings restore shows the restored week once back on it; and the restore's way back
       ("put it back"), tapped with the Week on screen, shows the week from before the restore;
   (3) midnight rolls the columns once: a day that moves inside the week keeps the seven
       columns, and Sunday into Monday rolls them to the next week, once, and they stay.
   Settings replaces the Week while it is open (App.tsx's page switch), so the restore in (2) is
   read on a Week mounted again; the way back is the step that reads the memo of a Week that
   stays mounted.

   Seeds proved first, in the DOM: the Week shows Monday 11 to Sunday 17 January 2027, "Rest —
   earned" 18:00–19:00 sits in Wednesday's column alone, and Thursday's 18:00 is free (Stretch
   ends at 18:00). Shifted Date by init script (Wednesday 2027-01-13, 09:40, running, one clock
   for every page of the profile; the night is a jump of the offset, morning-after.spec.ts's
   pattern, since page.clock holds the loading screen), every non-local host blocked, neutral
   names; 0 page errors, 0 console errors and 0 non-local requests asserted. Written by
   ui-tester-view while local runs were paused: CI's e2e job is its first run. */

import { readFile } from 'node:fs/promises'
import { expect, test, type BrowserContext, type Page } from '@playwright/test'

const OFFSET_KEY = '__e2eClockOffset'
const WED_0940 = new Date(2027, 0, 13, 9, 40).getTime() // a Wednesday
/* Sunday, half a minute before the week ends: the app ticks every 5 s */
const SUN_2359_30 = new Date(2027, 0, 17, 23, 59, 30).getTime()
const WED = '2027-01-13'
const THU = '2027-01-14'
const SUN = '2027-01-17'
const MON_NEXT = '2027-01-18'
/* the week runs Monday to Sunday (domain/time.ts weekKeys) */
const WEEK_OF_11 = ['11', '12', '13', '14', '15', '16', '17'].map((d) => `2027-01-${d}`)
const WEEK_OF_18 = ['18', '19', '20', '21', '22', '23', '24'].map((d) => `2027-01-${d}`)
/* the seeded rest, as its tile speaks (weekKeys.ts blockAriaLabel: title, time, ", held") */
const REST = 'Rest — earned, 18:00 to 19:00'
const REST_FOCUS = /^Rest — earned, 18:00 to 19:00/
const UNDONE = /Undone — .*put Rest back where it was/i
const RESTORED = /Restored/
const PUT_BACK_ASK = /Putting it back sets aside/i
const PUT_BACK_SAID = /Put back: your data is as it was before the restore/i

/** the in-page hooks this spec uses; typed here, so global.d.ts stays as is */
interface Hooks {
  __mewHydrated?: () => boolean
  __mewConfigure?: (patch: Record<string, unknown>) => void
  __wkSeen?: string[]
}
interface BackupBlock {
  title?: string
  dayKey?: string
  startMin?: number
  endMin?: number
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

/** The page's clock jumps to `to`, like a lid closed (morning-after.spec.ts) */
async function jumpTo(page: Page, to: number) {
  await page.evaluate(
    ({ key, to }) =>
      localStorage.setItem(key, String(Number(localStorage.getItem(key)) + (to - Date.now()))),
    { key: OFFSET_KEY, to }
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

/** page errors and console errors, from the first load */
function watch(p: Page) {
  const w = { pageErrors: [] as string[], consoleErrors: [] as string[] }
  p.on('pageerror', (e) => w.pageErrors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') w.consoleErrors.push(m.text())
  })
  return w
}

function clean(at: string, w: ReturnType<typeof watch>, refused: string[]) {
  expect(w.pageErrors, `${at}: page errors`).toEqual([])
  expect(w.consoleErrors, `${at}: console errors`).toEqual([])
  expect(refused, 'requests to any host but this machine').toEqual([])
}

/** The built app's first start at the shifted clock, past onboarding. `quiet`: quiet hours over
    the clock, so what MEW makes on a tick queues and the chat holds the steps' own lines. */
async function open(page: Page, quiet: boolean) {
  await page.goto('/')
  await expect(page.locator('.nx-stage')).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.ob-scrim')).toBeVisible({ timeout: 15_000 })
  await page.getByRole('button', { name: 'Skip all' }).click()
  await expect(page.locator('.ob-scrim')).toHaveCount(0, { timeout: 5_000 })
  await page.waitForFunction(() => (window as unknown as Hooks).__mewHydrated?.() === true)
  if (quiet)
    await page.evaluate(() =>
      (window as unknown as Hooks).__mewConfigure?.({
        quietHours: { startMin: 9 * 60, endMin: 23 * 60 },
      })
    )
}

/* ── the Week, read from the DOM ─────────────────────────────────────────── */

const columns = (page: Page) => page.locator('.wk-grid > .nxb-col')
const column = (page: Page, day: string) =>
  page.locator(`.wk-grid > .nxb-col[data-daykey="${day}"]`)
/** the seven columns' days, in order */
const columnKeys = (page: Page) =>
  columns(page).evaluateAll((els) => els.map((el) => el.getAttribute('data-daykey') ?? ''))
/** the seeded rest's tile in `day`'s column, at 18:00–19:00 */
const restIn = (page: Page, day: string) =>
  column(page, day).locator(`.nxb-blk[aria-label^="${REST}"]`)
/** every tile of the seeded rest, wherever it sits */
const allRest = (page: Page) => page.locator('.wk-grid .nxb-blk[aria-label^="Rest — earned,"]')

async function weekShown(page: Page) {
  await page.locator('.seg2 button', { hasText: 'Week' }).click()
  await expect(columns(page)).toHaveCount(7)
  await expect(page.locator('.nxb-blk').first()).toBeVisible()
}

/** the seed, proved in the DOM: this week's columns, the rest on Wednesday alone, and
    Thursday's 18:00 free (Stretch, 17:30–18:00, is Thursday's last) */
async function seedProved(page: Page) {
  await expect
    .poll(() => columnKeys(page), {
      message: '(precondition) the Week shows Monday 11 to Sunday 17 January 2027',
    })
    .toEqual(WEEK_OF_11)
  await expect(restIn(page, WED), '(precondition) Rest — earned sits on Wednesday').toHaveCount(1)
  await expect(allRest(page), '(precondition) and nowhere else').toHaveCount(1)
  await expect(
    column(page, THU).locator('.nxb-blk[aria-label^="Stretch, 17:30 to 18:00"]'),
    "(precondition) Thursday's seed is in, its last block ending at 18:00"
  ).toHaveCount(1)
}

/** the seeded rest, where `day`'s column holds it alone */
async function restOn(page: Page, day: string, at: string) {
  await expect(restIn(page, day), `${at}: Rest — earned sits in ${day}'s column`).toHaveCount(1)
  await expect(allRest(page), `${at}: and in no other column`).toHaveCount(1)
}

/* ── the keyboard (week-keyboard.spec.ts) ───────────────────────────────── */

const activeLabel = (page: Page) =>
  page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '')

/** Wait for the roving rAF refocus to settle on a label matching `re`. */
async function expectFocus(page: Page, re: RegExp) {
  await expect.poll(() => activeLabel(page), { message: `focus should read ${re}` }).toMatch(re)
}

/** Arrow-walk the roving focus (mouse-free) until the label matches `re`. */
async function arrowTo(page: Page, re: RegExp, max = 20) {
  for (let i = 0; i < max; i++) {
    if (re.test(await activeLabel(page))) return
    await page.keyboard.press('ArrowDown')
    await page.waitForTimeout(60) // the roving refocus rides a rAF
  }
  expect(re.test(await activeLabel(page)), `never arrowed to ${re}`).toBe(true)
}

/** The seeded rest, one day on by the keyboard: the grid's one tab stop, arrows to the rest,
    Shift+→ through the dragMove door; the focus rides along and the door says its line. */
async function restMovedToThursday(page: Page) {
  await page.focus('.nxb-blk[tabindex="0"]')
  await expectFocus(page, /^Q3 deck/) // 9:40's now-block holds the roving stop
  await arrowTo(page, REST_FOCUS)
  await page.keyboard.press('Shift+ArrowRight')
  await expectFocus(page, REST_FOCUS) // focus rode along
  await expect(page.locator('[data-wk-live]')).toContainText('Rest, 18:00 to 19:00, moved to')
  await expect(
    log(page)
      .getByText(/^Moved — Rest/)
      .first()
  ).toBeVisible()
}

/* ── chat and Settings ──────────────────────────────────────────────────── */

const log = (page: Page) => page.locator('.session-scroll .log')
const mewSaid = (page: Page, text: RegExp) =>
  page.locator('.session-scroll [data-msg]', { hasText: text })

async function say(page: Page, line: string) {
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(line)
  await box.press('Enter')
}

/* the row found by its title: hasText is case-blind, and other rows say "backups" */
const backupRow = (page: Page) =>
  page.locator('.set-row', { has: page.locator('.rt', { hasText: /^Backup & restore$/ }) })

async function toSettings(page: Page) {
  await page.getByRole('button', { name: 'settings', exact: true }).click()
  await expect(backupRow(page)).toBeVisible({ timeout: 15_000 })
}

async function backToTheWeek(page: Page) {
  await page.getByRole('button', { name: /back to your week/ }).click()
  await expect(columns(page)).toHaveCount(7, { timeout: 15_000 })
}

/* ── the columns over time, sampled every frame ─────────────────────────── */

/** From now on, each frame reads the columns' days and the day whose column holds the now
    line; a reading unlike the one before is kept, so the list is every state the grid showed. */
async function sampleColumns(page: Page) {
  await page.evaluate(() => {
    const seen: string[] = []
    ;(window as unknown as Hooks).__wkSeen = seen
    const read = () => {
      const cols = [...document.querySelectorAll('.wk-grid > .nxb-col')]
      const days = cols.map((el) => el.getAttribute('data-daykey') ?? '?').join(',')
      const line = document.querySelector('.wk-grid > .nxb-col .nxb-now')
      const nowDay = line?.closest('.nxb-col')?.getAttribute('data-daykey') ?? 'none'
      const state = `${days} | now ${nowDay}`
      if (seen[seen.length - 1] !== state) seen.push(state)
      requestAnimationFrame(read)
    }
    read()
  })
}
const seenStates = (page: Page) =>
  page.evaluate(() => [...((window as unknown as Hooks).__wkSeen ?? [])])
const state = (days: string[], nowDay: string) => `${days.join(',')} | now ${nowDay}`

test.describe('task 156: the Week follows the store', () => {
  test.setTimeout(120_000)

  test('a keyboard move across days lands the tile in its new column, and "undo that" puts it back', async ({
    page,
    context,
  }) => {
    const refused = await profile(context)
    const w = watch(page)
    await open(page, true)
    await weekShown(page)
    await seedProved(page)

    /* the move: Wednesday's rest, one day on */
    await restMovedToThursday(page)
    await restOn(page, THU, 'after Shift+→')
    await expect(restIn(page, WED), "after Shift+→: Wednesday's column holds no rest").toHaveCount(
      0
    )

    /* "undo that" takes the gesture back */
    await say(page, 'undo that')
    await expect(mewSaid(page, UNDONE).last()).toBeVisible({ timeout: 15_000 })
    await restOn(page, WED, 'after "undo that"')
    await expect(
      restIn(page, THU),
      'after "undo that": Thursday\'s column holds no rest'
    ).toHaveCount(0)

    clean('the move and its undo', w, refused)
  })

  test('a Settings restore shows the restored week, and its way back shows the week from before it', async ({
    page,
    context,
  }) => {
    const refused = await profile(context)
    const w = watch(page)
    await open(page, true)
    await weekShown(page)
    await seedProved(page)

    /* this week's backup: the seed, the rest on Wednesday */
    await toSettings(page)
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      backupRow(page)
        .getByRole('button', { name: /^download$/i })
        .click(),
    ])
    const buffer = await readFile(await file.path())
    const inFile = (
      (JSON.parse(buffer.toString('utf8')) as { blocks?: BackupBlock[] }).blocks ?? []
    )
      .filter((b) => b.title === 'Rest — earned')
      .map((b) => `${b.dayKey} ${b.startMin}-${b.endMin}`)
    expect(inFile, '(precondition) the backup holds the rest on Wednesday, 18:00–19:00').toEqual([
      `${WED} 1080-1140`,
    ])
    await backToTheWeek(page)
    await restOn(page, WED, '(precondition) back on the Week')

    /* the week moves on after the backup: the rest goes to Thursday. Read soft: on a grid that
       does not follow the move, this reads red and the steps go on, so the restore's own reads
       below still run on that build (the first test owns the move's hard read) */
    await restMovedToThursday(page)
    await expect.soft(restIn(page, THU), 'after Shift+→ (soft): rest on Thursday').toHaveCount(1)
    await expect.soft(allRest(page), 'after Shift+→ (soft): and nowhere else').toHaveCount(1)

    /* the restore, from Settings: the Week, back on screen, shows the backup's week */
    await toSettings(page)
    await backupRow(page)
      .locator('input[type="file"]')
      .setInputFiles({ name: 'mew-backup.json', mimeType: 'application/json', buffer })
    await backToTheWeek(page)
    const restored = mewSaid(page, RESTORED).last()
    await expect(restored).toBeVisible({ timeout: 15_000 })
    await restOn(page, WED, 'after the restore')
    await expect(
      restIn(page, THU),
      "after the restore: Thursday's column holds no rest"
    ).toHaveCount(0)

    /* its way back, with the Week on screen: the week from before the restore, rest on Thursday.
       Something said since the restore makes the tap ask once more; its own chip goes on. */
    await restored.getByRole('button', { name: 'choose put it back' }).click()
    const asks = mewSaid(page, PUT_BACK_ASK)
    await expect(mewSaid(page, PUT_BACK_SAID).or(asks).first()).toBeVisible({ timeout: 15_000 })
    if ((await mewSaid(page, PUT_BACK_SAID).count()) === 0)
      await asks.last().getByRole('button', { name: 'choose put it back' }).click()
    await expect(mewSaid(page, PUT_BACK_SAID)).toHaveCount(1, { timeout: 15_000 })
    await restOn(page, THU, 'after "put it back"')
    await expect(
      restIn(page, WED),
      'after "put it back": Wednesday\'s column holds no rest'
    ).toHaveCount(0)

    clean('the restore and its way back', w, refused)
  })

  test('midnight rolls the columns once: a day on inside the week keeps them, Sunday into Monday rolls them', async ({
    page,
    context,
  }) => {
    const refused = await profile(context)
    const w = watch(page)
    await open(page, false) // the night keeps its own quiet hours (18:30–08:30)
    await weekShown(page)
    await seedProved(page)
    await sampleColumns(page)
    await expect
      .poll(() => seenStates(page), {
        message: "(precondition) Wednesday's Week, its now line on Wednesday",
      })
      .toEqual([state(WEEK_OF_11, WED)])

    /* the lid opens on Sunday night: the day moves inside the week, the columns stay (the order
       of everything shown is read whole at midnight, below) */
    await jumpTo(page, SUN_2359_30)
    await expect
      .poll(() => seenStates(page), {
        message: 'Sunday 23:59: the now line moves to Sunday, and the seven columns stay',
        timeout: 15_000,
      })
      .toContain(state(WEEK_OF_11, SUN))

    /* midnight, Sunday into Monday: the columns roll to the next week, once */
    await expect
      .poll(() => seenStates(page), {
        message:
          'past midnight: the columns roll to Monday 18 to Sunday 24, the now line on Monday',
        timeout: 60_000,
      })
      .toEqual([state(WEEK_OF_11, WED), state(WEEK_OF_11, SUN), state(WEEK_OF_18, MON_NEXT)])

    /* two ticks on, nothing rolls again, and the grid reads as Monday's week */
    await page.waitForTimeout(11_000)
    expect(await seenStates(page), 'two ticks after midnight: no second roll').toEqual([
      state(WEEK_OF_11, WED),
      state(WEEK_OF_11, SUN),
      state(WEEK_OF_18, MON_NEXT),
    ])
    expect(await columnKeys(page), "Monday's Week: its seven columns").toEqual(WEEK_OF_18)
    await expect(column(page, MON_NEXT), "today's column is the selected one").toHaveClass(
      /\btoday\b/
    )
    await expect(
      page.locator('.wk-grid > .nxb-col.past'),
      'no column of the new week is past'
    ).toHaveCount(0)
    await expect(allRest(page), "last week's rest is not drawn in the new week").toHaveCount(0)

    clean('midnight', w, refused)
  })
})
