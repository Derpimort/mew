/* PERF 16 E2E (task 135), with #291 J7 and task 153: DS-1's desktop restore
   offer rides its own chunk (state/backupCare.ts), its words ("found a
   backup … want me to bring it back?") and its answers ("bring it back",
   "start fresh", "try again now") alike, against the built app. The shell is
   a stand-in at window.__TAURI__ (as desktop-chunk.spec.ts has it), with a
   backup on its disk, so a first start offers it.
   - The chunk cut off at the first start: one chat line says a reload brings
     MEW's notes on your backups, with the 'reload MEW' chip; no offer is said
     and nothing is written. With the route let through, the chip reloads MEW,
     the offer is said once, and it brings the backup back (task 153).
   - The chunk cut off at a later start, with the offer open from the first:
     a tap on "bring it back" gives one chat line that a reload brings the
     answers, with the chip; the offer stays open and nothing is written.
     With the route let through, the chip reloads MEW and the same offer
     brings the backup back.
   Lazy-load rule 7. Keyless, fixed clock, fresh seed (the construction every
   spec here shares). */

import { test, expect, type Page } from '@playwright/test'
import { boot } from './helpers'

/* every request for the chunk, the loader's fresh-URL retry included: the
   chunk is gone until the route lets it through */
const BACKUP_CHUNK = /\/assets\/backupCare-[\w-]+\.js/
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
    the app writes through it is counted on window.__shellWrites. Its disk is
    kept in sessionStorage, so a reload starts it again with the disk the page
    before it left, as a real disk keeps what was written (task 213); the
    files are on window.__disk. */
function stubShell(backup: string) {
  const kept = sessionStorage.getItem('e2e-shell-disk')
  const files = new Map<string, string>(
    kept === null ? [['MEW/mew-backup.json', backup]] : JSON.parse(kept)
  )
  const keep = () => sessionStorage.setItem('e2e-shell-disk', JSON.stringify([...files]))
  keep()
  const w = window as unknown as Record<string, unknown>
  w.__disk = files
  w.__shellWrites = 0
  w.__TAURI_INTERNALS__ = {}
  w.__TAURI__ = {
    fs: {
      mkdir: async () => {},
      writeTextFile: async (p: string, text: string) => {
        files.set(p, text)
        keep()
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
      remove: async (p: string) => {
        files.delete(p)
        keep()
      },
      /* #291 (m2): each copy is written to a temp file, then renamed into place */
      rename: async (from: string, to: string) => {
        const text = files.get(from)
        if (text === undefined) throw new Error(`ENOENT: ${from}`)
        files.delete(from)
        files.set(to, text)
        keep()
      },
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

/* A plain reload aborts a write still on its way (the chip waits for them),
   so the next start is read once the first start's offer and the tour's
   answer are on disk */
const offerOnDisk = (page: Page) =>
  page.waitForFunction(
    () =>
      new Promise<boolean>((done) => {
        const open = indexedDB.open('mew')
        open.onerror = () => done(false)
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction(['chat', 'kv'], 'readonly')
          const chat = tx.objectStore('chat').getAll()
          const settings = tx.objectStore('kv').get('settings')
          tx.oncomplete = () => {
            db.close()
            const rows = chat.result as { nudgeType?: string }[]
            const kv = settings.result as { value?: { hasSeenOnboarding?: boolean } } | undefined
            done(rows.some((m) => m.nudgeType === 'restore') && !!kv?.value?.hasSeenOnboarding)
          }
          tx.onerror = () => {
            db.close()
            done(false)
          }
        }
      }),
    undefined,
    { polling: 100 }
  )

/* the way back: the route let through, the chip saves and reloads */
async function reloadWithTheChunk(page: Page) {
  const loaded = page.waitForEvent('load')
  await reloadOffer(page).getByRole('button', { name: 'reload mew' }).click()
  await loaded
  await expect(page.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(reloadOffer(page)).toContainText('✓ reload MEW')
}

/* the offer brings the backup back: its week and chat take this profile's
   place, and the receipt follows */
async function bringItBack(page: Page) {
  await restoreOffer(page).getByRole('button', { name: 'bring it back' }).click()
  await expect(page.getByText(/the week, captures, chat, and memory are back/i)).toBeVisible()
}

test.describe("PERF 16 — the restore offer's chunk, cut off", () => {
  test('at the first start: one line says a reload brings the notes on your backups, no offer is said, and after the chip the offer is said once and brings the backup back', async ({
    page,
  }) => {
    let offline = true
    let fetched = 0
    await page.route(BACKUP_CHUNK, (route) => {
      fetched++
      return offline ? route.abort('internetdisconnected') : route.continue()
    })
    await page.addInitScript(stubShell, THEIR_WEEK)
    await boot(page)

    /* the offer's words ride the chunk (#291 J7): its place holds the line
       a reload keeps, and the disk is held for the offer */
    await expect(reloadOffer(page)).toHaveCount(1)
    const line = reloadOffer(page).locator('p')
    await expect(line).toHaveText(
      "MEW's notes on your backups are one reload away: reloading MEW brings them, and your week and chats stay as they are."
    )
    expect(await line.textContent()).not.toMatch(NEGATION)
    expect(fetched).toBeGreaterThan(0)
    await expect(restoreOffer(page)).toHaveCount(0)
    expect(await shellWrites(page)).toBe(0)

    offline = false
    const before = fetched
    await reloadWithTheChunk(page)
    expect(fetched).toBe(before + 1)
    /* task 153: the start after the reload says the offer, once */
    await expect(restoreOffer(page)).toHaveCount(1)
    await expect(restoreOffer(page)).toContainText('want me to bring it back?')
    await expect(restoreOffer(page).getByRole('button', { name: 'start fresh' })).toBeVisible()
    await bringItBack(page)
  })

  test('at a later start: a tap says a reload brings the answers, the offer stays open, and after the chip the same offer brings the backup back', async ({
    page,
  }) => {
    let offline = false
    let fetched = 0
    await page.route(BACKUP_CHUNK, (route) => {
      fetched++
      return offline ? route.abort('internetdisconnected') : route.continue()
    })
    await page.addInitScript(stubShell, THEIR_WEEK)
    await boot(page)

    /* the first start offers the backup on disk */
    await expect(restoreOffer(page)).toHaveCount(1)
    await expect(restoreOffer(page)).toContainText('want me to bring it back?')

    /* the next start, with the chunk cut off: the offer is open as it was */
    await offerOnDisk(page)
    offline = true
    await page.reload()
    await expect(page.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
    await expect(restoreOffer(page)).toHaveCount(1)
    const writesBefore = await shellWrites(page)

    /* "bring it back" with the answers cut off */
    const cutFrom = fetched
    await restoreOffer(page).getByRole('button', { name: 'bring it back' }).click()
    await expect(reloadOffer(page)).toHaveCount(1)
    const line = reloadOffer(page).locator('p')
    await expect(line).toHaveText(
      'the answers to the backup offer are one reload away: reloading MEW brings them, and the offer stays open, with your week and chats as they are.'
    )
    expect(await line.textContent()).not.toMatch(NEGATION)
    expect(fetched).toBeGreaterThan(cutFrom)
    /* the offer is open as it was, and nothing was tried on the disk */
    await expect(restoreOffer(page).getByRole('button', { name: 'bring it back' })).toBeVisible()
    await expect(restoreOffer(page).getByRole('button', { name: 'start fresh' })).toBeVisible()
    expect(await shellWrites(page)).toBe(writesBefore)

    offline = false
    const before = fetched
    await reloadWithTheChunk(page)
    expect(fetched).toBe(before + 1)
    await expect(restoreOffer(page)).toHaveCount(1)
    await bringItBack(page)
  })
})
