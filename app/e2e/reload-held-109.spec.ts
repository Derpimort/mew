/* Task 109 through the built app: "reload MEW" while this device refuses
   every write. The Week's moves are refused by the copy (an IDBObjectStore
   put/add wrapper that throws QuotaExceededError for 'blocks'), so the write
   keeper holds them; the close journal that would carry them across a
   reload is refused too (Storage.prototype.setItem throws). The palette's
   chunk, cut off on its way, gives the reload offer. Its chip waits: one
   line says where the changes are, its "download a copy" gives a file that
   holds them, and its own "reload MEW" reloads. What the stand-in refused
   is recorded and attached. */

import { readFile } from 'node:fs/promises'
import { test, expect, type Page } from '@playwright/test'
import { boot } from './helpers'

/* under any retry address the loader asks with */
const PALETTE_CHUNK = /\/assets\/CommandPalette-[\w-]+\.js(\?[^/]*)?$/
const reloadOffer = (page: Page) => page.locator('.tui-nudge', { hasText: 'nudge/reload' })
/* the card reads in lower case, MEW aside (cardCase) */
const LEAVE_LINE = new RegExp(
  '^your latest changes live in this window for now: a reload starts from ' +
    'this device.s copy, which is from before them\\. download a copy first, ' +
    'then reload MEW; once this device takes writes again, "restore…" under ' +
    'backup & restore in settings brings that copy back\\.$'
)
const tile = (page: Page, label: string) => page.locator(`.nxb-blk[aria-label^="${label}"]`)

type Row = Record<string, unknown>

/** a table of this profile's copy, read straight from IndexedDB */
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

const startOf = (rows: Row[], title: RegExp) =>
  rows.find((b) => title.test(String(b.title)) && b.status !== 'removed')?.startMin

/** The full disk: from now on this page's copy refuses every write of a
    block, and localStorage refuses every key. Each refusal is recorded. */
const fillTheDisk = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __refused: string[] }
    w.__refused = []
    const full = (what: string) => {
      w.__refused.push(what)
      return new DOMException('the disk is full', 'QuotaExceededError')
    }
    for (const op of ['put', 'add'] as const) {
      const own = IDBObjectStore.prototype[op]
      IDBObjectStore.prototype[op] = function (
        this: IDBObjectStore,
        ...args: Parameters<IDBObjectStore['put']>
      ) {
        if (this.name === 'blocks' && this.transaction.db.name === 'mew') throw full(`${op} blocks`)
        return own.apply(this, args)
      }
    }
    Storage.prototype.setItem = function (this: Storage, key: string) {
      throw full(`setItem ${key}`)
    }
  })

const refused = (page: Page) =>
  page.evaluate(() => (window as unknown as { __refused: string[] }).__refused)

/** What holds focus now: the tile itself when its label starts with `label`,
    else the focused element's tag, class and label, for the failure line. */
const focusHolder = (page: Page, label: string) =>
  page.evaluate((l) => {
    const el = document.activeElement
    if (!el || el === document.body) return 'nothing (the page itself)'
    const named = el.getAttribute('aria-label') ?? ''
    if (el.classList.contains('nxb-blk') && named.startsWith(l)) return 'the tile'
    const cls = [...el.classList].map((c) => `.${c}`).join('')
    return `${el.tagName.toLowerCase()}${cls}${named ? ` "${named}"` : ''}`
  }, label)

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** `label`'s tile is the focused element; else the case fails naming what is */
const holdsFocus = (page: Page, label: string, when: string) =>
  expect
    .poll(() => focusHolder(page, label), {
      message: `focus is on "${label}" ${when}; this holds it instead`,
    })
    .toBe('the tile')

/** a frame asked for now runs after every frame the page asked for before it */
const nextFrame = (page: Page) =>
  page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => done())))

/** One Week move through the keys (Shift+↓, 15 min later), read on its tile.
    The key goes in only once `from`'s tile is the focused element. After the
    key, the status line must name that block's move, so a key that reached
    another block fails here and names the block it moved. The key also asks
    for a frame that gives focus to the moved tile (WeekColumns' focusBlock);
    a tile moved within its day keeps focus meanwhile, so its focus alone does
    not show that frame has run. The move ends one frame on, with the moved
    tile holding focus, so the next move's focus() comes after the Week's.
    Each focus wait fails naming what holds focus. */
async function moveDown(page: Page, from: string, to: string) {
  await tile(page, from).first().focus()
  await holdsFocus(page, from, 'before the key')
  await page.keyboard.press('Shift+ArrowDown')
  const start = /, (\d{1,2}:\d{2}) to /.exec(to)?.[1] ?? to
  await expect(page.locator('[data-wk-live]'), `the status line names "${from}"'s move`).toHaveText(
    new RegExp(`^${escaped(from)} to \\d{1,2}:\\d{2}, moved to ${escaped(start)}$`)
  )
  await expect(tile(page, to)).toHaveCount(1)
  await nextFrame(page)
  await holdsFocus(page, to, 'after its move')
}

test('"reload MEW" with the writes and the close journal refused: the chip waits, a copy holds the changes, then the line\'s own chip reloads', async ({
  page,
}) => {
  test.setTimeout(60_000)
  let offline = true
  await page.route(PALETTE_CHUNK, (route) =>
    offline ? route.abort('internetdisconnected') : route.continue()
  )
  await boot(page)
  await page.locator('.seg2 button', { hasText: 'Week' }).click()
  await expect(tile(page, 'Reply to Sam, 14:30 to 15:00')).toHaveCount(1)
  await expect(tile(page, 'Team standup, 11:30 to 12:00')).toHaveCount(1)
  /* SPEC: the seed is on this device before the disk fills */
  const seeded = async () => startOf(await stored(page, 'blocks'), /^Reply to Sam/)
  await expect.poll(seeded, { message: 'SPEC: the copy holds the seed' }).toBe(14 * 60 + 30)

  await fillTheDisk(page)
  await moveDown(page, 'Reply to Sam, 14:30', 'Reply to Sam, 14:45 to 15:15')
  await moveDown(page, 'Reply to Sam, 14:45', 'Reply to Sam, 15:00 to 15:30')
  await moveDown(page, 'Team standup, 11:30', 'Team standup, 11:45 to 12:15')
  /* SPEC: the stand-in refused the moves, and the copy is from before them */
  await expect.poll(() => refused(page)).toContain('put blocks')
  const kept = await stored(page, 'blocks')
  expect(startOf(kept, /^Reply to Sam/), 'SPEC: the copy keeps 14:30').toBe(14 * 60 + 30)
  expect(startOf(kept, /^Team standup/), 'SPEC: the copy keeps 11:30').toBe(11 * 60 + 30)

  /* the palette, cut off on its way: its line's chip asks for the reload */
  let loads = 0
  page.on('load', () => loads++)
  await page.evaluate(() => {
    ;(window as unknown as { __samePage: number }).__samePage = 1
    ;(document.activeElement as HTMLElement | null)?.blur()
  })
  await page.keyboard.press('ControlOrMeta+k')
  await expect(reloadOffer(page)).toHaveCount(1)
  const asked = reloadOffer(page).getByRole('button', { name: /^reload MEW/ })
  await asked.click()

  /* CLAIM: the chip waits, and one line says where the changes are */
  const line = page.locator('.tui-nudge', { hasText: 'your latest changes live in this window' })
  await expect(line).toHaveCount(1)
  await expect(line).toContainText('nudge/storage')
  await expect(line.locator('p')).toHaveText(LEAVE_LINE)
  const chips = line.getByRole('button')
  await expect(chips).toHaveCount(2)
  await expect(chips.nth(0)).toHaveAccessibleName(/^download a copy/)
  await expect(chips.nth(1)).toHaveAccessibleName(/^reload MEW/)
  expect(loads, 'CLAIM: the page stays').toBe(0)
  const same = await page.evaluate(() => (window as unknown as { __samePage?: number }).__samePage)
  expect(same, 'CLAIM: the page stays').toBe(1)

  /* the stand-in's record: the moves and the close journal were refused */
  const record = await refused(page)
  await test.info().attach('what the stand-in refused', {
    body: JSON.stringify(record, null, 2),
    contentType: 'application/json',
  })
  expect(record, 'SPEC: the copy refused the moves').toContain('put blocks')
  expect(record, 'SPEC: localStorage refused the journal').toContain('setItem mew-close-journal')

  /* CLAIM: "download a copy" gives a file that holds the changes; the line
     stays open for its reload */
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    line.getByRole('button', { name: /^download a copy/ }).click(),
  ])
  const copy = JSON.parse(await readFile(await file.path(), 'utf8')) as { blocks: Row[] }
  expect(startOf(copy.blocks, /^Reply to Sam/), 'the copy holds 15:00').toBe(15 * 60)
  expect(startOf(copy.blocks, /^Team standup/), 'the copy holds 11:45').toBe(11 * 60 + 45)
  await expect(line.getByRole('button')).toHaveCount(2)
  expect(loads, 'CLAIM: the copy leaves the page as it is').toBe(0)

  /* CLAIM: the line's own "reload MEW" reloads, and the reload starts from
     this device's copy, as the line says */
  offline = false
  await Promise.all([
    page.waitForEvent('load', { timeout: 15_000 }),
    line.getByRole('button', { name: /^reload MEW/ }).click(),
  ])
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
  await page.locator('.seg2 button', { hasText: 'Week' }).click()
  await expect(tile(page, 'Reply to Sam, 14:30 to 15:00')).toHaveCount(1)
  await expect(tile(page, 'Team standup, 11:30 to 12:00')).toHaveCount(1)
})
