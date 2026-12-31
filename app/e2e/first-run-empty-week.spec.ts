/* Task 87, part A (the owner's decision on the first run): "later — an empty
   week" gives one. A brand-new profile walks the concept tour, takes each
   step's "later", then the plan step's "later — an empty week". The Week
   grid then holds no block, and the chat holds MEW's one line that the week
   is the owner's and open, with no claim about a past the owner does not
   have. A reload keeps it so. Keyless, at the fixed clock (helpers.ts). */

import { expect, test, type Page } from '@playwright/test'
import { boot } from './helpers'

/* the words of the store's WEEK_OPEN_LINE (either apostrophe) */
const WEEK_OPEN = /This week is all yours, and it.s open\./
/* what the seed's history would have MEW say: a realistic best, a block that
   keeps rolling, a band that holds, a count of times seen */
const HISTORY = /realistic best|rolled forward|finished there|times? (now|running)|seen \d+ times/i
/* the Week grid is on screen, its seven days drawn, so a count of no block
   is the grid's and never a grid still to mount */
const gridDrawn = (page: Page) => expect(page.locator('.wk-grid .nxb-col')).toHaveCount(7)

test('a fresh profile: "later — an empty week" gives an empty week, and the chat claims no history', async ({
  page,
}) => {
  await boot(page, { skipOnboarding: false })
  const card = page.locator('.ob-card')
  await expect(card).toBeVisible()

  /* the concept tour (onboarding.spec.ts walks the same): Focus → Week →
     Talk → Start */
  const primary = card.locator('.ob-nav .btn-primary')
  await expect(card.getByText('Focus dial')).toBeVisible()
  await primary.click()
  await expect(card.getByText('Week grid')).toBeVisible()
  await primary.click()
  await expect(card.getByText('Talk to schedule')).toBeVisible()
  await primary.click()
  await expect(card.getByText(/Step 1 of 3/i)).toBeVisible()
  await card.getByRole('button', { name: /later — stay keyless/i }).click()
  await expect(card.getByText(/Step 2 of 3/i)).toBeVisible()
  await card.getByRole('button', { name: /later — stay local-only/i }).click()
  await expect(card.getByText(/Step 3 of 3/i)).toBeVisible()
  await card.getByRole('button', { name: /later — an empty week/i }).click()
  await expect(page.locator('.ob-scrim')).toHaveCount(0, { timeout: 5_000 })

  const log = page.locator('.session-scroll .log')
  await expect(log.getByText(WEEK_OPEN)).toBeVisible({ timeout: 10_000 })

  /* the Week grid holds no block, this week or the next */
  await page.locator('.seg2 button', { hasText: 'Week' }).click()
  await gridDrawn(page)
  await expect(page.locator('.nxb-blk')).toHaveCount(0)
  await page.getByRole('button', { name: 'next week' }).dispatchEvent('click')
  await page.waitForTimeout(400)
  await gridDrawn(page)
  await expect(page.locator('.nxb-blk')).toHaveCount(0)

  /* the chat makes no claim about a history (every log the session shows) */
  const said = (await log.allTextContents()).join('\n')
  /* the read holds the chat: the open week's line is in it */
  expect(said, 'the open week’s line is read').toMatch(WEEK_OPEN)
  expect(said, 'no history claimed').not.toMatch(HISTORY)
  expect(said, 'no title of the demo week').not.toMatch(/Q3 deck|Reply to Sam|Inbox sweep/)

  /* the next start keeps it so: the demo week does not come back */
  await page.waitForTimeout(400) // the writes settle before the reload
  await page.reload()
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.ob-scrim')).toHaveCount(0)
  await expect(log.getByText(WEEK_OPEN)).toBeVisible({ timeout: 10_000 })
  await page.locator('.seg2 button', { hasText: 'Week' }).click()
  await gridDrawn(page)
  await expect(page.locator('.nxb-blk')).toHaveCount(0)
})
