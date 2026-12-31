/* Task 92 (F, G): the Week's moves by keys alone, read from the built app.

   F1. Shift+Alt+↑/↓ move a block's start a quarter hour, its end staying:
       the key pair of the top grip. At the 15-minute floor the Week says so.
   F2. A block given focus by keys shows the card a pointer's dwell shows,
       beside it, and the card goes when focus leaves the grid.
   F3. A block at the shown week's edge: the first Shift+→ (or ←) says that
       is the edge and that the same key again moves it on; the second moves
       it to next (or last) week's first (or last) day, the Week pages there
       and focus follows it.
   G.  The block card's Move moves the block at once, and its receipt offers
       two other free times. Tab reaches them; a chip with focus draws its
       move in the Week, and its Enter moves the block there.

   Everything the proof asks of the app is done by keys. Setting up is not
   (the tour's "Skip all" and the Week switch are clicked, as in
   week-keyboard.spec.ts), and the first stop on the grid is given focus by
   script, then moved by keys, so focus is keyboard focus. The clock: one
   shifted Date for the context, a Wednesday at 09:40, with the sample
   week. Every non-local host is refused; 0 page errors. Written while local
   runs were paused: CI's e2e job is its first run. */

import { test, expect, type BrowserContext, type Page } from '@playwright/test'
import { boot } from './helpers'

/** a Wednesday, 09:40 */
const WEDNESDAY = new Date(2026, 5, 10, 9, 40).getTime()
const TODAY = '2026-06-10'
const SUNDAY = '2026-06-14'
const NEXT_MONDAY = '2026-06-15'

/** one Date for every page of the context, running from the Wednesday on */
const oneClock = (context: BrowserContext) =>
  context.addInitScript({
    content: `(() => {
  const Real = Date
  const shift = ${WEDNESDAY} - ${Date.now()}
  const now = () => Real.now() + shift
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

const activeLabel = (page: Page) =>
  page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '')

async function expectFocus(page: Page, re: RegExp) {
  await expect.poll(() => activeLabel(page), { message: `focus should read ${re}` }).toMatch(re)
}

/** walk the grid's roving focus by arrows until the label matches `re` */
async function arrowTo(page: Page, re: RegExp, max = 40) {
  for (let i = 0; i < max; i++) {
    if (re.test(await activeLabel(page))) return
    await page.keyboard.press('ArrowDown')
    await page.waitForTimeout(60) // the roving refocus rides a frame
  }
  expect(re.test(await activeLabel(page)), `never arrowed to ${re}`).toBe(true)
}

/** "Reply to Sam, 14:30 to 15:00" → the title and the two times */
function spanOf(label: string) {
  const m = /^(.*), (\d{1,2}:\d\d) to (\d{1,2}:\d\d)/.exec(label)
  expect(m, `a block's label: ${label}`).not.toBeNull()
  return { title: m![1], start: m![2], end: m![3] }
}
const minOf = (t: string) => Number(t.split(':')[0]) * 60 + Number(t.split(':')[1])
const timeOf = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const live = (page: Page) => page.locator('[data-wk-live]')
const tileIn = (page: Page, dayKey: string, title: string) =>
  page.locator(`[data-daykey="${dayKey}"] .nxb-blk[aria-label^="${title}, "]`)

/** the grid's one stop, given focus, then one key so focus is the keyboard's */
async function intoGrid(page: Page) {
  await page.locator('.seg2 button', { hasText: 'Week' }).click()
  await expect(page.locator('.nxb-blk').first()).toBeVisible()
  await page.focus('.nxb-blk[tabindex="0"]')
  await page.keyboard.press('ArrowDown')
  await page.waitForTimeout(80)
}

test.describe('keys: the Week’s moves (task 92, F and G)', () => {
  test.describe.configure({ timeout: 120_000 })
  let refused: string[] = []
  const pageErrors: string[] = []
  test.beforeEach(async ({ context, page }) => {
    await oneClock(context)
    refused = await localOnly(context)
    pageErrors.length = 0
    page.on('pageerror', (e) => pageErrors.push(e.message))
    await boot(page, { at: '' })
    await intoGrid(page)
  })
  test.afterEach(() => {
    expect(pageErrors, 'page errors').toEqual([])
    test
      .info()
      .annotations.push({ type: 'refused outside requests', description: String(refused.length) })
  })

  test('F1: Shift+Alt+↑/↓ move the start a quarter hour, the end stays; the floor is said', async ({
    page,
  }) => {
    await arrowTo(page, /^Reply to Sam, /)
    const { start, end } = spanOf(await activeLabel(page))
    const s0 = minOf(start)
    const e0 = minOf(end)
    test.info().annotations.push({ type: 'the block', description: `${start} to ${end}` })

    await page.keyboard.press('Shift+Alt+ArrowUp')
    await expectFocus(page, new RegExp(`^Reply to Sam, ${timeOf(s0 - 15)} to ${end}`))
    await expect(live(page)).toHaveText(`Reply to Sam, now ${timeOf(s0 - 15)} to ${end}`)

    await page.keyboard.press('Shift+Alt+ArrowDown')
    await expectFocus(page, new RegExp(`^Reply to Sam, ${start} to ${end}`))

    /* later, a quarter hour at a time, to the 15-minute floor */
    let at = s0
    while (e0 - at > 15) {
      await page.keyboard.press('Shift+Alt+ArrowDown')
      at = Math.min(at + 15, e0 - 15)
      await expectFocus(page, new RegExp(`^Reply to Sam, ${timeOf(at)} to ${end}`))
    }
    await page.keyboard.press('Shift+Alt+ArrowDown')
    await expect(live(page)).toHaveText('Reply to Sam is already at its smallest — 15 minutes')
    await expectFocus(page, new RegExp(`^Reply to Sam, ${timeOf(e0 - 15)} to ${end}`))
  })

  test('F2: a block given focus by keys shows its card beside it; leaving the grid takes it away', async ({
    page,
  }) => {
    const card = page.locator('.wk-preview')
    for (let i = 0; i < 3; i++) {
      const { title, start, end } = spanOf(await activeLabel(page))
      await expect(card.locator('.wk-preview-t')).toHaveText(new RegExp(`^(✓ )?${esc(title)}$`))
      await expect(card.locator('.wk-preview-m')).toHaveText(new RegExp(`^${start}–${end}`))
      /* beside the block, not over it */
      const tile = await page.evaluate(() =>
        (document.activeElement as HTMLElement).getBoundingClientRect().toJSON()
      )
      const box = (await card.boundingBox())!
      const apart = box.x >= tile.right || box.x + box.width <= tile.left
      expect(apart, `the card beside ${title}`).toBe(true)
      await page.keyboard.press('ArrowDown')
      await page.waitForTimeout(80)
    }
    await page.keyboard.press('Tab')
    await expect(card, 'focus left the grid: no card').toHaveCount(0)
  })

  test('F3: at the week’s edge the same key again moves a block to next week, and back', async ({
    page,
  }) => {
    await arrowTo(page, /^Reply to Sam, /)
    const { start, end } = spanOf(await activeLabel(page))
    /* to the week's last day, a day at a time */
    for (const day of ['2026-06-11', '2026-06-12', '2026-06-13', SUNDAY]) {
      await page.keyboard.press('Shift+ArrowRight')
      await expect(tileIn(page, day, 'Reply to Sam')).toHaveCount(1)
      await expectFocus(page, /^Reply to Sam, /)
    }

    await page.keyboard.press('Shift+ArrowRight')
    await expect(live(page)).toHaveText(
      "that's the edge of this week — Reply to Sam stays on sunday; the same key again moves it to monday next week"
    )
    await expect(tileIn(page, SUNDAY, 'Reply to Sam'), 'the offer moves nothing').toHaveCount(1)

    await page.keyboard.press('Shift+ArrowRight')
    await expect(live(page)).toHaveText(
      `Reply to Sam, ${start} to ${end}, moved to monday next week at ${start}`
    )
    await expect(page.locator('.wk-label')).toHaveText(/^week of /)
    await expect(tileIn(page, NEXT_MONDAY, 'Reply to Sam')).toHaveCount(1)
    await expectFocus(page, new RegExp(`^Reply to Sam, ${start} to ${end}`))

    /* and back: the start of that week */
    await page.keyboard.press('Shift+ArrowLeft')
    await expect(live(page)).toHaveText(
      "that's the start of this week — Reply to Sam stays on monday; the same key again moves it to sunday last week"
    )
    await page.keyboard.press('Shift+ArrowLeft')
    await expect(live(page)).toHaveText(
      `Reply to Sam, ${start} to ${end}, moved to sunday last week at ${start}`
    )
    await expect(page.locator('.wk-label')).toHaveText('this week')
    await expect(tileIn(page, SUNDAY, 'Reply to Sam')).toHaveCount(1)
    await expectFocus(page, new RegExp(`^Reply to Sam, ${start} to ${end}`))
  })

  test('G: the card’s Move moves at once; Tab reaches two other times, one draws its move, Enter takes it', async ({
    page,
  }) => {
    await arrowTo(page, /^Reply to Sam, /)
    const { start, end } = spanOf(await activeLabel(page))
    const length = minOf(end) - minOf(start)

    /* the card, by Enter; its Move, by Tab */
    await page.keyboard.press('Enter')
    let text = ''
    for (let i = 0; i < 20 && text !== 'Move'; i++) {
      await page.keyboard.press('Tab')
      text = await page.evaluate(() => (document.activeElement as HTMLElement).innerText.trim())
    }
    expect(text, 'Tab reaches the card’s Move').toBe('Move')
    await page.keyboard.press('Enter')

    const log = page.locator('.session-scroll .log')
    const receipt = log
      .locator('[data-msg]')
      .filter({ hasText: /Moved — Reply to Sam now lives (today|tomorrow) at / })
      .last()
    await expect(receipt).toContainText('Two other free times are one tap away on screen.')
    await expect(live(page)).toHaveText(/^Reply to Sam, moved to /)
    const receiptId = await receipt.getAttribute('data-msg')

    /* Tab on from where focus went back, to the receipt's first time */
    let chip = ''
    for (let i = 0; i < 150 && !chip; i++) {
      await page.keyboard.press('Tab')
      chip = await page.evaluate((id) => {
        const el = document.activeElement
        const inReceipt = el?.closest('[data-msg]')?.getAttribute('data-msg') === id
        return inReceipt ? (el?.getAttribute('aria-label') ?? '') : ''
      }, receiptId)
    }
    test.info().annotations.push({ type: 'the first time', description: chip })
    const m = /^choose (today|tomorrow) at (\d{1,2}:\d\d)$/.exec(chip)
    expect(m, `a time chip in the receipt: "${chip}"`).not.toBeNull()
    const day = m![1] === 'today' ? TODAY : '2026-06-11'
    const to = m![2]

    /* with focus, the chip draws its move in the Week */
    const ghost = page
      .locator(`[data-daykey="${day}"] .wk-preview-ghost[data-ghost="move"]`)
      .filter({ hasText: 'Reply to Sam' })
    await expect(ghost).toBeVisible()

    await page.keyboard.press('Enter')
    const toEnd = timeOf(minOf(to) + length)
    await expect(tileIn(page, day, `Reply to Sam`)).toHaveAttribute(
      'aria-label',
      new RegExp(`^Reply to Sam, ${to} to ${toEnd}`)
    )
    await expect(
      log
        .locator(`[data-msg="${receiptId}"]`)
        .getByRole('button', { name: `${m![1]} at ${to} — picked` })
    ).toHaveCount(1)
    await expect(ghost, 'the drawing goes with the tap').toHaveCount(0)
  })
})
