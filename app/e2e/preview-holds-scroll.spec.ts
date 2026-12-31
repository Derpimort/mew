/* Task 220: a preview stays while the pointer rests. VIEW 5's proof read a chip's picture while the
   learn offer posted mid-hover: the chat followed the new line, the chip slid out from under the
   still pointer, and its picture went as a real leave takes it.

   Through the built app, with the chat long enough to scroll and pinned to its end, and one choice
   chip whose preview adds an hour today:
   - the pointer rests on the chip and its ghosts are drawn; MEW posts a line by itself
     (__mewSay, as a tick's nudge lands): the chip's box does not move, it is still under the
     pointer, its ghosts stay drawn, the new line is in the log below the view, and no "↓ new"
     pill comes up under the pointer. The pointer leaves: the ghosts go, and the view is at the
     log's end with the new line in it;
   - the same with keyboard focus on the chip, and blur;
   - the owner's own line follows at once: with the pointer resting on the chip, a line typed in
     the composer (focused without moving the pointer) and sent shows at the log's end.

   Shifted Date by init script (Wednesday 2027-01-13, 09:40, running), quiet hours over the clock
   so no tick nudge posts unasked, every non-local host blocked; 0 page errors and 0 non-local
   requests asserted. Written while local runs were paused: CI's e2e job is its first run. */

import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test'

const OFFSET_KEY = '__e2eClockOffset'
const WED_0940 = new Date(2027, 0, 13, 9, 40).getTime()
const LABEL = 'paperwork at noon'

/** the in-page scenario hooks this spec drives (store.ts); typed here, so global.d.ts stays as is */
interface Hooks {
  __mewHydrated?: () => boolean
  __mewConfigure?: (patch: Record<string, unknown>) => void
  __mewSay?: (body: string, role?: string) => void
  __mewSayChoices?: (choices: unknown[], body?: string) => void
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

const scroller = (page: Page) => page.locator('.session-scroll')
const rows = (page: Page) => page.locator('.session-scroll [data-msg]')
const ghosts = (page: Page) => page.locator('[data-ghost]')
const say = (page: Page, body: string, role = 'mew') =>
  page.evaluate(([b, r]) => (window as unknown as Hooks).__mewSay?.(b, r), [body, role] as const)

/** the built app at the shifted clock, past onboarding, hydrated, quiet hours over the clock */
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
}

/** enough lines that the log scrolls, then one chip whose preview adds an hour at noon today.
    All in one task, so the log grows once and the follow takes its end once. Posted one call
    apart (a few ms each, under a frame), the follow's own scroll event lands after two more rows
    have grown the log past its 80 px "near the end", and the view lets go of the end. */
async function chatWithChip(page: Page) {
  await page.evaluate((label) => {
    const hooks = window as unknown as Hooks
    for (let i = 1; i <= 14; i += 1)
      hooks.__mewSay?.(`line ${i}: a few words, so the chat runs past its window and scrolls.`)
    const d = new Date()
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    hooks.__mewSayChoices?.(
      [
        {
          label,
          reply: 'add paperwork at noon',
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
              },
            ],
            notes: [],
          },
        },
      ],
      'paperwork at noon?'
    )
  }, LABEL)
  const chip = page.locator('.chip-choices button', { hasText: LABEL }).last()
  await expect(chip).toBeVisible()
  await atEnd(page)
  await expect
    .poll(() => scroller(page).evaluate((el) => el.scrollHeight > el.clientHeight + 200), {
      message: 'the chat scrolls',
    })
    .toBe(true)
  return chip
}

/** the view is at the log's end, and its newest row is inside it */
async function atEnd(page: Page) {
  await expect
    .poll(
      () =>
        scroller(page).evaluate((el) => {
          const last = [...el.querySelectorAll('[data-msg]')].at(-1)
          const view = el.getBoundingClientRect()
          const row = last?.getBoundingClientRect()
          return (
            el.scrollHeight - el.scrollTop - el.clientHeight <= 2 &&
            !!row &&
            row.bottom <= view.bottom + 1
          )
        }),
      { message: "the view is at the log's end, its newest row in view" }
    )
    .toBe(true)
}

/** the element's top once two reads 150 ms apart agree (a row's entrance has ended) */
async function settledTop(el: Locator) {
  let last = Number.NaN
  await expect
    .poll(
      async () => {
        const top = await el.evaluate((e) => e.getBoundingClientRect().top)
        const same = Math.abs(top - last) < 0.25
        last = top
        return same
      },
      { intervals: [150], message: 'the box settles' }
    )
    .toBe(true)
  return last
}

/** MEW posts a line by itself, and it is in the log. Found by its words, not by a count: quiet
    hours do not hold the learn offer, which may land on any tick. So the words are ones no line
    of MEW's carries (the learn offer ends "want me to just do that from now on?") */
async function postsByItself(page: Page, body: string) {
  await say(page, body)
  const line = rows(page).filter({ hasText: body })
  await expect(line).toHaveCount(1)
  /* a few frames for the log's growth to reach the view, and the new row's entrance */
  await page.waitForTimeout(400)
  return line
}

/** the held state: the chip where it was, still under the pointer or focused, ghosts drawn, the
    new line below the view, and no pill */
async function holds(
  page: Page,
  chip: Locator,
  top: number,
  line: Locator,
  under: 'pointer' | 'focus'
) {
  expect(await chip.evaluate((e) => e.getBoundingClientRect().top), "the chip's box").toBeCloseTo(
    top,
    0
  )
  if (under === 'pointer')
    expect(await chip.evaluate((e) => e.matches(':hover')), 'still under the pointer').toBe(true)
  else await expect(chip, 'still focused').toBeFocused()
  expect(await ghosts(page).count(), 'its ghosts stay drawn').toBeGreaterThan(0)
  /* below the view's content: the scroller's bottom padding (14 px) is where a log pinned to its
     end ends, so a row appended there starts inside that padding, not past the scroller's edge */
  const below = await line.evaluate((e) => {
    const scroller = e.closest<HTMLElement>('.session-scroll')!
    const contentBottom =
      scroller.getBoundingClientRect().bottom - parseFloat(getComputedStyle(scroller).paddingBottom)
    return e.getBoundingClientRect().top >= contentBottom - 1
  })
  expect(below, 'the new line waits below the view').toBe(true)
  await expect(page.locator('.scroll-new'), 'no pill comes up under the pointer').toHaveCount(0)
}

test.describe('task 220: a preview stays while the pointer rests', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('a line MEW posts mid-hover or mid-focus leaves the chip where it is; leaving shows the line; the owner’s own line follows', async ({
    page,
    context,
  }) => {
    const refused = await keyless(context)
    const pageErrors: string[] = []
    page.on('pageerror', (e) => pageErrors.push(e.message))
    await open(page)
    const chip = await chatWithChip(page)

    /* the pointer rests on the chip */
    await chip.hover()
    await expect(ghosts(page).first(), 'the hover draws the ghosts').toBeVisible()
    const top = await settledTop(chip)
    const first = await postsByItself(page, 'a line of MEW’s own, unasked, mid-hover')
    await holds(page, chip, top, first, 'pointer')
    const second = await postsByItself(page, 'a second line, still under a resting pointer')
    await holds(page, chip, top, second, 'pointer')
    await page.mouse.move(2, 2)
    await expect(ghosts(page), 'the pointer left: the ghosts go').toHaveCount(0)
    await atEnd(page)

    /* keyboard focus is the hover's twin */
    await chip.focus()
    await expect(ghosts(page).first(), 'focus draws the ghosts').toBeVisible()
    const focusedTop = await settledTop(chip)
    const nudge = await postsByItself(page, "a tick's nudge, while focus rests on the chip")
    await holds(page, chip, focusedTop, nudge, 'focus')
    await chip.evaluate((e) => (e as HTMLElement).blur())
    await expect(ghosts(page), 'blurred: the ghosts go').toHaveCount(0)
    await atEnd(page)

    /* the owner's own line follows at once, with the pointer still resting on the chip */
    await chip.hover()
    await expect(ghosts(page).first()).toBeVisible()
    await postsByItself(page, 'held, as before')
    const composer = page.getByLabel('compose message to MEW')
    await composer.focus()
    await composer.fill('what is next today')
    await composer.press('Enter')
    const mine = page.locator('.session-scroll [data-msg]', { hasText: 'what is next today' })
    await expect(mine).toHaveCount(1)
    await atEnd(page)

    expect(pageErrors, 'page errors').toEqual([])
    expect(refused, 'requests to another host').toEqual([])
  })
})
