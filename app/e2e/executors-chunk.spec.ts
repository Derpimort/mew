/* PERF 25 E2E (task 204): the tool executors (state/executors.ts: the 28
   exec* functions every tool call runs, and the helpers only they use) ride
   their own chunk, which hydrate starts at idle once the week is on screen,
   against the built app. With the chunk cut off, a line that acts gets one
   chat line that a reload brings it, with the 'reload MEW' chip; the line
   stays in the chat and the week stays as it is. With the route let through,
   the chip reloads MEW and the same line places both blocks (lazy-load rule
   7). Keyless, fixed clock, fresh seed (the construction every spec here
   shares). */

import { test, expect, type Page } from '@playwright/test'
import { boot } from './helpers'

/* every request for the chunk, the loader's fresh-URL retry included: the
   chunk is gone until the route lets it through */
const EXECUTORS_CHUNK = /\/assets\/executors-[\w-]+\.js/
/* lazy-load rule 7: the line says what stays and that a reload brings it */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i
const RELOAD_LINE =
  /^acting on that is one reload away: reloading mew brings it, and your week and chats stay as they are\.$/i
const TWO = 'add fitness at 7am and paperwork at 3pm'

const reloadOffer = (page: Page) => page.locator('.tui-nudge', { hasText: 'nudge/reload' })

async function say(page: Page, line: string) {
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(line)
  await box.press('Enter')
}

test.describe("PERF 25 — the tool executors' chunk, cut off", () => {
  test('a line that acts says a reload brings it, keeps the line and places nothing; after the chip the same line places both blocks', async ({
    page,
  }) => {
    let offline = true
    let fetched = 0
    await page.route(EXECUTORS_CHUNK, (route) => {
      fetched++
      return offline ? route.abort('internetdisconnected') : route.continue()
    })
    await boot(page)
    const log = page.locator('.session-scroll .log')
    /* the start's idle ask has been made (and cut off) */
    await expect.poll(() => fetched).toBeGreaterThanOrEqual(1)

    /* the line with the chunk cut off: one reload line, the line kept, nothing held */
    await say(page, TWO)
    await expect(reloadOffer(page)).toHaveCount(1)
    const line = reloadOffer(page).locator('p')
    await expect(line).toHaveText(RELOAD_LINE)
    expect(await line.textContent()).not.toMatch(NEGATION)
    await expect(log.getByText(TWO, { exact: true })).toHaveCount(1)
    await expect(log.getByText(/held for fitness/i)).toHaveCount(0)
    await expect(log.getByText(/held for paperwork/i)).toHaveCount(0)
    /* the start's ask and the line's fresh-URL retry */
    expect(fetched).toBeGreaterThanOrEqual(2)

    /* the way back: the route let through, the chip saves and reloads, and
       hydrate's idle start fetches the chunk once */
    offline = false
    const before = fetched
    const loaded = page.waitForEvent('load')
    await reloadOffer(page).getByRole('button', { name: 'reload MEW' }).click()
    await loaded
    await expect(page.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
    await expect(page.locator('.ob-scrim')).toHaveCount(0)
    await expect(reloadOffer(page)).toContainText('✓ reload MEW')
    await expect.poll(() => fetched).toBe(before + 1)
    /* the line typed before the reload is still in the chat */
    await expect(log.getByText(TWO, { exact: true })).toHaveCount(1)

    /* the same line now acts: both blocks are held */
    await say(page, TWO)
    await expect(log.getByText(/held for fitness/i)).toBeVisible()
    await expect(log.getByText(/held for paperwork/i)).toBeVisible()
  })
})
