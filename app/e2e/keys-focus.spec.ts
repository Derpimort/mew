/* Task 91 (#373): by keys only, focus never falls behind a dialog or to nowhere. From the
   keyboard-only walk of the RC: the tour holds focus, every action hands focus to a named place
   (never the page's body), the memory console's edit edits the rule it was opened on, Escape
   closes the top layer only, and no Tab stop is behind an open dialog.
   Every step a case checks is keyboard.press or keyboard.type, from the first key on: each case
   leaves the first-run tour with Escape (boot's own "Skip all" is a mouse tap, so boot is asked
   not to), and walks by Tab and Shift+Tab from where that puts focus. Two dev seams set the
   stage and are named where used: __mewConfirmRule (two learned rules, case 8), and nothing
   else. Each case proves its seed (raw IndexedDB reads, the layer on screen) before it asserts.
   After each act the focused element is read back; `body` is a red wherever it appears.
   One shifted Date for the context (09:40 today, running; no ?t: Q3 deck runs then), every
   non-local host refused, 0 page errors and 0 console errors after each case. Written by
   ui-tester-drag while local runs were paused: CI's e2e job is its first run. */

import { test, expect, type BrowserContext, type Page } from '@playwright/test'
import { boot } from './helpers'

interface Block {
  id: string
  title: string
  dayKey: string
  startMin: number
  endMin: number
  status: string
  protected?: boolean
  attention?: string
}
interface Row {
  id: string
  role: string
  body?: string
  choices?: { id: string; label: string }[]
}
interface Mem {
  kind: string
  ts: number
  rule?: { match: string; durationMin?: number }
}

const heldKey = (zero: string) => ['sk', 'ant', `e2eFixture${zero.repeat(32)}`].join('-')
const HELD_KEY_A = heldKey('0')
const HELD_KEY_B = heldKey('1')

/** The focused element, as a reader of a red can find it. */
interface Focus {
  body: boolean
  name: string
  tag: string
  text: string
  inTour: boolean
  inPalette: boolean
  inReview: boolean
  inDock: boolean
  inCard: boolean
  chatInput: boolean
  block: string | null
  arc: string | null
  nav: string | null
  heading: string | null
  match: string | null
  inMemory: boolean
  row: boolean
  inView: boolean
}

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
function table<T>(p: Page, name: 'blocks' | 'chat' | 'memory'): Promise<T[]> {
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
const blocks = (p: Page) => table<Block>(p, 'blocks')
const byTitle = (rows: Block[], start: string) => rows.filter((b) => b.title.startsWith(start))

/* ── reading focus, pressing keys ───────────────────────────────────── */

const focus = (p: Page) =>
  p.evaluate((): Focus => {
    const el = document.activeElement as HTMLElement | null
    const none = {
      tag: '',
      text: '',
      inTour: false,
      inPalette: false,
      inReview: false,
      inDock: false,
      inCard: false,
      chatInput: false,
      block: null,
      arc: null,
      nav: null,
      heading: null,
      match: null,
      inMemory: false,
      row: false,
      inView: false,
    }
    if (!el || el === document.body) return { body: true, name: '<body>', ...none }
    const text = (el.getAttribute('aria-label') ?? el.innerText ?? '').replace(/\s+/g, ' ').trim()
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).join('.') : ''
    return {
      body: false,
      name: `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''} "${text.slice(0, 70)}"`,
      tag: el.tagName,
      text,
      inTour: !!el.closest('.ob-scrim'),
      inPalette: !!el.closest('.cmdk'),
      inReview: !!el.closest('.wkr'),
      inDock: !!el.closest('.wk-dock'),
      inCard: !!el.closest('.nx-card'),
      chatInput: el.getAttribute('aria-label') === 'compose message to MEW',
      /* a block by its label (", held" and the time follow the title) */
      block: el.matches('.nxb-blk') ? el.getAttribute('aria-label') : null,
      arc: el.matches('.pri-arc') ? el.getAttribute('aria-label') : null,
      nav: el.getAttribute('data-nav'),
      heading: /^H[1-6]$/.test(el.tagName) ? (el.textContent ?? '').trim() : null,
      match: el.closest('[data-match]')?.getAttribute('data-match') ?? null,
      inMemory: !!el.closest('[data-card="memory"]'),
      row: el.matches('.set-row'),
      inView: !!el.closest('.seg2'),
    }
  })

async function press(p: Page, key: string, settle = 60): Promise<Focus> {
  await p.keyboard.press(key)
  await p.waitForTimeout(settle)
  return focus(p)
}
/** Tab (or Shift+Tab) until `want` holds: that stop, or null after `max` */
async function tabTo(p: Page, want: (f: Focus) => boolean, { back = false, max = 60 } = {}) {
  for (let i = 0; i < max; i++) {
    const f = await press(p, back ? 'Shift+Tab' : 'Tab', 25)
    if (want(f)) return f
  }
  return null
}
/** Focus, read until it settles where `want` says (a move rides a frame or an effect). A red
    prints the last focus read ("not there: <element>"). */
async function settlesOn(p: Page, want: (f: Focus) => boolean, message: string): Promise<Focus> {
  let last = await focus(p)
  await expect
    .poll(
      async () => {
        last = await focus(p)
        return want(last) ? 'there' : `not there: ${last.name}`
      },
      { message, timeout: 3_000 }
    )
    .toBe('there')
  return last
}

/** the first-run tour, open, with focus inside it (it moves in once the boot curtain lifts) */
async function tourUp(p: Page) {
  await boot(p, { at: '', skipOnboarding: false })
  await expect(p.locator('.ob-scrim[role="dialog"][aria-modal="true"]')).toHaveCount(1)
  await settlesOn(p, (f) => f.inTour, 'the tour opens with focus inside it')
}
/** a boot by keys: the tour, then Escape out of it (focus lands on the chat input) */
async function keysBoot(p: Page) {
  await tourUp(p)
  await p.keyboard.press('Escape')
  await expect(p.locator('.ob-scrim')).toHaveCount(0)
  await settlesOn(p, (f) => f.chatInput, 'Escape leaves the tour onto the chat input')
}
/** what sits behind a dialog: the week as stored, the owner's chat rows as stored (role user:
    a key acting behind a dialog would write one; MEW's own lines, which it posts on its own
    while a dialog is open, are not counted), the day the dial shows, the view, and whether a
    palette is up */
async function behind(p: Page) {
  const week = (await blocks(p))
    .map(
      (b) =>
        `${b.id} ${b.dayKey} ${b.startMin}-${b.endMin} ${b.status} ${!!b.protected} ${b.attention ?? '-'}`
    )
    .sort()
  const chat = (await table<Row>(p, 'chat')).filter((r) => r.role === 'user').length
  const ui = await p.evaluate(() => ({
    day:
      [...document.querySelectorAll('.nx-stage .sr-only')]
        .map((e) => e.textContent ?? '')
        .find((t) => /^showing /.test(t)) ?? '',
    view: document.querySelector('.seg2 .on')?.textContent ?? '',
    palette: document.querySelectorAll('.cmdk').length,
  }))
  return { week, chat, ...ui }
}
/** what behind() reads, less the chat: after a dialog closes, MEW may speak on its own (a
    morning line), which is not a key acting behind the dialog */
const still = (b: Awaited<ReturnType<typeof behind>>) => ({
  week: b.week,
  day: b.day,
  view: b.view,
  palette: b.palette,
})
/** the chat input is behind an inert subtree (a dialog holds the page) */
const behindInert = (p: Page) =>
  p.evaluate(() => !!document.querySelector('.prompt-row textarea')?.closest('[inert]'))

/** from the chat input, by Shift+Tab, to the View group's "Week", then Enter, then Tab to the
    grid's one stop: the live block (Q3 deck at 09:40) */
async function toWeekGrid(p: Page) {
  const week = await tabTo(p, (f) => f.inView && f.text === 'Week', { back: true, max: 100 })
  expect(week, 'Shift+Tab reaches the View group\'s "Week"').not.toBeNull()
  await press(p, 'Enter', 400)
  await expect(p.locator('.wk-grid .nxb-blk').first()).toBeVisible()
  const at = await tabTo(p, (f) => !!f.block, { max: 40 })
  expect(at?.block ?? '', 'Tab reaches the grid on its live block').toMatch(DECK)
  return at!
}
const dockCard = (p: Page) => p.locator('.wk-dock .nx-card')
/* the running block at 09:40, by its label (Q3 deck v2 and Q3 deck — polish are other days) */
const DECK = /^Q3 deck — deep work/

test.describe('keys only: focus never falls behind a dialog or to nowhere (task 91)', () => {
  test.describe.configure({ timeout: 60_000 })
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

  test('the tour holds focus: 40 Tabs and 40 Shift+Tabs stay inside, the app behind is inert, a hotkey behind it stays quiet, Escape closes it onto the chat input', async ({
    page,
  }) => {
    await tourUp(page)
    /* seed: the sample week is there behind the tour, and the page around it is inert */
    expect((await blocks(page)).length, 'the sample week is behind the tour').toBeGreaterThan(5)
    expect(await behindInert(page), 'the app behind the tour is inert').toBe(true)
    const before = await behind(page)

    const leaks: string[] = []
    const stops = new Set<string>()
    for (let i = 1; i <= 40; i++) {
      const f = await press(page, 'Tab', 25)
      stops.add(f.name)
      if (!f.inTour) leaks.push(`Tab ${i} -> ${f.name}`)
    }
    for (let i = 1; i <= 40; i++) {
      const f = await press(page, 'Shift+Tab', 25)
      stops.add(f.name)
      if (!f.inTour) leaks.push(`Shift+Tab ${i} -> ${f.name}`)
    }
    expect(leaks, 'no Tab stop outside the tour').toEqual([])
    /* not vacuous: Tab moved among the card's stops ("Skip all" and "Next"), it did not sit still */
    expect(stops.size, `Tab moved (stops seen: ${[...stops].join(' | ')})`).toBeGreaterThanOrEqual(
      2
    )

    /* the palette's hotkey behind the tour: nothing opens over a dialog */
    await press(page, 'Control+k', 400)
    await expect(page.locator('.cmdk'), 'no palette over the tour').toHaveCount(0)
    expect((await focus(page)).inTour, 'focus still in the tour').toBe(true)
    expect(await behind(page), 'nothing behind the tour changed').toEqual(before)

    await press(page, 'Escape')
    await expect(page.locator('.ob-scrim')).toHaveCount(0)
    const f = await settlesOn(
      page,
      (x) => x.chatInput,
      'Escape closes the tour onto the chat input'
    )
    expect(f.chatInput).toBe(true)
    expect(await behindInert(page), 'the app is live again').toBe(false)
  })

  test('every step of the tour by Enter: focus stays inside, only the chosen empty week changes, and the long way out lands on the chat input', async ({
    page,
  }) => {
    await tourUp(page)
    const before = await behind(page)
    expect(before.week.length, 'the sample week is behind the tour').toBeGreaterThan(5)
    /* the tour's three cards: Enter on its forward button (focus settles there; a red after
       settlesOn's 3 s names where it stayed) */
    for (const card of ['Next', 'Next', 'Start']) {
      await settlesOn(
        page,
        (x) => x.inTour && x.text.startsWith(card),
        `focus on the tour's "${card}"`
      )
      await press(page, 'Enter', 400)
      await settlesOn(page, (x) => x.inTour, `after "${card}", focus stays in the tour`)
      expect(await behind(page), `"${card}" changed nothing behind the tour`).toEqual(before)
    }
    /* the guided steps: Tab to each "later — …" (never typing in a field), then Enter */
    for (const later of [/^later — stay keyless/, /^later — stay local-only/]) {
      const at = await tabTo(page, (x) => later.test(x.text), { max: 14 })
      expect(at, `Tab reaches ${later}`).not.toBeNull()
      expect(at!.inTour).toBe(true)
      await press(page, 'Enter', 400)
      await settlesOn(page, (x) => x.inTour, `after ${later}, focus stays in the tour`)
      expect(await behind(page), `${later} changed nothing behind the tour`).toEqual(before)
    }
    const last = await tabTo(page, (x) => /^later — an empty week/.test(x.text), { max: 14 })
    expect(last, 'Tab reaches "later — an empty week"').not.toBeNull()
    await press(page, 'Enter', 400)
    await expect(page.locator('.ob-scrim')).toHaveCount(0)
    await settlesOn(page, (x) => x.chatInput, 'the long way out lands on the chat input')
    const after = still(await behind(page))
    expect(after.week, 'the chosen empty week is empty').toEqual([])
    expect({ ...after, week: [] }, 'the long way out changed nothing else behind the tour').toEqual(
      { ...still(before), week: [] }
    )
  })

  test('"Skip all" by keys: changes nothing behind, and lands on the chat input', async ({
    page,
  }) => {
    await tourUp(page)
    const before = await behind(page)
    const skip = await tabTo(page, (x) => x.text === 'Skip all', { back: true, max: 6 })
    expect(skip?.inTour, 'Shift+Tab reaches "Skip all" inside the tour').toBe(true)
    await press(page, 'Enter', 400)
    await expect(page.locator('.ob-scrim')).toHaveCount(0)
    await settlesOn(page, (x) => x.chatInput, '"Skip all" lands on the chat input')
    expect(still(await behind(page)), '"Skip all" changed nothing behind').toEqual(still(before))
  })

  test('the Week dock: Escape closes it onto its block; Release hold, Done and Move hand focus back to their block; Remove hands it to its confirm, cancel back to Remove, and Remove? to a neighbour', async ({
    page,
  }) => {
    await keysBoot(page)
    /* seed: Q3 deck (held, running) and Reply to Sam (open, later today) */
    const start = await blocks(page)
    const deck = byTitle(start, 'Q3 deck — deep')
    const sam = byTitle(start, 'Reply to Sam')
    expect(
      deck.map((b) => `${b.status} ${!!b.protected}`),
      'Q3 deck: open and held'
    ).toEqual(['open true'])
    expect(
      sam.map((b) => b.status),
      'Reply to Sam: open'
    ).toEqual(['open'])
    await toWeekGrid(page)

    /* Escape in the dock, from inside it */
    await press(page, 'Enter', 300)
    await expect(dockCard(page)).toHaveCount(1)
    await expect(dockCard(page)).toContainText('Q3 deck')
    const inDock = await tabTo(page, (x) => x.inDock, { max: 6 })
    expect(inDock, 'Tab reaches the dock').not.toBeNull()
    await press(page, 'Escape', 300)
    await expect(dockCard(page), 'Escape closed the dock').toHaveCount(0)
    await settlesOn(page, (x) => DECK.test(x.block ?? ''), 'Escape in the dock lands on its block')

    /* Release hold */
    await press(page, 'Enter', 300)
    expect(
      await tabTo(page, (x) => x.inDock && x.text === 'Release hold', { max: 10 })
    ).not.toBeNull()
    await press(page, 'Enter', 400)
    await expect
      .poll(async () => !!byTitle(await blocks(page), 'Q3 deck — deep')[0].protected)
      .toBe(false)
    await settlesOn(
      page,
      (x) => DECK.test(x.block ?? ''),
      'after "Release hold", focus is on its block'
    )

    /* Done (the running block) */
    await press(page, 'Enter', 300)
    expect(
      await tabTo(page, (x) => x.inDock && /^Done — a mew$/.test(x.text), { max: 10 })
    ).not.toBeNull()
    await press(page, 'Enter', 400)
    await expect
      .poll(async () => byTitle(await blocks(page), 'Q3 deck — deep')[0].status)
      .toBe('done')
    await settlesOn(page, (x) => DECK.test(x.block ?? ''), 'after "Done", focus is on its block')

    /* Move, on Reply to Sam: the grid's arrows walk to it */
    for (let i = 0; i < 20 && !/^Reply to Sam/.test((await focus(page)).block ?? ''); i++)
      await press(page, 'ArrowDown', 80)
    expect((await focus(page)).block ?? '', 'the arrows reach Reply to Sam').toMatch(
      /^Reply to Sam/
    )
    const samAt = `${sam[0].dayKey} ${sam[0].startMin}`
    await press(page, 'Enter', 300)
    await expect(dockCard(page)).toContainText('Reply to Sam')
    expect(await tabTo(page, (x) => x.inDock && x.text === 'Move', { max: 10 })).not.toBeNull()
    await press(page, 'Enter', 500)
    await expect
      .poll(
        async () => {
          const b = byTitle(await blocks(page), 'Reply to Sam')[0]
          return `${b.dayKey} ${b.startMin}`
        },
        { message: 'Move moved it' }
      )
      .not.toBe(samAt)
    await settlesOn(
      page,
      (x) => /^Reply to Sam/.test(x.block ?? ''),
      'after "Move", focus is on the block it moved'
    )

    /* Remove: its confirm takes focus; cancel hands it back to Remove */
    await press(page, 'Enter', 300)
    expect(await tabTo(page, (x) => x.inDock && x.text === 'Remove', { max: 10 })).not.toBeNull()
    await press(page, 'Enter', 300)
    await settlesOn(
      page,
      (x) => x.inDock && x.text === 'Remove?',
      '"Remove" hands focus to its confirm'
    )
    expect((await press(page, 'Tab')).text, 'cancel is next').toBe('cancel')
    await press(page, 'Enter', 300)
    await settlesOn(
      page,
      (x) => x.inDock && x.text === 'Remove',
      'cancel hands focus back to "Remove"'
    )
    expect(byTitle(await blocks(page), 'Reply to Sam'), 'cancel removed nothing').toHaveLength(1)
    /* …and Remove? takes the block away: focus on its neighbour */
    await press(page, 'Enter', 300)
    await settlesOn(page, (x) => x.text === 'Remove?', 'the confirm again')
    await press(page, 'Enter', 500)
    await expect.poll(async () => byTitle(await blocks(page), 'Reply to Sam').length).toBe(0)
    const f = await settlesOn(
      page,
      (x) => !!x.block && !/^Reply to Sam/.test(x.block),
      'after "Remove?", focus is on a neighbouring block'
    )
    expect(f.body).toBe(false)
  })

  test('Escape closes the top layer only: the palette over an open dock closes first, back onto the block, and the dock stays; a second Escape closes the dock; no Tab stop behind the palette', async ({
    page,
  }) => {
    await keysBoot(page)
    await toWeekGrid(page)
    await press(page, 'Enter', 300)
    await expect(dockCard(page), 'seed: the dock is open on Q3 deck').toContainText('Q3 deck')
    await press(page, 'Control+k', 400)
    await expect(
      page.locator('.cmdk[role="dialog"]'),
      'seed: the palette is open over the dock'
    ).toHaveCount(1)
    await settlesOn(page, (x) => x.inPalette, 'the palette opens with focus inside it')
    expect(await behindInert(page), 'the page behind the palette is inert').toBe(true)
    const leaks: string[] = []
    for (let i = 1; i <= 30; i++) {
      const f = await press(page, i % 2 ? 'Tab' : 'Shift+Tab', 25)
      if (!f.inPalette) leaks.push(`${i % 2 ? 'Tab' : 'Shift+Tab'} ${i} -> ${f.name}`)
    }
    for (let i = 1; i <= 20; i++) {
      const f = await press(page, 'Tab', 25)
      if (!f.inPalette) leaks.push(`Tab ${i} (run) -> ${f.name}`)
    }
    expect(leaks, 'no Tab stop outside the palette').toEqual([])

    await press(page, 'Escape', 400)
    await expect(page.locator('.cmdk'), 'the first Escape closed the palette').toHaveCount(0)
    await expect(dockCard(page), 'and only the palette: the dock is still open').toHaveCount(1)
    await settlesOn(
      page,
      (x) => DECK.test(x.block ?? ''),
      "the palette's Escape returns focus to the Week block"
    )
    await press(page, 'Escape', 300)
    await expect(dockCard(page), 'the second Escape closed the dock').toHaveCount(0)
    await settlesOn(page, (x) => DECK.test(x.block ?? ''), 'and focus is still on its block')
  })

  test('the weekly review from the palette: focus inside it, no Tab stop behind it, the hotkey quiet behind it, and Escape back to the Week block', async ({
    page,
  }) => {
    await keysBoot(page)
    await toWeekGrid(page)
    await press(page, 'Control+k', 400)
    await settlesOn(page, (x) => x.inPalette, 'the palette has focus')
    await page.keyboard.type('weekly review')
    await press(page, 'Enter', 700)
    await expect(
      page.locator('.wkr[role="dialog"]'),
      'seed: the weekly review is open'
    ).toHaveCount(1)
    await expect(page.locator('.cmdk')).toHaveCount(0)
    await settlesOn(page, (x) => x.inReview, 'the weekly review opens with focus inside it')
    expect(await behindInert(page), 'the week behind the review is inert').toBe(true)
    const leaks: string[] = []
    for (let i = 1; i <= 30; i++) {
      const f = await press(page, i <= 20 ? 'Tab' : 'Shift+Tab', 25)
      if (!f.inReview) leaks.push(`${i <= 20 ? 'Tab' : 'Shift+Tab'} ${i} -> ${f.name}`)
    }
    expect(leaks, 'no Tab stop outside the review').toEqual([])
    await press(page, 'Control+k', 400)
    await expect(page.locator('.cmdk'), 'no palette over the review').toHaveCount(0)
    await press(page, 'Escape', 500)
    await expect(page.locator('.wkr'), 'Escape closed the review').toHaveCount(0)
    await settlesOn(
      page,
      (x) => DECK.test(x.block ?? ''),
      "the review's Escape returns focus to the Week block"
    )
  })

  test('Settings: opening lands on its heading; Escape and "back to your week" land on the "settings" link', async ({
    page,
  }) => {
    await keysBoot(page)
    const link = await tabTo(page, (x) => x.nav === 'settings', { back: true, max: 100 })
    expect(link, 'Shift+Tab reaches the "settings" link').not.toBeNull()
    await press(page, 'Enter', 600)
    await settlesOn(
      page,
      (x) => /^settings$/i.test(x.heading ?? ''),
      'opening Settings lands on its heading'
    )
    await press(page, 'Escape', 600)
    await expect(
      page.locator('.navlink[data-nav="settings"]'),
      'Escape left Settings'
    ).toBeVisible()
    await settlesOn(
      page,
      (x) => x.nav === 'settings',
      'Escape leaves Settings onto the "settings" link'
    )
    await press(page, 'Enter', 600)
    await settlesOn(
      page,
      (x) => /^settings$/i.test(x.heading ?? ''),
      'Settings again, on its heading'
    )
    expect(await tabTo(page, (x) => /back to your week/i.test(x.text), { max: 8 })).not.toBeNull()
    await press(page, 'Enter', 600)
    await settlesOn(
      page,
      (x) => x.nav === 'settings',
      '"back to your week" lands on the "settings" link'
    )
  })

  test('the memory console by keys: "edit" edits its own rule, Escape closes only the editor, "forget" leaves a receipt whose "undo that" brings the rule back, and the chip hands focus to the chat input', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    await keysBoot(page)
    /* seed (a dev seam: the learn-offer's own "yes, always" path): two learned rules */
    await page.evaluate(() => {
      const w = window as unknown as {
        __mewConfirmRule?: (r: { match: string; durationMin: number }) => void
      }
      w.__mewConfirmRule?.({ match: 'inbox sweep', durationMin: 30 })
      w.__mewConfirmRule?.({ match: 'gym', durationMin: 60 })
    })
    const learned = async (match: string) =>
      (await table<Mem>(page, 'memory'))
        .filter((m) => m.kind === 'learned_rule' && m.rule?.match === match)
        .sort((a, b) => a.ts - b.ts)
        .map((m) => m.rule?.durationMin)
    await expect
      .poll(() => learned('inbox sweep'), { message: 'seed: inbox sweep learned' })
      .toEqual([30])
    await expect.poll(() => learned('gym'), { message: 'seed: gym learned' }).toEqual([60])

    await tabTo(page, (x) => x.nav === 'settings', { back: true, max: 100 })
    await press(page, 'Enter', 800)
    await settlesOn(page, (x) => /^settings$/i.test(x.heading ?? ''), 'Settings, on its heading')
    const rule = (m: string) => page.locator(`[data-card="memory"] [data-match="${m}"]`)
    await expect(rule('inbox sweep'), 'seed: the console shows inbox sweep').toContainText('30 min')
    await expect(rule('gym'), 'seed: the console shows gym').toContainText('60 min')

    /* edit, by keys, on inbox sweep */
    const edit = await tabTo(page, (x) => x.match === 'inbox sweep' && x.text === 'edit', {
      max: 250,
    })
    expect(edit, 'Tab reaches "edit" on inbox sweep').not.toBeNull()
    await press(page, 'Enter', 400)
    const field = await settlesOn(
      page,
      (x) => x.match === 'inbox sweep' && x.tag === 'INPUT',
      '"edit" puts focus in that rule\'s own field'
    )
    expect(field.text, 'the field is named for its rule').toMatch(/^edit rule: .*inbox sweep/i)
    await page.keyboard.press('Control+a')
    await page.keyboard.type('45')
    await press(page, 'Enter', 500)
    await expect
      .poll(async () => (await learned('inbox sweep')).at(-1), {
        message: 'Enter saved 45 on inbox sweep',
      })
      .toBe(45)
    const saved = await learned('inbox sweep')
    expect(await learned('gym'), 'gym as it was').toEqual([60])
    await expect(rule('inbox sweep')).toContainText('45 min')
    await expect(rule('gym')).toContainText('60 min')
    await settlesOn(
      page,
      (x) => x.match === 'inbox sweep' && x.text === 'edit',
      'after the save, focus is on that rule\'s "edit"'
    )

    /* Escape cancels: the editor closes, Settings stays, focus back on "edit" */
    await press(page, 'Enter', 400)
    await settlesOn(page, (x) => x.match === 'inbox sweep' && x.tag === 'INPUT', 'the editor again')
    await page.keyboard.type('9')
    await press(page, 'Escape', 500)
    await expect(
      page.getByRole('heading', { name: 'settings', exact: true }),
      'Escape closed only the editor'
    ).toBeVisible()
    await expect(page.locator('[data-card="memory"] input[aria-label^="edit rule"]')).toHaveCount(0)
    await settlesOn(
      page,
      (x) => x.match === 'inbox sweep' && x.text === 'edit',
      'Escape cancels back to its "edit"'
    )
    expect(await learned('inbox sweep'), 'the cancelled edit wrote nothing').toEqual(saved)

    /* forget: the row goes, focus on a named place in the console, a receipt in chat */
    const forget = await press(page, 'Tab')
    expect(
      forget.match === 'inbox sweep' && forget.text === 'forget',
      `Tab from "edit" reaches its "forget" (focus: ${forget.name})`
    ).toBe(true)
    await press(page, 'Enter', 500)
    await expect(rule('inbox sweep'), 'forget let the rule go').toHaveCount(0)
    await expect(rule('gym'), 'and only that rule').toHaveCount(1)
    const after = await settlesOn(
      page,
      (x) => !x.body && x.inMemory,
      'after "forget", focus is on a named place in the console'
    )
    expect(after.match, 'not on the rule that went').not.toBe('inbox sweep')
    const receipt = (await table<Row>(page, 'chat')).filter((m) =>
      /^Let go of inbox sweep \(/.test(m.body ?? '')
    )
    expect(
      receipt.map((m) => m.choices?.map((c) => c.label)),
      'one receipt, with its undo'
    ).toEqual([['undo that']])

    /* out of Settings, to the receipt's chip, by keys */
    await press(page, 'Escape', 600)
    await settlesOn(page, (x) => x.nav === 'settings', 'Escape leaves Settings onto its link')
    const chip = await tabTo(page, (x) => x.text === 'choose undo that', { max: 100 })
    expect(chip, 'Tab reaches the receipt\'s "undo that"').not.toBeNull()
    await press(page, 'Enter', 300)
    await settlesOn(page, (x) => x.chatInput, "the chip's Enter lands on the chat input")
    await expect(page.locator('.mew-thinking')).toHaveCount(0, { timeout: 15_000 })

    /* the rule is back, as it was before the forget */
    await tabTo(page, (x) => x.nav === 'settings', { back: true, max: 100 })
    await press(page, 'Enter', 800)
    await expect(rule('inbox sweep'), '"undo that" brought the rule back').toContainText('45 min')
    await expect(rule('gym')).toContainText('60 min')
  })

  test('a held rule line leaves with its editor on Escape, and a clean save clears it too', async ({
    page,
  }) => {
    await keysBoot(page)
    const composer = page.getByLabel('compose message to MEW')
    await composer.pressSequentially('remember that paperwork comes after partner time')
    await composer.press('Enter')
    await expect(page.getByRole('log', { name: 'chat session' })).toContainText('Remembered')
    await expect(page.locator('.mew-thinking')).toHaveCount(0)
    await tabTo(page, (x) => x.nav === 'settings', { back: true, max: 100 })
    await press(page, 'Enter', 800)
    await settlesOn(page, (x) => /^settings$/i.test(x.heading ?? ''), 'Settings, on its heading')

    const row = page.locator('[data-card="memory"] [data-match="paperwork"]')
    const field = row.getByLabel('edit rule: paperwork', { exact: true })
    const region = row.getByRole('status')
    const openEditor = async () => {
      const edit = await tabTo(page, (x) => x.match === 'paperwork' && x.text === 'edit', {
        max: 250,
      })
      expect(edit, 'Tab reaches "edit" on the standing rule').not.toBeNull()
      await press(page, 'Enter', 400)
      await expect(field, 'the free-text rule editor is open').toBeVisible()
    }
    const hold = async (key: string) => {
      await field.press('Control+a')
      await field.pressSequentially(key)
      await press(page, 'Enter', 400)
      await expect(region, 'the held key speaks in the rule row').toContainText(
        'Enter it again to save it as typed.'
      )
      await expect(field, 'a held save keeps its editor open').toBeVisible()
    }

    await openEditor()
    await hold(HELD_KEY_A)
    await press(page, 'Escape', 500)
    await expect(field, 'Escape closes the editor').toHaveCount(0)
    await expect(region, 'Escape also takes the held line away').toHaveText('')
    await settlesOn(
      page,
      (x) => x.match === 'paperwork' && x.text === 'edit',
      'Escape returns focus to the rule\'s "edit"'
    )

    await openEditor()
    await hold(HELD_KEY_B)
    await field.press('Control+a')
    await field.pressSequentially('after lunch')
    await press(page, 'Enter', 500)
    await expect(field, 'the clean save closes the editor').toHaveCount(0)
    await expect(region, 'the clean save leaves no held-key line').not.toContainText(
      'Enter it again to save it as typed.'
    )
    await settlesOn(
      page,
      (x) => x.match === 'paperwork' && x.text === 'edit',
      'the clean save returns focus to "edit" too'
    )
  })

  test('the dial card: Escape closes it onto its arc, and only the card (the arc is as it was)', async ({
    page,
  }) => {
    await keysBoot(page)
    const arc = await tabTo(page, (x) => !!x.arc, { back: true, max: 100 })
    expect(arc, 'Shift+Tab reaches an arc of the dial').not.toBeNull()
    /* Space opens an arc's card (Enter promotes it: dialKeyAction) */
    await press(page, 'Space', 400)
    await expect(page.locator('.nx-card.center'), 'seed: the arc opened its card').toHaveCount(1)
    const inCard = await tabTo(page, (x) => x.inCard, { max: 8 })
    expect(inCard, 'Tab reaches the card').not.toBeNull()
    const week = await behind(page)
    await press(page, 'Escape', 400)
    await expect(page.locator('.nx-card.center'), 'Escape closed the card').toHaveCount(0)
    await settlesOn(page, (x) => x.arc === arc!.arc, 'Escape in the card lands on its arc')
    expect(await behind(page), "the arc's own Escape did not run: nothing changed").toEqual(week)
  })
})
