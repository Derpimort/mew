/* Task 91, review B1: a live drag is the top layer for Escape. The Week dock is a layer whose
   scope is the whole week, and a press focuses the pressed block, so with the dock open Escape
   mid-drag reached the dock first: the dock closed, the drag stayed armed, and the release moved
   the block the owner tried to put back. Here, by mouse with one Escape: open the dock on a block,
   drag that block, Escape, let go. The drag ends where it began, the dock stays open, and the next
   Escape closes the dock. */

import { test, expect, type Page } from '@playwright/test'
import { boot } from './helpers'

interface Block {
  id: string
  title: string
  dayKey: string
  startMin: number
  endMin: number
}

/** the blocks as storage holds them (the database exists: boot wrote the seed) */
function storedBlocks(p: Page): Promise<Block[]> {
  return p.evaluate(
    () =>
      new Promise<Block[]>((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const get = db.transaction('blocks', 'readonly').objectStore('blocks').getAll()
          get.onsuccess = () => {
            db.close()
            resolve(get.result as Block[])
          }
          get.onerror = () => {
            db.close()
            reject(get.error)
          }
        }
      })
  )
}

const TITLE = 'Lunch, away from screen'
const span = (b?: Block) => (b ? `${b.dayKey} ${b.startMin}-${b.endMin}` : 'gone')

test('with the Week dock open, Escape mid-drag cancels the drag and only the drag: the block stays, the dock stays open, and the next Escape closes it', async ({
  page,
}) => {
  await boot(page)
  await page.locator('.seg2 button', { hasText: 'Week' }).click()
  const lunch = page.locator(`.wk-grid .nxb-blk[aria-label^="${TITLE}, "]`)
  await expect(lunch, "seed: today's lunch is on the Week").toHaveCount(1)
  await lunch.click()
  const dock = page.locator('.wk-dock .nx-card')
  await expect(dock, 'seed: one click opens the dock on it').toContainText('Lunch')
  const before = (await storedBlocks(page)).find((b) => b.title === TITLE)
  expect(before, 'seed: the lunch is stored').toBeTruthy()

  const box = await lunch.boundingBox()
  expect(box).not.toBeNull()
  const x = box!.x + box!.width / 2
  const y = box!.y + box!.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  for (let i = 1; i <= 6; i++) {
    await page.mouse.move(x, y + i * 8)
    await page.waitForTimeout(30)
  }
  await expect(page.locator('.wk-ghost'), 'the drag is live: its ghost is drawn').toHaveCount(1)

  await page.keyboard.press('Escape')
  await expect(page.locator('.wk-ghost'), 'Escape ended the drag').toHaveCount(0)
  await page.mouse.up()
  await page.waitForTimeout(400)
  const after = (await storedBlocks(page)).find((b) => b.id === before!.id)
  expect(span(after), 'the release moved nothing: the block is where it was').toBe(span(before))
  await expect(dock, 'the dock is still open on it').toContainText('Lunch')

  await page.keyboard.press('Escape')
  await expect(dock, 'the next Escape closes the dock').toHaveCount(0)
})
