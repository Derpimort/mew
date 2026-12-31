/* Task 171 (#355), part (B) through the built app: a later start offers the backup only on a week
   that is still the sample. Since #328 the seed's print goes a microtask after the owner's first
   change, while the hold moves from 'offer' to 'keep' only inside a disk backup (the 30 s timer or
   the window's close). So after a first change and an unclean quit, the later start that still
   owed the offer (task 153: its card is in no chat) said "want me to bring it back?" over the
   owner's own week. The fix: with no card anywhere, the offer is said on the untouched sample
   only; a touched week settles the hold to 'keep', and the start after that keeps the file under
   a dated name first and says where (B1). A card already open stays the answer (B1's guard), and
   the untouched sample still hears the offer once (B3).

   The desktop shell is a stand-in at its window seams (restore-offer-chunk.spec.ts's, with its
   files readable), with a backup on its disk; a reload starts it again with the same disk. The
   first start is made with the backup chunk cut, so the offer's card is said nowhere (task 153's
   path). "An unclean quit" is a plain F5 well inside the 30 s timer: the stand-in's window never
   asks to close, so no close flush runs.

   Shifted Date by init script (Wednesday 2027-01-13, 09:40, running), every non-local host
   blocked, neutral names; 0 page errors and 0 console errors (the cut chunk's own aside, by name)
   and 0 non-local requests asserted. Written by ui-tester-view while local runs were paused:
   CI's e2e job is its first run. */

import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { showSample } from './helpers'

const OFFSET_KEY = '__e2eClockOffset'
const WED_0940 = new Date(2027, 0, 13, 9, 40).getTime() // a Wednesday
/* every request for the chunk, the loader's fresh-URL retry included */
const BACKUP_CHUNK = /\/assets\/backupCare-[\w-]+\.js/
const THEIR_WEEK = JSON.stringify({
  blocks: [],
  captures: [],
  chat: [],
  memory: [],
  settings: null,
})
const KEPT = 'MEW/mew-backup-kept-2027-01-13.json'

/** the in-page hooks this spec uses; typed here, so global.d.ts stays as is */
interface Hooks {
  __mewHydrated?: () => boolean
  __shellWrites?: number
  __shellFiles?: () => Record<string, string>
}
interface Row {
  [field: string]: unknown
}

/** The page's Date, `startAt` from the first load on, real time after (morning-after.spec.ts). */
async function shiftedClock(page: Page, startAt: number) {
  await page.addInitScript(
    ({ key, at }) => {
      const Real = Date
      if (localStorage.getItem(key) == null) localStorage.setItem(key, String(at - Real.now()))
      const offset = () => Number(localStorage.getItem(key))
      class Shifted extends Real {
        constructor(...args: [] | [string | number | Date]) {
          if (args.length) super(...args)
          else super(Real.now() + offset())
        }
        static now() {
          return Real.now() + offset()
        }
      }
      window.Date = Shifted as DateConstructor
    },
    { key: OFFSET_KEY, at: startAt }
  )
}

/** every host but this machine is refused; what was asked for is kept */
async function keyless(context: BrowserContext) {
  const refused: string[] = []
  await context.route('**/*', (route) => {
    const { hostname } = new URL(route.request().url())
    if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]')
      return route.continue()
    refused.push(route.request().url())
    return route.abort('blockedbyclient')
  })
  return refused
}

/** page errors and console errors from the first load, but those that name the chunk cut on
    purpose at the first start */
function watch(p: Page) {
  const w = { pageErrors: [] as string[], consoleErrors: [] as string[] }
  const cut = (text: string, url = '') => /backupCare/.test(text) || /backupCare/.test(url)
  p.on('pageerror', (e) => {
    if (!cut(`${e.message}\n${e.stack ?? ''}`)) w.pageErrors.push(e.message)
  })
  p.on('console', (m) => {
    if (m.type() === 'error' && !cut(m.text(), m.location().url)) w.consoleErrors.push(m.text())
  })
  return w
}

/** The shell at its window seams, before the first script runs (restore-offer-chunk.spec.ts's
    stand-in): what the app writes through it is counted on __shellWrites, and its files are read
    through __shellFiles. A reload starts it again with the same disk. */
function stubShell(backup: string) {
  const files = new Map([['MEW/mew-backup.json', backup]])
  const w = window as unknown as Record<string, unknown>
  w.__shellWrites = 0
  w.__shellFiles = () => Object.fromEntries(files)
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
    window: { getCurrentWindow: () => ({ onCloseRequested: async () => () => {} }) },
    core: { invoke: async (cmd: string) => (cmd === 'brain_status' ? '' : null) },
    event: { listen: async () => () => {} },
  }
}

const reloadOffer = (page: Page) => page.locator('.tui-nudge', { hasText: 'nudge/reload' })
const restoreOffer = (page: Page) => page.locator('.tui-nudge', { hasText: 'nudge/restore' })
const shellWrites = (page: Page) =>
  page.evaluate(() => (window as unknown as Hooks).__shellWrites ?? 0)
const shellFiles = (page: Page) =>
  page.evaluate(() => (window as unknown as Hooks).__shellFiles?.() ?? {})

/** a table of this profile's copy, read straight from IndexedDB (close-journal.spec.ts) */
const stored = (p: Page, table: string) =>
  p.evaluate(
    (t) =>
      new Promise<Row[]>((done, fail) => {
        const open = indexedDB.open('mew')
        open.onerror = () => fail(open.error)
        open.onsuccess = () => {
          const db = open.result
          const all = db.transaction(t, 'readonly').objectStore(t).getAll()
          all.onerror = () => fail(all.error)
          all.onsuccess = () => {
            db.close()
            done(all.result as Row[])
          }
        }
      }),
    table
  )
const settingsOnDisk = async (p: Page) =>
  ((await stored(p, 'kv')).find((r) => r.key === 'settings')?.value ?? {}) as Row
/** Reply to Sam's start on disk, in minutes (the seed has it at 14:30) */
const samOnDisk = async (p: Page) =>
  (await stored(p, 'blocks')).find(
    (b) => /^Reply to Sam/.test(String(b.title)) && b.status !== 'removed'
  )?.startMin
const restoreCardsOnDisk = async (p: Page) =>
  (await stored(p, 'chat')).filter((m) => m.nudgeType === 'restore').length

/** a start of this profile: the week is in and the store hydrated */
async function started(p: Page) {
  await expect(p.locator('.nx-stage')).toBeVisible({ timeout: 15_000 })
  await expect(p.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await p.waitForFunction(() => (window as unknown as Hooks).__mewHydrated?.() === true)
}

/** The seeded first start on the desktop stand-in, with the backup chunk cut: the reload line is
    said in the offer's place, no card is said, the disk is held ('offer' on disk) and nothing is
    written to it. Returns the switch that lets the chunk through. */
async function firstStartWithTheChunkOut(page: Page) {
  let offline = true
  await page.route(BACKUP_CHUNK, (route) =>
    offline ? route.abort('internetdisconnected') : route.continue()
  )
  await page.addInitScript(stubShell, THEIR_WEEK)
  await shiftedClock(page, WED_0940)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await started(page)
  await expect(page.locator('.ob-scrim')).toBeVisible({ timeout: 15_000 })
  await page.getByRole('button', { name: 'Skip all' }).click()
  await expect(page.locator('.ob-scrim')).toHaveCount(0, { timeout: 5_000 })
  await expect(
    reloadOffer(page),
    '(precondition) the first start says the reload line'
  ).toHaveCount(1)
  await expect(restoreOffer(page), '(precondition) and no offer').toHaveCount(0)
  await expect
    .poll(async () => (await settingsOnDisk(page)).backupHold, {
      message: "(precondition) the disk is held for the offer ('offer' on disk)",
    })
    .toBe('offer')
  expect(await shellWrites(page), '(precondition) nothing is written to the disk').toBe(0)
  await showSample(page) // task 87: "Skip all" leaves an empty week; this spec works in the sample
  return () => {
    offline = false
  }
}

/** The owner's first change: Reply to Sam moves from 14:30 to 14:45 (the drag door, by keys), and
    it is on disk with the seed's print gone, before any backup ran (the hold still 'offer'). */
async function theOwnersChange(page: Page) {
  await page.locator('.seg2 button', { hasText: 'Week' }).click()
  await page.locator('.nxb-blk[aria-label^="Reply to Sam"]').first().focus()
  await page.keyboard.press('Shift+ArrowDown')
  await expect(page.locator('.nxb-blk[aria-label^="Reply to Sam, 14:45"]')).toHaveCount(1)
  await expect
    .poll(() => samOnDisk(page), { message: '(precondition) the move is on disk' })
    .toBe(14 * 60 + 45)
  await expect
    .poll(async () => 'seedPrint' in (await settingsOnDisk(page)), {
      message: "(precondition) the seed's print goes with the owner's first change",
    })
    .toBe(false)
  expect(
    (await settingsOnDisk(page)).backupHold,
    '(precondition) no backup ran: the quit is unclean'
  ).toBe('offer')
}

/** a plain F5, as an unclean quit and the next start */
async function nextStart(page: Page) {
  await page.reload()
  await started(page)
}

test.describe('task 171 (B): a later start offers the backup only on the untouched sample (#355)', () => {
  test.describe.configure({ timeout: 120_000 })

  test("(B1) the owner's change, then an unclean quit: the next start offers nothing and settles 'keep'; the start after keeps the file and says where", async ({
    page,
    context,
  }) => {
    const refused = await keyless(context)
    const errs = watch(page)
    const letThrough = await firstStartWithTheChunkOut(page)
    await theOwnersChange(page)

    /* the next start, with the chunk in: nothing is offered over the owner's week */
    letThrough()
    await nextStart(page)
    await expect
      .poll(async () => (await settingsOnDisk(page)).backupHold, {
        message: "the touched week settles the hold to 'keep'",
        timeout: 15_000,
      })
      .toBe('keep')
    await page.waitForTimeout(1_500) // the start's backup lines are all in
    await expect(restoreOffer(page), 'no offer is said over the owner’s week').toHaveCount(0)
    expect(await restoreCardsOnDisk(page), 'no offer is stored either').toBe(0)
    expect((await settingsOnDisk(page)).backupOffer, 'the offer is still owed on the file').toBe(
      'mew-backup.json'
    )
    expect(await samOnDisk(page), 'the week is the owner’s, as they left it').toBe(14 * 60 + 45)
    expect(await shellWrites(page), 'this start writes nothing to the disk').toBe(0)
    expect(Object.keys(await shellFiles(page)), 'the disk holds the backup alone').toEqual([
      'MEW/mew-backup.json',
    ])

    /* the start after: the file is kept under a dated name first, and MEW says where, once */
    await nextStart(page)
    const kept = restoreOffer(page)
    await expect(kept, 'one line says where the file is kept').toHaveCount(1, { timeout: 15_000 })
    await expect(kept).toContainText(`kept as Documents/${KEPT}`)
    const files = await shellFiles(page)
    expect(files[KEPT], 'the dated copy holds the backup as it was').toBe(THEIR_WEEK)
    await expect
      .poll(async () => (await settingsOnDisk(page)).backupOffer, {
        message: 'the offer names the kept copy from here',
      })
      .toBe('mew-backup-kept-2027-01-13.json')
    expect((await settingsOnDisk(page)).backupHold, 'the hold is lifted').toBeUndefined()
    expect(await samOnDisk(page), 'the week is still the owner’s').toBe(14 * 60 + 45)

    expect(errs.pageErrors).toEqual([])
    expect(errs.consoleErrors).toEqual([])
    expect(refused).toEqual([])
  })

  test("(B1, the card open) the owner's change after the offer was said, then an unclean quit: the card stays the answer, and its accept keeps no copy", async ({
    page,
    context,
  }) => {
    const refused = await keyless(context)
    const errs = watch(page)
    const letThrough = await firstStartWithTheChunkOut(page)

    /* the next start, with the chunk in, says the offer on the untouched sample */
    letThrough()
    await nextStart(page)
    await expect(restoreOffer(page)).toHaveCount(1, { timeout: 15_000 })
    await expect(restoreOffer(page)).toContainText('want me to bring it back?')
    await expect
      .poll(() => restoreCardsOnDisk(page), { message: '(precondition) the card is on disk' })
      .toBe(1)

    await theOwnersChange(page)
    await nextStart(page)
    await page.waitForTimeout(1_500)
    await expect(restoreOffer(page), 'the open card stays the answer: no second one').toHaveCount(1)
    expect(await restoreCardsOnDisk(page)).toBe(1)
    expect(
      (await settingsOnDisk(page)).backupHold,
      "the hold stays 'offer' while its card is open"
    ).toBe('offer')

    /* the accept brings the backup back and keeps no copy of the file it brings back */
    await restoreOffer(page).getByRole('button', { name: 'bring it back' }).click()
    await expect(page.getByText(/the week, captures, chat, and memory are back/i)).toBeVisible()
    expect(
      Object.keys(await shellFiles(page)).filter((f) => f.includes('mew-backup-kept-')),
      'no dated copy is kept'
    ).toEqual([])

    expect(errs.pageErrors).toEqual([])
    expect(errs.consoleErrors).toEqual([])
    expect(refused).toEqual([])
  })

  test('(B3) the untouched sample still hears the offer once, and the start after says no second one', async ({
    page,
    context,
  }) => {
    const refused = await keyless(context)
    const errs = watch(page)
    const letThrough = await firstStartWithTheChunkOut(page)

    letThrough()
    await nextStart(page)
    await expect(restoreOffer(page), 'the untouched sample hears the offer').toHaveCount(1, {
      timeout: 15_000,
    })
    await expect(restoreOffer(page)).toContainText('want me to bring it back?')
    await expect.poll(() => restoreCardsOnDisk(page), { message: 'the card is on disk' }).toBe(1)
    expect((await settingsOnDisk(page)).backupHold).toBe('offer')

    await nextStart(page)
    await page.waitForTimeout(1_500)
    await expect(restoreOffer(page), 'the start after says no second card').toHaveCount(1)
    expect(await restoreCardsOnDisk(page)).toBe(1)
    expect(await shellWrites(page), 'nothing is written to the disk').toBe(0)

    expect(errs.pageErrors).toEqual([])
    expect(errs.consoleErrors).toEqual([])
    expect(refused).toEqual([])
  })
})
