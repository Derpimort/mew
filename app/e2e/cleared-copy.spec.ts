/* Task 213, case 2 (SWEEP 12 #2; M6, #291): this device's copy cleared under the running app
   is put back, once. The unit row (storage-reopen.test.ts) calls idb.onclose by hand on
   fake-indexeddb; whether real Chromium fires Dexie's 'close' when site data is cleared is what
   only a real browser shows. The clear is CDP's Storage.clearDataForOrigin (indexeddb) on the
   page's own origin, with MEW open.
   Seed, each proved before the assert: the investor memo typed and stored (raw read); a
   sentinel database this spec makes on the same origin is there before the clear and gone
   after it, so the clear really ran (MEW's own database comes back by its put-back, so it
   cannot show that). Then: the line saying so shows exactly once, the raw copy holds the
   memo and the settings again, and after a plain reload there is no first-run scrim (the
   settings went back) and the memo is on the Week. One shifted Date for the context (09:40
   today, running; no ?t), every non-local host refused, 0 page errors and 0 console errors.
   Written by ui-tester-drag while local runs were paused: CI's e2e job is its first run. */

import { test, expect, type BrowserContext, type Page } from '@playwright/test'
import { boot } from './helpers'

type AnyRow = Record<string, unknown>
const CLEARED = "This device's copy of your week was cleared while MEW was open"
const MEMO = 'investor memo'
const SENTINEL = 'e2e-sentinel-213'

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

/** a table of the profile's IndexedDB ("mew"), read raw; [] while it is not there. A read never
    makes the database: an open that would create it is aborted, so the app's own reopen after
    the clear is the only one that does */
function table(p: Page, name: 'blocks' | 'kv'): Promise<AnyRow[]> {
  return p.evaluate(
    (name) =>
      new Promise<AnyRow[]>((resolve, reject) => {
        const req = indexedDB.open('mew')
        let absent = false
        req.onupgradeneeded = () => {
          absent = true
          req.transaction?.abort()
        }
        req.onerror = () => (absent ? resolve([]) : reject(req.error))
        req.onsuccess = () => {
          const db = req.result
          if (!db.objectStoreNames.contains(name)) {
            db.close()
            resolve([])
            return
          }
          const get = db.transaction(name, 'readonly').objectStore(name).getAll()
          get.onsuccess = () => {
            db.close()
            resolve(get.result as AnyRow[])
          }
          get.onerror = () => {
            db.close()
            reject(get.error)
          }
        }
      }),
    name
  ) as Promise<AnyRow[]>
}
const memoStored = async (p: Page) =>
  (await table(p, 'blocks')).some((b) => String(b.title).includes(MEMO))
const settingsStored = async (p: Page) => (await table(p, 'kv')).some((r) => r.key === 'settings')
/** the origin's IndexedDB databases, by name */
const databases = (p: Page) =>
  p.evaluate(async () => (await indexedDB.databases()).map((d) => d.name ?? ''))

async function say(page: Page, text: string) {
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(text)
  await box.press('Enter')
  await expect(page.locator('.mew-thinking')).toHaveCount(0, { timeout: 15_000 })
}
const view = (page: Page, name: 'Focus' | 'Week') =>
  page.getByRole('group', { name: 'View' }).getByRole('button', { name }).click()

test.describe("this device's copy cleared under the running app (task 213, case 2)", () => {
  test.describe.configure({ timeout: 40_000 })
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

  test('clear site data while MEW is open: everything on screen goes back, once', async ({
    page,
  }) => {
    await boot(page, { at: '' })
    await say(page, `block 1h for the ${MEMO} today`)
    /* seed: the memo is stored */
    await expect.poll(() => memoStored(page), { message: 'the memo is stored' }).toBe(true)
    /* seed: a database of this spec's own on the origin, so the clear can be seen to run */
    await page.evaluate(
      (name) =>
        new Promise<void>((done, fail) => {
          const req = indexedDB.open(name, 1)
          req.onupgradeneeded = () => req.result.createObjectStore('s')
          req.onsuccess = () => {
            req.result.close()
            done()
          }
          req.onerror = () => fail(req.error)
        }),
      SENTINEL
    )
    expect(await databases(page)).toContain(SENTINEL)

    /* the action: site data (IndexedDB) cleared under the running app */
    const cdp = await page.context().newCDPSession(page)
    const origin = new URL(page.url()).origin
    await cdp.send('Storage.clearDataForOrigin', { origin, storageTypes: 'indexeddb' })
    await expect.poll(() => databases(page), { message: 'the clear ran' }).not.toContain(SENTINEL)

    /* the line, exactly once */
    await view(page, 'Focus')
    const line = page.locator('.session-scroll [data-msg]', { hasText: CLEARED })
    await expect(line).toHaveCount(1, { timeout: 10_000 })
    /* everything on screen went back into the copy */
    await expect
      .poll(() => memoStored(page), { message: 'the memo is back in the copy' })
      .toBe(true)
    await expect
      .poll(() => settingsStored(page), { message: 'the settings are back in the copy' })
      .toBe(true)
    await page.waitForTimeout(2_000)
    await expect(line, 'said once').toHaveCount(1)

    /* a plain reload: not a first run, and the memo is on the Week */
    await page.reload()
    await expect(page.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
    await page.waitForTimeout(1_000)
    await expect(
      page.locator('.ob-scrim'),
      'no first-run scrim: the settings went back'
    ).toHaveCount(0)
    await view(page, 'Week')
    await expect(page.locator(`.wk-grid .nxb-blk[aria-label*="${MEMO}"]`)).toHaveCount(1)
  })
})
