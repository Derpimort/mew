/* One writer per profile (task 77), the delta rows of #289 after the ours-merge (6a6c4b7),
   through the built app: the typed way back after the typedWayBack join (#326's words x H8),
   m3 (a way back's words while the backup chunk is out), and ten swaps (one take-over line,
   nit a / nit b). Each case runs with Web Locks and with them hidden (the fallback seat), as
   the browser checks of #289 did. What a tab may write, and how the seat moves, is pinned
   store-side in state/__tests__/two-tabs.test.ts (the rows these mirror: 'typed "bring it
   back" in the tab that holds the copy…', 'swaps back and forth leave one take-over line…')
   and lazy-backup-care.test.ts (m3). Written by ui-tester-drag while local runs were paused:
   CI's e2e job is its first run. */

import { readFile } from 'node:fs/promises'
import { test, expect, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { boot } from './helpers'

/* the words, exact (store.ts, backupLines.ts, firstUse.ts at 6a6c4b7) */
const SEAT_HERE =
  'This tab writes your week now. "undo that" reaches the changes made in this tab since it took over.'
const BRING_BACK_THERE =
  'What the put-back set aside is kept in the tab where you put it back, until that tab is reloaded or closed: one tap there brings it back.'
const PUT_BACK_THERE =
  'The way back from that restore is kept in the tab where you restored it, until that tab is reloaded or closed: one tap there puts it back.'
const TAB_KEPT =
  'What changed since is kept until this tab is reloaded or closed, and one tap brings it back.'
const ASK_KEPT = 'until this tab is reloaded or closed, and one tap brings it back.'
const TAB_KEPT_THERE =
  'What changed since is kept in the tab where you put it back, until that tab is reloaded or closed.'
const ASK_KEPT_THERE =
  'until the tab where you restored it is reloaded or closed, and one tap there brings it back.'
const RESTORE_KEPT_THERE =
  'Its way back is kept in the tab where you restored it, until that tab is reloaded or closed.'
const BACKUP_NOT_LOADED =
  "MEW's notes on your backups are one reload away: reloading MEW brings them, and your week and chats stay as they are."
const NO_WAY_BACK = /^The week stays as it is: "bring it back" takes a way back shown on screen\./
/** m3's guard (lazy-backup-care.test.ts): a tab without the copy says nothing of "this tab" or a tap */
const THIS_TAB = /this tab|one tap/i
const BACKUP_CHUNK = /\/assets\/backupCare-[^/]*\.js/

interface Row {
  id: string
  role: string
  body?: string
  ts: number
}
interface Block {
  id: string
  title: string
  dayKey?: string
  startMin?: number
  endMin?: number
  status?: string
}

/** a table of the profile's IndexedDB ("mew"), read-only, as stored */
function table<T>(p: Page, name: 'chat' | 'blocks'): Promise<T[]> {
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
const chat = async (p: Page) => (await table<Row>(p, 'chat')).sort((a, b) => a.ts - b.ts)
const said = async (p: Page, body: string | RegExp) =>
  (await chat(p)).filter((m) =>
    typeof body === 'string' ? m.body === body : body.test(m.body ?? '')
  )
/** the bodies stored after the owner's newest line `text`. A reply said in the same turn can
    carry the same ts to the millisecond, and a tie sorts by id (random), so "after" is by ts,
    ties included */
async function after(p: Page, text: string) {
  const rows = await chat(p)
  const own = rows.filter((m) => m.role === 'user' && m.body === text).at(-1)
  return own ? rows.filter((m) => m.id !== own.id && m.ts >= own.ts).map((m) => m.body ?? '') : []
}
const live = (blocks: Block[]) => blocks.filter((b) => b.status !== 'removed')
const paperwork = async (p: Page) =>
  live(await table<Block>(p, 'blocks')).filter((b) => /paperwork/i.test(b.title)).length

/** page errors and console errors, from the tab's first load */
function watch(p: Page) {
  const w = { pageErrors: [] as string[], consoleErrors: [] as string[] }
  p.on('pageerror', (e) => w.pageErrors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') w.consoleErrors.push(m.text())
  })
  return w
}
/** One clock for every tab of the profile: 09:40 today (the page's own time zone) when the test
    starts, and running. The helpers' `?t=09:40` sets a tab's clock at that tab's own load
    (store.ts clockOffsetMs), so a tab opened or reloaded later runs behind the first; storage
    orders chat by ts, and a take-over reads it so (lead -> hydrate), which put a later tab's
    rows above an earlier tab's in run 52792672931. Pages then load at '/', no `?t=`. */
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
const hideLocks = (context: BrowserContext) =>
  context.addInitScript(() =>
    Object.defineProperty(Navigator.prototype, 'locks', {
      get: () => undefined,
      configurable: true,
    })
  )

/** another tab of the same profile (the same browser context); it follows */
async function tab(page: Page, cut?: { on: boolean; aborted: number }) {
  const b = await page.context().newPage()
  const errs = watch(b)
  if (cut)
    await b.route(BACKUP_CHUNK, (route) => {
      if (!cut.on) return route.continue()
      cut.aborted++
      return route.abort('internetdisconnected')
    })
  await b.setViewportSize({ width: 1280, height: 800 })
  await b.goto('/')
  await expect(b.locator('.follower-line')).toBeVisible({ timeout: 15_000 })
  await expect(b.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  return { b, errs }
}
/** "use MEW here" in `p`: it writes, and every other tab follows */
async function takeSeat(p: Page, ...others: Page[]) {
  await p.getByRole('button', { name: 'use MEW here' }).click()
  await expect(p.locator('.follower-line')).toHaveCount(0)
  for (const o of others) await expect(o.locator('.follower-line')).toBeVisible()
}
async function say(page: Page, text: string) {
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(text)
  await box.press('Enter')
  await expect(page.locator('.mew-thinking')).toHaveCount(0, { timeout: 15_000 })
}
const row = (p: Page, id: string): Locator => p.locator(`.session-scroll [data-msg="${id}"]`)
const chipIn = (r: Locator, label: string) => r.getByRole('button', { name: `choose ${label}` })
const idOf = async (r: Locator) => (await r.getAttribute('data-msg'))!

/** this week's backup, restored over it (the Restored line's [put it back] is this tab's: its copy is in
    this tab's memory), then a change since: "paperwork" 15:00. The Restored line's id. */
async function restoreThenChange(page: Page) {
  await page.getByRole('button', { name: 'settings', exact: true }).click()
  const backup = page.locator('.set-row', { hasText: 'Backup' })
  const [dl] = await Promise.all([
    page.waitForEvent('download'),
    backup.getByRole('button', { name: /^download$/i }).click(),
  ])
  const buffer = await readFile(await dl.path())
  await backup
    .locator('input[type="file"]')
    .setInputFiles({ name: 'mew-backup.json', mimeType: 'application/json', buffer })
  await page.getByText('back to your week').first().click()
  const restored = page.locator('.session-scroll [data-msg]', { hasText: 'Restored — ' }).last()
  await expect(chipIn(restored, 'put it back')).toBeEnabled({ timeout: 15_000 })
  const restoredId = await idOf(restored)
  await say(page, 'block paperwork at 15:00 today')
  await expect.poll(() => paperwork(page), { message: 'paperwork is placed' }).toBe(1)
  return restoredId
}
/** the Restored line's [put it back] in `page`: its ask (the ask's id), then, with `confirm`, the
    put-back (its line's id) */
async function putBack(page: Page, restoredId: string, confirm = true) {
  await chipIn(row(page, restoredId), 'put it back').click()
  const ask = page.locator('.session-scroll [data-msg]', { hasText: 'Putting it back sets aside' })
  await expect(chipIn(ask.last(), 'put it back')).toBeEnabled()
  const askId = await idOf(ask.last())
  if (!confirm) return { askId, lineId: '' }
  await chipIn(row(page, askId), 'put it back').click()
  const line = page.locator('.session-scroll [data-msg]', { hasText: 'Put back: ' }).last()
  await expect(chipIn(line, 'bring it back')).toBeEnabled({ timeout: 15_000 })
  await expect.poll(() => paperwork(page), { message: 'paperwork is set aside' }).toBe(0)
  return { askId, lineId: await idOf(line) }
}

for (const locks of [true, false]) {
  const mode = locks ? 'Web Locks' : 'Web Locks hidden'
  test.describe(`two tabs, #289's delta rows (${mode})`, () => {
    test.describe.configure({ timeout: 120_000 })
    test.beforeEach(async ({ context }) => {
      await oneClock(context)
      if (!locks) await hideLocks(context)
    })

    test(`typed "bring it back": a tab without the copy says where it is, a following tab takes no typing, and after "use MEW here" the tab with the copy brings it back once (${mode})`, async ({
      page,
    }) => {
      const errsA = watch(page)
      await boot(page, { at: '' })
      expect(await page.evaluate(() => !!navigator.locks), 'the mode took').toBe(locks)
      const restoredId = await restoreThenChange(page)
      const { lineId } = await putBack(page, restoredId)

      /* B takes the seat; A follows and still holds the set-aside copy */
      const { b, errs: errsB } = await tab(page)
      await takeSeat(b, page)
      await expect(row(b, lineId)).toContainText(TAB_KEPT_THERE)
      await expect(chipIn(row(b, lineId), 'bring it back')).toHaveCount(0)
      await expect(chipIn(row(page, lineId), 'bring it back')).toBeEnabled()

      /* typed in B, which holds no copy, in each of #326's words: where the copy is, nothing moves */
      const words = ['bring it back', 'get it back', 'bring that back', 'get them back.']
      for (const t of words) {
        await say(b, t)
        await expect.poll(() => after(b, t), { message: `"${t}" in B` }).toContain(BRING_BACK_THERE)
      }
      expect(await said(b, BRING_BACK_THERE), 'one answer a line').toHaveLength(words.length)
      expect(await said(b, /^Brought back/)).toHaveLength(0)
      expect(await paperwork(b), 'nothing came back').toBe(0)

      /* typed in A while it follows: its composer takes nothing, and nothing is said, in storage
         (which a follower never writes) or on A's own screen. A catches up first: a follower
         reads storage again 400 ms after the writer's LAST write (store.ts 'stale', debounced),
         and B wrote faster than that through its four lines (run 52796168395: A showed 7 rows,
         then B's 9 a second later) */
      const box = page.getByLabel('compose message to MEW')
      const shownA = () =>
        page
          .locator('.session-scroll [data-msg]')
          .evaluateAll((els) => els.map((e) => e.getAttribute('data-msg') ?? ''))
      const lastAnswer = (await said(page, BRING_BACK_THERE)).at(-1)!
      await expect(row(page, lastAnswer.id), 'A has caught up with B').toBeVisible()
      await page.waitForTimeout(600)
      const shownBefore = await shownA()
      await box.click()
      await box.focus()
      await page.keyboard.type('bring it back')
      await page.keyboard.press('Enter')
      await expect(box).toHaveValue('')
      await expect(page.locator('.follower-line')).toBeVisible()
      await page.waitForTimeout(1_000)
      const shownAfter = await shownA()
      expect(shownAfter, "A's screen says nothing").toEqual(shownBefore)
      /* a row A showed and storage lacks could only be A's own: it follows, so it writes none */
      const stored = new Set((await chat(page)).map((m) => m.id))
      expect(
        shownAfter.filter((id) => !stored.has(id)),
        "every row on A's screen is in storage"
      ).toEqual([])
      const owners = await said(page, 'bring it back')
      expect(
        owners.filter((m) => m.role === 'user'),
        "B's line only"
      ).toHaveLength(1)

      /* "use MEW here" in A, then the same words. B's lines and their answers came after the
         put-back, so A names what it would set aside and asks once more (task 97); the same words
         again are the ask's chip, and A's copy comes back, once */
      await takeSeat(page, b)
      await say(page, 'bring it back')
      const ASK = /^Bringing it back sets aside what changed here since the put-back: /
      await expect.poll(async () => (await said(page, ASK)).length, { message: 'A asks' }).toBe(1)
      const asked = (await said(page, ASK))[0].body ?? ''
      test.info().annotations.push({ type: "A's ask", description: asked })
      expect(await said(page, /^Brought back/), 'the first words only ask').toHaveLength(0)
      expect(await paperwork(page), 'nothing came back yet').toBe(0)
      await say(page, 'bring it back')
      const broughtRows = async () => (await said(page, /^Brought back what the put-back/)).length
      await expect.poll(broughtRows, { message: 'brought back once' }).toBe(1)
      await expect.poll(() => paperwork(page), { message: 'paperwork is back' }).toBe(1)
      const brought = page.locator('.session-scroll [data-msg]', {
        hasText: 'Brought back what the put-back set aside',
      })
      await expect(chipIn(brought.last(), 'put it back')).toBeEnabled()
      const broughtId = await idOf(brought.last())
      await expect(row(b, broughtId)).toContainText(RESTORE_KEPT_THERE)
      await expect(chipIn(row(b, broughtId), 'put it back')).toHaveCount(0)
      await page.waitForTimeout(1_500)
      expect(await said(page, /^Brought back/), 'said once').toHaveLength(1)

      /* B takes the seat again: "undo the restore" there says where that way back is; A keeps it */
      await takeSeat(b, page)
      await say(b, 'undo the restore')
      await expect.poll(() => after(b, 'undo the restore')).toContain(PUT_BACK_THERE)
      expect(await paperwork(b), 'the week stays as it is').toBe(1)
      await expect(chipIn(row(page, broughtId), 'put it back')).toBeEnabled()

      for (const e of [errsA, errsB]) {
        expect(e.pageErrors).toEqual([])
        expect(e.consoleErrors).toEqual([])
      }
    })

    test(`typed "bring it back" with no way back anywhere: the week stays as it is (${mode})`, async ({
      page,
    }) => {
      const errs = watch(page)
      await boot(page, { at: '' })
      expect(await page.evaluate(() => !!navigator.locks), 'the mode took').toBe(locks)
      const where = async () =>
        (await table<Block>(page, 'blocks'))
          .map((b) => `${b.id}|${b.dayKey}|${b.startMin}|${b.endMin}|${b.status}`)
          .sort()
      const before = await where()
      for (const t of ['bring it back', 'get it back']) {
        await say(page, t)
        await expect
          .poll(async () => (await after(page, t)).some((x) => NO_WAY_BACK.test(x)), { message: t })
          .toBe(true)
      }
      expect(await where(), 'no block moved or went').toEqual(before)
      expect(errs.pageErrors).toEqual([])
      expect(errs.consoleErrors).toEqual([])
    })

    test(`m3: while the backup chunk is out, a tab without the copy says nothing of "this tab" or a tap and shows no chip; with it in, the line says where the copy is (${mode})`, async ({
      page,
    }) => {
      const errsA = watch(page)
      await boot(page, { at: '' })
      expect(await page.evaluate(() => !!navigator.locks), 'the mode took').toBe(locks)
      const restoredId = await restoreThenChange(page)
      /* B: the backup chunk does not arrive in this tab; C: as it ships */
      const cut = { on: true, aborted: 0 }
      const { b, errs: errsB } = await tab(page, cut)
      const { b: c, errs: errsC } = await tab(page)

      /** how a row reads in A (holds the copy), B (no copy, chunk out) and C (no copy, chunk in) */
      async function reads(id: string, label: string, mine: string, there: string, out: string) {
        await expect(row(b, id)).toBeVisible()
        await expect(row(c, id)).toBeVisible()
        await expect(chipIn(row(page, id), label)).toBeEnabled()
        if (mine) await expect(row(page, id)).toContainText(mine)
        await expect(chipIn(row(b, id), label)).toHaveCount(0)
        await expect(row(b, id)).not.toContainText(THIS_TAB)
        await expect(row(b, id)).not.toContainText('the tab where you')
        if (out) await expect(row(b, id)).toContainText(out)
        await expect(chipIn(row(c, id), label)).toHaveCount(0)
        await expect(row(c, id)).toContainText(there)
      }
      /* the Restored line: as stored, less its chip (it says nothing of a tab) */
      await reads(restoredId, 'put it back', '', RESTORE_KEPT_THERE, 'Restored — ')
      /* the ask */
      const { askId } = await putBack(page, restoredId, false)
      await reads(askId, 'put it back', ASK_KEPT, ASK_KEPT_THERE, 'I keep a copy of that first.')
      /* the put-back line */
      await chipIn(row(page, askId), 'put it back').click()
      const line = page.locator('.session-scroll [data-msg]', { hasText: 'Put back: ' }).last()
      await expect(chipIn(line, 'bring it back')).toBeEnabled({ timeout: 15_000 })
      const lineId = await idOf(line)
      await reads(
        lineId,
        'bring it back',
        TAB_KEPT,
        TAB_KEPT_THERE,
        'Put back: your data is as it was before the restore.'
      )
      expect(await paperwork(page)).toBe(0)

      /* B takes the seat and types the way back with the chunk still out: the backup's reload line,
         and the week stays as it is */
      await takeSeat(b, page, c)
      await say(b, 'bring it back')
      /* this line's own answer is the reload line (saidThere -> sayBackupLine -> noteNotLoaded,
         after the owner's line), and nothing after it speaks of a copy, a tab or a tap */
      await expect
        .poll(() => after(b, 'bring it back'), { message: 'the answer with the chunk out' })
        .toContain(BACKUP_NOT_LOADED)
      const reloadLine = b.locator('.session-scroll [data-msg]', {
        hasText: /notes on your backups are one reload away/i,
      })
      await expect(reloadLine).not.toHaveCount(0)
      await b.waitForTimeout(1_000)
      const answers = await after(b, 'bring it back')
      expect(
        answers.filter((x) => /this tab|one tap|the tab where you|brought back/i.test(x)),
        'nothing of a copy'
      ).toEqual([])
      expect(await paperwork(b)).toBe(0)
      expect(await said(b, /^Brought back/)).toHaveLength(0)

      /* the chunk arrives: the same words, the next try, say where the copy is */
      cut.on = false
      await say(b, 'bring it back')
      await expect
        .poll(() => after(b, 'bring it back'), { timeout: 15_000 })
        .toContain(BRING_BACK_THERE)
      expect(await paperwork(b)).toBe(0)

      /* B reloaded, the chunk in: the put-back line says where the copy is, with no chip. (The
         Restored line and the ask are not in the chat any more: the put-back's import put back
         the chat from before the restore, storage.ts importJson, then its own line) */
      await b.reload()
      await expect(b.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
      await expect(row(b, lineId)).toContainText(TAB_KEPT_THERE)
      await expect(chipIn(row(b, lineId), 'bring it back')).toHaveCount(0)

      expect(cut.aborted, 'B asked for the chunk while it was out').toBeGreaterThan(0)
      for (const e of [errsA, errsB, errsC]) expect(e.pageErrors).toEqual([])
      expect(errsA.consoleErrors).toEqual([])
      expect(errsC.consoleErrors).toEqual([])
      /* B's console: only the aborted requests' own lines (at most one each: a browser that keeps a
         failed module fetch logs none for the retry it never sends) */
      expect(errsB.consoleErrors.filter((x) => !/^Failed to load resource/.test(x))).toEqual([])
      expect(errsB.consoleErrors.length).toBeLessThanOrEqual(cut.aborted)
    })

    test(`ten swaps leave one take-over line, word for word, until the owner writes past it (${mode})`, async ({
      page,
    }) => {
      const errsA = watch(page)
      await boot(page, { at: '' })
      expect(await page.evaluate(() => !!navigator.locks), 'the mode took').toBe(locks)
      const { b, errs: errsB } = await tab(page)
      const lines = () => said(page, SEAT_HERE)
      const pages = [b, page]
      for (let k = 0; k < 10; k++) {
        await takeSeat(pages[k % 2], pages[(k + 1) % 2])
        const n = async () => (await lines()).length
        await expect.poll(n, { message: `take-over ${k + 1}` }).toBe(1)
      }
      await page.waitForTimeout(1_500)
      const rows = await chat(page)
      const [one, ...more] = await lines()
      expect(more, 'one line, not ten').toEqual([])
      const at = rows.findIndex((m) => m.id === one.id)
      const owners = rows.slice(at + 1).filter((m) => m.role === 'user')
      expect(owners, 'nothing of the owner after it').toEqual([])
      for (const p of [page, b])
        await expect(
          p.locator('.session-scroll [data-msg]', { hasText: 'This tab writes your week now' })
        ).toHaveCount(1)
      for (const e of [errsA, errsB]) {
        expect(e.pageErrors).toEqual([])
        expect(e.consoleErrors).toEqual([])
      }
    })

    test(`ten swaps with a removal by the Week card after each leave one take-over line, and every removal stands (${mode})`, async ({
      page,
    }) => {
      const errsA = watch(page)
      await boot(page, { at: '' })
      expect(await page.evaluate(() => !!navigator.locks), 'the mode took').toBe(locks)
      const { b, errs: errsB } = await tab(page)
      const week = (p: Page) =>
        p.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Week' })
      await week(page).click()
      /* blocks from today on whose label is unique in their day (round 2's ping-pong picks) */
      const cols = await page.$$eval('.wk-grid .nxb-col:not(.past)', (cs) =>
        cs.map((c) => ({
          day: c.getAttribute('data-daykey') ?? '',
          labels: [...c.querySelectorAll('.nxb-blk[aria-label]')].map(
            (e) => e.getAttribute('aria-label') ?? ''
          ),
        }))
      )
      const picks = cols
        .flatMap((c) =>
          c.labels
            .filter((l, _, all) => all.indexOf(l) === all.lastIndexOf(l))
            .map((l) => ({ day: c.day, l }))
        )
        .slice(0, 10)
      expect(picks.length, 'enough blocks from today on').toBeGreaterThanOrEqual(6)
      const blk = (p: Page, x: { day: string; l: string }) =>
        p
          .locator(`.wk-grid .nxb-col[data-daykey="${x.day}"]`)
          .locator(`.nxb-blk[aria-label="${x.l.replace(/"/g, '\\"')}"]`)
      const storedBefore = live(await table<Block>(page, 'blocks')).length
      /* the newest receipt before the final swap: the one line left must be said after it */
      let lastReceipt = -Infinity
      const pages = [b, page]
      for (let k = 0; k < 10; k++) {
        const p = pages[k % 2]
        if (k === 9) lastReceipt = Math.max(...(await said(page, /^Removed/)).map((m) => m.ts))
        await takeSeat(p, pages[(k + 1) % 2])
        const x = picks[k]
        if (!x) continue
        await week(p).click()
        await blk(p, x).click()
        await p
          .locator('.nx-card button', { hasText: /^Remove$/ })
          .first()
          .click()
        await p
          .locator('.nx-card button', { hasText: /^Remove\?$/ })
          .first()
          .click()
        await p.keyboard.press('Escape')
        const removed = async () => (await said(p, /^Removed/)).length
        await expect.poll(removed, { message: `removal ${k + 1}` }).toBe(k + 1)
      }
      await page.waitForTimeout(1_500)
      const lines = await said(page, SEAT_HERE)
      expect(lines, 'one line, not ten').toHaveLength(1)
      expect(
        lines[0].ts,
        "the final take-over's line, after the receipts before it"
      ).toBeGreaterThan(lastReceipt)
      for (const p of [page, b]) {
        await week(p).click()
        for (const x of picks) await expect(blk(p, x), x.l).toHaveCount(0)
      }
      /* where a revert would land: a removal deletes its stored block */
      expect(
        live(await table<Block>(page, 'blocks')).length,
        'every removal stands in storage'
      ).toBe(storedBefore - picks.length)
      for (const e of [errsA, errsB]) {
        expect(e.pageErrors).toEqual([])
        expect(e.consoleErrors).toEqual([])
      }
    })

    test(`five swaps, a line of the owner's, five swaps: two take-over lines, one each side of it (${mode})`, async ({
      page,
    }) => {
      const errsA = watch(page)
      await boot(page, { at: '' })
      expect(await page.evaluate(() => !!navigator.locks), 'the mode took').toBe(locks)
      const { b, errs: errsB } = await tab(page)
      const pages = [b, page]
      for (let k = 0; k < 10; k++) {
        const p = pages[k % 2]
        await takeSeat(p, pages[(k + 1) % 2])
        if (k === 4) await say(p, "what's next?")
      }
      await page.waitForTimeout(1_500)
      const rows = await chat(page)
      const lines = rows.filter((m) => m.body === SEAT_HERE)
      expect(lines, 'one each side of the owner’s line').toHaveLength(2)
      const owner = rows.findLastIndex((m) => m.role === 'user' && m.body === "what's next?")
      const [first, second] = lines.map((l) => rows.findIndex((m) => m.id === l.id))
      expect(first).toBeLessThan(owner)
      expect(second).toBeGreaterThan(owner)
      expect(rows.slice(second + 1).filter((m) => m.role === 'user')).toEqual([])
      for (const p of [page, b])
        await expect(
          p.locator('.session-scroll [data-msg]', { hasText: 'This tab writes your week now' })
        ).toHaveCount(2)
      for (const e of [errsA, errsB]) {
        expect(e.pageErrors).toEqual([])
        expect(e.consoleErrors).toEqual([])
      }
    })
  })
}
