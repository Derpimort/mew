/* Task 89, PR 2: the Week holds an hour at laptop size. Its browser rows, written red first
   against the release branch while local runs were paused: CI's e2e job is their first run.

   - After a drag that carries a block to another day, the first click on another block opens
     its card (a drop that lands off its block once swallowed the next click, wherever it was).
   - At 1440x900 an hour of the full-day grid is about 23 px. A 1 h block shows its title whole.
     It resizes by a grip at each edge, each a target 24 px tall or more, read by hit-testing
     what a pointer there reaches (a grip drawn in parts, inside the tile and beyond its edge,
     is one target). Its body still moves it, and the block under it stays reachable.
   - A block shorter than 30 min with another right after it never paints over that block, at
     1440x900 and 1280x720 (20 min then 40, and 15 then 30).
   - A block carried straight across to another day keeps its time.
   - The dock's card offers 'longer' and 'shorter', the pointer's other way to resize: 24 px
     targets, one step of the grid's snap each, taken back by one 'undo that'. At the day's
     end, against the block right after it, or at its smallest, the button says why the block
     holds.

   The rows read what a pointer reaches and where the tiles are drawn, so they hold whichever way
   the tile is built. The clock: Wednesday 2026-09-16 at 09:40, on a shifted Date set by an init
   script. Thursday's and Friday's blocks are this file's own, written with MEW closed (a
   same-origin blank page). Every host but this one is refused. */

import { test, expect, type BrowserContext, type Page } from '@playwright/test'
import { boot } from './helpers'

const THU = '2026-09-17'
const FRI = '2026-09-18'
const H = (h: number, m = 0) => h * 60 + m

interface Block {
  id: string
  title: string
  dayKey: string
  startMin: number
  endMin: number
  status: string
}

/** an owned, open block of this file's week */
const own = (id: string, title: string, dayKey: string, startMin: number, endMin: number) => ({
  id,
  title,
  tag: 'work',
  dayKey,
  startMin,
  endMin,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
})
const SEEDED = [
  own('e89-paper', 'Paperwork', THU, H(12, 5), H(13, 5)),
  own('e89-s20', 'Warm-up', THU, H(8), H(8, 20)),
  own('e89-s40', 'Mail triage', THU, H(8, 20), H(9)),
  own('e89-s15', 'Plant care', THU, H(19), H(19, 15)),
  own('e89-s30', 'Phone check-in', THU, H(19, 15), H(19, 45)),
  own('e89-up', 'Deck outline', THU, H(15), H(16)),
  own('e89-low', 'Budget notes', THU, H(16), H(17)),
  own('e89-click', 'Design review', FRI, H(10), H(11)),
  own('e89-move', 'Grant draft', FRI, H(13, 30), H(14, 30)),
  own('e89-late', 'Late read', FRI, H(23), H(24)),
]

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]'])
async function localOnly(context: BrowserContext) {
  const refused: string[] = []
  await context.route(
    (url) => !LOCAL.has(url.hostname),
    (route) => {
      refused.push(route.request().url())
      return route.abort('blockedbyclient')
    }
  )
  /* a same-origin page with no app on it: the week is written there with MEW closed */
  await context.route('**/__blank', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>blank</title>' })
  )
  return refused
}
const wednesday = (context: BrowserContext) =>
  context.addInitScript({
    content: `(() => {
  const Real = Date
  const t0 = ${Date.now()}
  const at = new Real(2026, 8, 16, 9, 40, 0, 0)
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

/** the profile's settings row, as stored */
const seenOnboarding = (p: Page) =>
  p.evaluate(
    () =>
      new Promise<boolean>((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const get = db.transaction('kv', 'readonly').objectStore('kv').get('settings')
          get.onsuccess = () => {
            db.close()
            resolve(get.result?.value?.hasSeenOnboarding === true)
          }
          get.onerror = () => {
            db.close()
            reject(get.error)
          }
        }
      })
  )
/** every block, as stored */
const blocks = (p: Page) =>
  p.evaluate(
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
const stored = async (p: Page, id: string) => {
  const b = (await blocks(p)).find((x) => x.id === id)
  return b ? `${b.dayKey} ${b.startMin}-${b.endMin}` : 'gone'
}
const span = (dayKey: string, start: number, end: number) => `${dayKey} ${start}-${end}`

/** MEW on Wednesday with Thursday and Friday holding this file's blocks alone, in the Week */
async function weekOf(
  page: Page,
  context: BrowserContext,
  size: { width: number; height: number }
) {
  await page.setViewportSize(size)
  await localOnly(context)
  await wednesday(context)
  await boot(page, { at: '' })
  await expect.poll(() => seenOnboarding(page)).toBe(true)
  await page.goto('/__blank')
  await page.evaluate(
    ({ seeded, days }) =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const tx = db.transaction('blocks', 'readwrite')
          const store = tx.objectStore('blocks')
          const all = store.getAll()
          all.onsuccess = () => {
            for (const b of all.result as { id: string; dayKey: string }[])
              if (days.includes(b.dayKey)) store.delete(b.id)
            for (const b of seeded) store.put(b)
          }
          tx.oncomplete = () => {
            db.close()
            resolve()
          }
          tx.onerror = () => {
            db.close()
            reject(tx.error)
          }
        }
      }),
    { seeded: SEEDED, days: [THU, FRI] }
  )
  await page.goto('/')
  await expect(page.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.ob-scrim')).toHaveCount(0)
  await page.locator('.seg2 button', { hasText: 'Week' }).click()
  await expect(tile(page, 'Paperwork')).toBeVisible()
}

/** a block's tile, by the start of its spoken name */
const tile = (p: Page, title: string) => p.locator(`.nxb-blk[aria-label^="${title}, "]`)
const dockCard = (p: Page) => p.locator('.wk-dock .nx-card')

/** the y a clock minute sits at in a day's column, on screen */
async function yOf(p: Page, dayKey: string, min: number) {
  const col = await p.locator(`.nxb-col[data-daykey="${dayKey}"]`).boundingBox()
  expect(col, `the ${dayKey} column`).not.toBeNull()
  return col!.y + (min / (24 * 60)) * col!.height
}

/** press at (x, y), carry the pointer to (toX, toY) past the drag threshold in paced steps,
    let go */
async function dragFrom(p: Page, x: number, y: number, toX: number, toY: number) {
  await p.mouse.move(x, y)
  await p.mouse.down()
  for (let i = 1; i <= 12; i++) {
    await p.mouse.move(x + ((toX - x) * i) / 12, y + ((toY - y) * i) / 12)
    await p.waitForTimeout(40)
  }
  await p.mouse.up()
}

/** what a pointer at one edge of a block's tile reaches: whether it is a resize grip (its cursor),
    and the run of y around the edge that reaches the same element (the target's height). Read
    with the pointer resting on the tile, so a grip drawn on hover is drawn. */
function edgeTarget(p: Page, title: string, edge: 'top' | 'bottom') {
  return p.evaluate(
    ({ title, edge }) => {
      const el = document.querySelector(`.nxb-blk[aria-label^="${title}, "]`)
      if (!el) return { grip: false, height: 0, y: 0, x: 0, what: 'no tile' }
      const r = el.getBoundingClientRect()
      const x = r.left + r.width / 2
      const y0 = edge === 'top' ? r.top + 1 : r.bottom - 1
      const at = (y: number) => document.elementFromPoint(x, y)
      /* one target: the element a pointer reaches, or, for a grip drawn in parts (inside
         the tile and beyond its edge), every part of the same block's same edge */
      const target = (el: Element | null) =>
        el?.closest('[data-grip]')?.getAttribute('data-grip') ?? el
      const hit = at(y0)
      if (!hit) return { grip: false, height: 0, y: y0, x, what: 'nothing' }
      const same = target(hit)
      let top = y0
      let bottom = y0
      while (top > y0 - 60 && target(at(top - 1)) === same) top--
      while (bottom < y0 + 60 && target(at(bottom + 1)) === same) bottom++
      return {
        grip: getComputedStyle(hit).cursor === 'ns-resize',
        height: bottom - top + 1,
        y: (top + bottom) / 2,
        x,
        what: `${hit.tagName.toLowerCase()}.${String(hit.className).split(' ').join('.')}`,
      }
    },
    { title, edge }
  )
}

test.describe('task 89: the Week holds an hour at laptop size', () => {
  test('after a drag carries a block to another day, the first click on another block opens its card', async ({
    page,
    context,
  }) => {
    await weekOf(page, context, { width: 1440, height: 900 })
    const from = await tile(page, 'Grant draft').boundingBox()
    const to = await page.locator(`.nxb-col[data-daykey="${THU}"]`).boundingBox()
    expect(from && to).toBeTruthy()
    await dragFrom(
      page,
      from!.x + from!.width / 2,
      from!.y + from!.height / 2,
      to!.x + to!.width / 2,
      from!.y + from!.height / 2
    )
    /* the day is this case's seed; the time it lands at is the next case's */
    await expect
      .poll(async () => (await stored(page, 'e89-move')).slice(0, THU.length), {
        message: 'the drag carried Grant draft to Thursday',
      })
      .toBe(THU)
    await page.waitForTimeout(300)
    await tile(page, 'Design review').click()
    await expect(dockCard(page), 'one click opens Design review').toContainText('Design review', {
      timeout: 2_000,
    })
  })

  test('a block carried straight across to another day keeps its time: the drop is where the pointer put it', async ({
    page,
    context,
  }) => {
    await weekOf(page, context, { width: 1440, height: 900 })
    const from = await tile(page, 'Grant draft').boundingBox()
    const to = await page.locator(`.nxb-col[data-daykey="${THU}"]`).boundingBox()
    expect(from && to).toBeTruthy()
    const y = from!.y + from!.height / 2
    await dragFrom(page, from!.x + from!.width / 2, y, to!.x + to!.width / 2, y)
    await expect
      .poll(() => stored(page, 'e89-move'), {
        message: 'a level drag lands Grant draft on Thursday at 13:30, as it was on Friday',
      })
      .toBe(span(THU, H(13, 30), H(14, 30)))
  })

  test('at 1440x900 a 1 h block shows its title whole', async ({ page, context }) => {
    await weekOf(page, context, { width: 1440, height: 900 })
    const paper = tile(page, 'Paperwork')
    await paper.scrollIntoViewIfNeeded()
    /* the title, whole: no element that holds it, from its line down to the innermost, cuts it
       at its end, and its box sits inside its line's and the tile's */
    const title = await paper.evaluate((el) => {
      const r = el.getBoundingClientRect()
      const holds = (e: Element) => (e.textContent ?? '').includes('Paperwork')
      const within = (o: DOMRect, i: DOMRect) =>
        i.top >= o.top - 0.5 &&
        i.bottom <= o.bottom + 0.5 &&
        i.left >= o.left - 0.5 &&
        i.right <= o.right + 0.5
      const lines = [...el.querySelectorAll<HTMLElement>('.t, .m')].filter(holds)
      return lines.map((l) => {
        let deep: Element = l
        for (let next = [...deep.children].find(holds); next; next = [...deep.children].find(holds))
          deep = next
        const chain: Element[] = []
        for (let e: Element | null = deep; e && e !== el; e = e.parentElement) chain.push(e)
        const b = deep.getBoundingClientRect()
        return {
          text: (deep.textContent ?? '').trim(),
          cut: chain.some((e) => e.scrollWidth > e.clientWidth + 0.5),
          inside: within(r, b) && within(l.getBoundingClientRect(), b),
        }
      })
    })
    expect(title, 'one line holds the title').toHaveLength(1)
    expect(title[0], `"${title[0]?.text}" reads whole`).toMatchObject({ cut: false, inside: true })
  })

  test('at 1440x900 a 1 h block resizes by a 24 px grip at each edge', async ({
    page,
    context,
  }) => {
    await weekOf(page, context, { width: 1440, height: 900 })
    const paper = tile(page, 'Paperwork')
    await paper.scrollIntoViewIfNeeded()
    /* the bottom grip: a pointer on the tile's bottom edge reaches it, 24 px tall or more */
    await paper.hover()
    const bottom = await edgeTarget(page, 'Paperwork', 'bottom')
    expect(bottom.grip, `the bottom edge is a resize grip (it reaches ${bottom.what})`).toBe(true)
    expect(bottom.height, 'the bottom grip is 24 px tall or more').toBeGreaterThanOrEqual(24)
    const bottomGrab = bottom.y - (await yOf(page, THU, H(13, 5)))
    await dragFrom(
      page,
      bottom.x,
      bottom.y,
      bottom.x,
      (await yOf(page, THU, H(14, 5))) + bottomGrab
    )
    await expect
      .poll(() => stored(page, 'e89-paper'), { message: 'the bottom grip took the end to 14:05' })
      .toBe(span(THU, H(12, 5), H(14, 5)))

    /* the top grip, the same */
    await page.mouse.move(2, 2)
    await paper.hover()
    const top = await edgeTarget(page, 'Paperwork', 'top')
    expect(top.grip, `the top edge is a resize grip (it reaches ${top.what})`).toBe(true)
    expect(top.height, 'the top grip is 24 px tall or more').toBeGreaterThanOrEqual(24)
    const topGrab = top.y - (await yOf(page, THU, H(12, 5)))
    await dragFrom(page, top.x, top.y, top.x, (await yOf(page, THU, H(11, 5))) + topGrab)
    await expect
      .poll(() => stored(page, 'e89-paper'), { message: 'the top grip took the start to 11:05' })
      .toBe(span(THU, H(11, 5), H(14, 5)))
  })

  test("at 1440x900 a 1 h block's body still moves it, and the block right under it stays one click away", async ({
    page,
    context,
  }) => {
    await weekOf(page, context, { width: 1440, height: 900 })
    /* the block under another: from the upper one's middle straight down to the lower one's,
       a click */
    const up = await tile(page, 'Deck outline').boundingBox()
    const low = await tile(page, 'Budget notes').boundingBox()
    expect(up && low).toBeTruthy()
    const x = up!.x + up!.width / 2
    await page.mouse.move(x, up!.y + up!.height / 2)
    for (let i = 1; i <= 6; i++) {
      const y =
        up!.y + up!.height / 2 + ((low!.y + low!.height / 2 - (up!.y + up!.height / 2)) * i) / 6
      await page.mouse.move(x, y)
      await page.waitForTimeout(30)
    }
    await page.mouse.down()
    await page.mouse.up()
    await expect(dockCard(page), 'the click opens Budget notes').toContainText('Budget notes', {
      timeout: 2_000,
    })
    expect(await stored(page, 'e89-up'), 'Deck outline as it was').toBe(span(THU, H(15), H(16)))
    expect(await stored(page, 'e89-low'), 'Budget notes as it was').toBe(span(THU, H(16), H(17)))

    /* the body: a press in the tile's middle carries the whole block, two hours later */
    await page.mouse.move(2, 2)
    const paper = await tile(page, 'Paperwork').boundingBox()
    expect(paper).not.toBeNull()
    const px = paper!.x + paper!.width / 2
    const py = paper!.y + paper!.height / 2
    const twoHours = (await yOf(page, THU, H(14, 5))) - (await yOf(page, THU, H(12, 5)))
    await dragFrom(page, px, py, px, py + twoHours)
    await expect
      .poll(() => stored(page, 'e89-paper'), { message: 'the body carried Paperwork two hours on' })
      .toBe(span(THU, H(14, 5), H(15, 5)))
  })

  test("the dock's 'longer' and 'shorter' change a block by one step each, as 24 px targets, and 'undo that' takes one step back", async ({
    page,
    context,
  }) => {
    await weekOf(page, context, { width: 1440, height: 900 })
    await tile(page, 'Paperwork').click()
    await expect(dockCard(page), 'seed: the dock is open on Paperwork').toContainText('Paperwork')
    const longer = dockCard(page).getByRole('button', { name: /^longer/i })
    const shorter = dockCard(page).getByRole('button', { name: /^shorter/i })
    for (const [name, button] of [
      ['longer', longer],
      ['shorter', shorter],
    ] as const) {
      const box = await button.boundingBox()
      expect(box?.height ?? 0, `'${name}' is a target 24 px tall or more`).toBeGreaterThanOrEqual(
        24
      )
    }
    await longer.click()
    await expect
      .poll(() => stored(page, 'e89-paper'), { message: "'longer' adds one step (15 min)" })
      .toBe(span(THU, H(12, 5), H(13, 20)))
    await expect(page.locator('[data-wk-live]')).toHaveText('Paperwork, now 12:05 to 13:20')
    await shorter.click()
    await expect
      .poll(() => stored(page, 'e89-paper'), { message: "'shorter' takes one step off" })
      .toBe(span(THU, H(12, 5), H(13, 5)))
    await longer.click()
    await expect
      .poll(() => stored(page, 'e89-paper'), { message: "'longer' again" })
      .toBe(span(THU, H(12, 5), H(13, 20)))
    await expect(
      page.getByText(/Resized — Paperwork/),
      'one run of taps keeps one receipt, at the latest state'
    ).toHaveCount(1)
    const input = page.locator('.prompt-row textarea')
    await input.fill('undo that')
    await input.press('Enter')
    await expect
      .poll(() => stored(page, 'e89-paper'), { message: "'undo that' takes that one step back" })
      .toBe(span(THU, H(12, 5), H(13, 5)))
  })

  test("the dock's buttons say why a block holds at the day's end and at its smallest", async ({
    page,
    context,
  }) => {
    await weekOf(page, context, { width: 1440, height: 900 })
    const holds = async (title: string, button: RegExp, why: RegExp, id: string, was: string) => {
      await tile(page, title).click()
      await expect(dockCard(page), `seed: the dock is open on ${title}`).toContainText(title)
      await dockCard(page).getByRole('button', { name: button }).click()
      await expect(dockCard(page), `${title}: the card says why it holds`).toContainText(why)
      expect(await stored(page, id), `${title} as it was`).toBe(was)
    }
    await holds('Late read', /^longer/i, /end of the day/i, 'e89-late', span(FRI, H(23), H(24)))
    await holds('Plant care', /^shorter/i, /smallest/i, 'e89-s15', span(THU, H(19), H(19, 15)))
  })

  test("the dock's 'longer' lands against the next block, names it, and offers the way back", async ({
    page,
    context,
  }) => {
    await weekOf(page, context, { width: 1440, height: 900 })
    await tile(page, 'Deck outline').click()
    await dockCard(page)
      .getByRole('button', { name: /^longer/i })
      .click()
    await expect
      .poll(() => stored(page, 'e89-up'), {
        message: 'Deck outline lands one step into Budget notes',
      })
      .toBe(span(THU, H(15), H(16, 15)))
    await expect(
      page.getByText(/Resized — Deck outline/).last(),
      'the receipt names the shared time'
    ).toContainText('Budget notes')
    await expect(
      page.getByRole('button', { name: /put it back/ }).last(),
      'the way back is on screen'
    ).toBeVisible()
  })

  test("a press near the outer grip's far end moves the edge by the drag, with no initial leap", async ({
    page,
    context,
  }) => {
    await weekOf(page, context, { width: 1440, height: 900 })
    const paper = tile(page, 'Paperwork')
    await paper.hover()
    const bottom = await edgeTarget(page, 'Paperwork', 'bottom')
    expect(bottom.grip).toBe(true)
    const fromY = bottom.y + bottom.height / 2 - 1
    const oneHour = (await yOf(page, THU, H(14, 5))) - (await yOf(page, THU, H(13, 5)))
    await dragFrom(page, bottom.x, fromY, bottom.x, fromY + oneHour)
    await expect
      .poll(() => stored(page, 'e89-paper'), {
        message: 'only the one-hour carry changes the end, not where on the grip it was pressed',
      })
      .toBe(span(THU, H(12, 5), H(14, 5)))
  })

  test('neighbours split a shared grip band evenly, and the dock keeps a 24 px alternative', async ({
    page,
    context,
  }) => {
    await weekOf(page, context, { width: 1440, height: 900 })
    const upper = tile(page, 'Deck outline')
    const lower = tile(page, 'Budget notes')
    await upper.hover()
    const bottom = await edgeTarget(page, 'Deck outline', 'bottom')
    await lower.hover()
    const top = await edgeTarget(page, 'Budget notes', 'top')
    expect(bottom.grip && top.grip, `${bottom.what} / ${top.what}`).toBe(true)
    const bands = await page.locator('.nxb-grip-out').evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect()
        return {
          grip: el.getAttribute('data-grip'),
          top: r.top,
          height: r.height,
          at:
            document
              .elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
              ?.getAttribute('data-grip') ?? null,
        }
      })
    )
    console.log('shared-band boxes:', JSON.stringify(bands))
    expect(
      Math.abs(bottom.height - top.height),
      `both neighbours own the same room (${bottom.height} / ${top.height})`
    ).toBeLessThanOrEqual(1)
    await upper.click()
    const longer = dockCard(page).getByRole('button', { name: /^longer/i })
    expect((await longer.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(24)
  })

  for (const size of [
    { width: 1440, height: 900 },
    { width: 1280, height: 720 },
  ])
    test(`at ${size.width}x${size.height} a block under 30 min never paints over the block right after it`, async ({
      page,
      context,
    }) => {
      await weekOf(page, context, size)
      for (const [first, next] of [
        ['Warm-up', 'Mail triage'],
        ['Plant care', 'Phone check-in'],
      ]) {
        const a = await tile(page, first).boundingBox()
        const b = await tile(page, next).boundingBox()
        expect(a && b, `${first} and ${next} are drawn`).toBeTruthy()
        const across = Math.min(a!.x + a!.width, b!.x + b!.width) - Math.max(a!.x, b!.x)
        const down = Math.min(a!.y + a!.height, b!.y + b!.height) - Math.max(a!.y, b!.y)
        expect(
          across > 0.5 && down > 0.5
            ? `${first} reaches ${down.toFixed(2)} px into ${next}`
            : 'clear',
          `${first} and ${next}`
        ).toBe('clear')
      }
    })
})
