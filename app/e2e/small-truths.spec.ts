/* Task 162 (#363), small truths from the tip walk, in the built app:
   (1) a block's first click after a resize opens its card. The grid swallows the click that trails
       a real drag, so the drop does not also open the card; a resize pulled past the block's edge is
       released off the block, no click reaches the block, and the swallow used to wait for the
       owner's next real click and eat it. Both releases are walked: on the block, and past its edge.
   (5) Settings' Brain row, brain off: the web line says "nothing leaves this tab"; on the desktop,
       with its shell's chunk out, the line says "this device".
   Parts (2)-(4) are looks; they join after the pause, with the PR's before/after shots.

   The Week rows use the seeded week's Groceries (Sunday 10:00–11:30: open, not held, and tall
   enough to carry its grips, which need 24 px). Sunday's column is selected first, so the
   click that trails a release off the block lands on a selected column and changes nothing else.

   Shifted Date by init script (Wednesday 2027-01-13, 09:40, running), every non-local host
   blocked, neutral names; 0 page errors, 0 console errors and 0 non-local requests asserted (the
   desktop case leaves out only the errors that name the chunk it cuts on purpose). Written by
   ui-tester-view while local runs were paused: CI's e2e job is its first run. */

import { expect, test, type BrowserContext, type Page } from '@playwright/test'

const OFFSET_KEY = '__e2eClockOffset'
const WED_0940 = new Date(2027, 0, 13, 9, 40).getTime() // a Wednesday
const SUNDAY = '2027-01-17'
/* the desktop shell's chunk, its loader's fresh-URL retry included (desktop-chunk.spec.ts) */
const DESKTOP_CHUNK = /\/assets\/desktopShell-[\w-]+\.js/
const LINE_WEB =
  'MEW learns and applies on this device. A gbrain adds cross-session recall on top — off means nothing leaves this tab.'
const LINE_DESKTOP =
  'MEW learns and applies on this device. A gbrain adds cross-session recall on top — off means nothing leaves this device.'

/** the in-page hooks this spec uses; typed here, so global.d.ts stays as is */
interface Hooks {
  __mewHydrated?: () => boolean
  __mewConfigure?: (patch: Record<string, unknown>) => void
}
interface Box {
  x: number
  top: number
  bottom: number
}

/** The page's Date, `startAt` from the first load on, real time after (morning-after.spec.ts). */
async function shiftedClock(page: Page, startAt: number) {
  await page.addInitScript(
    ({ key, at }) => {
      const Real = Date
      if (localStorage.getItem(key) == null) localStorage.setItem(key, String(at - Real.now()))
      const offset = () => Number(localStorage.getItem(key))
      class Shifted extends Real {
        constructor(...args: [] | [string | number | Date]) {
          if (args.length) super(...args)
          else super(Real.now() + offset())
        }
        static now() {
          return Real.now() + offset()
        }
      }
      window.Date = Shifted as DateConstructor
    },
    { key: OFFSET_KEY, at: startAt }
  )
}

/** every host but this machine is refused; what was asked for is kept */
async function keyless(context: BrowserContext) {
  const refused: string[] = []
  await context.route('**/*', (route) => {
    const { hostname } = new URL(route.request().url())
    if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]')
      return route.continue()
    refused.push(route.request().url())
    return route.abort('blockedbyclient')
  })
  return refused
}

/** page errors and console errors, from the first load; `cut` leaves out what names a chunk the
    test cuts on purpose */
function watch(p: Page, cut?: RegExp) {
  const w = { pageErrors: [] as string[], consoleErrors: [] as string[] }
  const named = (text: string, url = '') => !!cut && (cut.test(text) || cut.test(url))
  p.on('pageerror', (e) => {
    if (!named(`${e.message}\n${e.stack ?? ''}`)) w.pageErrors.push(e.message)
  })
  p.on('console', (m) => {
    if (m.type() === 'error' && !named(m.text(), m.location().url)) w.consoleErrors.push(m.text())
  })
  return w
}

/** the built app at the shifted clock, past onboarding, hydrated, quiet hours over the clock */
async function open(page: Page) {
  await shiftedClock(page, WED_0940)
  await page.goto('/')
  await expect(page.locator('.nx-stage')).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.ob-scrim')).toBeVisible({ timeout: 15_000 })
  await page.getByRole('button', { name: 'Skip all' }).click()
  await expect(page.locator('.ob-scrim')).toHaveCount(0, { timeout: 5_000 })
  await page.waitForFunction(() => (window as unknown as Hooks).__mewHydrated?.() === true)
  await page.evaluate(() =>
    (window as unknown as Hooks).__mewConfigure?.({
      quietHours: { startMin: 9 * 60, endMin: 23 * 60 },
    })
  )
}

const sunday = (page: Page) => page.locator(`.wk-grid .nxb-col[data-daykey="${SUNDAY}"]`)
const groceries = (page: Page, span = '10:00 to 11:30') =>
  sunday(page).locator(`.nxb-blk[aria-label^="Groceries, ${span}"]`)
const card = (page: Page) => page.locator('.wk-dock .nx-card')
const dockHint = (page: Page) => page.locator('.wk-dock .wk-dock-hint')

/** the Week, Sunday's column selected (a click on its empty 3:00), Groceries as seeded with its
    bottom grip, and no card in the dock */
async function weekOnSunday(page: Page) {
  await page.locator('.seg2 button', { hasText: 'Week' }).click()
  await expect(page.locator('.wk-grid .nxb-blk').first()).toBeVisible()
  await page.locator('.wk-grid').scrollIntoViewIfNeeded()
  const col = await sunday(page).boundingBox()
  expect(col, "(precondition) Sunday's column is in the Week").not.toBeNull()
  const c = col ?? { x: 0, y: 0, width: 0, height: 0 }
  await page.mouse.click(c.x + c.width / 2, c.y + (3 / 24) * c.height)
  await expect(sunday(page), "(precondition) Sunday's column is the selected one").toHaveClass(
    /\btoday\b/
  )
  await expect(
    groceries(page),
    '(precondition) the seed holds Groceries, Sunday 10:00–11:30'
  ).toHaveCount(1)
  await expect(
    groceries(page).locator('.nxb-resize.bottom'),
    '(precondition) Groceries has its bottom grip'
  ).toHaveCount(1)
  await expect(dockHint(page), '(precondition) no card in the dock yet').toBeVisible()
  await expect(card(page)).toHaveCount(0)
}

/** where the pointer goes: the grip's middle, and an hour's height in Sunday's column */
async function places(page: Page) {
  return page.evaluate((day) => {
    const col = document.querySelector<HTMLElement>(`.wk-grid .nxb-col[data-daykey="${day}"]`)
    const grip = col
      ?.querySelector<HTMLElement>('.nxb-blk[aria-label^="Groceries, 10:00 to 11:30"]')
      ?.querySelector<HTMLElement>('.nxb-resize.bottom')
    if (!col || !grip) return null
    const c = col.getBoundingClientRect()
    const g = grip.getBoundingClientRect()
    return {
      grip: { x: (g.left + g.right) / 2, top: g.top, bottom: g.bottom } as Box,
      colTop: c.top,
      colHeight: c.height,
    }
  }, SUNDAY)
}

/** press Groceries' bottom grip, carry the edge to `hour` on Sunday's column, release there */
async function resizeTo(page: Page, hour: number) {
  const at = await places(page)
  expect(at, "(precondition) Groceries' bottom grip is on screen").not.toBeNull()
  if (!at) return
  const y = at.colTop + (hour / 24) * at.colHeight
  await page.mouse.move(at.grip.x, (at.grip.top + at.grip.bottom) / 2)
  await page.mouse.down()
  await page.mouse.move(at.grip.x, y, { steps: 10 })
  await page.mouse.up()
}

test.describe("task 162: a block's first click after a resize opens its card (#363)", () => {
  test('a resize released on the block: the drop opens no card, the first click after does', async ({
    page,
    context,
  }) => {
    const refused = await keyless(context)
    const errs = watch(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page)
    await weekOnSunday(page)

    /* the bottom edge from 11:30 up to about 10:45: the pointer is released inside the block as
       it was (10:00–11:30), above its grip */
    await resizeTo(page, 10.75)
    const resized = sunday(page).locator('.nxb-blk[aria-label^="Groceries, 10:00 to "]')
    await expect(resized, 'the resize lands: Groceries is one block, still from 10:00').toHaveCount(
      1
    )
    await expect(
      groceries(page),
      'the resize lands: Groceries no longer ends at 11:30'
    ).toHaveCount(0)
    await page.waitForTimeout(400)
    await expect(card(page), 'the click that trails the release opens no card').toHaveCount(0)
    await expect(dockHint(page)).toBeVisible()

    /* the owner's first click on it opens its card */
    await resized.click()
    await expect(card(page), 'the first click after the resize opens the card').toHaveCount(1, {
      timeout: 3_000,
    })
    await expect(card(page)).toContainText('Groceries')

    expect(errs.pageErrors).toEqual([])
    expect(errs.consoleErrors).toEqual([])
    expect(refused).toEqual([])
  })

  test("a resize pulled past the block's edge, released off it: the first click after opens the card", async ({
    page,
    context,
  }) => {
    const refused = await keyless(context)
    const errs = watch(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page)
    await weekOnSunday(page)

    /* the bottom edge pulled up past the block's top to 8:00: the end stops at the shortest
       resize (15 minutes), and the pointer is released on the empty column above the block */
    await resizeTo(page, 8)
    const shortest = groceries(page, '10:00 to 10:15')
    await expect(shortest, 'the resize lands at its shortest: Groceries 10:00–10:15').toHaveCount(1)
    await page.waitForTimeout(400)
    await expect(card(page), 'the release off the block opens no card').toHaveCount(0)

    /* the owner's first click on it opens its card (it was swallowed) */
    await shortest.click()
    await expect(card(page), 'the first click after the resize opens the card').toHaveCount(1, {
      timeout: 3_000,
    })
    await expect(card(page)).toContainText('Groceries')

    expect(errs.pageErrors).toEqual([])
    expect(errs.consoleErrors).toEqual([])
    expect(refused).toEqual([])
  })
})

test.describe("task 162: Settings' Brain row, brain off, says what is true where it runs (#363)", () => {
  const brainRow = (page: Page) =>
    page.locator('.set-row', { has: page.locator('.rt', { hasText: /^Brain$/ }) })

  test('on the web: off means nothing leaves this tab', async ({ page, context }) => {
    const refused = await keyless(context)
    const errs = watch(page)
    await open(page)
    await page.getByRole('button', { name: 'settings', exact: true }).click()
    await expect(brainRow(page)).toBeVisible()
    await expect(brainRow(page).locator('.rs')).toHaveText(LINE_WEB)
    expect(errs.pageErrors).toEqual([])
    expect(errs.consoleErrors).toEqual([])
    expect(refused).toEqual([])
  })

  test("on the desktop, its shell's chunk out: off means nothing leaves this device", async ({
    page,
    context,
  }) => {
    const refused = await keyless(context)
    const errs = watch(page, /desktopShell/)
    let cut = 0
    await page.route(DESKTOP_CHUNK, (route) => {
      cut++
      return route.abort('internetdisconnected')
    })
    /* the shell at its window seams, before the first script runs (desktop-chunk.spec.ts's
       stand-in, with an empty disk): its chunk is cut, so nothing here is called */
    await page.addInitScript(() => {
      const w = window as unknown as Record<string, unknown>
      w.__TAURI_INTERNALS__ = {}
      w.__TAURI__ = {
        fs: {
          mkdir: async () => {},
          writeTextFile: async () => {},
          readTextFile: async (p: string) => {
            throw new Error(`ENOENT: ${p}`)
          },
          readDir: async () => [],
          remove: async () => {},
          rename: async () => {},
        },
        path: {
          BaseDirectory: { Document: 6 },
          documentDir: async () => '/home/user/Documents',
          join: async (...parts: string[]) => parts.join('/'),
        },
        opener: { openPath: async () => {}, openUrl: async () => {} },
        window: { getCurrentWindow: () => ({ onCloseRequested: async () => () => {} }) },
        core: { invoke: async (cmd: string) => (cmd === 'brain_status' ? '' : null) },
        event: { listen: async () => () => {} },
      }
    })
    await open(page)
    expect(cut, "(precondition) the desktop shell's chunk was asked for, and cut").toBeGreaterThan(
      0
    )
    await page.getByRole('button', { name: 'settings', exact: true }).click()
    await expect(brainRow(page)).toBeVisible()
    await expect(brainRow(page).locator('.rs')).toHaveText(LINE_DESKTOP)
    expect(errs.pageErrors).toEqual([])
    expect(errs.consoleErrors).toEqual([])
    expect(refused).toEqual([])
  })
})
