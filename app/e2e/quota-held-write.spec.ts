/* Task 213, case 3 (SWEEP 12 #3; M5, #291): a write refused by a full disk is held, a download
   carries it, and it lands when storage takes writes again. The unit rows refuse through
   fakeDb.refuse; here the refusal goes through the built app, Dexie and the browser's own
   IndexedDB.
   The stand-in: an init script wraps IDBObjectStore.prototype.put and .add. While the spec sets
   window.__fullDisk, every put or add to the 'blocks' store of MEW's database throws a
   QuotaExceededError (as storage.safety.test.ts stands in a full disk), so Dexie rejects the
   write and aborts its transaction: none of it lands. Only blocks are refused; chat, settings
   and the other stores still write, so the turn's own lines land. A real full disk fails at
   commit instead; either way the app's putBlocks rejects, and the keeper does not read the
   error's name. The first stand-in, CDP's Storage.overrideQuotaForOrigin (quotaSize 0), did not
   reach IndexedDB on CI's Chromium: a write 0.1 s after it landed (e2e 52822975794), and a probe
   write was never refused in 15 s (52826052598, 52827963625).
   Seed, proved before the asserts: the stand-in is in and has refused nothing; once the store
   is full, the memo typed is on screen (the Week), a blocks write was refused, and the memo is
   NOT in a raw IndexedDB read, so the case cannot pass vacuously.
   Then: the Settings download holds the memo (an export lays the held rows over the copy); the
   store's room back, a raw read finds it (the keeper tries again 1 s, 5 s and 15 s after the
   refusal, then every 30 s, so the poll gives 35 s); a reload shows it on the Week. The held
   line (after three failed rounds, about 21 s) is not waited for. One shifted Date for the
   context (09:40 today, running; no ?t), every non-local host refused, 0 page errors and
   0 console errors. Written while local runs were paused: CI's e2e job is its first run. */

import { readFile } from 'node:fs/promises'
import { test, expect, type BrowserContext, type Page } from '@playwright/test'
import { boot } from './helpers'

type AnyRow = Record<string, unknown>
const MEMO = 'quota memo'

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
/** the full disk's stand-in: while window.__fullDisk is set, a put or an add to MEW's blocks
    store throws QuotaExceededError; the first row's title of each refused call is kept in
    window.__refusedWrites */
const fullDiskStandIn = (context: BrowserContext) =>
  context.addInitScript({
    content: `(() => {
  const w = window
  w.__fullDisk = false
  w.__refusedWrites = []
  for (const name of ['put', 'add']) {
    const real = IDBObjectStore.prototype[name]
    IDBObjectStore.prototype[name] = function (...args) {
      if (w.__fullDisk && this.name === 'blocks' && this.transaction.db.name === 'mew') {
        w.__refusedWrites.push(String(args[0] && args[0].title))
        throw new DOMException('the disk is full (the e2e stand-in)', 'QuotaExceededError')
      }
      return real.apply(this, args)
    }
  }
})()`,
  })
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
function watch(p: Page) {
  const w = { pageErrors: [] as string[], consoleErrors: [] as string[] }
  p.on('pageerror', (e) => w.pageErrors.push(e.message))
  p.on('console', (m) => {
    const where = m.location().url
    const outside =
      /^https?:/.test(where) && !/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(where)
    if (m.type() === 'error' && !outside) w.consoleErrors.push(m.text())
  })
  return w
}

/** the profile's blocks in IndexedDB ("mew"), read raw, as stored (a read needs no room) */
function storedBlocks(p: Page): Promise<AnyRow[]> {
  return p.evaluate(
    () =>
      new Promise<AnyRow[]>((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const get = db.transaction('blocks', 'readonly').objectStore('blocks').getAll()
          get.onsuccess = () => {
            db.close()
            resolve(get.result as AnyRow[])
          }
          get.onerror = () => {
            db.close()
            reject(get.error)
          }
        }
      })
  )
}
const hasMemo = (rows: AnyRow[]) => rows.some((b) => String(b.title).includes(MEMO))
type Disk = { __fullDisk: boolean; __refusedWrites?: string[] }
/** the stand-in's switch: full, MEW's blocks store refuses every write (the record starts
    again); not full, it takes them */
const setFull = (p: Page, full: boolean) =>
  p.evaluate((on) => {
    const w = window as unknown as Disk
    w.__fullDisk = on
    if (on) w.__refusedWrites = []
  }, full)
/** the blocks writes refused since the store filled (null: the stand-in is not in) */
const refusedWrites = (p: Page) =>
  p.evaluate(() => (window as unknown as Disk).__refusedWrites?.slice() ?? null)

async function say(page: Page, text: string) {
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(text)
  await box.press('Enter')
  await expect(page.locator('.mew-thinking')).toHaveCount(0, { timeout: 15_000 })
}
const view = (page: Page, name: 'Focus' | 'Week') =>
  page.getByRole('group', { name: 'View' }).getByRole('button', { name }).click()
const memoOnWeek = (page: Page) => page.locator(`.wk-grid .nxb-blk[aria-label*="${MEMO}"]`)

test.describe('a write refused by a full disk (task 213, case 3)', () => {
  test.describe.configure({ timeout: 120_000 })
  let refused: string[] = []
  let errs: ReturnType<typeof watch>
  test.beforeEach(async ({ context, page }) => {
    await oneClock(context)
    await fullDiskStandIn(context)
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

  test('is in the download, and lands when room is back', async ({ page }) => {
    await boot(page, { at: '' })
    expect(hasMemo(await storedBlocks(page)), 'no memo before').toBe(false)
    expect(await refusedWrites(page), 'the stand-in is in, and has refused nothing').toEqual([])

    /* the action: MEW's blocks store is full, then the memo is typed */
    await setFull(page, true)
    await say(page, `block 1h for the ${MEMO} today`)
    /* seed proved: the memo is on screen, a blocks write was refused, and the copy lacks it */
    await view(page, 'Week')
    await expect(memoOnWeek(page), 'the memo is on screen').toHaveCount(1)
    await expect
      .poll(async () => (await refusedWrites(page))?.length ?? 0, {
        message: 'the full store refused a blocks write (the stand-in took)',
        timeout: 5_000,
      })
      .toBeGreaterThan(0)
    test.info().annotations.push({
      type: 'refused blocks writes (first row of each)',
      description: (await refusedWrites(page))?.join(' | ') ?? '',
    })
    expect(hasMemo(await storedBlocks(page)), 'the full disk refused it: not in the copy').toBe(
      false
    )

    /* part 1: the download carries it */
    await page.getByRole('button', { name: 'settings', exact: true }).click()
    /* the Backup & restore row, by its own title: hasText 'Backup' also matches the brain
       token's row ("backups never carry it") */
    const backup = page.locator('.set-row', {
      has: page.locator('.rt', { hasText: /^Backup & restore$/ }),
    })
    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      backup.getByRole('button', { name: /^download$/i }).click(),
    ])
    const file = JSON.parse(await readFile(await dl.path(), 'utf8')) as { blocks: AnyRow[] }
    expect(hasMemo(file.blocks), 'the download holds the memo the copy refused').toBe(true)
    expect(hasMemo(await storedBlocks(page)), 'still held, not in the copy').toBe(false)

    /* part 2: room is back, and the held write lands on the keeper's next round */
    await setFull(page, false)
    await expect
      .poll(async () => hasMemo(await storedBlocks(page)), {
        message: 'the held write lands',
        timeout: 35_000,
      })
      .toBe(true)
    await page.getByText('back to your week').first().click()
    await page.reload()
    await expect(page.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
    await view(page, 'Week')
    await expect(memoOnWeek(page), 'after a reload, from the copy').toHaveCount(1)
  })
})
