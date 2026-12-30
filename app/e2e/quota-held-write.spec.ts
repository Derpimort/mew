/* Task 213, case 3 (SWEEP 12 #3; M5, #291): a write refused by a full disk is held, a download
   carries it, and it lands when storage takes writes again. The unit rows refuse through
   fakeDb.refuse; a real QuotaExceededError aborting a Dexie transaction reaches the keeper in
   none. The full disk is CDP's Storage.overrideQuotaForOrigin (quotaSize 0) on the page's own
   origin; the room comes back by the same call without a size.
   Seed, proved before the assert: with the quota at 0, a probe write to a database of the
   spec's own is refused (QuotaExceededError) before the memo is typed: on the first run
   (#383, e2e 52822975794) a write made 0.1 s after the override still landed. Then the memo
   typed is on screen (the Week) and NOT in a raw IndexedDB read, so the refusal is real and the
   case cannot pass vacuously.
   Then: the Settings download holds the memo (an export lays the held rows over the copy);
   the quota lifted, a raw read finds it (the keeper's retries: 1 s, 5 s, 15 s after the
   refusal; the room is given back before the second); a reload shows it on the Week. The held
   line (after three failed rounds, about 21 s) is not waited for. One shifted Date for the
   context (09:40 today, running; no ?t), every non-local host refused, 0 page errors and
   0 console errors. Written by ui-tester-drag while local runs were paused: CI's e2e job is its
   first run. */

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
/** a 1 MB put to a database of the spec's own ("quota-probe", never MEW's): what the disk
    answers, 'written' or the error's name */
const probeWrite = (p: Page) =>
  p.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const req = indexedDB.open('quota-probe')
        req.onupgradeneeded = () => req.result.createObjectStore('p')
        req.onerror = () => resolve(req.error?.name ?? 'open failed')
        req.onsuccess = () => {
          const db = req.result
          const tx = db.transaction('p', 'readwrite')
          tx.objectStore('p').put(new Uint8Array(1 << 20), performance.now())
          tx.oncomplete = () => {
            db.close()
            resolve('written')
          }
          tx.onabort = () => {
            db.close()
            resolve(tx.error?.name ?? 'aborted')
          }
        }
      })
  )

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
  test.describe.configure({ timeout: 90_000 })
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

  test('is in the download, and lands when room is back', async ({ page }) => {
    await boot(page, { at: '' })
    const cdp = await page.context().newCDPSession(page)
    const origin = new URL(page.url()).origin
    expect(hasMemo(await storedBlocks(page)), 'no memo before').toBe(false)
    expect(await probeWrite(page), 'a probe write lands while there is room').toBe('written')

    /* the action: the disk is full (proved: a probe write is refused), then the memo is typed */
    await cdp.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: 0 })
    await expect
      .poll(() => probeWrite(page), {
        message: 'the full disk refuses a probe write (the quota override took)',
        timeout: 15_000,
      })
      .toBe('QuotaExceededError')
    await say(page, `block 1h for the ${MEMO} today`)
    /* seed proved: the memo is on screen, and the copy refused it */
    await view(page, 'Week')
    await expect(memoOnWeek(page), 'the memo is on screen').toHaveCount(1)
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

    /* part 2: room is back, and the held write lands */
    await cdp.send('Storage.overrideQuotaForOrigin', { origin })
    await expect
      .poll(async () => hasMemo(await storedBlocks(page)), {
        message: 'the held write lands',
        timeout: 20_000,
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
