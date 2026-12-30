/* PERF 1 E2E: parts of MEW that load on first use, against the built app, so
   each chunk really is cold on its first open. The command palette's chunk is
   held back while keys are typed, then let through; the weekly review opens
   from its offer chip on a Friday evening; a palette chunk that can't load
   says so in one line and the next press opens it. Keyless, fixed clock,
   fresh seed (the construction every spec here shares). */

import { test, expect, type Page } from '@playwright/test'
import { boot } from './helpers'

const PALETTE_CHUNK = /\/assets\/CommandPalette-[\w-]+\.js$/

const palette = (page: Page) => page.getByRole('dialog', { name: 'Command palette' })
const composer = (page: Page) => page.locator('.prompt-row textarea')

test.describe('PERF 1 — first use with the chunk cold', () => {
  test('the palette opens on the first hotkey press and takes the keys typed meanwhile', async ({
    page,
  }) => {
    /* hold the palette's chunk until the keys below are typed */
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    let fetched = 0
    await page.route(PALETTE_CHUNK, async (route) => {
      fetched++
      await held
      await route.continue()
    })
    await boot(page)
    /* focus sits in the composer: the typed keys must reach the palette, not it */
    await composer(page).focus()

    await page.keyboard.press('ControlOrMeta+k')
    await page.keyboard.type('dek')
    await page.keyboard.press('Backspace')
    await page.keyboard.type('ck')
    await expect.poll(() => fetched).toBe(1)
    await expect(palette(page)).toHaveCount(0) // still on its way

    release()
    const input = palette(page).locator('.cmdk-input')
    await expect(input).toHaveValue('deck')
    await expect(input).toBeFocused()
    await page.keyboard.type('s') // typing goes on where it left off
    await expect(input).toHaveValue('decks')
    await expect(composer(page)).toHaveValue('')

    /* Esc closes it; the next open is instant and starts empty */
    await page.keyboard.press('Escape')
    await expect(palette(page)).toHaveCount(0)
    await page.keyboard.press('ControlOrMeta+k')
    await expect(palette(page).locator('.cmdk-input')).toHaveValue('')
    expect(fetched).toBe(1)
  })

  test('the weekly review opens from its chip', async ({ page }) => {
    /* Friday 2026-06-12 at 18:15: after the 17:30 wrap, so the boot tick offers
       the review; the seed's "Rest — earned" block is running */
    await boot(page, { at: '?d=2026-06-12&t=18:15' })
    const offer = page.locator('.tui-nudge', { hasText: 'nudge/weekly-review' })
    await expect(offer).toHaveCount(1)
    await offer.getByRole('button', { name: 'show me' }).click()
    const review = page.getByRole('dialog', { name: 'your week in review' })
    await expect(review).toBeVisible()
    await expect(review.getByText('celebrate what you finished')).toBeVisible()
  })

  test('a palette that cannot load says so once, and the next press opens it', async ({ page }) => {
    let offline = true
    await page.route(PALETTE_CHUNK, (route) =>
      offline ? route.abort('internetdisconnected') : route.continue()
    )
    await boot(page)
    const line = page.getByText(/^The command palette opens as soon as you.re back online/)

    await page.keyboard.press('ControlOrMeta+k')
    await expect(line).toHaveCount(1)
    await expect(palette(page)).toHaveCount(0)

    offline = false
    await page.keyboard.press('ControlOrMeta+k')
    await expect(palette(page)).toBeVisible()
    await expect(line).toHaveCount(1)
  })
})
