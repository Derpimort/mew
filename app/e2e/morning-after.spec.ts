/* The morning after, in the built app: a MEW left open overnight (the
   desktop's normal state) opens the morning with lines that are true that
   morning. Quiet hours (18:30–08:30) queue what MEW makes at night; at 08:30
   the queue posts, checked against the morning first.

   The clock is a shifted Date, not the URL clock: the store starts its day
   from the page's own Date, so `?d=` on another day rolls at the first tick,
   and Playwright's page.clock holds the loading screen (its timers move only
   when stepped). So the page's Date runs on real time plus an offset kept in
   localStorage, and the night is a jump forward, like a lid closed. The app
   ticks every 5 s and makes one nudge a tick, so the waits below are ticks. */

import { expect, test, type Page } from '@playwright/test'

const OFFSET_KEY = '__e2eClockOffset'
const WED_NIGHT = new Date(2026, 8, 16, 23, 55).getTime() // a Wednesday
const THU_MORNING = new Date(2026, 8, 17, 8, 29, 40).getTime()
const MORNING_SETTLE_CHUNK = /\/assets\/morningSettle-[\w-]+\.js/
const MORNING_RELOAD =
  'Your morning notes are one reload away: reloading MEW brings back the brief, wrap and weekly invite, with your week and chats as they are.'

/** The page's Date, `startAt` from the first load on, real time after. */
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

/** The night passes: the page's clock jumps to `to`. */
async function jumpTo(page: Page, to: number) {
  await page.evaluate(
    ({ key, to }) =>
      localStorage.setItem(key, String(Number(localStorage.getItem(key)) + (to - Date.now()))),
    { key: OFFSET_KEY, to }
  )
}

const composer = (page: Page) => page.locator('.prompt-row textarea')
const mewRows = (page: Page, text: string) =>
  page.locator('[data-msg]:has(.p-mew)', { hasText: text })
const nudgeRows = (page: Page, type: string) =>
  page.locator('.tui-nudge', { hasText: `nudge/${type}` })

test('the morning after: what MEW queued overnight posts at 08:30 true that morning', async ({
  page,
}) => {
  test.setTimeout(150_000)
  await shiftedClock(page, WED_NIGHT)
  await page.goto('/')
  await expect(page.locator('.nx-stage')).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.ob-scrim')).toBeVisible({ timeout: 15_000 })
  await page.getByRole('button', { name: 'Skip all' }).click()
  await expect(page.locator('.ob-scrim')).toHaveCount(0, { timeout: 5_000 })

  /* Wednesday 23:55: letters waits at 21:00, open */
  await composer(page).fill('add letters at 9pm')
  await composer(page).press('Enter')
  await expect(mewRows(page, 'letters').last()).toBeVisible()
  /* eight ticks of the night: the wind-down and the morning's nudges queue */
  await page.waitForTimeout(40_000)
  await expect(nudgeRows(page, 'close-loop')).toHaveCount(0) // quiet: queued, unsaid

  /* the night passes; 08:30 Thursday ends quiet hours and the queue posts */
  await jumpTo(page, THU_MORNING)
  const carry = nudgeRows(page, 'close-loop')
  await expect(carry).toHaveCount(1, { timeout: 45_000 })
  await page.waitForTimeout(6_000) // one tick more: everything 08:30 makes is in

  /* read once, all of it: what posted at 08:30 */
  await expect(carry).toContainText("letters isn't done — shall it live today at")
  await expect(carry).not.toContainText('tonight')
  await expect(nudgeRows(page, 'evening-wrap')).toHaveCount(0)
  await expect(nudgeRows(page, 'debrief')).toHaveCount(0)
  await expect(nudgeRows(page, 'morning-brief')).toHaveCount(1)
  expect(await nudgeRows(page, 'right-size').count()).toBeLessThanOrEqual(1)

  /* the carry-over's tap holds it today, in the morning's words; the chip's
     name carries the block it moves (task 92) */
  const chip = carry.getByRole('button', { name: /^today at \d{1,2}:\d\d: letters$/i })
  const time = ((await chip.textContent()) ?? '').match(/\d{1,2}:\d\d/)![0]
  await chip.click()
  const receipt = mewRows(page, `Held — letters lives today at ${time}.`)
  await expect(receipt).toHaveCount(1)
  await expect(receipt).not.toContainText('tonight')
})

test('the morning settle chunk cut off says what a reload brings; the chip brings the next start', async ({
  page,
}) => {
  test.setTimeout(150_000)
  let offline = true
  let fetched = 0
  await page.route(MORNING_SETTLE_CHUNK, (route) => {
    fetched++
    return offline ? route.abort('internetdisconnected') : route.continue()
  })
  await shiftedClock(page, WED_NIGHT)
  await page.goto('/')
  await expect(page.locator('.nx-stage')).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.ob-scrim')).toBeVisible({ timeout: 15_000 })
  await page.getByRole('button', { name: 'Skip all' }).click()
  await expect(page.locator('.ob-scrim')).toHaveCount(0, { timeout: 5_000 })

  await composer(page).fill('add letters at 9pm')
  await composer(page).press('Enter')
  await expect(mewRows(page, 'letters').last()).toBeVisible()
  await page.waitForTimeout(40_000)
  await expect(nudgeRows(page, 'close-loop')).toHaveCount(0)

  await jumpTo(page, THU_MORNING)
  const reload = nudgeRows(page, 'reload')
  await expect(reload).toHaveCount(1, { timeout: 45_000 })
  await expect(reload.locator('p')).toHaveText(MORNING_RELOAD)
  await expect(nudgeRows(page, 'morning-brief')).toHaveCount(0)
  await expect(nudgeRows(page, 'close-loop')).toHaveCount(0)
  expect(fetched).toBeGreaterThanOrEqual(1)

  offline = false
  const loaded = page.waitForEvent('load')
  await reload.getByRole('button', { name: 'reload MEW' }).click()
  await loaded
  await expect(page.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.ob-scrim')).toHaveCount(0)
  await expect(nudgeRows(page, 'morning-brief')).toHaveCount(1, { timeout: 45_000 })
  await expect(nudgeRows(page, 'close-loop')).toHaveCount(0)
  await expect(reload).toContainText('✓ reload MEW')
})
