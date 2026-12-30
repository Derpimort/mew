/* Task 139 through the built app: a close's journal older than a restore never undoes it. The
   browser check's rows 5b and 5c (written by ui-tester-focus while local runs were paused: CI's
   e2e job is their first run). There, another tab's close left a journal with a new block
   ("paperwork") and an edited one ("Team standup" renamed "Daily sync"); a restore of a backup
   from before that edit was then undone: the restore's read-back laid the older journal over it.
   Now a journal still waiting at a restore's tap is laid first, so the restore's way back holds
   it, and the import lets it go (store.ts layWaitingJournal, closeJournal.ts journalReplaced).

   With one writer per profile in, a following tab never lays a journal and writes nothing; it
   lays one when it takes the seat. So the journal can still be waiting at the tap on one path:
   a start whose replay chunk did not arrive. These cases make that journal by hand, as the close
   writes it (close-journal.spec.ts does the same): the two rows, and the edit's receipt line.
   The clock is one shifted Date for every tab (two-tabs-delta.spec.ts says why); every request
   to a host other than this machine is refused and counted. */

import { readFile } from 'node:fs/promises'
import { test, expect, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { boot } from './helpers'

const JOURNAL_KEY = 'mew-close-journal' // closeJournal.ts
const JOURNAL_V = 4 // storage-port.ts SCHEMA_VERSION
const REPLAY_CHUNK = /\/closeReplay-[^/]*\.js/
const RELOAD_LINE = 'Your last edits before MEW closed are one reload away'
const RESTORED = 'Restored — '
const NEW_ID = 'e2e-journal-paperwork'
const RECEIPT_ID = 'e2e-journal-receipt'
const RECEIPT = 'Done — today 15:00–16:00 is held for paperwork.'

interface Row {
  id: string
  ts: number
  title?: string
  role?: string
  body?: string
  startMin?: number
  endMin?: number
  status?: string
}
interface Backup {
  blocks: Row[]
  chat: Row[]
}

/** one clock for every tab of the profile: 09:40 today, running (two-tabs-delta.spec.ts) */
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

/** page errors, and console errors less the cut chunk's own "Failed to load resource" lines */
function watch(p: Page) {
  const w = { pageErrors: [] as string[], consoleErrors: [] as string[], cutLines: 0 }
  p.on('pageerror', (e) => w.pageErrors.push(e.message))
  p.on('console', (m) => {
    if (m.type() !== 'error') return
    if (/^Failed to load resource/.test(m.text())) w.cutLines++
    else w.consoleErrors.push(m.text())
  })
  return w
}

function table(p: Page, name: 'blocks' | 'chat'): Promise<Row[]> {
  return p.evaluate(
    (name) =>
      new Promise<Row[]>((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const get = db.transaction(name, 'readonly').objectStore(name).getAll()
          get.onsuccess = () => {
            db.close()
            resolve(get.result as Row[])
          }
          get.onerror = () => {
            db.close()
            reject(get.error)
          }
        }
      }),
    name
  )
}
const journal = (p: Page) => p.evaluate((key) => localStorage.getItem(key), JOURNAL_KEY)

/** what the two rows and the receipt are in this tab's copy: the restore's backup has
    "Team standup", no paperwork and no receipt; the journal has "Daily sync", paperwork and the
    receipt */
async function state(p: Page, standupId: string) {
  const blocks = (await table(p, 'blocks')).filter((b) => b.status !== 'removed')
  const chat = await table(p, 'chat')
  return {
    standup: blocks.find((b) => b.id === standupId)?.title ?? null,
    paperwork: blocks.some((b) => b.id === NEW_ID),
    receipt: chat.some((m) => m.id === RECEIPT_ID),
  }
}
const BACKUP = { standup: 'Team standup', paperwork: false, receipt: false }
const EDITED = { standup: 'Daily sync', paperwork: true, receipt: true }

/** the same on screen: the week's blocks by their names */
async function onScreen(p: Page) {
  await p.locator('.seg2 button', { hasText: 'Week' }).click()
  const blk = (name: string) => p.locator(`.nxb-blk[aria-label^="${name}"]`)
  await expect(blk('Team standup').or(blk('Daily sync')).first()).toBeVisible({ timeout: 15_000 })
  return {
    standup: (await blk('Daily sync').count()) ? 'Daily sync' : 'Team standup',
    paperwork: (await blk('paperwork').count()) > 0,
  }
}

const row = (p: Page, id: string): Locator => p.locator(`.session-scroll [data-msg="${id}"]`)
const chipIn = (r: Locator, label: string) => r.getByRole('button', { name: `choose ${label}` })

async function toSettings(page: Page) {
  await page.getByRole('button', { name: 'settings', exact: true }).click()
  await expect(page.locator('.set-row', { hasText: 'Backup' })).toBeVisible()
}
async function toWeek(page: Page) {
  await page.getByText('back to your week').first().click()
  await expect(page.locator('.set-row', { hasText: 'Backup' })).toHaveCount(0)
}
/** the backup's download: its tables, and the file */
async function download(page: Page) {
  await toSettings(page)
  const [dl] = await Promise.all([
    page.waitForEvent('download'),
    page
      .locator('.set-row', { hasText: 'Backup' })
      .getByRole('button', { name: /^download$/i })
      .click(),
  ])
  const buffer = await readFile(await dl.path())
  await toWeek(page)
  return { backup: JSON.parse(buffer.toString('utf8')) as Backup, buffer }
}
/** a restore of `buffer`, until its own "Restored — " line has its chip: that line's id */
async function restore(page: Page, buffer: Buffer) {
  const before = (await table(page, 'chat'))
    .filter((m) => (m.body ?? '').startsWith(RESTORED))
    .map((m) => m.id)
  await toSettings(page)
  await page
    .locator('.set-row', { hasText: 'Backup' })
    .locator('input[type="file"]')
    .setInputFiles({ name: 'mew-backup.json', mimeType: 'application/json', buffer })
  await toWeek(page)
  let id = ''
  await expect
    .poll(
      async () => {
        id =
          (await table(page, 'chat')).find(
            (m) => (m.body ?? '').startsWith(RESTORED) && !before.includes(m.id)
          )?.id ?? ''
        return id
      },
      { message: 'the restore lands its line', timeout: 30_000 }
    )
    .not.toBe('')
  await expect(chipIn(row(page, id), 'put it back')).toBeEnabled({ timeout: 15_000 })
  return id
}

/** the journal a close writes for the two edits of rows 5b and 5c, from the backup's own rows
    (so every field is one the app wrote): paperwork 15:00-16:00, the standup renamed, and the
    paperwork's receipt line */
function journalFor(b: Backup) {
  const standup = b.blocks.find((x) => x.title === 'Team standup' && x.status !== 'removed')
  const sam = b.blocks.find((x) => /^Reply to Sam/.test(x.title ?? '') && x.status !== 'removed')
  const line = [...b.chat].reverse().find((m) => m.role === 'mew')
  expect(standup, 'the sample week has its standup').toBeTruthy()
  expect(sam, 'the sample week has a block to copy').toBeTruthy()
  expect(line, 'the history has a line of MEW to copy').toBeTruthy()
  const paperwork = { ...sam!, id: NEW_ID, title: 'paperwork', startMin: 900, endMin: 960 }
  const receipt = { ...line!, id: RECEIPT_ID, body: RECEIPT, ts: line!.ts + 1 }
  return {
    standupId: standup!.id,
    text: JSON.stringify({
      v: JOURNAL_V,
      rows: {
        blocks: { [NEW_ID]: paperwork, [standup!.id]: { ...standup!, title: 'Daily sync' } },
        chat: { [RECEIPT_ID]: receipt },
      },
    }),
  }
}
const ready = async (p: Page) => {
  await expect(p.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(p.locator('.seg2')).toBeVisible({ timeout: 15_000 })
}

/** The sample week (its backup kept), then a close that leaves the journal; the next start's
    replay chunk is cut, so the journal waits (its reload line says so). The next page, its
    chunk's cut (`cut.on`, counted), the standup's id and the backup's file. */
async function journalWaitsAtStart(page: Page) {
  await boot(page, { at: '' })
  const { backup, buffer } = await download(page)
  const { standupId, text } = journalFor(backup)
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [JOURNAL_KEY, text])
  const context = page.context()
  await page.close()
  const next = await context.newPage()
  const errs = watch(next)
  const cut = { on: true, aborted: 0 }
  await next.route(REPLAY_CHUNK, (route) => {
    if (!cut.on) return route.continue()
    cut.aborted++
    return route.abort('internetdisconnected')
  })
  await next.goto('/')
  await ready(next)
  await expect(next.locator('.session-scroll [data-msg]', { hasText: RELOAD_LINE })).toHaveCount(
    1,
    { timeout: 15_000 }
  )
  /* the fixture: the journal waits, the copy is the backup's */
  expect(await journal(next), 'the journal waits').not.toBeNull()
  expect(await state(next, standupId), 'the copy before the restore').toEqual(BACKUP)
  return { next, errs, cut, standupId, buffer }
}

test.describe("a close's journal older than a restore (task 139, rows 5b and 5c)", () => {
  test.describe.configure({ timeout: 120_000 })
  let refused: string[] = []
  test.beforeEach(async ({ context }) => {
    refused = []
    await context.route(/^https?:\/\/(?!localhost[:/]|127\.0\.0\.1[:/])/, (route) => {
      refused.push(route.request().url())
      return route.abort('blockedbyclient')
    })
    await oneClock(context)
  })

  test('the journal waiting at the tap (its chunk in by then): the restore stands, the journal goes, and the next start keeps the backup', async ({
    page,
  }) => {
    const { next, errs, cut, standupId, buffer } = await journalWaitsAtStart(page)
    cut.on = false
    await restore(next, buffer)
    expect(await state(next, standupId), 'the restored copy is the backup').toEqual(BACKUP)
    expect(await journal(next), 'the journal has gone').toBeNull()
    expect(await onScreen(next), 'on screen').toEqual({ standup: 'Team standup', paperwork: false })

    /* the next start lays nothing over the restore */
    await next.reload()
    await ready(next)
    expect(await state(next, standupId), 'the next start: the backup').toEqual(BACKUP)
    expect(await onScreen(next)).toEqual({ standup: 'Team standup', paperwork: false })
    /* the restore's chat is the backup's, and this start has no journal to speak of */
    await expect(next.locator('.session-scroll [data-msg]', { hasText: RELOAD_LINE })).toHaveCount(
      0
    )
    expect(refused).toEqual([])
    expect(errs.pageErrors).toEqual([])
    expect(errs.consoleErrors).toEqual([])
    expect(errs.cutLines).toBeLessThanOrEqual(cut.aborted)
  })

  test("the journal waiting at the tap (its chunk in by then): the restore's way back holds the last edits", async ({
    page,
  }) => {
    const { next, errs, cut, standupId, buffer } = await journalWaitsAtStart(page)
    cut.on = false
    const restoredId = await restore(next, buffer)
    expect(await state(next, standupId)).toEqual(BACKUP)

    /* [put it back]: with nothing changed since the restore it puts back at once; with
       something (a start's line), it asks first, and the ask's own chip confirms */
    await chipIn(row(next, restoredId), 'put it back').click()
    const ask = next.locator('.session-scroll [data-msg]', {
      hasText: 'Putting it back sets aside',
    })
    const line = next.locator('.session-scroll [data-msg]', { hasText: 'Put back: ' })
    await expect(ask.or(line).first()).toBeVisible({ timeout: 15_000 })
    if (await ask.count()) await chipIn(ask.last(), 'put it back').click()
    await expect(line.last()).toBeVisible({ timeout: 15_000 })
    await expect
      .poll(() => state(next, standupId), { message: 'the way back has the last edits' })
      .toEqual(EDITED)
    expect(await onScreen(next)).toEqual({ standup: 'Daily sync', paperwork: true })
    expect(refused).toEqual([])
    expect(errs.pageErrors).toEqual([])
    expect(errs.consoleErrors).toEqual([])
    expect(errs.cutLines).toBeLessThanOrEqual(cut.aborted)
  })

  test('the journal waiting at the tap with its chunk still out: it goes with the copy the restore replaced, and nothing lays it later', async ({
    page,
  }) => {
    const { next, errs, cut, standupId, buffer } = await journalWaitsAtStart(page)
    await restore(next, buffer)
    expect(await state(next, standupId), 'the restored copy is the backup').toEqual(BACKUP)
    expect(await journal(next), 'the journal has gone').toBeNull()

    /* the chunk is back, and the next start has nothing to lay */
    cut.on = false
    await next.reload()
    await ready(next)
    expect(await state(next, standupId), 'the next start: the backup').toEqual(BACKUP)
    expect(await onScreen(next)).toEqual({ standup: 'Team standup', paperwork: false })
    expect(refused).toEqual([])
    expect(errs.pageErrors).toEqual([])
    expect(errs.consoleErrors).toEqual([])
    expect(errs.cutLines).toBeLessThanOrEqual(cut.aborted)
  })

  test('two tabs: the writer closes over a journal, the following tab takes the seat and lays it, then restores; the restore stands, and the next start keeps it', async ({
    page,
  }) => {
    /* tab A writes; tab B, opened second, follows */
    const errsA = watch(page)
    await boot(page, { at: '' })
    const { backup, buffer } = await download(page)
    const { standupId, text } = journalFor(backup)
    const context = page.context()
    const b = await context.newPage()
    const errsB = watch(b)
    await b.goto('/')
    await expect(b.locator('.follower-line')).toBeVisible({ timeout: 15_000 })
    await expect(b.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })

    /* A's close leaves the journal (as its pagehide writes it); B takes the seat and lays it */
    await page.evaluate(([key, value]) => localStorage.setItem(key, value), [JOURNAL_KEY, text])
    await page.close()
    await expect(b.locator('.follower-line')).toHaveCount(0, { timeout: 15_000 })
    await expect
      .poll(() => state(b, standupId), { message: 'the seat taken lays the journal' })
      .toEqual(EDITED)
    expect(await journal(b), 'and lets it go').toBeNull()

    /* B restores the backup from before the edits: it stands */
    await restore(b, buffer)
    expect(await state(b, standupId), 'the restored copy is the backup').toEqual(BACKUP)
    expect(await onScreen(b)).toEqual({ standup: 'Team standup', paperwork: false })

    /* B closes; a new tab starts the profile: still the backup */
    await b.close()
    const c = await context.newPage()
    const errsC = watch(c)
    await c.goto('/')
    await ready(c)
    await expect(c.locator('.follower-line')).toHaveCount(0, { timeout: 15_000 })
    expect(await state(c, standupId), 'the next start: the backup').toEqual(BACKUP)
    expect(await onScreen(c)).toEqual({ standup: 'Team standup', paperwork: false })
    expect(refused).toEqual([])
    for (const e of [errsA, errsB, errsC]) {
      expect(e.pageErrors).toEqual([])
      expect(e.consoleErrors).toEqual([])
    }
  })
})
