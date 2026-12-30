/* One writer per profile (task 77) through the built app: a second tab of the
   same profile follows. Its line takes a band of its own, so it covers
   nothing the pages show; its chat scrolls, so the owner can read back; and
   nothing in it takes a tap, a typed key or Ctrl+K until "use MEW here".
   (What a follower writes, and how the seat moves, is pinned store-side in
   state/__tests__/two-tabs.test.ts.) */

import { readFile } from 'node:fs/promises'
import { test, expect, type Page } from '@playwright/test'
import { AT, boot } from './helpers'

/** a second tab of the same profile (the same browser context) */
async function follower(page: Page, size: { width: number; height: number }) {
  const b = await page.context().newPage()
  await b.setViewportSize(size)
  await b.goto(`/${AT}`)
  await expect(b.locator('.follower-line')).toBeVisible({ timeout: 15_000 })
  await expect(b.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  return b
}

async function say(page: Page, text: string) {
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(text)
  await box.press('Enter')
  await expect(page.locator('.mew-thinking')).toHaveCount(0, { timeout: 15_000 })
}

test('a following tab reads: its chat scrolls, and nothing in it takes a tap, a key or Ctrl+K', async ({
  page,
}) => {
  await boot(page)
  /* the writer's chat grows past one screen of the follower's */
  for (const ask of ["what's next?", 'how is my week?', "what's next?"]) await say(page, ask)
  const b = await follower(page, { width: 1280, height: 560 })

  const scroll = b.locator('.session-scroll')
  const room = await scroll.evaluate((el) => el.scrollHeight - el.clientHeight)
  expect(room, 'the chat has more than a screen').toBeGreaterThan(40)
  const before = await scroll.evaluate((el) => el.scrollTop)
  await scroll.hover()
  await b.mouse.wheel(0, -2000)
  await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBeLessThan(before)

  /* a tap on settings goes nowhere; typing writes nothing; Ctrl+K opens nothing */
  await b.getByRole('button', { name: 'settings', exact: true }).click()
  await expect(b.locator('.seg2')).toBeVisible()
  const box = b.getByLabel('compose message to MEW')
  await box.click()
  await box.focus() // as a Tab would land it
  await b.keyboard.type('plan paperwork')
  await b.keyboard.press('Enter')
  await expect(box).toHaveValue('')
  await b.keyboard.press('ControlOrMeta+k')
  await expect(b.getByRole('dialog')).toHaveCount(0)

  /* looking is not writing: the follower switches Focus / Week for itself,
     and the writer's view stays as it was (H12) */
  const view = (p: Page, name: string) =>
    p.getByRole('group', { name: 'View' }).getByRole('button', { name })
  const writerWeek = await view(page, 'Week').getAttribute('aria-pressed')
  await view(b, 'Week').click()
  await expect(view(b, 'Week')).toHaveAttribute('aria-pressed', 'true')
  await view(b, 'Focus').click()
  await expect(view(b, 'Focus')).toHaveAttribute('aria-pressed', 'true')
  await expect(view(page, 'Week')).toHaveAttribute('aria-pressed', writerWeek ?? 'false')

  /* "use MEW here": the pages take taps and keys again */
  await b.getByRole('button', { name: 'use MEW here' }).click()
  await expect(b.locator('.follower-line')).toHaveCount(0)
  await box.click()
  await b.keyboard.type('hello')
  await expect(box).toHaveValue('hello')
  await expect(page.locator('.follower-line')).toBeVisible()
})

for (const width of [900, 1280, 1440]) {
  test(`the follower's line covers nothing at ${width} px wide`, async ({ page }) => {
    await boot(page)
    const b = await follower(page, { width, height: 800 })
    const band = (await b.locator('.follower-line').boundingBox())!
    expect(band.height, 'one line').toBeLessThan(44)
    const below = band.y + band.height - 0.5
    for (const sel of ['.brand', '.seg2', '.right-col', '.left-stage']) {
      const box = (await b.locator(sel).first().boundingBox())!
      expect(box.y, `${sel} starts below the line`).toBeGreaterThanOrEqual(below)
    }
    /* the pages end at the bottom of the window: the band takes its height
       from them, not from below the fold */
    const grid = (await b.locator('.left-stage').boundingBox())!
    expect(grid.y + grid.height).toBeLessThanOrEqual(800 + 0.5)
  })
}

test('a follower whose line did not load keeps the one tap that matters', async ({ page }) => {
  await boot(page)
  /* the follower's chunk (its line and read-only handlers) does not arrive */
  const b = await page.context().newPage()
  await b.route(/\/followerUi-[^/]*\.js/, (route) => route.abort('internetdisconnected'))
  await b.setViewportSize({ width: 1280, height: 800 })
  await b.goto(`/${AT}`)
  const line = b.locator('.follower-line')
  await expect(line).toBeVisible({ timeout: 15_000 })
  await expect(line).toContainText('MEW is open in another tab')
  /* the pages stay as they are: typing writes nothing, and a tap on them
     asks for the chunk again, which does not arrive either */
  const box = b.getByLabel('compose message to MEW')
  await b.keyboard.type('plan paperwork')
  await expect(box).toHaveValue('')
  await b.mouse.click(640, 400)
  await expect(line).toContainText('MEW is open in another tab')
  /* "use MEW here" still takes the profile, and the other tab follows */
  await b.getByRole('button', { name: 'use MEW here' }).click()
  await expect(b.locator('.follower-line')).toHaveCount(0)
  await expect(page.locator('.follower-line')).toBeVisible()
  await box.click()
  await b.keyboard.type('hello')
  await expect(box).toHaveValue('hello')
})

for (const [how, ask] of [
  ['a tap on the week', (b: Page) => b.mouse.click(640, 400)],
  [
    'the tab coming to the front',
    (b: Page) => b.evaluate(() => window.dispatchEvent(new Event('focus'))),
  ],
] as const) {
  test(`a follower whose line missed once gets it on ${how}`, async ({ page }) => {
    await boot(page)
    /* the first request for the follower's chunk does not arrive; the next does */
    const b = await page.context().newPage()
    let asked = 0
    await b.route(/\/followerUi-[^/]*\.js/, (route) =>
      asked++ === 0 ? route.abort('internetdisconnected') : route.continue()
    )
    await b.setViewportSize({ width: 1280, height: 800 })
    await b.goto(`/${AT}`)
    await expect(b.locator('.follower-line')).toContainText('MEW is open in another tab', {
      timeout: 15_000,
    })
    const pages = b.locator('[data-following]')
    await expect(pages).toHaveAttribute('inert')
    /* a tap on the line asks for nothing: it is the line's own */
    await b.locator('.follower-line span').click()
    expect(asked).toBe(1)
    await ask(b)
    await expect(pages).not.toHaveAttribute('inert')
    expect(asked).toBe(2)
    /* its line still takes the profile */
    await b.getByRole('button', { name: 'use MEW here' }).click()
    await expect(b.locator('.follower-line')).toHaveCount(0)
    await expect(page.locator('.follower-line')).toBeVisible()
  })
}

test("a way back's tap in a following tab that holds its copy takes the seat, then acts", async ({
  page,
}) => {
  await boot(page)
  /* this week's backup, restored over it: the Restored line's [put it back]
     is this tab's (its copy lives in this tab's memory) */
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
  const putBack = page
    .locator('.session-scroll [data-msg]', { hasText: 'Restored' })
    .last()
    .getByRole('button', { name: 'choose put it back' })
  await expect(putBack).toBeEnabled({ timeout: 15_000 })

  /* another tab takes the seat: this one follows, and still holds the copy */
  const b = await follower(page, { width: 1280, height: 800 })
  await b.getByRole('button', { name: 'use MEW here' }).click()
  await expect(b.locator('.follower-line')).toHaveCount(0)
  await expect(page.locator('.follower-line')).toBeVisible()

  /* the owner's tap on it is theirs, as "use MEW here" is: this tab writes
     again, and the put-back answers here */
  await putBack.click()
  await expect(page.locator('.follower-line')).toHaveCount(0, { timeout: 15_000 })
  await expect(b.locator('.follower-line')).toBeVisible()
  await expect(
    page
      .locator('.session-scroll [data-msg]', { hasText: /Putting it back sets aside|Put back: / })
      .last()
  ).toBeVisible()
})
