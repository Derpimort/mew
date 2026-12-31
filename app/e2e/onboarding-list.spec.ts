/* Task 90: the onboarding box places the list the owner typed, in the built app.
   A fresh profile, keyless, walks to step 3, types the walk's five-item list
   into the box and sends it: every item lands on today, at the length it was
   given. Task 73 sends the box's text the way "plan my day: …" goes; this
   holds it end to end. The stored blocks are read after the send, and only
   the ones it added count, so the first-run week underneath changes nothing. */

import { test, expect, type Page } from '@playwright/test'
import { boot } from './helpers'

type Row = Record<string, unknown>

const LIST = 'paperwork 1h, team sync 30m, fitness 40 min, partner time 1h, personal time 2h'
const LANDED = [
  ['fitness', 40],
  ['paperwork', 60],
  ['partner time', 60],
  ['personal time', 120],
  ['team sync', 30],
]

/** every stored block, as IndexedDB holds it */
const stored = (p: Page) =>
  p.evaluate(
    () =>
      new Promise<Row[]>((done, fail) => {
        const open = indexedDB.open('mew')
        open.onerror = () => fail(open.error)
        open.onsuccess = () => {
          const db = open.result
          const all = db.transaction('blocks', 'readonly').objectStore('blocks').getAll()
          all.onerror = () => fail(all.error)
          all.onsuccess = () => {
            db.close()
            done(all.result as Row[])
          }
        }
      })
  )

test('the onboarding box lands the five-item list on today, keyless', async ({ page }) => {
  await boot(page, { skipOnboarding: false })
  const card = page.locator('.ob-card')
  const primary = card.locator('.ob-nav .btn-primary')

  // the concept tour: Focus → Week → Talk → Start
  await expect(card.getByText('Focus dial')).toBeVisible()
  await primary.click()
  await expect(card.getByText('Week grid')).toBeVisible()
  await primary.click()
  await expect(card.getByText('Talk to schedule')).toBeVisible()
  await primary.click()

  // keys and calendar: later on both
  await expect(card.getByText(/Step 1 of 3/i)).toBeVisible()
  await card.getByRole('button', { name: /later — stay keyless/i }).click()
  await expect(card.getByText(/Step 2 of 3/i)).toBeVisible()
  await card.getByRole('button', { name: /later — stay local-only/i }).click()

  // step 3: the owner's own list in the box, sent as typed
  await expect(card.getByText(/Step 3 of 3/i)).toBeVisible()
  const before = new Set((await stored(page)).map((b) => String(b.id)))
  const today = await page.evaluate(() => {
    const d = new Date()
    const two = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
  })
  await card.getByLabel('your first braindump').fill(LIST)
  await card.getByRole('button', { name: /plan my day/i }).click()
  await expect(page.locator('.ob-scrim')).toHaveCount(0, { timeout: 5_000 })
  await expect(page.locator('.mew-thinking')).toHaveCount(0, { timeout: 15_000 })

  // every item is on today, at its length
  await expect
    .poll(
      async () =>
        (await stored(page))
          .filter((b) => !before.has(String(b.id)) && !b.placedBy)
          .map((b) => [
            String(b.title).toLowerCase(),
            b.dayKey === today ? 'today' : String(b.dayKey),
            Number(b.endMin) - Number(b.startMin),
          ])
          .sort(),
      { timeout: 15_000 }
    )
    .toEqual(LANDED.map(([title, min]) => [title, 'today', min]))
})
