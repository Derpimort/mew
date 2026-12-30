/* PERF 6 E2E: inside the desktop shell, its calls (adapters/desktopShell.ts)
   load at boot in their own chunk, against the built app. The shell is a
   stand-in at window.__TAURI__ (as scripts/lib/tauri-stub.mjs, the desktop
   proof's, is), with a backup on its disk. A start whose chunk is cut off
   gives one chat line that a reload brings it, with the 'reload MEW' chip, and
   holds the backup as it is; with the route let through, the chip reloads MEW
   and the backup is kept and offered (lazy-load rule 7). Keyless, fixed clock,
   fresh seed (the construction every spec here shares). */

import { test, expect, type Page } from '@playwright/test'
import { boot } from './helpers'

/* every request for the chunk, the loader's fresh-URL retry included: the
   chunk is gone until the route lets it through */
const DESKTOP_CHUNK = /\/assets\/desktopShell-[\w-]+\.js/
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
    starts it again with the disk the page before it left (kept in
    sessionStorage, as a real disk keeps what was written: task 213; the files
    are on window.__disk), and the count that page ended with is kept across it
    as window.__shellWritesBefore. */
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
  const before = sessionStorage.getItem('e2e-shell-writes')
  w.__shellWritesBefore = before === null ? null : Number(before)
  addEventListener('pagehide', () =>
    sessionStorage.setItem('e2e-shell-writes', String(w.__shellWrites))
  )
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

test.describe('PERF 6 — the desktop shell calls, cut off at boot', () => {
  test('one line says a reload brings them, the backup is held, and the chip reloads MEW with them in', async ({
    page,
  }) => {
    let offline = true
    let fetched = 0
    await page.route(DESKTOP_CHUNK, (route) => {
      fetched++
      return offline ? route.abort('internetdisconnected') : route.continue()
    })
    await page.addInitScript(stubShell, THEIR_WEEK)
    await boot(page)

    await expect(reloadOffer(page)).toHaveCount(1)
    const line = reloadOffer(page).locator('p')
    /* a card reads in lower case, with each path and the product's name as
       written (#291, ui/components/cardCase.ts) */
    await expect(line).toHaveText(
      "MEW's desktop side (backups, the tray, updates, sign-in) is one reload away: reloading MEW brings it, and your week and chats stay as they are."
    )
    expect(await line.textContent()).not.toMatch(NEGATION)
    expect(fetched).toBeGreaterThan(0)
    /* the backup on disk is held as it is: nothing offered about it, nothing
       written over it */
    await expect(restoreOffer(page)).toHaveCount(0)
    expect(
      await page.evaluate(() => (window as unknown as { __shellWrites: number }).__shellWrites)
    ).toBe(0)

    /* the way back: the route let through, the chip saves and reloads */
    offline = false
    const before = fetched
    const loaded = page.waitForEvent('load')
    await reloadOffer(page).getByRole('button', { name: 'reload mew' }).click()
    await loaded
    await expect(page.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
    await expect(reloadOffer(page)).toContainText('✓ reload MEW')
    await expect(reloadOffer(page).getByRole('button')).toHaveCount(0)
    /* the start with them in keeps the held backup under a dated name and
       offers it (DS-1's way for a backup that did not open) */
    await expect(restoreOffer(page)).toContainText(
      'your earlier backup is kept as Documents/MEW/mew-backup-kept-'
    )
    /* the page that tapped wrote nothing through the shell before it went:
       the held backup is kept by the start after the reload, which alone
       asks for the chunk again */
    expect(
      await page.evaluate(
        () => (window as unknown as { __shellWritesBefore: number | null }).__shellWritesBefore
      )
    ).toBe(0)
    expect(fetched).toBe(before + 1)

    /* task 213: the stub's disk is kept across a reload, so what was written
       before one is on it after: a line of the spec's own (a write the next
       start cannot make), and the copy this start kept, byte for byte */
    const disk = () =>
      page.evaluate(() =>
        Object.fromEntries((window as unknown as { __disk: Map<string, string> }).__disk)
      )
    const keptName = (files: Record<string, string>) =>
      Object.keys(files).find((p) => /^MEW\/mew-backup-kept-[\d-]+\.json$/.test(p))
    await expect
      .poll(async () => keptName(await disk()), { message: 'the kept copy is on the disk' })
      .toBeTruthy()
    await page.evaluate(() =>
      (
        window as unknown as {
          __TAURI__: { fs: { writeTextFile: (p: string, text: string) => Promise<void> } }
        }
      ).__TAURI__.fs.writeTextFile('MEW/e2e-before-reload.txt', 'written before the reload')
    )
    const beforeReload = await disk()
    const kept = keptName(beforeReload)!
    await page.reload()
    await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
    const afterReload = await disk()
    expect(afterReload['MEW/e2e-before-reload.txt'], "the spec's line is on the disk").toBe(
      'written before the reload'
    )
    expect(afterReload[kept], 'the kept copy is on the disk as it was').toBe(beforeReload[kept])
  })
})
