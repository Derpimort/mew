/* PERF 16 E2E (task 135): DS-1's answers to the desktop's restore offer
   ("bring it back", "start fresh", "try again now") load in their own chunk
   (state/backupCare.ts), against the built app. The shell is a stand-in at
   window.__TAURI__ (as desktop-chunk.spec.ts has it), with a backup on its
   disk, so a first start offers it. With the chunk cut off, a tap on "bring
   it back" gives one chat line that a reload brings the answers, with the
   'reload MEW' chip; the offer stays open and nothing is written. With the
   route let through, the chip reloads MEW and the same offer brings the
   backup back (lazy-load rule 7). Keyless, fixed clock, fresh seed (the
   construction every spec here shares). */

import { test, expect, type Page } from '@playwright/test'
import { boot } from './helpers'

/* every request for the chunk, the loader's fresh-URL retry included: the
   chunk is gone until the route lets it through */
const ANSWERS_CHUNK = /\/assets\/backupCare-[\w-]+\.js/
/* lazy-load rule 7: the line says what stays and that a reload brings it */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i
const THEIR_WEEK = JSON.stringify({
  blocks: [],
  captures: [],
  chat: [],
  memory: [],
  settings: null,
})

const reloadOffer = (page: Page) => page.locator('.tui-nudge', { hasText: 'nudge/reload' })
const restoreOffer = (page: Page) => page.locator('.tui-nudge', { hasText: 'nudge/restore' })

/** The shell at its window.__TAURI__ seam, before the first script runs; what
    the app writes through it is counted on window.__shellWrites. A reload
    starts it again with the same disk. */
function stubShell(backup: string) {
  const files = new Map([['MEW/mew-backup.json', backup]])
  const w = window as unknown as Record<string, unknown>
  w.__shellWrites = 0
  w.__TAURI_INTERNALS__ = {}
  w.__TAURI__ = {
    fs: {
      mkdir: async () => {},
      writeTextFile: async (p: string, text: string) => {
        files.set(p, text)
        w.__shellWrites = (w.__shellWrites as number) + 1
      },
      readTextFile: async (p: string) => {
        const text = files.get(p)
        if (text === undefined) throw new Error(`ENOENT: ${p}`)
        return text
      },
      readDir: async (dir: string) =>
        [...files.keys()]
          .filter((p) => p.startsWith(`${dir}/`))
          .map((p) => ({ name: p.slice(dir.length + 1) })),
      remove: async (p: string) => void files.delete(p),
    },
    path: {
      BaseDirectory: { Document: 6 },
      documentDir: async () => '/home/user/Documents',
      join: async (...parts: string[]) => parts.join('/'),
    },
    opener: { openPath: async () => {}, openUrl: async () => {} },
    window: { getCurrentWindow: () => ({ onCloseRequested: async () => () => {} }) },
    core: { invoke: async (cmd: string) => (cmd === 'brain_status' ? '' : null) },
    event: { listen: async () => () => {} },
  }
}

const shellWrites = (page: Page) =>
  page.evaluate(() => (window as unknown as { __shellWrites: number }).__shellWrites)

test.describe("PERF 16 — the restore offer's answers, cut off", () => {
  test('a tap says a reload brings them, the offer stays open, and after the chip the same offer brings the backup back', async ({
    page,
  }) => {
    let offline = true
    let fetched = 0
    await page.route(ANSWERS_CHUNK, (route) => {
      fetched++
      return offline ? route.abort('internetdisconnected') : route.continue()
    })
    await page.addInitScript(stubShell, THEIR_WEEK)
    await boot(page)

    /* the first start offers the backup on disk */
    await expect(restoreOffer(page)).toHaveCount(1)
    await expect(restoreOffer(page)).toContainText('want me to bring it back?')
    const writesBefore = await shellWrites(page)

    /* "bring it back" with the answers cut off */
    await restoreOffer(page).getByRole('button', { name: 'bring it back' }).click()
    await expect(reloadOffer(page)).toHaveCount(1)
    const line = reloadOffer(page).locator('p')
    await expect(line).toHaveText(
      'the answers to the backup offer are one reload away: reloading mew brings them, and the offer stays open, with your week and chats as they are.'
    )
    expect(await line.textContent()).not.toMatch(NEGATION)
    expect(fetched).toBeGreaterThan(0)
    /* the offer is open as it was, and nothing was tried on the disk */
    await expect(restoreOffer(page).getByRole('button', { name: 'bring it back' })).toBeVisible()
    await expect(restoreOffer(page).getByRole('button', { name: 'start fresh' })).toBeVisible()
    expect(await shellWrites(page)).toBe(writesBefore)

    /* the way back: the route let through, the chip saves and reloads */
    offline = false
    const before = fetched
    const loaded = page.waitForEvent('load')
    await reloadOffer(page).getByRole('button', { name: 'reload mew' }).click()
    await loaded
    await expect(page.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
    await expect(reloadOffer(page)).toContainText('✓ reload mew')
    expect(fetched).toBe(before + 1)

    /* the same offer, still open, brings the backup back (its week and
       chat take this profile's place, and the receipt follows) */
    await restoreOffer(page).getByRole('button', { name: 'bring it back' }).click()
    await expect(page.getByText(/the week, captures, chat, and memory are back/i)).toBeVisible()
  })
})
