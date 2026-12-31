/* Task 139 through the built app: the last edit before a close is kept.
   ui-tester-drag's c9 run (640 closes): an edit whose IndexedDB transaction
   was still open at pagehide was lost 91 of 129 times, silently. Here the
   page closes at once after each edit, with nothing waited for, and the next
   start (a new page of the same profile) has it. And the replay's chunk, cut
   off on its way, says its reload line, whose chip brings it. */

import { test, expect, type Page } from '@playwright/test'
import { AT, boot } from './helpers'

/** a table of this profile's copy, read straight from IndexedDB */
const stored = (p: Page, table: string) =>
  p.evaluate(
    (t) =>
      new Promise<Record<string, unknown>[]>((done, fail) => {
        const open = indexedDB.open('mew')
        open.onerror = () => fail(open.error)
        open.onsuccess = () => {
          const db = open.result
          const all = db.transaction(t, 'readonly').objectStore(t).getAll()
          all.onerror = () => fail(all.error)
          all.onsuccess = () => {
            db.close()
            done(all.result as Record<string, unknown>[])
          }
        }
      }),
    table
  )

/** the page goes at once (pagehide, with whatever is open left open), and
    the next start is a new page of the same profile */
async function closeAndStart(page: Page) {
  const context = page.context()
  await page.close()
  const next = await context.newPage()
  await next.goto(`/${AT}`)
  /* the week is in (with the now-block done there is no countdown to wait for) */
  await expect(next.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(next.locator('.seg2')).toBeVisible({ timeout: 15_000 })
  return next
}

const openWeek = (page: Page) => page.locator('.seg2 button', { hasText: 'Week' }).click()
const blockTitled = (rows: Record<string, unknown>[], title: RegExp) =>
  rows.find((b) => title.test(String(b.title)) && b.status !== 'removed')

test('a drag, then the page closes at once: the next start has it', async ({ page }) => {
  await boot(page)
  await openWeek(page)
  await page.locator('.nxb-blk[aria-label^="Reply to Sam"]').first().focus()
  await page.keyboard.press('Shift+ArrowDown') // through the drag door
  const next = await closeAndStart(page)
  const sam = blockTitled(await stored(next, 'blocks'), /^Reply to Sam/)
  expect(sam?.startMin).toBe(14 * 60 + 45)
  await openWeek(next)
  await expect(next.locator('.nxb-blk[aria-label^="Reply to Sam, 14:45"]')).toHaveCount(1)
})

test('a done, then the page closes at once: the next start has it', async ({ page }) => {
  await boot(page)
  await openWeek(page)
  await page.locator('.nxb-blk.now').first().click()
  await page
    .locator('.wk-dock .nx-card')
    .getByRole('button', { name: /done — a mew/i })
    .click()
  const next = await closeAndStart(page)
  expect(blockTitled(await stored(next, 'blocks'), /^Q3 deck — deep work/)?.status).toBe('done')
})

test('a delete, then the page closes at once: the next start has it', async ({ page }) => {
  await boot(page)
  await openWeek(page)
  await page.locator('.nxb-blk[aria-label^="Reply to Sam"]').first().click()
  const card = page.locator('.wk-dock .nx-card')
  await card.getByRole('button', { name: 'Remove', exact: true }).click()
  await card.getByRole('button', { name: 'Remove?' }).click()
  const next = await closeAndStart(page)
  expect(blockTitled(await stored(next, 'blocks'), /^Reply to Sam/)).toBeUndefined()
  await openWeek(next)
  await expect(next.locator('.nxb-blk[aria-label^="Reply to Sam"]')).toHaveCount(0)
})

test('a typed command, then the page closes at once: its block and both lines are there', async ({
  page,
}) => {
  await boot(page)
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill('block paperwork at 15:00 today')
  await box.press('Enter')
  await expect(page.locator('.session-scroll [data-msg]').last()).toContainText(/paperwork/i)
  const next = await closeAndStart(page)
  expect(blockTitled(await stored(next, 'blocks'), /paperwork/i)).toBeTruthy()
  const chat = (await stored(next, 'chat')).map((m) => String(m.body))
  expect(chat).toContain('block paperwork at 15:00 today')
  await expect(
    next.locator('.session-scroll [data-msg]', { hasText: 'block paperwork at 15:00 today' })
  ).toHaveCount(1)
})

test("the replay's chunk cut off on its way: the reload line, and its chip lays the edit in", async ({
  page,
}) => {
  await boot(page)
  /* a journal a close left: the deck's title as it was on its way */
  const deck = blockTitled(await stored(page, 'blocks'), /^Q3 deck — deep work/)!
  const context = page.context()
  await page.evaluate(
    (row: Record<string, unknown>) =>
      localStorage.setItem(
        'mew-close-journal',
        JSON.stringify({ v: 4, rows: { blocks: { [row.id as string]: row } } })
      ),
    { ...deck, title: `${String(deck.title)}, laid from the journal` }
  )
  await page.close()
  const next = await context.newPage()
  await next.route(/\/closeReplay-[^/]*\.js/, (route) => route.abort('internetdisconnected'))
  await next.goto(`/${AT}`)
  const line = next.locator('.session-scroll [data-msg]', {
    hasText: 'Your last edits before MEW closed are one reload away',
  })
  await expect(line).toHaveCount(1, { timeout: 15_000 })
  expect(blockTitled(await stored(next, 'blocks'), /^Q3 deck — deep work/)?.title).toBe(deck.title)
  await next.unroute(/\/closeReplay-[^/]*\.js/)
  /* the chip reloads once the writes have settled (reloadMew): the copy is
     read on the new page, with its week in (the old page's count is on
     screen until it goes) */
  await Promise.all([
    next.waitForEvent('load', { timeout: 15_000 }),
    line.getByRole('button', { name: 'reload MEW' }).click(),
  ])
  await expect(next.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(next.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
  await expect
    .poll(async () => blockTitled(await stored(next, 'blocks'), /^Q3 deck — deep work/)?.title, {
      timeout: 15_000,
    })
    .toBe(`${String(deck.title)}, laid from the journal`)
})
