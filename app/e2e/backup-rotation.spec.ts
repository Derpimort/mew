/* Task 213, SWEEP 12 case 9 (PERF 11 #318, PERF 22 #341, DS-1, S6): the backup rotation keeps 14
   dated copies and never touches the kept, before-brain or -N copies. desktop.test drives writeBackup
   through a fake api; this runs the store's path to the shell chunk (PERF 6) and the dated-day
   bookkeeping end to end, against the built app.

   The shell is a stand-in at window.__TAURI__ (restore-offer-chunk.spec's stubShell), with its files
   Map on window.__disk and every close handler the app gives it kept on window.__closers. Its disk:
   mew-backup.json (THEIR_WEEK), sixteen dated copies mew-backup-2026-11-01 … -16.json,
   mew-backup-before-brain.json, mew-backup-kept-2026-11-20.json and mew-backup-2026-11-16-2.json,
   each with its own bytes.
   - The first start offers THEIR_WEEK; 'start fresh' keeps it as mew-backup-kept-2026-11-25.json.
   - A sample block checked off makes the week the owner's, and the window's close (the handler the
     app gave the shell: the flush runs at once) writes the day's first backup: mew-backup.json and
     today's dated copy, then the rotation is pruned. Exactly 14 names match
     ^mew-backup-\d{4}-\d{2}-\d{2}\.json$: today's and the 13 newest (11-04 … 11-16), each of those
     as it was. The before-brain copy, both kept copies and the -2 copy are byte for byte as they
     were, and no other file is there.
   - The day's next backup (a keyless block, then the close) keeps mew-backup.json current and
     writes no dated copy: today's dated copy stays the first backup's, and the folder holds the same
     names (PERF 22: the day is this device's backupDatedDay).

   No reload: the stub's disk lives in this page. The clock: Wednesday 2026-11-25 at 09:40, on a
   shifted Date set by an init script. Every host but this one is refused. Written by
   ui-tester-putback while local runs were paused: CI's e2e job is its first run. */

import { test, expect, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { boot } from './helpers'

const TODAY = '2026-11-25'
const LATEST = 'MEW/mew-backup.json'
const TODAYS = `MEW/mew-backup-${TODAY}.json`
const KEPT_TODAY = `MEW/mew-backup-kept-${TODAY}.json`
const DATED = /^MEW\/mew-backup-\d{4}-\d{2}-\d{2}\.json$/
const file = (note: string) =>
  `${JSON.stringify({ blocks: [], captures: [], chat: [], memory: [], settings: null, note }, null, 2)}\n`
/* the owner's earlier backup, as a file on their disk */
const THEIR_WEEK = file('their week')
/* sixteen dated copies, Nov 1 … 16, each with its own bytes */
const OLD_DATED = Array.from(
  { length: 16 },
  (_, i) => `MEW/mew-backup-2026-11-${String(i + 1).padStart(2, '0')}.json`
)
/* the copies no rotation may touch */
const UNTOUCHABLE: [string, string][] = [
  ['MEW/mew-backup-before-brain.json', file('before the brain')],
  ['MEW/mew-backup-kept-2026-11-20.json', file('kept on Nov 20')],
  ['MEW/mew-backup-2026-11-16-2.json', file('a second copy of Nov 16')],
]
const SEEDED: [string, string][] = [
  [LATEST, THEIR_WEEK],
  ...OLD_DATED.map((p): [string, string] => [p, file(`dated ${p}`)]),
  ...UNTOUCHABLE,
]
const seededText = new Map(SEEDED)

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

/** the profile's IndexedDB ("mew"), read-only: its blocks, or the kv row 'settings' */
const idb = (p: Page, what: 'blocks' | 'settings') =>
  p.evaluate(
    (what) =>
      new Promise<unknown>((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const get =
            what === 'blocks'
              ? db.transaction('blocks', 'readonly').objectStore('blocks').getAll()
              : db.transaction('kv', 'readonly').objectStore('kv').get('settings')
          get.onsuccess = () => {
            db.close()
            resolve(what === 'blocks' ? get.result : (get.result?.value ?? {}))
          }
          get.onerror = () => {
            db.close()
            reject(get.error)
          }
        }
      }),
    what
  )
const blocks = (p: Page) => idb(p, 'blocks') as Promise<Block[]>
const settings = (p: Page) => idb(p, 'settings') as Promise<Record<string, unknown>>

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

async function say(page: Page, text: string) {
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(text)
  await box.press('Enter')
  await expect(page.locator('.mew-thinking')).toHaveCount(0, { timeout: 15_000 })
}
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

test.describe('SWEEP 12, case 9: the backup rotation', () => {
  test("a day's first backup prunes only the dated rotation", async ({ context, page }) => {
    const refused = await localOnly(context)
    await wednesday(context)
    await page.addInitScript(stubShell, SEEDED)
    const errs = watch(page)
    await boot(page, { at: '' })
    expect(await clock(page), 'the clock took: Wednesday 2026-11-25, 9:xx').toEqual([
      2026, 11, 25, 9,
    ])
    await expect(restoreOffer(page)).toHaveCount(1)
    await expect
      .poll(() => closers(page), { message: 'a close handler is kept' })
      .toBeGreaterThan(0)
    expect(await disk(page), 'the disk as seeded').toEqual(Object.fromEntries(SEEDED))

    /* 'start fresh': THEIR_WEEK is kept under today's name (the Nov 20 copy keeps its own name) */
    await restoreOffer(page).getByRole('button', { name: 'start fresh' }).click()
    await expect(
      page.locator('.session-scroll [data-msg] p', { hasText: 'Starting fresh.' })
    ).toHaveText(`Starting fresh. Your earlier backup is kept as Documents/${KEPT_TODAY}.`)

    /* the day's first backup: a sample block checked off, then the window's close */
    await tapCard(page, 'Q3 deck', 'Done — a mew')
    await expect
      .poll(
        async () => (await blocks(page)).find((b) => b.title === 'Q3 deck — deep work')?.status,
        { message: 'Q3 deck is done on disk' }
      )
      .toBe('done')
    expect(await closeWindow(page), 'the close reaches a handler').toBeGreaterThan(0)
    await expect
      .poll(
        async () => {
          const d = await disk(page)
          return d[LATEST] !== THEIR_WEEK && TODAYS in d && !(OLD_DATED[2] in d)
        },
        { message: "the day's first backup is written and the rotation pruned", timeout: 15_000 }
      )
      .toBe(true)
    const first = await disk(page)

    /* exactly 14 dated copies: today's and the 13 newest, each of those as it was */
    const keptDated = OLD_DATED.slice(3)
    expect(
      Object.keys(first)
        .filter((p) => DATED.test(p))
        .sort(),
      'the dated rotation'
    ).toEqual([...keptDated, TODAYS].sort())
    for (const p of keptDated)
      expect(first[p] === seededText.get(p), `${p} is as it was, byte for byte`).toBe(true)
    expect(first[TODAYS], "today's dated copy is the backup just written").toBe(first[LATEST])
    expect(
      (JSON.parse(first[LATEST]) as { blocks: Block[] }).blocks.find(
        (b) => b.title === 'Q3 deck — deep work' && b.dayKey === TODAY
      )?.status,
      "mew-backup.json holds the owner's week: Q3 deck done today"
    ).toBe('done')
    /* the copies no rotation touches */
    for (const [p, text] of UNTOUCHABLE)
      expect(first[p] === text, `${p} is as it was, byte for byte`).toBe(true)
    expect(first[KEPT_TODAY] === THEIR_WEEK, "today's kept copy is THEIR_WEEK, byte for byte").toBe(
      true
    )
    expect(Object.keys(first).sort(), 'every file in the folder').toEqual(
      [LATEST, TODAYS, KEPT_TODAY, ...keptDated, ...UNTOUCHABLE.map(([p]) => p)].sort()
    )

    /* the day's next backup: mew-backup.json alone, no dated copy written, nothing pruned */
    await expect
      .poll(async () => (await settings(page)).backupDatedDay, {
        message: "the day's dated copy is booked (backupDatedDay)",
      })
      .toBe(TODAY)
    await say(page, 'block 1h for the shed repair today')
    await expect
      .poll(async () => (await blocks(page)).some((b) => /shed repair/i.test(b.title)), {
        message: 'the shed repair is stored',
      })
      .toBe(true)
    expect(await closeWindow(page), 'the close reaches a handler').toBeGreaterThan(0)
    await expect
      .poll(async () => /shed repair/i.test((await disk(page))[LATEST]), {
        message: 'the next backup keeps mew-backup.json current',
        timeout: 15_000,
      })
      .toBe(true)
    const next = await disk(page)
    expect(next[TODAYS] === first[TODAYS], "today's dated copy stays the first backup's").toBe(true)
    expect(Object.keys(next).sort(), 'the same files in the folder').toEqual(
      Object.keys(first).sort()
    )
    for (const p of Object.keys(first))
      if (p !== LATEST) expect(next[p] === first[p], `${p} is unchanged`).toBe(true)

    expect(errs.pageErrors, 'page errors').toEqual([])
    expect(errs.consoleErrors, 'console errors').toEqual([])
    expect(refused, 'requests to another host').toEqual([])
  })
})
