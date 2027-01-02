/* #291 J7 E2E: the backup side MEW needs only now and then (what it says about
   this device's copy and its backups, Settings' restore picker) rides a chunk
   of its own (backupCare), which the start loads once the week is on screen.
   Cut off on its way, the restore picker says in its own status line that a
   reload brings it; with the route let through, a reload brings the picker's
   own line (lazy-load rule 7: the picker's line is a status line, so it
   carries no chip). Keyless, fixed clock, fresh seed (the construction every
   spec here shares). */

import { test, expect, type Page } from '@playwright/test'
import { boot } from './helpers'

/* every request for the chunk, the loader's fresh-URL retry (`?retry=N`)
   included: the chunk is gone until the route lets it through */
const BACKUP_CHUNK = /\/assets\/backupCare-[\w-]+\.js/
/* lazy-load rule 7: the line says what stays and that a reload brings it */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i

const RELOAD =
  "MEW's notes on your backups are one reload away: reloading MEW brings them, and your week and chats stay as they are."
const UNREAD = 'That file reads as something other than a MEW backup, so your week stays as it is.'
/* JSON that holds no MEW backup: the picker changes nothing and says so */
const NOT_A_BACKUP = {
  name: 'calendar-export.json',
  mimeType: 'application/json',
  buffer: Buffer.from('{"calendar":"an export of something else"}'),
}

async function pickInSettings(page: Page) {
  await page.getByRole('button', { name: 'settings', exact: true }).click()
  await page
    .locator('input[type="file"][accept=".json,application/json"]')
    .setInputFiles(NOT_A_BACKUP)
  return page.locator('.restore-note')
}

test('the backup chunk cut off on its way: the picker says a reload brings them, and after a reload it says its own line', async ({
  page,
}) => {
  let offline = true
  let fetched = 0
  await page.route(BACKUP_CHUNK, (route) => {
    fetched++
    return offline ? route.abort('internetdisconnected') : route.continue()
  })
  await boot(page)

  const note = await pickInSettings(page)
  await expect(note).toHaveText(RELOAD)
  expect(await note.textContent()).not.toMatch(NEGATION)
  expect(fetched).toBeGreaterThanOrEqual(1)

  /* the way back: the route let through, a reload brings the lines */
  offline = false
  await page.reload()
  await expect(page.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.ob-scrim')).toHaveCount(0)
  await expect(await pickInSettings(page)).toHaveText(UNREAD)
})
