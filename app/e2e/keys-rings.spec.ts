/* Task 92: what a keyboard owner sees and hears, read from the built app.

   1. From a load to the chat input: one Tab. The first stop is the "to chat"
      link, shown while it has focus, and its Enter puts focus in the chat input.
   2. Every focus ring the walk visits is measured from pixels, in carbon and in
      white. At each Tab stop the stop is shot with focus, then blurred and shot
      again, then focused again by script (after a key, Chromium shows that
      focus as keyboard focus) so the walk goes on from it. A pixel whose
      colour changed by 3:1 or more counts as ring. A ring must cover at least
      the stop's own outline one CSS px thick: 2 × (width + height) px² (WCAG
      2.4.13 asks two px; one is the floor here). A ring faded with its block
      (2.93:1 on the RC) counts nothing. The walk: every stop from the load to
      the chat input (the composer's ring is on its card), then in the Week
      every stop to the grid's one stop, and a done block in a past day, by
      arrows.
   3. The accessibility tree, read over CDP, on the main page, the Week and
      Settings: no control without a name; every group of pressed buttons has
      exactly one pressed; every Tab stop is a control or a scroller; no two
      live chips in the chat share a name.

   The clock: one shifted Date for the context, a Wednesday at 09:40 (Q3 deck
   runs; Monday and Tuesday are past, with done blocks). Every non-local host
   is refused; 0 page errors. Written while local runs were paused: CI's e2e
   job is its first run. */

import { test, expect, type BrowserContext, type Page } from '@playwright/test'
import { boot } from './helpers'

/** a Wednesday, 09:40 */
const WEDNESDAY = new Date(2026, 5, 10, 9, 40).getTime()

/** one Date for every page of the context, running from the Wednesday on */
const oneClock = (context: BrowserContext) =>
  context.addInitScript({
    content: `(() => {
  const Real = Date
  const shift = ${WEDNESDAY} - ${Date.now()}
  const now = () => Real.now() + shift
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

/* ── the focused stop ───────────────────────────────────────────────── */

interface Box {
  x: number
  y: number
  width: number
  height: number
}
interface Stop {
  /** tag, classes and name, as a reader of a red can find it */
  name: string
  role: string
  /** a control, or a scroller (its keys scroll it) */
  acts: boolean
  chatInput: boolean
  skipLink: boolean
  block: string | null
  pastDone: boolean
  /** the box the ring is read in: the stop's own (the composer's card), 8 px all round */
  clip: Box | null
  /** the stop's own box, for the ring's floor */
  own: { width: number; height: number }
}

const ACTIONS = new Set([
  'button',
  'link',
  'textbox',
  'searchbox',
  'combobox',
  'listbox',
  'checkbox',
  'switch',
  'radio',
  'slider',
  'spinbutton',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'option',
  'tab',
  'treeitem',
])

const stopNow = (p: Page) =>
  p.evaluate(
    (actions: string[]): Stop | null => {
      const el = document.activeElement as HTMLElement | null
      if (!el || el === document.body) return null
      const implicit = (): string => {
        const tag = el.tagName.toLowerCase()
        if (tag === 'a') return el.hasAttribute('href') ? 'link' : ''
        if (tag === 'button' || tag === 'summary') return 'button'
        if (tag === 'select') return 'combobox'
        if (tag === 'textarea') return 'textbox'
        if (tag === 'input') {
          const type = (el as HTMLInputElement).type
          if (type === 'checkbox') return 'checkbox'
          if (type === 'radio') return 'radio'
          if (type === 'range') return 'slider'
          if (type === 'number') return 'spinbutton'
          if (['button', 'submit', 'reset', 'file'].includes(type)) return 'button'
          return 'textbox'
        }
        return ''
      }
      const role = el.getAttribute('role') ?? implicit()
      const style = getComputedStyle(el)
      const scroller =
        el.scrollHeight > el.clientHeight + 1 && /(auto|scroll)/.test(style.overflowY)
      const host = el.closest('.prompt-card') ?? el
      const r = host.getBoundingClientRect()
      const own = el.getBoundingClientRect()
      const pad = 8
      const x = Math.max(0, Math.floor(r.left - pad))
      const y = Math.max(0, Math.floor(r.top - pad))
      const x2 = Math.min(innerWidth, Math.ceil(r.right + pad))
      const y2 = Math.min(innerHeight, Math.ceil(r.bottom + pad))
      const shown = r.width > 0 && r.height > 0 && x2 - x > 4 && y2 - y > 4
      const label = (el.getAttribute('aria-label') ?? el.innerText ?? '')
        .replace(/\s+/g, ' ')
        .trim()
      const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).join('.') : ''
      return {
        name: `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''} "${label.slice(0, 70)}"`,
        role,
        acts: actions.includes(role) || scroller,
        chatInput: el.id === 'chat-input',
        skipLink: el.matches('a.skip-link'),
        block: el.matches('.nxb-blk') ? el.getAttribute('aria-label') : null,
        pastDone: el.matches('.nxb-blk') && !!el.closest('.past') && /, done/.test(label),
        clip: shown ? { x, y, width: x2 - x, height: y2 - y } : null,
        own: {
          width: host === el ? own.width : r.width,
          height: host === el ? own.height : r.height,
        },
      }
    },
    [...ACTIONS]
  )

/* ── a ring, from pixels ────────────────────────────────────────────── */

interface Ring {
  stop: string
  /** px whose colour changed 3:1 or more with focus */
  ring: number
  /** the floor: the stop's outline, one px thick */
  need: number
  /** the median contrast of the px that changed at all */
  median: number
}

/** the stop with focus, then without, then with again; the two shots compared in `lab` */
async function ringOf(p: Page, lab: Page, s: Stop): Promise<Ring> {
  const shoot = () => p.screenshot({ clip: s.clip!, animations: 'disabled', caret: 'hide' })
  await p.waitForTimeout(120)
  const on = await shoot()
  await p.evaluate(() => {
    const el = document.activeElement as HTMLElement
    ;(window as unknown as { __ringAt?: HTMLElement }).__ringAt = el
    el.blur()
  })
  await p.waitForTimeout(120)
  const off = await shoot()
  await p.evaluate(() => (window as unknown as { __ringAt?: HTMLElement }).__ringAt?.focus())
  await p.waitForTimeout(60)
  const read = await lab.evaluate(
    async ({ a, b }) => {
      const pixels = async (png: string) => {
        const bin = atob(png)
        const bytes = new Uint8Array(bin.length)
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
        const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
        const canvas = new OffscreenCanvas(bmp.width, bmp.height)
        const g = canvas.getContext('2d')!
        g.drawImage(bmp, 0, 0)
        return g.getImageData(0, 0, bmp.width, bmp.height).data
      }
      const A = await pixels(a)
      const B = await pixels(b)
      const lin = (v: number) => {
        const c = v / 255
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      }
      const lum = (d: Uint8ClampedArray, i: number) =>
        0.2126 * lin(d[i]) + 0.7152 * lin(d[i + 1]) + 0.0722 * lin(d[i + 2])
      let ring = 0
      const changed: number[] = []
      for (let i = 0; i < A.length && i < B.length; i += 4) {
        const la = lum(A, i)
        const lb = lum(B, i)
        const ratio = (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
        if (ratio > 1.05) changed.push(ratio)
        if (ratio >= 3) ring++
      }
      changed.sort((x, y) => x - y)
      return { ring, median: changed.length ? changed[changed.length >> 1] : 1 }
    },
    { a: on.toString('base64'), b: off.toString('base64') }
  )
  return {
    stop: s.name,
    ring: read.ring,
    need: Math.ceil(2 * (s.own.width + s.own.height)),
    median: Math.round(read.median * 100) / 100,
  }
}

const press = async (p: Page, key: string) => {
  await p.keyboard.press(key)
  await p.waitForTimeout(40)
  return stopNow(p)
}

/** The settings on disk hold what this test set. boot()'s "Skip all" (and a
    theme) is saved a moment after the tap, and a plain reload aborts a write
    still on its way, so the next load would open on the tour again
    (curtain-features.spec.ts's tourSaved, with the theme). */
const settingsSaved = (p: Page, themeMode?: 'white') =>
  p.waitForFunction(
    (mode) =>
      new Promise<boolean>((done) => {
        const open = indexedDB.open('mew')
        /* a missing database is not made here */
        open.onupgradeneeded = () => open.transaction?.abort()
        open.onerror = () => done(false)
        open.onsuccess = () => {
          const db = open.result
          const get = db.transaction('kv', 'readonly').objectStore('kv').get('settings')
          get.onsuccess = () => {
            db.close()
            const kv = get.result as
              { value?: { hasSeenOnboarding?: boolean; themeMode?: string } } | undefined
            done(!!kv?.value?.hasSeenOnboarding && (!mode || kv.value.themeMode === mode))
          }
          get.onerror = () => {
            db.close()
            done(false)
          }
        }
      }),
    themeMode ?? null,
    { timeout: 10_000 }
  )

/** a returning owner's load: the tour seen (and the theme set), focus on the page's body */
async function load(p: Page, themeMode?: 'white') {
  await settingsSaved(p, themeMode)
  await p.reload()
  await expect(p.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
  await expect(p.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(p.locator('.ob-scrim')).toHaveCount(0)
}

async function theme(p: Page, mode: 'Carbon' | 'Pet white') {
  await p.locator('[data-nav="settings"]').click()
  await p.getByRole('button', { name: mode, exact: true }).click()
  await expect(p.getByRole('button', { name: mode, exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await p.getByRole('button', { name: /back to your week/ }).click()
}

/** Tab from where focus is until `until` holds or `max` stops; each stop's ring read */
async function walk(p: Page, lab: Page, until: (s: Stop) => boolean, max: number) {
  const rings: Ring[] = []
  const missed: string[] = []
  let last: Stop | null = null
  for (let i = 0; i < max; i++) {
    last = await press(p, 'Tab')
    if (!last) continue
    if (last.clip) rings.push(await ringOf(p, lab, last))
    else missed.push(last.name)
    if (until(last)) break
  }
  return { rings, missed, last }
}

const weak = (rings: Ring[]) =>
  rings
    .filter((r) => r.ring < r.need)
    .map((r) => `${r.stop}: ${r.ring}/${r.need} px, median ${r.median}:1`)

test.describe('keys: names, pressed states and rings (task 92)', () => {
  test.describe.configure({ timeout: 180_000 })
  let refused: string[] = []
  const pageErrors: string[] = []
  test.beforeEach(async ({ context, page }) => {
    await oneClock(context)
    refused = await localOnly(context)
    pageErrors.length = 0
    page.on('pageerror', (e) => pageErrors.push(e.message))
    await boot(page, { at: '' })
    await load(page)
  })
  test.afterEach(() => {
    expect(pageErrors, 'page errors').toEqual([])
    test
      .info()
      .annotations.push({ type: 'refused outside requests', description: String(refused.length) })
  })

  test('from a load, one Tab to the "to chat" link, shown with focus; its Enter puts focus in the chat input', async ({
    page,
  }) => {
    const first = await press(page, 'Tab')
    expect(first?.name, 'the first Tab stop').toMatch(/^a\.skip-link "to chat"$/)
    const box = await page.locator('a.skip-link').boundingBox()
    expect(box, 'the link shows while it has focus').not.toBeNull()
    expect(box!.width * box!.height, 'the link shows while it has focus').toBeGreaterThan(100)
    expect(box!.x >= 0 && box!.y >= 0, 'the link is inside the window').toBe(true)
    await page.keyboard.press('Enter')
    await expect
      .poll(async () => (await stopNow(page))?.chatInput ?? false, {
        message: 'Enter on the link puts focus in the chat input',
      })
      .toBe(true)
    const name = await page.locator('#chat-input').getAttribute('aria-label')
    test.info().annotations.push({ type: 'chat input', description: String(name) })
  })

  for (const mode of ['Carbon', 'Pet white'] as const) {
    test(`${mode}: every ring the walk visits is 3:1 or more over its outline: load to the chat input, the Week to its grid, a done block in a past day`, async ({
      page,
      context,
    }) => {
      const lab = await context.newPage()
      if (mode === 'Pet white') {
        await theme(page, mode)
        await load(page, 'white')
      }
      await expect(page.locator('.sys--light')).toHaveCount(mode === 'Pet white' ? 1 : 0)

      /* the main page: the load to the chat input */
      const main = await walk(page, lab, (s) => s.chatInput, 90)
      expect(main.last?.chatInput, 'the walk reaches the chat input').toBe(true)
      const composer = main.rings.at(-1)!
      expect(
        composer.ring,
        `the composer's ring: ${composer.ring}/${composer.need} px`
      ).toBeGreaterThanOrEqual(composer.need)

      /* the Week: from the View switch to the grid's one stop */
      await page.locator('.seg2 button', { hasText: 'Week' }).click()
      await expect(page.locator('.nxb-blk').first()).toBeVisible()
      const week = await walk(page, lab, (s) => !!s.block, 40)
      expect(week.last?.block, "the walk reaches the grid's stop").toBeTruthy()

      /* a done block in a past day, by arrows from the grid's stop */
      let done: Stop | null = week.last
      for (let i = 0; i < 40 && !done?.pastDone; i++) {
        await page.keyboard.press(i < 20 ? 'ArrowLeft' : 'ArrowUp')
        await page.waitForTimeout(80) // the roving focus rides a frame
        done = await stopNow(page)
      }
      expect(done?.pastDone, `a done block in a past day: at ${done?.name}`).toBe(true)
      const doneRing = await ringOf(page, lab, done!)
      expect(
        doneRing.ring,
        `the done block's ring: ${doneRing.ring}/${doneRing.need} px, median ${doneRing.median}:1`
      ).toBeGreaterThanOrEqual(doneRing.need)

      const all = [...main.rings, ...week.rings, doneRing]
      test.info().annotations.push({
        type: `${mode}: ${all.length} rings`,
        description: all.map((r) => `${r.stop} ${r.ring}/${r.need} ${r.median}:1`).join('\n'),
      })
      test.info().annotations.push({
        type: `${mode}: stops off the window`,
        description: [...main.missed, ...week.missed].join('\n') || 'none',
      })
      expect(weak(all), 'rings under 3:1 over their outline').toEqual([])
    })
  }

  test('the tree: every control named, one pressed choice in every pressed group, every Tab stop acts, no chip twice', async ({
    page,
  }) => {
    const cdp = await page.context().newCDPSession(page)
    interface AXValue {
      value?: unknown
    }
    interface AXNode {
      nodeId: string
      ignored: boolean
      role?: AXValue
      name?: AXValue
      properties?: { name: string; value: AXValue }[]
      childIds?: string[]
    }
    const read = async (where: string) => {
      const { nodes } = (await cdp.send('Accessibility.getFullAXTree')) as { nodes: AXNode[] }
      const byId = new Map(nodes.map((n) => [n.nodeId, n]))
      /* Chromium names a pressed button's role "ToggleButton" in some builds */
      const role = (n: AXNode) => {
        const r = String(n.role?.value ?? '').toLowerCase()
        return r === 'togglebutton' ? 'button' : r
      }
      const name = (n: AXNode) => String(n.name?.value ?? '').trim()
      const pressed = (n: AXNode) =>
        n.properties?.find((x) => x.name === 'pressed')?.value.value as string | undefined
      const unnamed = nodes
        .filter((n) => !n.ignored && ACTIONS.has(role(n)) && role(n) !== 'option' && !name(n))
        .map((n) => `${where}: ${role(n)} #${n.nodeId}`)
      const groups = nodes
        .filter((n) => !n.ignored && role(n) === 'group')
        .map((g) => {
          const kids = (g.childIds ?? []).map((id) => byId.get(id)!).filter(Boolean)
          const toggles = kids.filter((k) => pressed(k) !== undefined)
          return {
            name: name(g),
            toggles: toggles.length,
            on: toggles.filter((k) => String(pressed(k)) === 'true').map(name),
          }
        })
        .filter((g) => g.toggles >= 2)
      return { unnamed, groups: groups.map((g) => ({ ...g, where })) }
    }
    /* every Tab stop from where focus is, `max` of them, or until `until` */
    const stops = async (where: string, until: (s: Stop) => boolean, max: number) => {
      const idle: string[] = []
      let count = 0
      for (let i = 0; i < max; i++) {
        const s = await press(page, 'Tab')
        if (!s) continue
        count++
        if (!s.acts) idle.push(`${where}: ${s.name} (role "${s.role}")`)
        if (until(s)) break
      }
      return { idle, count }
    }

    const main = await read('main')
    const mainStops = await stops('main', (s) => s.chatInput, 90)
    const chips = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          '.tui-acts button:not(:disabled), .chip-choices button:not(:disabled)'
        ),
      ].map((b) => b.getAttribute('aria-label') ?? (b as HTMLElement).innerText)
    )
    const twice = chips.filter((n, i) => chips.indexOf(n) !== i)

    await page.locator('.seg2 button', { hasText: 'Week' }).click()
    await expect(page.locator('.nxb-blk').first()).toBeVisible()
    const week = await read('week')
    const weekStops = await stops('week', (s) => !!s.block, 40)

    await page.locator('[data-nav="settings"]').click()
    await expect(page.getByRole('heading', { name: 'Appearance' })).toBeVisible()
    const settings = await read('settings')
    const settingsStops = await stops('settings', () => false, 80)

    const groups = [...main.groups, ...week.groups, ...settings.groups]
    test.info().annotations.push({
      type: 'pressed groups',
      description: groups.map((g) => `${g.where}: "${g.name}" ${g.on.join(', ')}`).join('\n'),
    })
    test.info().annotations.push({
      type: 'Tab stops read',
      description: `main ${mainStops.count}, week ${weekStops.count}, settings ${settingsStops.count}; live chips ${chips.length}`,
    })

    expect([...main.unnamed, ...week.unnamed, ...settings.unnamed], 'unnamed controls').toEqual([])
    expect(groups.length, 'the pressed groups found').toBeGreaterThanOrEqual(5)
    expect(
      groups
        .filter((g) => g.on.length !== 1)
        .map((g) => `${g.where}: "${g.name}" on: ${g.on.join(', ')}`),
      'groups without exactly one pressed choice'
    ).toEqual([])
    expect(
      [...mainStops.idle, ...weekStops.idle, ...settingsStops.idle],
      'Tab stops that do nothing'
    ).toEqual([])
    expect(twice, 'a live chip with the name of another').toEqual([])
  })
})
