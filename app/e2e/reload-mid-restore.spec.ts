/* Task 213, case 1 (SWEEP 12 #1; S6b #263, #296, #303, #329): a reload during a web restore's
   import leaves all of the backup or none of it, never a mix. The import is one Dexie
   transaction (storage.ts importJson); the unit rows' fakeDb has none, so only a real
   transaction cut by a real unload shows it. Real IndexedDB, read raw ('mew', per table)
   through page.evaluate. Markers, not counts: an import may set rows aside.
   Seed, each proved before the assert: MARKER-OWN typed and stored; the backup file edited in
   Node (blocks: one MARKER-BAK block; one MARKER-BAK row each in captures, chat and memory;
   4,000 more chat rows for size) and checked there; after the assert, the same file picked
   again with no reload restores whole, so an "own" outcome cannot pass because the pick did
   nothing. Which side held goes in an annotation. One shifted Date for the context (09:40
   today, running; no ?t, so the clock goes on through the reload), every non-local host
   refused, 0 page errors and 0 console errors. Written by ui-tester-drag while local runs were
   paused: CI's e2e job is its first run. */

import { readFile } from 'node:fs/promises'
import { test, expect, type BrowserContext, type Page } from '@playwright/test'
import { boot } from './helpers'

type AnyRow = Record<string, unknown> & { id: string }
const OWN = /marker-own/i
const BAK = 'MARKER-BAK'
const TABLES = ['blocks', 'captures', 'chat', 'memory'] as const
type Table = (typeof TABLES)[number]

/** One clock, running, for every page of the context: 09:40 today at the test's start (the seed
    has a block running then). No `?t=`. */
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

/** a table of the profile's IndexedDB ("mew"), read raw, as stored */
function table(p: Page, name: Table): Promise<AnyRow[]> {
  return p.evaluate(
    (name) =>
      new Promise<AnyRow[]>((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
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
const holds = (rows: AnyRow[], marker: string | RegExp) =>
  rows.some((r) =>
    typeof marker === 'string' ? JSON.stringify(r).includes(marker) : marker.test(JSON.stringify(r))
  )
/** per table: does it hold MARKER-BAK; do the blocks hold MARKER-OWN */
async function sides(p: Page) {
  const bak: Record<string, boolean> = {}
  for (const t of TABLES) bak[t] = holds(await table(p, t), BAK)
  return { bak, ownInBlocks: holds(await table(p, 'blocks'), OWN) }
}

async function say(page: Page, text: string) {
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(text)
  await box.press('Enter')
  await expect(page.locator('.mew-thinking')).toHaveCount(0, { timeout: 15_000 })
}
/** the app up again after a reload, whichever week it holds (the backup's has no block
    running, so the countdown is not waited for) */
async function upAgain(page: Page) {
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.getByLabel('compose message to MEW')).toBeVisible({ timeout: 15_000 })
}
/* the Backup & restore row, by its own title: hasText 'Backup' also matches the brain token's
   row ("backups never carry it") and, on the desktop, the auto-backup row */
const backupRow = (page: Page) =>
  page.locator('.set-row', { has: page.locator('.rt', { hasText: /^Backup & restore$/ }) })

test.describe('a reload mid-restore (task 213, case 1)', () => {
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

  test("leaves the backup's week or the owner's, never a mix", async ({ page }) => {
    await boot(page, { at: '' })
    await say(page, 'block 1h for MARKER-OWN today at 15')
    /* seed: the owner's marker is stored */
    await expect
      .poll(async () => holds(await table(page, 'blocks'), OWN), {
        message: 'MARKER-OWN is stored',
      })
      .toBe(true)

    /* the backup: downloaded, then edited in Node */
    await page.getByRole('button', { name: 'settings', exact: true }).click()
    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      backupRow(page)
        .getByRole('button', { name: /^download$/i })
        .click(),
    ])
    const own = JSON.parse(await readFile(await dl.path(), 'utf8')) as Record<string, unknown> &
      Record<Table, AnyRow[]>
    const ownBlock = own.blocks.find((b) => OWN.test(String(b.title)))
    expect(ownBlock, 'the download holds MARKER-OWN').toBeDefined()
    const notOwn = (r: AnyRow) => !OWN.test(JSON.stringify(r))
    const ts = Math.max(0, ...(own.chat ?? []).map((m) => Number(m.ts) || 0)) + 1
    const file = {
      ...own,
      blocks: [{ ...ownBlock!, id: 'bak-block', title: BAK }],
      captures: [
        ...(own.captures ?? []).filter(notOwn),
        { id: 'bak-capture', title: BAK, createdAt: ts, status: 'open' },
      ],
      chat: [
        ...(own.chat ?? []).filter(notOwn),
        ...Array.from({ length: 4_000 }, (_, i) => ({
          id: `bak-fill-${i}`,
          role: 'mew',
          body: `filler line ${i}`,
          ts: ts - 4_000 + i,
        })),
        { id: 'bak-chat', role: 'user', body: BAK, ts },
      ],
      memory: [
        ...own.memory.filter(notOwn),
        {
          id: 'bak-memory',
          kind: 'completed',
          ts,
          dayKey: ownBlock!.dayKey,
          tag: ownBlock!.tag,
          plannedMin: 60,
          deep: false,
          title: BAK,
          startMin: ownBlock!.startMin,
          endMin: ownBlock!.endMin,
        },
      ],
    }
    /* seed: the file holds the backup's side in all four tables, as rows a restore keeps */
    for (const t of TABLES)
      expect(holds(file[t] as AnyRow[], BAK), `the file's ${t} hold ${BAK}`).toBe(true)
    expect(holds(file.blocks as AnyRow[], OWN), "the file's blocks are the backup's alone").toBe(
      false
    )
    expect(file.chat.length, 'the file is big enough to take a while').toBeGreaterThan(4_000)
    expect(file.blocks[0]).toMatchObject({
      id: 'bak-block',
      dayKey: expect.any(String),
      status: expect.any(String),
    })
    const buffer = Buffer.from(JSON.stringify(file))

    /* the action: pick it, and reload at once, without waiting for any line */
    await backupRow(page)
      .locator('input[type="file"]')
      .setInputFiles({ name: 'mew-backup.json', mimeType: 'application/json', buffer })
    await page.reload()
    await upAgain(page)

    /* the assert: exactly one side holds */
    const after = await sides(page)
    const all = TABLES.every((t) => after.bak[t])
    const none = TABLES.every((t) => !after.bak[t])
    const side = all && !after.ownInBlocks ? 'backup' : none && after.ownInBlocks ? 'own' : 'MIX'
    test
      .info()
      .annotations.push({ type: 'side that held', description: `${side} ${JSON.stringify(after)}` })
    expect(
      side,
      `the backup's week or the owner's, never a mix: ${JSON.stringify(after)}`
    ).not.toBe('MIX')

    /* the control: the same file, picked again with no reload, restores whole, so the pick
       above was a restore that could land */
    await page.getByRole('button', { name: 'settings', exact: true }).click()
    await backupRow(page)
      .locator('input[type="file"]')
      .setInputFiles({ name: 'mew-backup.json', mimeType: 'application/json', buffer })
    await page.getByText('back to your week').first().click()
    await expect
      .poll(async () => JSON.stringify(await sides(page)), {
        message: 'the file restores whole',
        timeout: 15_000,
      })
      .toBe(
        JSON.stringify({
          bak: { blocks: true, captures: true, chat: true, memory: true },
          ownInBlocks: false,
        })
      )
  })
})
