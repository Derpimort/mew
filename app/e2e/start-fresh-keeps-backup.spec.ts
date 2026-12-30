/* Task 213, SWEEP 12 case 5 (DS-1 #284, PERF 16 #313, #330): 'start fresh' keeps the backup the
   offer held, byte for byte. The rows (lazy-restore-offer, brain-putback) go through desktopFake, and
   restore-offer-chunk.spec only ever taps 'bring it back' and reads the line, never the disk. This
   reads the disk, against the built app.

   The shell is a stand-in at window.__TAURI__ (restore-offer-chunk.spec's stubShell), with its files
   Map on window.__disk and every close handler the app gives it kept on window.__closers. Its disk
   holds the owner's earlier backup, THEIR_WEEK, as mew-backup.json, written as a person's file would
   be (two-space JSON and a trailing newline), so a copy that was parsed and written again would not
   be equal to it.
   - The first start offers it. 'start fresh' says "Starting fresh. Your earlier backup is kept as
     Documents/MEW/mew-backup-kept-<today>.json.", and that file is THEIR_WEEK byte for byte.
     mew-backup.json is still THEIR_WEEK: the sample week writes nothing over it.
   - A sample block checked off makes the week the owner's. The window's close (the handler the app
     gave the shell, desktopShell.ts registerCloseFlush: the flush runs at once) writes the owner's
     week to mew-backup.json. The kept copy is unchanged.

   No reload: the stub's disk lives in this page. The clock: Wednesday 2026-11-25 at 09:40, on a
   shifted Date set by an init script. Every host but this one is refused. Written by
   ui-tester-putback while local runs were paused: CI's e2e job is its first run. */

import { test, expect, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { boot } from './helpers'

const TODAY = '2026-11-25'
const LATEST = 'MEW/mew-backup.json'
const KEPT = `MEW/mew-backup-kept-${TODAY}.json`
/* the owner's earlier backup, as a file on their disk */
const THEIR_WEEK = `${JSON.stringify(
  {
    blocks: [
      {
        id: 'their-garden',
        title: 'Garden plan',
        tag: 'private',
        dayKey: '2026-11-18',
        startMin: 600,
        endMin: 660,
        protected: false,
        status: 'done',
        calendarRefs: [],
      },
    ],
    captures: [],
    chat: [],
    memory: [],
    settings: null,
  },
  null,
  2
)}\n`

interface Block {
  id: string
  title: string
  dayKey: string
  status: string
}

/** The shell at its window.__TAURI__ seam, before the first script runs (restore-offer-chunk.spec's
    stubShell), with its disk on window.__disk and the window's close handlers on window.__closers */
function stubShell(disk: [string, string][]) {
  const files = new Map(disk)
  const closers: ((e: { preventDefault(): void }) => unknown)[] = []
  const w = window as unknown as Record<string, unknown>
  w.__disk = files
  w.__closers = closers
  w.__TAURI_INTERNALS__ = {}
  w.__TAURI__ = {
    fs: {
      mkdir: async () => {},
      writeTextFile: async (p: string, text: string) => void files.set(p, text),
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
      /* #291 (m2): each copy is written to a temp file, then renamed into place */
      rename: async (from: string, to: string) => {
        const text = files.get(from)
        if (text === undefined) throw new Error(`ENOENT: ${from}`)
        files.delete(from)
        files.set(to, text)
      },
    },
    path: {
      BaseDirectory: { Document: 6 },
      documentDir: async () => '/home/user/Documents',
      join: async (...parts: string[]) => parts.join('/'),
    },
    opener: { openPath: async () => {}, openUrl: async () => {} },
    window: {
      getCurrentWindow: () => ({
        onCloseRequested: async (cb: (e: { preventDefault(): void }) => unknown) => {
          closers.push(cb)
          return () => {}
        },
      }),
    },
    core: { invoke: async (cmd: string) => (cmd === 'brain_status' ? '' : null) },
    event: { listen: async () => () => {} },
  }
}
/** the stub's disk, by path */
const disk = (p: Page) =>
  p.evaluate(() =>
    Object.fromEntries((window as unknown as { __disk: Map<string, string> }).__disk)
  ) as Promise<Record<string, string>>
const closers = (p: Page) =>
  p.evaluate(() => (window as unknown as { __closers: unknown[] }).__closers.length)
/** the window's close, as the shell sends it: every handler the app gave, at once */
const closeWindow = (p: Page) =>
  p.evaluate(() => {
    const all = (window as unknown as { __closers: ((e: { preventDefault(): void }) => unknown)[] })
      .__closers
    for (const close of all) void close({ preventDefault() {} })
    return all.length
  })

/** the profile's IndexedDB ("mew"), read-only: its blocks */
const blocks = (p: Page) =>
  p.evaluate(
    () =>
      new Promise<unknown[]>((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const get = db.transaction('blocks', 'readonly').objectStore('blocks').getAll()
          get.onsuccess = () => {
            db.close()
            resolve(get.result)
          }
          get.onerror = () => {
            db.close()
            reject(get.error)
          }
        }
      })
  ) as Promise<Block[]>

function watch(p: Page) {
  const w = { pageErrors: [] as string[], consoleErrors: [] as string[] }
  p.on('pageerror', (e) => w.pageErrors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') w.consoleErrors.push(m.text())
  })
  return w
}
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]'])
async function localOnly(context: BrowserContext) {
  const refused: string[] = []
  await context.route(
    (url) => !LOCAL.has(url.hostname),
    (route) => {
      refused.push(route.request().url())
      return route.abort('blockedbyclient')
    }
  )
  return refused
}
const wednesday = (context: BrowserContext) =>
  context.addInitScript({
    content: `(() => {
  const Real = Date
  const t0 = ${Date.now()}
  const at = new Real(2026, 10, 25, 9, 40, 0, 0)
  const now = () => Real.now() + (at.getTime() - t0)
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
const clock = (p: Page) =>
  p.evaluate(() => {
    const d = new Date()
    return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours()]
  })

const restoreOffer = (page: Page) => page.locator('.tui-nudge', { hasText: 'nudge/restore' })
/** today's Focus card for `title` (the row's label starts "<title>,"), and a tap on `label` */
async function tapCard(page: Page, title: string, label: string) {
  await page.locator(`.focus-row-hit[aria-label^="${title},"]`).first().click()
  const card: Locator = page.locator('.nx-card.center').first()
  await expect(card).toBeVisible()
  await card
    .locator('button', { hasText: new RegExp(`^${label}$`) })
    .first()
    .click()
}

test.describe('SWEEP 12, case 5: DS-1, start fresh', () => {
  test('start fresh keeps the backup the offer held, byte for byte', async ({ context, page }) => {
    const refused = await localOnly(context)
    await wednesday(context)
    await page.addInitScript(stubShell, [[LATEST, THEIR_WEEK]] as [string, string][])
    const errs = watch(page)
    await boot(page, { at: '' })
    expect(await clock(page), 'the clock took: Wednesday 2026-11-25, 9:xx').toEqual([
      2026, 11, 25, 9,
    ])

    /* the first start offers the backup on disk, and the app gave the shell its close handler */
    await expect(restoreOffer(page)).toHaveCount(1)
    await expect(restoreOffer(page)).toContainText('want me to bring it back?')
    await expect
      .poll(() => closers(page), { message: 'a close handler is kept' })
      .toBeGreaterThan(0)
    expect(await disk(page), 'the disk as seeded, before the answer').toEqual({
      [LATEST]: THEIR_WEEK,
    })

    /* 'start fresh': the offered backup is kept under today's name, byte for byte */
    await restoreOffer(page).getByRole('button', { name: 'start fresh' }).click()
    await expect(
      page.locator('.session-scroll [data-msg] p', { hasText: 'Starting fresh.' })
    ).toHaveText(`Starting fresh. Your earlier backup is kept as Documents/${KEPT}.`)
    const kept = await disk(page)
    expect(Object.keys(kept).sort(), 'the files after the answer').toEqual([KEPT, LATEST].sort())
    expect(kept[KEPT] === THEIR_WEEK, 'the kept copy is THEIR_WEEK, byte for byte').toBe(true)
    expect(kept[LATEST] === THEIR_WEEK, 'mew-backup.json is still THEIR_WEEK').toBe(true)

    /* a sample block checked off makes the week the owner's; the window's close writes it */
    await tapCard(page, 'Q3 deck', 'Done — a mew')
    await expect
      .poll(
        async () => (await blocks(page)).find((b) => b.title === 'Q3 deck — deep work')?.status,
        { message: 'Q3 deck is done on disk' }
      )
      .toBe('done')
    expect(await closeWindow(page), 'the close reaches a handler').toBeGreaterThan(0)
    await expect
      .poll(async () => (await disk(page))[LATEST] !== THEIR_WEEK, {
        message: "the close writes the owner's week to mew-backup.json",
        timeout: 15_000,
      })
      .toBe(true)
    const after = await disk(page)
    const latest = JSON.parse(after[LATEST]) as { blocks: Block[] }
    expect(
      latest.blocks.find((b) => b.title === 'Q3 deck — deep work' && b.dayKey === TODAY)?.status,
      "mew-backup.json holds the owner's week: Q3 deck done today"
    ).toBe('done')
    expect(
      latest.blocks.map((b) => b.id),
      "mew-backup.json holds none of THEIR_WEEK's blocks"
    ).not.toContain('their-garden')
    expect(after[KEPT] === THEIR_WEEK, 'the kept copy is unchanged, byte for byte').toBe(true)

    expect(errs.pageErrors, 'page errors').toEqual([])
    expect(errs.consoleErrors, 'console errors').toEqual([])
    expect(refused, 'requests to another host').toEqual([])
  })
})
