/* PERF 23 E2E: the life receipt and its put-back lines ride lifeLines. A rule
   made while the chunk is out keeps the exact eager receipt and its synchronous
   retag. The chip waits for the lines: cut off, it says a reload brings them
   and changes nothing; let through, the same tap puts the block back. */

import { test, expect, type Page } from '@playwright/test'
import { boot } from './helpers'

const LIFE_CHUNK = /\/assets\/lifeLines-[\w-]+\.js/
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i
const RELOAD =
  /^the life-counting lines are one reload away: reloading mew brings them, and your blocks stay as they are\.$/i
const reloadOffer = (page: Page) => page.locator('.tui-nudge', { hasText: 'nudge/reload' })

async function say(page: Page, line: string) {
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(line)
  await box.press('Enter')
}

test('the life-line chunk cut off keeps the put-back for a later tap', async ({ page }) => {
  let offline = true
  let fetched = 0
  await page.route(LIFE_CHUNK, (route) => {
    fetched++
    return offline ? route.abort('internetdisconnected') : route.continue()
  })
  await boot(page)
  const log = page.locator('.session-scroll .log')

  await say(page, 'block 17:00 to 17:45 for gaming')
  await expect(log.getByText(/held for gaming/i)).toBeVisible()
  await say(page, 'at least 3h of gaming a week')
  const receipt = log.getByText('I count gaming apart from work now: Gaming.', { exact: true })
  await expect(receipt).toBeVisible()
  await expect.poll(() => fetched).toBeGreaterThanOrEqual(1)

  await receipt.getByRole('button', { name: 'put them back' }).click()
  await expect(reloadOffer(page)).toHaveCount(1)
  const line = reloadOffer(page).locator('p')
  await expect(line).toHaveText(RELOAD)
  expect(await line.textContent()).not.toMatch(NEGATION)
  await expect(log.getByText(/^Put back:/)).toHaveCount(0)

  offline = false
  await receipt.getByRole('button', { name: 'put them back' }).click()
  await expect(
    log.getByText('Put back: Gaming counts as work again, and keeps that tag as yours.', {
      exact: true,
    })
  ).toBeVisible()
})
