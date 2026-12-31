/* Task 239 through the built app (DATA SAFETY): a settings change still on its way at a close
   is kept, when the next start's replay chunk does not arrive and settings change again before
   the reload its line offers.

   A close's journal (task 139, closeJournal.ts) carries a settings write still being written at
   pagehide. At the next start, with the replay chunk (closeReplay) cut on its way, the journal
   waits and MEW says "Your last edits before MEW closed are one reload away" (firstUse.ts
   NOT_LOADED.closeEdits). Read at c41d9afc: any settings write that start makes before the
   reload, its own or the owner's, outdates the journal's whole settings row (writeKeeper.ts
   send -> hooks.sent -> store.ts journalSent -> closeJournal.ts journalSent), so the reload lays
   no settings and the first change is gone.

   The case: one setting changed and the tab closed at once, as a person closes it; a new tab of
   the profile with the replay chunk cut, and its reload line; another setting changed there;
   the line's chip reloads with the chunk let through. CLAIM: the first change is back and the
   second is kept. Expected RED at the claim on the tip, with every '(precondition)' held.

   The first change is held on its way, not raced: before it, the test opens a readwrite
   transaction on IndexedDB's kv store and keeps it busy. Every write of MEW's takes kv into its
   scope (storage.ts, the writer seat's check), so the change waits behind it and is still on its
   way at pagehide; the close ends both, and the change reaches the disk nowhere. The two
   settings are ones no start of MEW writes (store.ts names neither), each off its default. The
   clock is helpers.ts's ?t=09:40, with no page.clock; every request to a host other than this
   machine is refused and counted. */

import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { AT, boot } from './helpers'

const JOURNAL_KEY = 'mew-close-journal' // closeJournal.ts
/* store.ts: firstUse(() => import('./closeReplay')), the build's own lazy chunk */
const REPLAY_CHUNK = /\/closeReplay-[^/]*\.js/
const RELOAD_LINE = 'Your last edits before MEW closed are one reload away' // firstUse.ts:106
const FIRST = { showReasoning: true } // the change on its way at the close (default false)
const SECOND = { showScience: false } // the change at the next start (default true)

type Settings = Record<string, unknown>
interface Hooks {
  __mewConfigure?: (patch: Settings) => void
  __mewHydrated?: () => boolean
}
interface AtStart {
  journal: string | null
  disk?: Settings | null
}

/** every host but this machine is refused, and counted */
async function profile(context: BrowserContext) {
  const refused: string[] = []
  await context.route(/^https?:\/\/(?!localhost[:/]|127\.0\.0\.1[:/]|\[::1\][:/])/, (route) => {
    refused.push(route.request().url())
    return route.abort('blockedbyclient')
  })
  return refused
}

/** page errors, console errors less the cut chunk's own "Failed to load resource" lines, and
    any prompt (a close is never held by one: it is listed, and let go so the close goes on) */
function watch(p: Page) {
  const w = {
    pageErrors: [] as string[],
    consoleErrors: [] as string[],
    cutLines: 0,
    dialogs: [] as string[],
  }
  p.on('pageerror', (e) => w.pageErrors.push(e.message))
  p.on('console', (m) => {
    if (m.type() !== 'error') return
    if (/^Failed to load resource/.test(m.text())) w.cutLines++
    else w.consoleErrors.push(m.text())
  })
  p.on('dialog', (d) => {
    w.dialogs.push(`${d.type()}: ${d.message()}`)
    void d.accept()
  })
  return w
}

/** the settings row on this profile's disk, read straight from IndexedDB (storage.ts: kv) */
const onDisk = (p: Page) =>
  p.evaluate(
    () =>
      new Promise<Settings | null>((done, fail) => {
        const open = indexedDB.open('mew')
        open.onerror = () => fail(open.error)
        open.onsuccess = () => {
          const db = open.result
          const get = db.transaction('kv', 'readonly').objectStore('kv').get('settings')
          get.onerror = () => {
            db.close()
            fail(get.error)
          }
          get.onsuccess = () => {
            db.close()
            done((get.result as { value?: Settings } | undefined)?.value ?? null)
          }
        }
      })
  )

/** the two settings this case changes */
const pick = (s: Settings | null | undefined) => ({
  showReasoning: s?.showReasoning,
  showScience: s?.showScience,
})
const DEFAULTS = { showReasoning: false, showScience: true }

/** the settings a journal carries (closeJournal.ts writeJournal: rows.settings.settings) */
function journalSettings(text: string | null | undefined): Settings | null {
  if (!text) return null
  try {
    const j = JSON.parse(text) as { rows?: { settings?: { settings?: Settings } } }
    return j.rows?.settings?.settings ?? null
  } catch {
    return null
  }
}
/** a journal, as the red's message says it */
function said(text: string | null) {
  if (text === null) return 'no journal'
  const s = journalSettings(text)
  return s ? `settings ${JSON.stringify(pick(s))}` : 'a journal with no settings row'
}

/** A readwrite transaction on kv that does not end while the tab lives: each read asks for the
    next. Every write of MEW's takes kv into its scope (storage.ts: the writer seat's check), so
    a change made after this one is held waits behind it, on its way, until the tab goes. */
const holdWrites = (p: Page) =>
  p.evaluate(
    () =>
      new Promise<void>((held, fail) => {
        const open = indexedDB.open('mew')
        open.onerror = () => fail(open.error)
        open.onsuccess = () => {
          const kv = open.result.transaction('kv', 'readwrite').objectStore('kv')
          const again = () => {
            kv.get('settings').onsuccess = again
          }
          kv.get('settings').onsuccess = () => {
            again()
            held()
          }
        }
      })
  )

/** At each start of the page, before any of MEW's scripts: the journal as the start finds it,
    and the settings row on disk. This read's open is asked before MEW's, and opens answer in
    order, so its transaction comes first and reads the disk as the start found it. */
function readAtStart(key: string) {
  const at: { journal: string | null; disk?: Record<string, unknown> | null } = {
    journal: localStorage.getItem(key),
  }
  ;(window as unknown as { __atStart: typeof at }).__atStart = at
  const open = indexedDB.open('mew')
  open.onerror = () => (at.disk = null)
  open.onsuccess = () => {
    const db = open.result
    try {
      const get = db.transaction('kv', 'readonly').objectStore('kv').get('settings')
      get.onerror = () => {
        at.disk = null
        db.close()
      }
      get.onsuccess = () => {
        at.disk = (get.result as { value?: Record<string, unknown> } | undefined)?.value ?? null
        db.close()
      }
    } catch {
      at.disk = null
      db.close()
    }
  }
}
/** what readAtStart kept on this document, once its disk read has answered */
async function atStart(p: Page): Promise<AtStart> {
  await p.waitForFunction(
    () => (window as unknown as { __atStart?: AtStart }).__atStart?.disk !== undefined
  )
  return p.evaluate(() => (window as unknown as { __atStart: AtStart }).__atStart)
}

/** MEW is up: the curtain gone, the week's switch shown (close-journal.spec.ts), the store
    hydrated */
async function ready(p: Page) {
  await expect(p.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(p.locator('.seg2')).toBeVisible({ timeout: 15_000 })
  await p.waitForFunction(() => (window as unknown as Hooks).__mewHydrated?.() === true)
}
const configure = (p: Page, patch: Settings) =>
  p.evaluate((patch) => (window as unknown as Hooks).__mewConfigure?.(patch), patch)

test('a setting on its way at a close, the replay chunk cut at the next start, another setting changed there: the reload has both', async ({
  context,
}) => {
  test.setTimeout(120_000)
  const refused = await profile(context)

  /* (1) the first change, held on its way, and the tab closed at once as a person closes it
     (close-cut-ask.spec.ts: beforeunload, then pagehide) */
  const first = await context.newPage()
  const errsFirst = watch(first)
  await boot(first)
  await expect
    .poll(async () => (await onDisk(first))?.hasSeenOnboarding, {
      message: '(precondition) the first start is on disk, its tour skipped',
      timeout: 15_000,
    })
    .toBe(true)
  expect(pick(await onDisk(first)), '(precondition) both settings at their defaults').toEqual(
    DEFAULTS
  )
  await holdWrites(first)
  await configure(first, FIRST)
  expect(errsFirst.pageErrors, '(precondition) no page error before the close').toEqual([])
  expect(errsFirst.consoleErrors, '(precondition) no console error before the close').toEqual([])
  await Promise.all([first.waitForEvent('close'), first.close({ runBeforeUnload: true })])
  expect(errsFirst.dialogs, '(precondition) the close asked nothing').toEqual([])

  /* (2) the next start: a new tab of the profile, its replay chunk cut on its way */
  const next = await context.newPage()
  const errs = watch(next)
  const cut = { on: true, aborted: 0 }
  await next.route(REPLAY_CHUNK, (route) => {
    if (!cut.on) return route.continue()
    cut.aborted++
    return route.abort('internetdisconnected')
  })
  await next.addInitScript(readAtStart, JOURNAL_KEY)
  await next.goto(`/${AT}`)
  await ready(next)
  const start = await atStart(next)
  expect(
    pick(journalSettings(start.journal)),
    "(precondition) the close's journal carries the first change"
  ).toEqual({ ...DEFAULTS, ...FIRST })
  expect(
    pick(start.disk),
    '(precondition) the first change reached the disk nowhere: the journal alone has it'
  ).toEqual(DEFAULTS)
  const line = next.locator('.session-scroll [data-msg]', { hasText: RELOAD_LINE })
  await expect(line, "(precondition) the start says the journal's reload line").toHaveCount(1, {
    timeout: 15_000,
  })
  expect(cut.aborted, '(precondition) the replay chunk was cut').toBeGreaterThan(0)

  /* (3) another setting changed there, before the reload */
  await configure(next, SECOND)
  await expect
    .poll(async () => (await onDisk(next))?.showScience, {
      message: '(precondition) the second change is on disk',
      timeout: 15_000,
    })
    .toBe(false)
  const beforeReload = await next.evaluate((key) => localStorage.getItem(key), JOURNAL_KEY)

  /* (4) the line's chip reloads once the writes have settled (reloadMew), the chunk let
     through; every read below is the new document's */
  cut.on = false
  await Promise.all([
    next.waitForEvent('load', { timeout: 15_000 }),
    line.getByRole('button', { name: 'reload MEW' }).click(),
  ])
  await ready(next)
  const reloaded = await atStart(next)
  expect(refused, '(precondition) no request left this machine').toEqual([])
  expect(errs.pageErrors, '(precondition) no page error').toEqual([])
  expect(errs.consoleErrors, '(precondition) no console error but the cut chunk').toEqual([])
  expect(errs.cutLines, '(precondition) the cut lines are the cut chunk').toBeLessThanOrEqual(
    cut.aborted
  )
  expect(errs.dialogs, '(precondition) no prompt').toEqual([])

  /* CLAIM: after the reload, the first change is back and the second is kept */
  await expect
    .poll(async () => pick(await onDisk(next)), {
      message:
        'CLAIM: after the reload the first change is back and the second is kept. The journal: ' +
        `at the tab's start ${said(start.journal)}; before the reload ${said(beforeReload)}; ` +
        `at the reload's start ${said(reloaded.journal)}`,
      timeout: 15_000,
    })
    .toEqual({ ...DEFAULTS, ...FIRST, ...SECOND })
})
