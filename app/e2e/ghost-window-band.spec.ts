/* VIEW 5 (task 70, #343 round 3): a time MEW picks at the tap is drawn as its window, at each
   window width. The ruling (review comment 8225870380): "draw a ranged move's window as a band on
   the Week and the dial … with the label naming the window". What the ghost shows at each width is
   read here from bounding boxes; the look itself (tint, hatch, contrast from pixels) waits for a
   browser after the pause, and proofs (b) keeps its two shots.

   One ranged option ("paperwork this afternoon": an hour some time 12:00–18:00, today) is posted
   through the same scenario hook proofs (b) uses (__mewSayChoices), so the picture is the band's
   alone. At each width, with keyboard focus on the chip (focus is the hover's twin, and it keeps
   the picture while the page scrolls), then with the pointer on it:
   - Week: one band on today's column, from 12:00 to 18:00 by the grid's own scale (top + 1.5,
     bottom - 2.5, as WeekGhosts places it, ±2 px), and one line naming its window, whole (not
     cut by the ellipsis) and inside the band, the column and the window. As ruled on the cut
     label (9b0a3ec): a column 172 px wide or more shows the words "between 12:00 and 18:00" and
     the title "Paperwork" whole; a narrower one shows the two times "12:00–18:00" (wrapping
     after the dash before they would be cut), and its title may end in an ellipsis, as a tile's
     does (recorded, not judged);
   - Focus, in the mode auto picks at that size: the panel's line "Paperwork between 12:00 and
     18:00" whole and in the window; in dial mode the band's arc from the 12 to the 6 (the dial's
     right half) and its label "Paperwork: between 12:00 and 18:00" inside the Focus pane and the
     window; where the day list shows, the ghost row "Paperwork" with "12:00 – 18:00";
   - the picture goes when focus or the pointer leaves.
   Under 860 px the chat column folds, and in the Week under 1236 px (task 294); its toggle opens
   it first, so the chip is in reach. Beside the opened chat, a stage with no room for the Week
   (1100, 960 and 800 wide) shows the Week's line in its place, and the Week's band is not read
   there.
   Then the tap: the chip lands Paperwork inside the window it drew.

   Shifted Date by init script (Wednesday 2027-01-13, 09:40, running), every non-local host
   blocked, neutral names; 0 page errors, 0 console errors and 0 non-local requests asserted.
   Each width's checks are soft, so one run reports every width. Written while local runs were
   paused: CI's e2e job is its first run. */

import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test'

const OFFSET_KEY = '__e2eClockOffset'
const WED_0940 = new Date(2027, 0, 13, 9, 40).getTime() // a Wednesday

const LABEL = 'paperwork this afternoon'
const WINDOW = 'between 12:00 and 18:00'
/** the same window as its two times, in a column too narrow for the words (ghostWeek.css) */
const WINDOW_SHORT = '12:00–18:00'
/** the column width the words need (ghostWeek.css's container query) */
const WORDS_FIT = 172
const LINE = `Paperwork ${WINDOW}`
const DIAL_LABEL = `Paperwork: ${WINDOW}`
const LIST_RANGE = '12:00 – 18:00'
const START = 12 * 60
const END = 18 * 60

/** the sizes the Focus and Week views lay out differently at (proofs (b)'s own set) */
const SIZES = [
  { width: 1920, height: 1080 },
  { width: 1440, height: 900 },
  { width: 1280, height: 720 },
  { width: 1100, height: 740 },
  { width: 960, height: 1080 },
  { width: 800, height: 600 },
  { width: 1440, height: 600 },
]

/** the in-page scenario hooks this spec drives (store.ts); typed here, so global.d.ts stays as is */
interface Hooks {
  __mewHydrated?: () => boolean
  __mewConfigure?: (patch: Record<string, unknown>) => void
  __mewSayChoices?: (choices: unknown[], body?: string) => void
}
interface Box {
  left: number
  right: number
  top: number
  bottom: number
}
interface Block {
  id: string
  title: string
  dayKey?: string
  startMin?: number
  endMin?: number
  status?: string
}

/** The page's Date, `startAt` from the first load on, real time after (morning-after.spec.ts). */
async function shiftedClock(page: Page, startAt: number) {
  await page.addInitScript(
    ({ key, at }) => {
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
    },
    { key: OFFSET_KEY, at: startAt }
  )
}

/** every host but this machine is refused; what was asked for is kept */
async function keyless(context: BrowserContext) {
  const refused: string[] = []
  await context.route('**/*', (route) => {
    const { hostname } = new URL(route.request().url())
    if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]')
      return route.continue()
    refused.push(route.request().url())
    return route.abort('blockedbyclient')
  })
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

/** the built app at the shifted clock, past onboarding, hydrated, with quiet hours over the
    test's clock so no nudge posts mid-check and scrolls the chip away (as proofs (b) does) */
async function open(page: Page) {
  await shiftedClock(page, WED_0940)
  await page.goto('/')
  await expect(page.locator('.nx-stage')).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.ob-scrim')).toBeVisible({ timeout: 15_000 })
  await page.getByRole('button', { name: 'Skip all' }).click()
  await expect(page.locator('.ob-scrim')).toHaveCount(0, { timeout: 5_000 })
  await page.waitForFunction(() => (window as unknown as Hooks).__mewHydrated?.() === true)
  await page.evaluate(() =>
    (window as unknown as Hooks).__mewConfigure?.({
      quietHours: { startMin: 9 * 60, endMin: 23 * 60 },
    })
  )
  const today = await page.evaluate(() => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })
  expect(today).toBe('2027-01-13')
  return today
}

/** one choice chip whose preview is a window: Paperwork, an hour some time 12:00–18:00 today */
async function postRanged(page: Page, day: string) {
  await page.evaluate(
    ({ day, label }) =>
      (window as unknown as Hooks).__mewSayChoices?.(
        [
          {
            label,
            reply: 'add paperwork this afternoon',
            preview: {
              v: 1,
              todayKey: day,
              ghosts: [
                {
                  kind: 'add',
                  title: 'Paperwork',
                  tag: 'private',
                  dayKey: day,
                  startMin: 12 * 60,
                  endMin: 13 * 60,
                  range: {
                    earliestStartMin: 12 * 60,
                    latestStartMin: 17 * 60,
                    minMin: 60,
                    maxMin: 60,
                  },
                },
              ],
              notes: [],
            },
          },
        ],
        'paperwork, some time this afternoon?'
      ),
    { day, label: LABEL }
  )
  const chip = page.locator('.chip-choices button', { hasText: LABEL }).last()
  await expect(chip).toBeVisible()
  return chip
}

/** under 860 px the chat column folds behind a toggle (focus.css); open it, as a person would to
    reach the chip, so the chip sits beside the Week and the Focus view at that width too */
async function chatInReach(page: Page) {
  const toggle = page.locator('.main-chat-toggle')
  if ((await toggle.isVisible()) && (await toggle.getAttribute('aria-expanded')) !== 'true') {
    await toggle.click()
    await expect(page.locator('.right-col')).toBeVisible()
  }
}

const ghosts = (page: Page) => page.locator('[data-ghost]')
const blur = (chip: Locator) => chip.evaluate((el) => (el as HTMLElement).blur())
const inside = (a: Box, b: Box, slack = 0.5) =>
  a.left >= b.left - slack &&
  a.right <= b.right + slack &&
  a.top >= b.top - slack &&
  a.bottom <= b.bottom + slack

/** the band on today's column, as drawn: its place in the column, its words, what is cut */
function readBand(band: Locator) {
  return band.evaluate((el) => {
    const r = (e: Element | null) => {
      if (!e) return null
      const b = e.getBoundingClientRect()
      return { left: b.left, right: b.right, top: b.top, bottom: b.bottom }
    }
    const layer = (el.parentElement as HTMLElement).getBoundingClientRect()
    const box = el.getBoundingClientRect()
    /* the window's lines as shown: the words, or in a narrow column the two times */
    const shown = [...el.querySelectorAll<HTMLElement>('.wk-preview-time')].filter(
      (e) => getComputedStyle(e).display !== 'none'
    )
    const words = shown[0] ?? null
    const title = el.querySelector<HTMLElement>('.wk-preview-title')
    return {
      top: box.top - layer.top,
      bottom: box.bottom - layer.top,
      H: layer.height,
      W: layer.width,
      lines: shown.length,
      band: r(el) as Box,
      column: r(el.closest('[data-daykey]')) as Box,
      words: words?.textContent ?? null,
      wordsBox: r(words),
      wordsCut: words ? words.scrollWidth > words.clientWidth + 0.5 : null,
      title: title?.textContent ?? null,
      titleBox: r(title),
      titleCut: title ? title.scrollWidth > title.clientWidth + 0.5 : null,
      view: { left: 0, top: 0, right: innerWidth, bottom: innerHeight } as Box,
    }
  })
}

/** an element's box, whether its text is cut, and the window */
function readText(el: Locator) {
  return el.evaluate((e) => {
    const b = e.getBoundingClientRect()
    const h = e as HTMLElement
    return {
      box: { left: b.left, right: b.right, top: b.top, bottom: b.bottom } as Box,
      cut: h.scrollWidth > h.clientWidth + 0.5,
      view: { left: 0, top: 0, right: innerWidth, bottom: innerHeight } as Box,
    }
  })
}

test.describe('VIEW 5: a ranged option is drawn as its window at each width (#343)', () => {
  test.describe.configure({ timeout: 240_000 })

  test('the Week band, the dial band and its label, the list row and the line, at seven sizes', async ({
    page,
    context,
  }) => {
    const refused = await keyless(context)
    const errs = watch(page)
    await page.setViewportSize(SIZES[1])
    const today = await open(page)
    const chip = await postRanged(page, today)

    for (const size of SIZES) {
      const at = `${size.width}x${size.height}`
      await page.setViewportSize(size)
      await chatInReach(page)

      /* the Week, focus on the chip */
      await page.getByRole('button', { name: 'Week', exact: true }).click()
      /* task 294: in the Week a window under 1236 px folds the chat; its toggle opens it, as a
         person would to reach the chip. Beside the opened chat, a stage with no room for the Week
         draws none and its line stands in its place: no band to read there (Focus reads it below) */
      await chatInReach(page)
      /* round 2 (m3): the branch is the size's, not what the page shows. Under 1199 px the opened
         chat leaves the stage under 747 px, so the line stands alone; from 1199 up the Week draws
         beside the chat (the chat folded or beside it), with no line */
      const lineOnly = size.width < 1199
      if (lineOnly) {
        await expect
          .soft(page.locator('[data-week-room]'), `${at}: beside the opened chat, the line`)
          .toBeVisible()
        test.info().annotations.push({
          type: 'band',
          description: `${at}: beside the opened chat the Week gives way to its line; no band`,
        })
        await expect.soft(page.locator('.nxs1'), `${at}: no Week shows under its line`).toBeHidden()
      } else {
        await expect
          .soft(page.locator('[data-week-room]'), `${at}: the Week has room, with no line`)
          .toHaveCount(0)
        const column = page.locator(`.wk-grid [data-daykey="${today}"]`)
        await expect.soft(column, `${at}: the Week shows today's column`).toHaveCount(1)
        await chip.focus()
        const band = column.locator('.wk-preview-ghost[data-ghost-shape="range"]')
        await expect
          .soft(band, `${at}: focus on the chip draws one window band on today's column`)
          .toHaveCount(1, { timeout: 5_000 })
        if ((await band.count()) === 1) {
          await band.scrollIntoViewIfNeeded()
          const b = await readBand(band)
          const y = (h: number) => (h / 24) * b.H
          expect
            .soft(
              Math.abs(b.top - (y(12) + 1.5)),
              `${at}: the band starts at 12:00 (top ${b.top} of ${b.H})`
            )
            .toBeLessThanOrEqual(2)
          expect
            .soft(
              Math.abs(b.bottom - (y(18) - 2.5)),
              `${at}: the band ends at 18:00 (bottom ${b.bottom} of ${b.H})`
            )
            .toBeLessThanOrEqual(2)
          /* which line the column shows, by its own width (a 1 px margin either side of the
             container query's edge accepts both) */
          const roomy = b.W >= WORDS_FIT + 1
          const narrow = b.W < WORDS_FIT - 1
          test.info().annotations.push({
            type: 'band',
            description: `${at}: today's column ${b.W.toFixed(1)} px shows "${b.words}"; title ${b.titleCut ? 'ends in an ellipsis' : 'whole'}`,
          })
          expect.soft(b.lines, `${at}: the band shows one line naming its window`).toBe(1)
          if (roomy)
            expect
              .soft(b.words, `${at}: a column of ${b.W} px shows the window's words`)
              .toBe(WINDOW)
          else if (narrow)
            expect
              .soft(b.words, `${at}: a column of ${b.W} px shows the window's two times`)
              .toBe(WINDOW_SHORT)
          else
            expect
              .soft([WINDOW, WINDOW_SHORT], `${at}: the band names its window`)
              .toContain(b.words)
          expect
            .soft(b.wordsCut, `${at}: the window's line is whole, not cut by the ellipsis`)
            .toBe(false)
          expect.soft(b.title, `${at}: the band carries its title`).toBe('Paperwork')
          /* as ruled: the title may end in an ellipsis in a narrow column, as a tile's does */
          if (roomy) expect.soft(b.titleCut, `${at}: the title is whole`).toBe(false)
          if (b.wordsBox) {
            /* a wrapped line is clipped by the band's overflow if it runs past its foot */
            expect
              .soft(inside(b.wordsBox, b.band), `${at}: the words sit inside the band`)
              .toBe(true)
            expect
              .soft(inside(b.wordsBox, b.column), `${at}: the words sit inside today's column`)
              .toBe(true)
            expect.soft(inside(b.wordsBox, b.view), `${at}: the words are in the window`).toBe(true)
          }
          expect
            .soft(inside(b.band, b.column), `${at}: the band sits inside today's column`)
            .toBe(true)
        }
        await blur(chip)
        await expect.soft(ghosts(page), `${at}: blur takes the picture away`).toHaveCount(0)

        /* the Week, the pointer on the chip */
        if (await chip.isVisible()) {
          await chip.hover()
          await expect
            .soft(band, `${at}: the pointer on the chip draws the same band`)
            .toHaveCount(1, { timeout: 5_000 })
          await page.mouse.move(2, 2)
          await expect
            .soft(ghosts(page), `${at}: the pointer leaving takes the picture away`)
            .toHaveCount(0)
        } else {
          expect
            .soft(
              false,
              `${at}: the chip is not on screen beside the Week, so no pointer could reach it`
            )
            .toBe(true)
        }
      }

      /* Focus, in the mode auto picks at this size */
      await page.getByRole('button', { name: 'Focus', exact: true }).click()
      const view = page.locator('.focus-view')
      await expect.soft(view, `${at}: the Focus view shows`).toBeVisible()
      const mode = await view.getAttribute('data-mode')
      test.info().annotations.push({ type: 'mode', description: `${at}: auto picks ${mode}` })
      await chip.focus()

      const line = page
        .locator('.focus-preview-item[data-ghost="add"]')
        .filter({ hasText: 'Paperwork' })
      await expect
        .soft(line, `${at} (${mode}): the panel's line names the window`)
        .toHaveText(LINE, {
          timeout: 5_000,
        })
      if ((await line.count()) === 1) {
        const l = await readText(line)
        expect.soft(l.cut, `${at} (${mode}): the line is whole, not cut`).toBe(false)
        expect.soft(inside(l.box, l.view), `${at} (${mode}): the line is in the window`).toBe(true)
      }

      if (mode === 'dial') {
        const arc = page.locator('.focus-dial-ghosts path[data-ghost-shape="range"]')
        await expect
          .soft(arc, `${at}: the dial draws one window band`)
          .toHaveCount(1, { timeout: 5_000 })
        const label = page.locator(`.focus-ghost-label[data-ghost-label="${WINDOW}"]`)
        await expect.soft(label, `${at}: the dial labels the band with its window`).toHaveCount(1)
        if ((await label.count()) === 1) {
          await expect.soft(label, `${at}: the label's words`).toHaveText(DIAL_LABEL)
          const geo = await page.evaluate(() => {
            const r = (e: Element | null) => {
              if (!e) return null
              const b = e.getBoundingClientRect()
              return { left: b.left, right: b.right, top: b.top, bottom: b.bottom }
            }
            const numeral = (n: string) =>
              [...document.querySelectorAll('.nx-stage svg text')].find(
                (t) => t.textContent?.trim() === n
              ) ?? null
            const text = document.querySelector<SVGTextElement>('.focus-ghost-label')
            const matrix = text?.getScreenCTM()
            return {
              fontPx:
                text && matrix
                  ? parseFloat(getComputedStyle(text).fontSize) * Math.hypot(matrix.a, matrix.b)
                  : null,
              label: r(document.querySelector('.focus-ghost-label')) as Box,
              arc: r(document.querySelector('.focus-dial-ghosts path[data-ghost-shape="range"]')),
              pane: r(document.querySelector('.focus-view')) as Box,
              twelve: r(numeral('12')),
              six: r(numeral('6')),
              view: { left: 0, top: 0, right: innerWidth, bottom: innerHeight } as Box,
            }
          })
          expect
            .soft(
              geo.fontPx ?? 0,
              `${at}: the dial's label is placed and drawn within 0.01 px of 11 (${geo.fontPx?.toFixed(2)} px)`
            )
            .toBeCloseTo(11, 2)
          expect
            .soft(inside(geo.label, geo.view), `${at}: the dial's label is in the window`)
            .toBe(true)
          expect
            .soft(
              inside(geo.label, geo.pane),
              `${at}: the dial's label stays inside the Focus pane (${JSON.stringify({ label: geo.label, pane: geo.pane })})`
            )
            .toBe(true)
          if (geo.arc && geo.twelve && geo.six) {
            /* 12:00 → 18:00 on the 12-hour face: from the 12 down to the 6, the dial's right half */
            const cx = (geo.twelve.left + geo.twelve.right) / 2
            expect
              .soft(
                geo.arc.left,
                `${at}: the band runs on the dial's right half (arc left ${geo.arc.left}, centre ${cx})`
              )
              .toBeGreaterThanOrEqual(cx - 16)
            /* the band rides a ring inside the numerals, so its box is that ring's right half:
               its middle is level with the dial's centre (halfway between the 12 and the 6),
               and it is about half as wide as it is tall */
            const cy = (geo.twelve.top + geo.twelve.bottom + geo.six.top + geo.six.bottom) / 4
            const mid = (geo.arc.top + geo.arc.bottom) / 2
            expect
              .soft(
                Math.abs(mid - cy),
                `${at}: the band runs from the 12 to the 6 (arc ${geo.arc.top}–${geo.arc.bottom}, centre ${cy})`
              )
              .toBeLessThanOrEqual(4)
            const ratio = (geo.arc.right - geo.arc.left) / (geo.arc.bottom - geo.arc.top)
            expect
              .soft(ratio, `${at}: the band is a half circle, about half as wide as tall`)
              .toBeGreaterThan(0.4)
            expect
              .soft(ratio, `${at}: the band is a half circle, about half as wide as tall`)
              .toBeLessThan(0.65)
          }
        }
      }

      const row = page.locator('.focus-row.ghost-add').filter({ hasText: 'Paperwork' })
      if (mode === 'list' || (await row.count()) > 0) {
        await expect
          .soft(row, `${at} (${mode}): the day list shows one ghost row for Paperwork`)
          .toHaveCount(1)
        if ((await row.count()) === 1) {
          await row.scrollIntoViewIfNeeded()
          await expect
            .soft(row.locator('.focus-row-chip'), `${at} (${mode}): the row reads the window`)
            .toHaveText(LIST_RANGE)
          const c = await readText(row.locator('.focus-row-chip'))
          expect.soft(c.cut, `${at} (${mode}): the row's window is whole`).toBe(false)
        }
      }
      await blur(chip)
      await expect.soft(ghosts(page), `${at} (${mode}): blur takes the picture away`).toHaveCount(0)
    }

    expect(errs.pageErrors).toEqual([])
    expect(errs.consoleErrors).toEqual([])
    expect(refused).toEqual([])
  })

  /* The chip's reply goes through the keyless rules (parse.ts reads "this afternoon" as
     13:00–17:00), so where Paperwork lands is the scenario's own reply agreeing with the band it
     drew; what the app owns here is the picture going with the tap and one block landing. */
  test('the tap takes the picture away and lands Paperwork once, inside the window', async ({
    page,
    context,
  }) => {
    const refused = await keyless(context)
    const errs = watch(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    const today = await open(page)
    const chip = await postRanged(page, today)
    await page.getByRole('button', { name: 'Week', exact: true }).click()
    await chip.hover()
    await expect(
      page.locator(`.wk-grid [data-daykey="${today}"] .wk-preview-ghost[data-ghost-shape="range"]`)
    ).toHaveCount(1)
    await chip.click()
    await page.mouse.move(2, 2)
    const landed = async () =>
      (
        await page.evaluate(
          () =>
            new Promise<unknown[]>((resolve, reject) => {
              const req = indexedDB.open('mew')
              req.onerror = () => reject(req.error)
              req.onsuccess = () => {
                const db = req.result
                const get = db.transaction('blocks', 'readonly').objectStore('blocks').getAll()
                get.onsuccess = () => {
                  db.close()
                  resolve(get.result)
                }
                get.onerror = () => {
                  db.close()
                  reject(get.error)
                }
              }
            })
        )
      ).filter(
        (b) => /paperwork/i.test((b as Block).title) && (b as Block).status !== 'removed'
      ) as Block[]
    await expect
      .poll(async () => (await landed()).length, { message: 'the tap holds Paperwork once' })
      .toBe(1)
    const [p] = await landed()
    expect(p.dayKey, 'Paperwork lands today').toBe(today)
    expect(p.startMin ?? -1, 'Paperwork starts inside the window').toBeGreaterThanOrEqual(START)
    expect(p.endMin ?? 24 * 60 + 1, 'Paperwork ends inside the window').toBeLessThanOrEqual(END)
    await expect(ghosts(page), 'after the tap, no picture stays').toHaveCount(0)
    expect(errs.pageErrors).toEqual([])
    expect(errs.consoleErrors).toEqual([])
    expect(refused).toEqual([])
  })
})
