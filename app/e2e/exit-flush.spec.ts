/* Task 188 (#354), the webview half of the exit flush, through the built app inside a stand-in
   shell: the stub at window.__TAURI__ that desktop-chunk.spec.ts uses, which here also keeps
   what the shell sees: every listener added (by event name), every close handler, and a log of
   what reached its disk and when the webview answered. A real exit (the tray's quit, the app
   menu's Quit, an update's install) emits mew://flush-backup, and the webview answers with
   invoke('backup_flushed') once what waits is written; this spec emits it the same way. At
   every answer, the stub notes which of the step's words mew-backup.json already holds, so
   "the answer comes after the write" is read at the moment of the answer. A write can be held
   at the disk (writeTextFile waits) to put a write under way. A page that goes (a reload)
   leaves the stub's log and disk in sessionStorage at pagehide, read after the next load.
   The rows, with no hold: one ask, one answer after the backup that waits is written; an ask
   while a write is under way keeps that write and answers after it (and after the newer copy);
   two asks, one listener, one answer each.
   With a backup HELD on disk (offered, or kept because it did not open), the ruled join: on
   every way out (the window's close, the tray's quit, a reload, an update's restart) no new
   write, so the file, the hold and the offer stay as they are for the start that reads them;
   and a write already under way is still waited for. The reload is the "reload MEW" chip (an
   .ics picked while the calendar's chunk is cut off asks for it); the restart is the update
   offer's "restart now", seen by the shell as apply_update. Holds are read from IndexedDB's
   kv settings row. One shifted Date for the page (09:40 today, running; no ?t), every
   non-local host refused, 0 page errors and 0 console errors after each case (the cut chunk's
   own load failure aside). Written by ui-tester-drag while local runs were paused: CI's e2e
   job is its first run. */

import { test, expect, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { boot } from './helpers'

interface Row {
  id: string
  role: string
  body?: string
  ts: number
  nudgeType?: string
  resolved?: string
  actions?: { id: string }[]
}
interface Block {
  id: string
  title: string
}
interface Held {
  backupHold?: string
  backupOffer?: string
}
type Disk = { files: [string, string][]; unreadable?: string[] }
type Left = { log: string[]; files: [string, string][] }

const LATEST = 'MEW/mew-backup.json'
/* desktop-chunk.spec.ts's backup on disk: a week that opens */
const THEIR_WEEK = JSON.stringify({
  blocks: [],
  captures: [],
  chat: [],
  memory: [],
  settings: null,
})
const FIRST = 'kiln check'
const SECOND = 'glaze batch'
/* the calendar's chunk, under any retry address its loader asks with (first-use.spec.ts) */
const CALENDAR_CHUNK = /\/assets\/calendarChunk-[\w-]+\.js(\?.*)?$/
const ICS = [
  'BEGIN:VCALENDAR',
  'X-WR-CALNAME:Kiln',
  'BEGIN:VEVENT',
  'UID:kiln-354@example',
  'DTSTART:20260609T160000',
  'DTEND:20260609T163000',
  'SUMMARY:Kiln firing',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n')
/* today's dated copy, the one write a 'keep' hold allows (DS-1 ruling 7): its temp file held
   at the disk, and its rename into place */
const DATED_HELD = /^held MEW\/mew-backup-\d{4}-\d{2}-\d{2}(-\d+)?\.json\.tmp$/
const DATED_RENAME = /^rename MEW\/mew-backup-\d{4}-\d{2}-\d{2}(-\d+)?\.json$/
const DATED_FILE = /^MEW\/mew-backup-\d{4}-\d{2}-\d{2}(-\d+)?\.json$/

/** The shell at its window.__TAURI__ seam, before the first script runs (desktop-chunk.spec.ts's
    stub, plus what this spec reads back on window.__shell). `unreadable`: files listed in the
    folder that do not open. */
function stubShell(disk: { files: [string, string][]; unreadable?: string[] }) {
  const LATEST = 'MEW/mew-backup.json'
  const files = new Map<string, string>(disk.files)
  const unreadable = new Set(disk.unreadable ?? [])
  const s = {
    files,
    /* what the shell saw, in order: "latest <words>" for each copy renamed into
       mew-backup.json, "rename <path>" for any other, "held <path>" for a write that waits,
       "answer <words>" for each backup_flushed, "apply_update" for an update's restart */
    log: [] as string[],
    /* the words a step looks for in mew-backup.json */
    markers: [] as string[],
    listeners: {} as Record<string, ((e: { payload: unknown }) => void)[]>,
    closers: [] as ((e: { preventDefault(): void }) => unknown)[],
    hold: false,
    held: [] as (() => void)[],
  }
  const holds = () => {
    const text = files.get(LATEST) ?? ''
    return s.markers.filter((m) => text.includes(m)).join('+') || '-'
  }
  /* a page that goes leaves what its shell saw, for the spec to read after the next load */
  addEventListener('pagehide', () =>
    sessionStorage.setItem(
      '__shellLeft',
      JSON.stringify({
        log: s.log,
        files: [...files.entries()].sort(([a], [b]) => a.localeCompare(b)),
      })
    )
  )
  const w = window as unknown as Record<string, unknown>
  w.__shell = s
  w.__TAURI_INTERNALS__ = {}
  w.__TAURI__ = {
    fs: {
      mkdir: async () => {},
      writeTextFile: async (p: string, text: string) => {
        if (s.hold) {
          s.log.push(`held ${p}`)
          await new Promise<void>((go) => s.held.push(go))
        }
        files.set(p, text)
      },
      readTextFile: async (p: string) => {
        const text = files.get(p)
        if (text === undefined || unreadable.has(p)) throw new Error(`cannot read ${p}`)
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
        s.log.push(to === LATEST ? `latest ${holds()}` : `rename ${to}`)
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
          s.closers.push(cb)
          return () => {}
        },
      }),
    },
    core: {
      invoke: async (cmd: string) => {
        if (cmd === 'backup_flushed') s.log.push(`answer ${holds()}`)
        if (cmd === 'apply_update') s.log.push('apply_update')
        return cmd === 'brain_status' ? '' : null
      },
    },
    event: {
      listen: async (name: string, cb: (e: { payload: unknown }) => void) => {
        ;(s.listeners[name] ??= []).push(cb)
        return () => {
          s.listeners[name] = (s.listeners[name] ?? []).filter((x) => x !== cb)
        }
      },
    },
  }
}

type Shell = {
  log: string[]
  markers: string[]
  files: Map<string, string>
  listeners: Record<string, ((e: { payload: unknown }) => void)[]>
  closers: ((e: { preventDefault(): void }) => unknown)[]
  hold: boolean
  held: (() => void)[]
}
/* inside page.evaluate only: the stub's record (each callback reaches it itself, since a
   callback carries none of this file's scope into the page) */
type ShellWindow = { __shell: Shell; __stayed?: boolean }

/** One clock, running, for every page of the context: 09:40 today at the test's start, in the
    page's own time zone (the seed has a block running then). No `?t=`. */
const oneClock = (context: BrowserContext) =>
  context.addInitScript({
    content: `(() => {
  const Real = Date
  const t0 = ${Date.now()}
  const at = new Real(t0)
  at.setHours(9, 40, 0, 0)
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
/** every host but this one's is refused; what was asked for is kept */
async function localOnly(context: BrowserContext) {
  const refused: string[] = []
  await context.route(
    (url) => url.hostname !== 'localhost' && url.hostname !== '127.0.0.1',
    (route) => {
      refused.push(route.request().url())
      return route.abort()
    }
  )
  return refused
}
/** page errors and console errors from the first load (a refused outside request's own line
    aside, counted in `refused`, and the cut calendar chunk's, which a case cuts on purpose) */
function watch(p: Page) {
  const w = { pageErrors: [] as string[], consoleErrors: [] as string[] }
  p.on('pageerror', (e) => w.pageErrors.push(e.message))
  p.on('console', (m) => {
    const at = m.location().url
    const outside = /^https?:/.test(at) && !/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(at)
    if (m.type() === 'error' && !outside && !CALENDAR_CHUNK.test(at)) w.consoleErrors.push(m.text())
  })
  return w
}

/** a table of the profile's IndexedDB ("mew"), read-only, as stored */
function table<T>(p: Page, name: 'chat' | 'blocks' | 'kv'): Promise<T[]> {
  return p.evaluate(
    (name) =>
      new Promise<unknown[]>((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const get = db.transaction(name, 'readonly').objectStore(name).getAll()
          get.onsuccess = () => {
            db.close()
            resolve(get.result)
          }
          get.onerror = () => {
            db.close()
            reject(get.error)
          }
        }
      }),
    name
  ) as Promise<T[]>
}
/** the disk's hold, as the settings row stores it */
async function hold(p: Page): Promise<string> {
  const row = (await table<{ key: string; value: Held }>(p, 'kv')).find((r) => r.key === 'settings')
  return `${row?.value.backupHold ?? 'none'} ${row?.value.backupOffer ?? 'none'}`
}
/** each restore line in the chat: its id, whether it is answered, its chips */
const restoreRows = async (p: Page) =>
  (await table<Row>(p, 'chat'))
    .filter((m) => m.nudgeType === 'restore')
    .map((m) => `${m.id} ${m.resolved ?? 'open'} ${m.actions?.length ?? 0}`)
    .sort()

const log = (p: Page) => p.evaluate(() => (window as unknown as ShellWindow).__shell.log.slice())
const answers = async (p: Page) => (await log(p)).filter((x) => x.startsWith('answer'))
const restarts = async (p: Page) => (await log(p)).filter((x) => x === 'apply_update')
/** what reached the disk, or waits at it: the log's write entries */
const writes = (seen: string[]) => seen.filter((x) => /^(held|latest|rename) /.test(x))
/** the disk as the stub holds it, by name */
const disk = (p: Page) =>
  p.evaluate(() =>
    [...(window as unknown as ShellWindow).__shell.files.entries()].sort(([a], [b]) =>
      a.localeCompare(b)
    )
  )
/** what the page that went (a reload) left at pagehide */
const leftBehind = (p: Page) =>
  p.evaluate(() =>
    JSON.parse(sessionStorage.getItem('__shellLeft') ?? 'null')
  ) as Promise<Left | null>
/** how many listen for the exit's ask */
const exitListeners = (p: Page) =>
  p.evaluate(
    () => ((window as unknown as ShellWindow).__shell.listeners['mew://flush-backup'] ?? []).length
  )
/** the shell asks for the exit flush, `times` times in a row, as it emits: to every listener */
const ask = (p: Page, times = 1) =>
  p.evaluate((times) => {
    const s = (window as unknown as ShellWindow).__shell
    for (let i = 0; i < times; i++)
      for (const cb of s.listeners['mew://flush-backup'] ?? []) cb({ payload: null })
  }, times)
/** the words the stub looks for in mew-backup.json from here on */
const look = (p: Page, words: string[]) =>
  p.evaluate((words) => {
    ;(window as unknown as ShellWindow).__shell.markers = words
  }, words)
/** the window's close (hide to the tray), as the shell asks it: every close handler */
const closeWindow = (p: Page) =>
  p.evaluate(() => {
    for (const cb of (window as unknown as ShellWindow).__shell.closers)
      void cb({ preventDefault() {} })
  })
const holdWrites = (p: Page) =>
  p.evaluate(() => {
    ;(window as unknown as ShellWindow).__shell.hold = true
  })
const landWrites = (p: Page) =>
  p.evaluate(() => {
    const s = (window as unknown as ShellWindow).__shell
    s.hold = false
    for (const go of s.held.splice(0)) go()
  })
const heldWrites = (p: Page) =>
  p.evaluate(() => (window as unknown as ShellWindow).__shell.held.length)

async function say(page: Page, text: string) {
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(text)
  await box.press('Enter')
  await expect(page.locator('.mew-thinking')).toHaveCount(0, { timeout: 15_000 })
}
/** a change the backup must carry: a block, typed, then stored */
async function add(page: Page, title: string, at: string) {
  await say(page, `add ${title} at ${at}`)
  await expect
    .poll(async () => (await table<Block>(page, 'blocks')).some((b) => b.title === title), {
      message: `${title} is stored`,
    })
    .toBe(true)
}
const restoreOffer = (page: Page) => page.locator('.tui-nudge', { hasText: 'nudge/restore' })
const reloadOffer = (page: Page) => page.locator('.tui-nudge', { hasText: 'nudge/reload' })

/** The calendar's chunk cut off from the first load on (the Settings card's warm-up included),
    so an .ics pick asks for a reload. Before boot. */
const cutCalendar = (page: Page) =>
  page.route(CALENDAR_CHUNK, (route) => route.abort('internetdisconnected'))
/** The "reload MEW" line: an .ics picked in Settings while the calendar's chunk is cut off.
    The pick goes back to the week, where the line is. */
async function askForReload(page: Page) {
  await page.getByRole('button', { name: 'settings', exact: true }).click()
  await page.locator('input[type="file"][accept=".ics,text/calendar"]').setInputFiles({
    name: 'kiln.ics',
    mimeType: 'text/calendar',
    buffer: Buffer.from(ICS),
  })
  await expect(reloadOffer(page)).toHaveCount(1)
}
/** The shell announces a staged update (once MEW listens for it); the offer, with its chips. */
async function offerRestart(page: Page): Promise<Locator> {
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            ((window as unknown as ShellWindow).__shell.listeners['mew://update-ready'] ?? [])
              .length
        ),
      { message: 'MEW listens for a staged update' }
    )
    .toBeGreaterThan(0)
  await page.evaluate(() => {
    for (const cb of (window as unknown as ShellWindow).__shell.listeners['mew://update-ready'] ??
      [])
      cb({ payload: '2099.1.0' })
  })
  const offer = page.locator('.tui-nudge', { hasText: 'nudge/update' })
  await expect(offer).toHaveCount(1)
  return offer
}

/** a disk DS-1 holds at the seeded first start */
interface Hold {
  name: string
  disk: Disk
  hold: string
}
const HOLDS: Hold[] = [
  {
    name: 'held for the offer (a backup that opens, offered at the seeded start)',
    disk: { files: [[LATEST, THEIR_WEEK]] },
    hold: 'offer mew-backup.json',
  },
  {
    name: 'held as kept (a backup that is there and does not open)',
    disk: { files: [[LATEST, THEIR_WEEK]], unreadable: [LATEST] },
    hold: 'keep mew-backup.json',
  },
]
const KEPT = HOLDS[1]
/** The seeded first start on a held disk, proved: the offer's line, and the hold stored. Gives
    the moment before the boot (the boot's own writes queue a backup 30 s on). */
async function heldStart(page: Page, h: Hold): Promise<number> {
  await page.addInitScript(stubShell, h.disk)
  const bootAt = performance.now()
  await boot(page, { at: '' })
  await expect(restoreOffer(page)).toHaveCount(1)
  await expect.poll(() => hold(page)).toBe(h.hold)
  return bootAt
}
/** The control, then the owner's first change: the exit asked on the untouched seed writes
    nothing (at the head this was written against, this ask also runs out the backup the boot's
    own writes queued); then a change, which a backup now owes, and the disk as it was. */
async function controlThenChange(page: Page, before: [string, string][]) {
  await ask(page)
  await expect.poll(() => answers(page)).toHaveLength(1)
  expect(await disk(page), 'untouched seed: the disk as it was').toEqual(before)
  await add(page, FIRST, '19:30')
  expect(await disk(page), 'SPEC if red: a backup ran before the way out').toEqual(before)
}
/** A held case reads the disk before a queued backup is due (30 s after the writes that asked
    for it: the boot's, or a change's): a write seen before then is the way out's, not that
    timer's ('keep' allows the timer its dated copy). Red: SPEC (timing), and a disk red beside
    it says nothing. */
const beforeTheTimer = (since: number) =>
  expect
    .soft(
      performance.now() - since,
      "SPEC if red: past a queued backup's 30 s, so a write seen may be its"
    )
    .toBeLessThan(27_000)
/** 'keep', a touched week, and the boot's queued backup (today's dated copy, the one write the
    hold allows) held at the disk, proved: one write waits, it is the dated copy, the hold as
    it was. Then a second change, which no way out may now write. Gives the moment before it
    (its own backup is queued 30 s on). */
async function keptWriteUnderWay(page: Page): Promise<number> {
  await holdWrites(page)
  await add(page, FIRST, '19:30')
  await expect
    .poll(() => heldWrites(page), {
      message: "the boot's backup (the dated copy) is at the disk",
      timeout: 45_000,
    })
    .toBeGreaterThan(0)
  const seen = writes(await log(page))
  expect(seen, 'one write under way, nothing landed').toHaveLength(1)
  expect(seen[0], 'the write under way is the dated copy').toMatch(DATED_HELD)
  expect(await hold(page), 'the hold as it was').toBe(KEPT.hold)
  const second = performance.now()
  await add(page, SECOND, '20:30')
  return second
}
/** what the dated copy holds: the first change (the write under way carried it) and not the
    second (no way out wrote it) */
function datedHolds(files: [string, string][]) {
  const dated = files.filter(([p]) => DATED_FILE.test(p))
  return dated.map(
    ([p, text]) => `${p.replace(/^MEW\//, '')} ${text.includes(FIRST)} ${text.includes(SECOND)}`
  )
}

test.describe('the exit flush: the shell asks, the webview answers once what waits is written (#354)', () => {
  test.describe.configure({ timeout: 60_000 })
  let refused: string[] = []
  let errs: ReturnType<typeof watch>
  test.beforeEach(async ({ context, page }) => {
    await oneClock(context)
    refused = await localOnly(context)
    errs = watch(page)
  })
  test.afterEach(() => {
    expect(errs.pageErrors, 'page errors').toEqual([])
    expect(errs.consoleErrors, 'console errors').toEqual([])
    test
      .info()
      .annotations.push({ type: 'refused outside requests', description: String(refused.length) })
  })

  test('one ask: one answer, and the backup that waits is on disk when it comes', async ({
    page,
  }) => {
    await page.addInitScript(stubShell, { files: [] })
    await boot(page, { at: '' })
    await expect
      .poll(() => hold(page), { message: 'nothing on disk, nothing held' })
      .toBe('none none')
    expect(await exitListeners(page), 'one listener for the exit').toBe(1)
    await add(page, FIRST, '19:30')
    await look(page, [FIRST])
    await ask(page)
    await expect.poll(() => answers(page)).toHaveLength(1)
    expect(await answers(page), 'the change was on disk at the answer').toEqual([`answer ${FIRST}`])
    const seen = await log(page)
    const wrote = seen.indexOf(`latest ${FIRST}`)
    expect(wrote, 'a write carried it').toBeGreaterThan(-1)
    expect(wrote, 'that write comes before the answer').toBeLessThan(
      seen.indexOf(`answer ${FIRST}`)
    )
    await page.waitForTimeout(1_000)
    expect(await answers(page), 'one answer, no more').toHaveLength(1)
  })

  test('asked while a write is under way: that write lands, the newer copy after it, and the one answer comes after both', async ({
    page,
  }) => {
    await page.addInitScript(stubShell, { files: [] })
    await boot(page, { at: '' })
    await add(page, FIRST, '19:30')
    await look(page, [FIRST, SECOND])
    /* the window closes (hide to the tray): its flush starts a write, which waits at the disk */
    const from = (await log(page)).length
    await holdWrites(page)
    await closeWindow(page)
    await expect
      .poll(() => heldWrites(page), { message: 'the close flush is at the disk' })
      .toBeGreaterThan(0)
    /* a change while it waits, then the exit asks (the tray's quit right after the close) */
    await add(page, SECOND, '20:30')
    await ask(page)
    await page.waitForTimeout(1_000)
    expect(await answers(page), 'no answer while the write is under way').toEqual([])
    await landWrites(page)
    await expect.poll(() => answers(page)).toHaveLength(1)
    expect(await answers(page), 'the newest copy was on disk at the answer').toEqual([
      `answer ${FIRST}+${SECOND}`,
    ])
    /* from the close on: the held write was kept, not cut, the newest copy landed last, and
       the answer came after it */
    const seen = (await log(page)).slice(from)
    expect(seen.filter((x) => x.startsWith('latest '))).toEqual([
      `latest ${FIRST}`,
      `latest ${FIRST}+${SECOND}`,
    ])
    expect(seen.filter((x) => x.startsWith('latest ') || x.startsWith('answer ')).at(-1)).toBe(
      `answer ${FIRST}+${SECOND}`
    )
  })

  test('asked twice in a row, then once more: one listener, one answer each, each after the write', async ({
    page,
  }) => {
    await page.addInitScript(stubShell, { files: [] })
    await boot(page, { at: '' })
    await add(page, FIRST, '19:30')
    await look(page, [FIRST])
    expect(await exitListeners(page), 'one listener for the exit').toBe(1)
    await ask(page, 2)
    await expect.poll(() => answers(page)).toHaveLength(2)
    expect(await answers(page)).toEqual([`answer ${FIRST}`, `answer ${FIRST}`])
    await ask(page)
    await expect.poll(() => answers(page)).toHaveLength(3)
    await page.waitForTimeout(1_000)
    expect(await answers(page), 'one answer per ask, no more').toHaveLength(3)
    expect(await exitListeners(page), 'still one listener').toBe(1)
  })

  /* The ruled join (task 188, item 3): the close's flush and the leave's flush are one rule.
     Under a disk DS-1 holds (an offer open, or a backup kept first), no way out writes: the
     file, the hold and the offer stay as they are for the start that reads them (#341's rule
     for a reload, now every way out's). A write already under way is still waited for. Each
     way out is read right after itself, as a soft check, so one run names every way that
     wrote. By reading ad50e9a: the close and the tray's quit go through flushBackup under a
     hold (the keep door on 'offer', the dated copy on 'keep'), so those checks are RED there;
     the reload and the restart skip the flush under a hold (green), and skip the wait for a
     write under way too (RED in the last two cases). */
  test.describe('with a backup held on disk, no way out writes, and a write under way is waited for', () => {
    for (const h of HOLDS) {
      test(`${h.name}: the window's close, the tray's quit and an update's restart`, async ({
        page,
      }) => {
        const bootAt = await heldStart(page, h)
        const before = { disk: await disk(page), offer: await restoreRows(page) }
        await controlThenChange(page, before.disk)
        const from = (await log(page)).length
        /* the window's close (hide to the tray) */
        await closeWindow(page)
        await page.waitForTimeout(1_000)
        expect
          .soft(await disk(page), 'the close: the file as it was, nothing written')
          .toEqual(before.disk)
        /* the tray's quit */
        await ask(page)
        await expect.poll(() => answers(page)).toHaveLength(2)
        await page.waitForTimeout(500)
        expect
          .soft(await disk(page), "the tray's quit: the file as it was, nothing written")
          .toEqual(before.disk)
        /* an update's restart */
        const offer = await offerRestart(page)
        await offer.getByRole('button', { name: 'restart now' }).click()
        await expect
          .poll(() => restarts(page), { message: 'the restart reached the shell' })
          .toHaveLength(1)
        expect
          .soft(await disk(page), "the update's restart: the file as it was, nothing written")
          .toEqual(before.disk)
        beforeTheTimer(bootAt)
        expect
          .soft(writes((await log(page)).slice(from)), 'no write, and none waiting, on any way out')
          .toEqual([])
        expect(await hold(page), 'the hold and the offer as they were').toBe(h.hold)
        expect(
          await restoreRows(page),
          'the offer still open, and no line about a copy kept'
        ).toEqual(before.offer)
      })

      test(`${h.name}: a reload`, async ({ page }) => {
        await cutCalendar(page)
        const bootAt = await heldStart(page, h)
        const before = await disk(page)
        await controlThenChange(page, before)
        await askForReload(page)
        let loads = 0
        page.on('load', () => loads++)
        beforeTheTimer(bootAt)
        await reloadOffer(page).getByRole('button', { name: 'reload MEW' }).click()
        await expect.poll(() => loads, { message: 'the chip reloads MEW', timeout: 15_000 }).toBe(1)
        await expect(page.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
        const left = await leftBehind(page)
        expect(left, 'SPEC if red: the page that went left its record at pagehide').not.toBeNull()
        expect.soft(writes(left!.log), 'the reload: no write, and none waiting').toEqual([])
        expect(left!.files, 'the file as it was when the page went').toEqual(before)
      })
    }

    test("held as kept, a write under way: the tray's quit and an update's restart wait for it, and neither writes", async ({
      page,
    }) => {
      test.setTimeout(90_000)
      await heldStart(page, KEPT)
      const second = await keptWriteUnderWay(page)
      const offer = await offerRestart(page)
      await ask(page)
      await offer.getByRole('button', { name: 'restart now' }).click()
      await page.waitForTimeout(1_500)
      expect.soft(await answers(page), "the tray's quit waits for the write under way").toEqual([])
      expect
        .soft(await restarts(page), "the update's restart waits for the write under way")
        .toEqual([])
      await landWrites(page)
      await expect.poll(() => answers(page), { message: 'the quit is answered' }).toHaveLength(1)
      await expect
        .poll(() => restarts(page), { message: 'the restart reached the shell' })
        .toHaveLength(1)
      const seen = await log(page)
      beforeTheTimer(second)
      const landed = seen.filter((x) => /^(latest|rename) /.test(x))
      expect.soft(landed, 'one write landed: the one under way; no new one').toHaveLength(1)
      expect.soft(landed[0] ?? '', 'and it is the dated copy').toMatch(DATED_RENAME)
      const at = seen.findIndex((x) => DATED_RENAME.test(x))
      expect
        .soft(
          seen.findIndex((x) => x.startsWith('answer')),
          'the answer after it'
        )
        .toBeGreaterThan(at)
      expect.soft(seen.indexOf('apply_update'), 'the restart after it').toBeGreaterThan(at)
      const files = await disk(page)
      expect
        .soft(datedHolds(files), 'the dated copy holds the first change, not the second')
        .toEqual([expect.stringMatching(/ true false$/)])
      expect(new Map(files).get(LATEST), 'mew-backup.json as it was').toBe(THEIR_WEEK)
      expect(await hold(page), 'the hold as it was').toBe(KEPT.hold)
    })

    test('held as kept, a write under way: a reload waits for it, and writes nothing', async ({
      page,
    }) => {
      test.setTimeout(90_000)
      await cutCalendar(page)
      await heldStart(page, KEPT)
      const second = await keptWriteUnderWay(page)
      await askForReload(page)
      let loads = 0
      page.on('load', () => loads++)
      await page.evaluate(() => {
        ;(window as unknown as ShellWindow).__stayed = true
      })
      await reloadOffer(page).getByRole('button', { name: 'reload MEW' }).click()
      await page.waitForTimeout(1_500)
      /* the same page, 1.5 s on: no load, and the mark set before the tap still there */
      const stayed =
        loads === 0 &&
        (await page
          .evaluate(() => (window as unknown as ShellWindow).__stayed === true)
          .catch(() => false))
      expect.soft(stayed, 'the reload waits for the write under way').toBe(true)
      /* a page already gone (the red above) has nothing held: its landing is a no-op */
      await landWrites(page).catch(() => undefined)
      await expect
        .poll(() => loads, { message: 'the reload goes once the write lands', timeout: 15_000 })
        .toBe(1)
      beforeTheTimer(second)
      await expect(page.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
      const left = await leftBehind(page)
      expect(left, 'SPEC if red: the page that went left its record at pagehide').not.toBeNull()
      const landed = left!.log.filter((x) => /^(latest|rename) /.test(x))
      expect
        .soft(landed, 'one write landed before the page went: the one under way; no new one')
        .toHaveLength(1)
      expect.soft(landed[0] ?? '', 'and it is the dated copy').toMatch(DATED_RENAME)
      expect
        .soft(datedHolds(left!.files), 'the dated copy holds the first change, not the second')
        .toEqual([expect.stringMatching(/ true false$/)])
      expect(new Map(left!.files).get(LATEST), 'mew-backup.json as it was').toBe(THEIR_WEEK)
    })
  })
})
