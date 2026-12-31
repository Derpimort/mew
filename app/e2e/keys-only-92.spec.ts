/* Task 92 by keys alone: what someone who never touches the mouse meets, from a
   fresh keyless profile. Every key is page.keyboard; nothing is clicked. The
   claims, and where each comes from (the task's own text, A to F; the two PR
   bodies: #420 for A to E, #423 for F and G):

   1. The first Tab stop is a "to chat" link, shown while it has focus; its
      Enter puts focus in the chat input; the page has a main, a nav and the
      chat's heading (task A; #420 A).
   2. From a load to the chat input every control is named and every stop shows
      a ring; the chat input's ring is on its card (task A and C; #420 A).
   3. The View switch says which choice is pressed and Space and Enter flip it
      (task C; #420 C: "already expose pressed"); the Week has a heading (task
      A; #420 A); its dock hint names no mouse (task C: "click a block").
   4. In the Week every stop to the grid is named and ringed, and a done block
      in a past day shows its ring at full strength (task B; #420 B).
   5. F2: a block with keyboard focus shows the card a pointer's dwell shows,
      beside it, and a Tab out takes it away (task F; #423 F2).
   6. Settings has a heading (task A); every control is named, the Model select
      as "Model" (task C; #420 C); no name or description says "click" (task
      C; #420 C: "cycles …"); every group of pressed choices has one pressed,
      and the theme flips on Space and Enter, on screen and on disk (task C).
   7. The block card's Hold, Release hold, Done, Open again and Remove each say
      what they did in the Week's status (task D names Done, Remove and Release
      hold; #420 D adds Hold and Open again).
   8. F1: Shift+Alt+↑/↓ move a block's start a quarter hour, its end staying;
      at the 15-minute floor the Week says so (task F; #423 F1).
   9. F3: at the week's edge the first Shift+→ says so and offers the next
      step; the same key again takes the block to next Monday, the Week pages
      there and focus follows; and back the same way (task F; #423 F3).

   A ring is read from computed style, never from a class. Before each Tab the
   resting paint of every focusable and of its three nearest ancestors (with
   their ::before and ::after) is noted. At the stop, the first of those that
   now paints something it did not paint at rest is the ring: an opaque
   outline of 1.5 px or more, a sharp opaque box-shadow ring of 1 px or more, a
   drop-shadow filter, or an SVG stroke. Its contrast is not measured here
   (keys-rings.spec.ts reads pixels). Names are Chromium's own, read over CDP.

   A stop whose own resting paint was never noted is not read for a ring; a
   SPEC lists such stops, so none goes unread unseen.

   "SPEC" marks a premise of this file: a red there is the spec's or the
   seed's, and the claims after it mean nothing. "CLAIM (APP)" marks the app's.
   Claims are soft, so one run reads all of them, except "the act landed" in
   the card test: every act after it stands on it, so it is hard.

   The clock: one shifted Date for the context, Wednesday 2027-01-13 at 09:40,
   with the sample week (Q3 deck runs; Monday and Tuesday are past, with done
   blocks). The tour is closed by its Escape. Every non-local host is refused.
   Written while local runs were paused: CI's e2e job is its first run. */

import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { boot } from './helpers'

/** Wednesday 2027-01-13, 09:40 */
const WEDNESDAY = new Date(2027, 0, 13, 9, 40).getTime()
const TODAY = '2027-01-13'
const SUNDAY = '2027-01-17'
const NEXT_MONDAY = '2027-01-18'

const CHAT_INPUT = 'textarea[aria-label="compose message to MEW"]'
const DAYS = '.wk-grid .nxb-col[data-daykey]'
const TILE = '.wk-grid .nxb-blk'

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

/* ── in the page: the stop with focus, and the ring it shows ─────────── */

interface Read {
  /** tag, classes and label, as a reader of a red can find it */
  what: string
  /** its role: its own, or its tag's */
  role: string
  /** a control (a role a name is owed to) */
  control: boolean
  /** aria-describedby's text, aria-description and title */
  desc: string
  chatInput: boolean
  skipLink: boolean
  /** a Week block's label */
  block: string | null
  pastDone: boolean
  /** "host::part: paint", or '' when nothing paints what it did not paint at rest */
  ring: string
  /** the stop's own resting paint was noted before focus came */
  rested: boolean
  /** the chat input's .prompt-card (its ring's host) had its resting paint noted */
  cardRested: boolean
  /** its opacity times every ancestor's */
  opacity: number
  box: { x: number; y: number; width: number; height: number }
  inView: boolean
  /** it was a stop before, on this page */
  again: boolean
}

interface Keys {
  record: () => Promise<number>
  stop: () => Promise<Read | null>
}

/** installed in every page of the context: window.__keys */
function keysLib() {
  const CONTROLS = [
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
  ]
  const FOCUSABLE =
    'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable="true"]'
  const PARTS = ['', '::before', '::after']
  const rest = new WeakMap<Element, string[]>()
  const visits = new WeakSet<Element>()

  const alpha = (c: string): number => {
    if (!c || c === 'transparent') return 0
    const slash = /\/\s*([\d.]+)(%?)\s*\)\s*$/.exec(c)
    if (slash) return Number(slash[1]) / (slash[2] ? 100 : 1)
    const rgba = /^rgba\(([^)]*)\)/.exec(c)
    if (rgba) {
      const parts = rgba[1].split(',')
      return parts.length === 4 ? Number(parts[3]) : 1
    }
    return 1
  }
  const px = (v: string) => parseFloat(v) || 0
  /** box-shadow's layers: split on the commas outside brackets */
  const layers = (v: string): string[] => {
    const out: string[] = []
    let depth = 0
    let cur = ''
    for (const ch of v) {
      if (ch === '(') depth++
      if (ch === ')') depth--
      if (ch === ',' && depth === 0) {
        out.push(cur.trim())
        cur = ''
      } else cur += ch
    }
    if (cur.trim()) out.push(cur.trim())
    return out
  }
  const COLOR = /(?:rgba?|color|hsla?|hwb|lab|lch|oklab|oklch)\([^)]*\)|transparent/
  /** a ring layer: centred, sharp, opaque, 1 px or more */
  const ringLayer = (layer: string): boolean => {
    const color = COLOR.exec(layer)?.[0] ?? 'rgb(0, 0, 0)'
    const nums = (layer.replace(color, '').match(/-?[\d.]+px/g) ?? []).map(px)
    const [x = 0, y = 0, blur = 0, spread = 0] = nums
    const centred = Math.abs(x) <= 0.5 && Math.abs(y) <= 0.5
    return centred && blur <= 0.5 && Math.abs(spread) >= 1 && alpha(color) >= 0.9
  }
  /** what a host's part paints that a ring could be, as one string ('' for nothing) */
  const paint = (el: Element, part: string): string => {
    const cs = getComputedStyle(el, part || null)
    if (part && (cs.content === 'none' || cs.content === 'normal')) return ''
    if (cs.display === 'none' || cs.visibility === 'hidden') return ''
    const out: string[] = []
    const style = cs.outlineStyle
    const drawn = style === 'auto' || (style !== 'none' && style !== 'hidden')
    if (drawn && (style === 'auto' || px(cs.outlineWidth) >= 1.5) && alpha(cs.outlineColor) >= 0.9)
      out.push(`outline ${cs.outlineWidth} ${style} ${cs.outlineColor}`)
    const rings = cs.boxShadow === 'none' ? [] : layers(cs.boxShadow).filter(ringLayer)
    if (rings.length) out.push(`box-shadow ${rings.join(', ')}`)
    if (cs.filter.includes('drop-shadow')) out.push(`filter ${cs.filter}`)
    if (el instanceof SVGElement && cs.stroke !== 'none')
      out.push(`stroke ${cs.stroke} ${cs.strokeWidth}`)
    return out.join('; ')
  }
  /** the element and its three nearest ancestors, below the body */
  const hostsOf = (el: Element): Element[] => {
    const out = [el]
    let up = el.parentElement
    while (up && up !== document.body && out.length < 4) {
      out.push(up)
      up = up.parentElement
    }
    return out
  }
  const nameOf = (el: Element) => {
    const cls = (el.getAttribute('class') ?? '').trim().split(/\s+/).filter(Boolean).join('.')
    return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''}`
  }
  const labelOf = (el: Element) =>
    (el.getAttribute('aria-label') ?? (el as HTMLElement).innerText ?? el.textContent ?? '')
      .replace(/\s+/g, ' ')
      .trim()
  const implicitRole = (el: Element): string => {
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

  /** the finite animations and transitions under way, done (400 ms at most) */
  const settle = () => {
    const finite = document
      .getAnimations()
      .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
    return Promise.race([
      Promise.all(finite.map((a) => a.finished.catch(() => null))),
      new Promise((done) => setTimeout(done, 400)),
    ])
  }

  /** note the resting paint of every focusable and its hosts not noted yet, once
      what is easing in is done; a host holding focus, or still animating (an
      endless animation), waits for a later call */
  const record = async (): Promise<number> => {
    await settle()
    const active = document.activeElement
    let noted = 0
    for (const f of document.querySelectorAll(FOCUSABLE)) {
      for (const host of hostsOf(f)) {
        if (rest.has(host) || (active && host.contains(active))) continue
        if (host.getAnimations().length > 0) continue
        rest.set(
          host,
          PARTS.map((part) => paint(host, part))
        )
        noted++
      }
    }
    return noted
  }

  /** the stop with focus, once what is easing in is done */
  const stop = async (): Promise<Read | null> => {
    await settle()
    const el = document.activeElement
    if (!el || el === document.body || el === document.documentElement) return null
    const label = labelOf(el)
    let ring = ''
    for (const host of hostsOf(el)) {
      const was = rest.get(host)
      if (!was || ring) continue
      for (let i = 0; i < PARTS.length && !ring; i++) {
        const now = paint(host, PARTS[i])
        if (now && now !== was[i]) ring = `${nameOf(host)}${PARTS[i]}: ${now}`
      }
    }
    let opacity = 1
    for (let up: Element | null = el; up; up = up.parentElement)
      opacity *= Number(getComputedStyle(up).opacity)
    const r = el.getBoundingClientRect()
    const role = (el.getAttribute('role') ?? '').split(/\s+/)[0] || implicitRole(el)
    const described = (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean)
    const desc = [
      ...described.map((id) => document.getElementById(id)?.textContent ?? ''),
      el.getAttribute('aria-description') ?? '',
      el.getAttribute('title') ?? '',
    ]
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()
    const again = visits.has(el)
    visits.add(el)
    const isBlock = el.matches('.nxb-blk')
    const card = el.closest('.prompt-card')
    return {
      what: `${nameOf(el)} "${label.slice(0, 70)}"`,
      role,
      control: CONTROLS.includes(role),
      desc,
      chatInput: el.matches('textarea[aria-label="compose message to MEW"]'),
      skipLink: el.matches('a.skip-link'),
      block: isBlock ? el.getAttribute('aria-label') : null,
      pastDone: isBlock && !!el.closest('.nxb-col.past') && /, done\b/.test(label),
      ring,
      rested: rest.has(el),
      cardRested: !!card && rest.has(card),
      opacity,
      box: { x: r.x, y: r.y, width: r.width, height: r.height },
      inView:
        r.width > 0 &&
        r.height > 0 &&
        r.left >= 0 &&
        r.top >= 0 &&
        r.right <= innerWidth &&
        r.bottom <= innerHeight,
      again,
    }
  }

  ;(window as unknown as { __keys: Keys }).__keys = { record, stop }
}

/* ── the node side: notes, a stop, its accessible name ──────────────── */

type CDP = Awaited<ReturnType<BrowserContext['newCDPSession']>>

const noteRest = (p: Page) =>
  p.evaluate(() => (window as unknown as { __keys: Keys }).__keys.record())
const stopNow = (p: Page) => p.evaluate(() => (window as unknown as { __keys: Keys }).__keys.stop())

/** Chromium's role and name for the focused element */
async function axOf(cdp: CDP): Promise<{ axRole: string; name: string }> {
  const read = (n?: { role?: { value?: unknown }; name?: { value?: unknown } }) => {
    const role = String(n?.role?.value ?? '').toLowerCase()
    /* Chromium names a pressed button's role "ToggleButton" in some builds */
    return {
      axRole: role === 'togglebutton' ? 'button' : role,
      name: String(n?.name?.value ?? '').trim(),
    }
  }
  const { result } = await cdp.send('Runtime.evaluate', { expression: 'document.activeElement' })
  const objectId = result.objectId
  if (!objectId) return { axRole: '', name: '' }
  try {
    const { nodes } = await cdp.send('Accessibility.getPartialAXTree', {
      objectId,
      fetchRelatives: false,
    })
    if (nodes.length) return read(nodes.find((n) => !n.ignored) ?? nodes[0])
  } catch {
    /* the whole tree below */
  } finally {
    await cdp.send('Runtime.releaseObject', { objectId })
  }
  const { nodes } = await cdp.send('Accessibility.getFullAXTree')
  const focused = nodes.find((n) =>
    n.properties?.some((x) => x.name === 'focused' && x.value.value === true)
  )
  return read(focused)
}

interface Seen extends Read {
  axRole: string
  name: string
}

async function at(p: Page, cdp: CDP): Promise<Seen | null> {
  const s = await stopNow(p)
  return s ? { ...s, ...(await axOf(cdp)) } : null
}

/** one key, its resting paints noted first */
async function tab(p: Page, cdp: CDP, key = 'Tab') {
  await noteRest(p)
  await p.keyboard.press(key)
  return at(p, cdp)
}

/** Tab from where focus is until `until` holds, `max` stops, or focus is out of the page twice */
async function walk(p: Page, cdp: CDP, until: (s: Seen) => boolean, max: number) {
  const seen: Seen[] = []
  let out = 0
  for (let i = 0; i < max && out < 2; i++) {
    const s = await tab(p, cdp)
    if (!s) {
      out++
      continue
    }
    out = 0
    seen.push(s)
    if (until(s)) break
  }
  return seen
}

const unnamed = (seen: Seen[]) => seen.filter((s) => s.control && !s.name).map((s) => s.what)
const ringless = (seen: Seen[]) => seen.filter((s) => s.rested && !s.ring).map((s) => s.what)
const mouseWords = (seen: Seen[]) =>
  seen
    .filter((s) => /\bclick/i.test(`${s.name} ${s.desc}`))
    .map((s) => `${s.what}: "${s.name}" | ${s.desc}`)
/** stops the ring reader could not read: their resting paint was never noted */
const unrested = (seen: Seen[]) => seen.filter((s) => !s.rested).map((s) => s.what)

function log(where: string, seen: Seen[]) {
  const line = (s: Seen) =>
    `${s.axRole} "${s.name}" ${s.what} | ${s.ring || (s.rested ? 'NO RING' : 'rest not noted')}`
  test.info().annotations.push({
    type: `${where}: ${seen.length} stops`,
    description: seen.map(line).join('\n'),
  })
}

/* ── keys without the readers: to a place, by Tab or arrows ─────────── */

const activeLabel = (p: Page) =>
  p.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '')
const activeText = (p: Page) =>
  p.evaluate(() => (document.activeElement as HTMLElement | null)?.innerText?.trim() ?? '')
const onSel = (p: Page, sel: string) => p.evaluate((s) => !!document.activeElement?.matches(s), sel)

/** press `key` until focus is on `sel`, `max` presses at most */
async function pressTo(p: Page, key: string, sel: string, max: number) {
  for (let i = 0; i < max && !(await onSel(p, sel)); i++) await p.keyboard.press(key)
  return onSel(p, sel)
}

/** press `key` until the focused element's visible text is `text` */
async function keyToText(p: Page, text: string, max: number, key = 'Tab') {
  for (let i = 0; i < max && (await activeText(p)) !== text; i++) await p.keyboard.press(key)
  return (await activeText(p)) === text
}

/** the Week, by keys: Tab to the View switch's Week, Space; its seven days show */
async function weekByKeys(p: Page) {
  expect(await keyToText(p, 'Week', 12), 'SPEC: Tab reaches the View switch’s Week').toBe(true)
  await p.keyboard.press('Space')
  await expect(p.locator(DAYS), 'SPEC: Space shows the Week’s seven days').toHaveCount(7)
  await expect(p.locator(TILE).first(), 'SPEC: with its blocks').toBeVisible()
}

/** Tab to the grid's one stop (back by Shift+Tab when focus is past it) */
async function toGrid(p: Page) {
  const there = (await pressTo(p, 'Tab', TILE, 40)) || (await pressTo(p, 'Shift+Tab', TILE, 160))
  expect(there, 'SPEC: Tab reaches the grid’s one stop').toBe(true)
}

/** walk the grid's roving focus by arrows until the label matches `re` */
async function arrowTo(p: Page, re: RegExp, max = 60) {
  for (let i = 0; i < max && !re.test(await activeLabel(p)); i++) {
    await p.keyboard.press('ArrowDown')
    await p.waitForTimeout(60) // the roving focus rides a frame
  }
  expect(await activeLabel(p), `SPEC: arrows reach ${re}`).toMatch(re)
}

/** focus on the block whose label matches `re`, by keys from wherever focus is */
async function onTile(p: Page, re: RegExp) {
  if (re.test(await activeLabel(p))) return
  if (!(await onSel(p, TILE))) await toGrid(p)
  await arrowTo(p, re)
}

/** by keys: the block's card (Enter), then one of its buttons (Tab, Enter) */
async function dock(p: Page, re: RegExp, action: string) {
  await onTile(p, re)
  await p.keyboard.press('Enter')
  await expect(p.locator('.wk-dock .nx-card'), 'SPEC: Enter opens the block’s card').toBeVisible()
  expect(await keyToText(p, action, 30), `SPEC: Tab reaches "${action}"`).toBe(true)
  await p.keyboard.press('Enter')
}

const live = (p: Page) => p.locator('[data-wk-live]')
/** the Week's label as written (textContent: its CSS uppercases what innerText reads) */
const weekLabel = async (p: Page) =>
  ((await p.locator('.wk-label').textContent()) ?? '').replace(/\s+/g, ' ').trim()
const tileIn = (p: Page, dayKey: string, title: string) =>
  p.locator(`.wk-grid [data-daykey="${dayKey}"] .nxb-blk[aria-label^="${title}, "]`)
const focusedDay = (p: Page) =>
  p.evaluate(() => document.activeElement?.closest('[data-daykey]')?.getAttribute('data-daykey'))
/** the focused block's top on screen, as a clock minute read off its day column */
const topMin = (p: Page) =>
  p.evaluate(() => {
    const tile = document.activeElement?.getBoundingClientRect()
    const col = document.activeElement?.closest('.nxb-col')?.getBoundingClientRect()
    if (!tile || !col || !col.height) return null
    return Math.round(((tile.top - col.top - 1.5) / col.height) * 1440)
  })

/** "Reply to Sam, 14:30 to 15:00" → the title and the two times */
function spanOf(label: string) {
  const m = /^(.*), (\d{1,2}:\d\d) to (\d{1,2}:\d\d)/.exec(label)
  expect(m, `SPEC: a block's label: ${label}`).not.toBeNull()
  return { title: m![1], start: m![2], end: m![3] }
}
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** read until it is `want` (or matches it), `tries` × 200 ms at most; a soft claim then
    reads the last value */
async function soon<T>(p: Page, read: () => Promise<T>, want: T | RegExp, tries = 25) {
  const ok = (v: T) => (want instanceof RegExp ? want.test(String(v)) : v === want)
  let v = await read()
  for (let i = 0; i < tries && !ok(v); i++) {
    await p.waitForTimeout(200)
    v = await read()
  }
  return v
}

/* ── on disk (IndexedDB "mew"), read only: a missing database is not made ── */

interface Stored {
  title: string
  dayKey: string
  startMin: number
  endMin: number
  status: string
  protected?: boolean
}

const blocksOnDisk = (p: Page) =>
  p.evaluate(
    () =>
      new Promise<Stored[]>((done, fail) => {
        const open = indexedDB.open('mew')
        open.onupgradeneeded = () => open.transaction?.abort()
        open.onerror = () => fail(open.error)
        open.onsuccess = () => {
          const db = open.result
          const get = db.transaction('blocks', 'readonly').objectStore('blocks').getAll()
          get.onsuccess = () => {
            db.close()
            done(get.result as Stored[])
          }
          get.onerror = () => {
            db.close()
            fail(get.error)
          }
        }
      })
  )

/** each stored block of that title: "dayKey start-end status[ held]" */
const onDisk = async (p: Page, title: string) =>
  (await blocksOnDisk(p))
    .filter((b) => b.title === title)
    .map((b) => `${b.dayKey} ${b.startMin}-${b.endMin} ${b.status}${b.protected ? ' held' : ''}`)
    .join('; ')

const settingsOnDisk = (p: Page) =>
  p.evaluate(
    () =>
      new Promise<Record<string, unknown> | null>((done) => {
        const open = indexedDB.open('mew')
        open.onupgradeneeded = () => open.transaction?.abort()
        open.onerror = () => done(null)
        open.onsuccess = () => {
          const db = open.result
          const get = db.transaction('kv', 'readonly').objectStore('kv').get('settings')
          get.onsuccess = () => {
            db.close()
            done((get.result as { value?: Record<string, unknown> } | undefined)?.value ?? null)
          }
          get.onerror = () => {
            db.close()
            done(null)
          }
        }
      })
  )
const themeOnDisk = async (p: Page) => (await settingsOnDisk(p))?.themeMode

/** every group of two or more pressed choices: its name, and how many are pressed */
const pressedGroups = (p: Page) =>
  p.evaluate(() =>
    [...document.querySelectorAll('[role="group"]')]
      .map((g) => {
        const by = g.getAttribute('aria-labelledby')
        return {
          name: g.getAttribute('aria-label') ?? (by && document.getElementById(by)?.textContent),
          toggles: g.querySelectorAll(':scope > [aria-pressed]').length,
          on: g.querySelectorAll(':scope > [aria-pressed="true"]').length,
        }
      })
      .filter((g) => g.toggles >= 2)
  )

test.describe('keys only, from a fresh keyless profile (task 92)', () => {
  test.describe.configure({ timeout: 240_000 })
  let refused: string[] = []
  let cdp: CDP
  const pageErrors: string[] = []
  test.beforeEach(async ({ context, page }) => {
    await oneClock(context)
    await context.addInitScript(keysLib)
    refused = await localOnly(context)
    pageErrors.length = 0
    page.on('pageerror', (e) => pageErrors.push(e.message))
    await boot(page, { at: '', skipOnboarding: false })
    /* the tour's own key: Escape closes it, saved as seen */
    await expect(async () => {
      await page.keyboard.press('Escape')
      await expect(page.locator('.ob-scrim')).toHaveCount(0, { timeout: 1_000 })
    }, 'SPEC: Escape closes the tour').toPass({ timeout: 10_000 })
    const tourSeen = async () => (await settingsOnDisk(page))?.hasSeenOnboarding
    const toured = await soon(page, tourSeen, true)
    expect(toured, 'SPEC: the tour is saved as seen').toBe(true)
    const saved = await settingsOnDisk(page)
    expect(saved?.anthropicKey ?? '', 'SPEC: a keyless profile').toBe('')
    expect(saved?.openaiKey ?? '', 'SPEC: a keyless profile').toBe('')
    /* a returning owner's load: nothing has focus yet */
    await page.reload()
    await expect(page.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
    await expect(page.locator('.ob-scrim'), 'SPEC: the tour stays closed').toHaveCount(0)
    const clock = await page.evaluate(() => {
      const d = new Date()
      return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours()].join('-')
    })
    expect(clock, 'SPEC: the page clock reads Wednesday 2027-01-13, 9 h').toBe('2027-1-13-9')
    const onBody = await page.evaluate(() => document.activeElement === document.body)
    expect(onBody, 'SPEC: the load leaves focus on the page’s body').toBe(true)
    cdp = await context.newCDPSession(page)
  })
  test.afterEach(() => {
    expect(pageErrors, 'SPEC: no page errors').toEqual([])
    expect(refused, 'SPEC: no request left this machine').toEqual([])
  })

  test('A: the first Tab stop is "to chat", shown with a ring; Enter puts focus in the chat input', async ({
    page,
  }) => {
    const first = await tab(page, cdp)
    test.info().annotations.push({ type: 'the first stop', description: String(first?.what) })
    expect.soft(first?.skipLink, 'CLAIM (APP): the first Tab stop is the skip link').toBe(true)
    /* the rest is read off the skip link alone: another first stop reads as none */
    const link = first?.skipLink ? first : null
    expect.soft(link?.name, 'CLAIM (APP): it is named "to chat"').toBe('to chat')
    const area = (link?.box.width ?? 0) * (link?.box.height ?? 0)
    expect.soft(area, 'CLAIM (APP): it shows while it has focus').toBeGreaterThan(100)
    expect.soft(link?.inView, 'CLAIM (APP): inside the window').toBe(true)
    expect.soft(link?.ring ?? '', 'CLAIM (APP): with a ring').not.toBe('')

    await page.keyboard.press('Enter')
    await expect
      .soft(page.locator(CHAT_INPUT), 'CLAIM (APP): its Enter puts focus in the chat input')
      .toBeFocused({ timeout: 5_000 })

    const main = page.getByRole('main')
    const nav = page.getByRole('navigation', { name: 'views and pages', exact: true })
    const chat = page.getByRole('heading', { level: 2, name: 'Chat with MEW', exact: true })
    await expect.soft(main, 'CLAIM (APP): one main landmark').toHaveCount(1, { timeout: 3_000 })
    await expect.soft(nav, 'CLAIM (APP): a nav landmark, named').toHaveCount(1, { timeout: 3_000 })
    await expect.soft(chat, 'CLAIM (APP): the chat’s heading').toHaveCount(1, { timeout: 3_000 })
    const inMain = await page.locator(CHAT_INPUT).evaluate((el) => !!el.closest('main'))
    test.info().annotations.push({ type: 'the chat input in <main>', description: String(inMain) })
  })

  test('A, C: from a load to the chat input every control is named and ringed, the input on its card', async ({
    page,
  }) => {
    const seen = await walk(page, cdp, (s) => s.chatInput, 90)
    log('from the load', seen)
    const input = seen.at(-1)
    expect(input?.chatInput, 'SPEC: the walk reaches the chat input').toBe(true)
    const cardRested = 'SPEC: the chat input’s card, its ring’s host, had its resting paint noted'
    expect.soft(input?.cardRested, cardRested).toBe(true)
    expect.soft(unrested(seen), 'SPEC: every stop had its resting paint noted').toEqual([])

    expect.soft(unnamed(seen), 'CLAIM (APP): every control is named').toEqual([])
    expect.soft(ringless(seen), 'CLAIM (APP): every stop shows a ring').toEqual([])
    expect
      .soft(input?.ring ?? '', 'CLAIM (APP): the chat input shows a ring, on its card')
      .toMatch(/prompt-card/)
  })

  test('C: the View switch by Space and Enter; the Week has a heading and its hint names no mouse', async ({
    page,
  }) => {
    const view = page.getByRole('group', { name: 'View', exact: true })
    const choice = (name: string, pressed: boolean) =>
      view.getByRole('button', { name, exact: true, pressed })
    expect(await keyToText(page, 'Week', 12), 'SPEC: Tab reaches the View switch’s Week').toBe(true)
    await expect(choice('Focus', true), 'SPEC: a load opens on Focus').toHaveCount(1)

    await page.keyboard.press('Space')
    await expect.soft(choice('Week', true), 'CLAIM (APP): Space presses Week').toHaveCount(1)
    await expect.soft(choice('Focus', false), 'CLAIM (APP): and lets Focus go').toHaveCount(1)
    await expect(page.locator(DAYS), 'SPEC: on screen, the Week’s seven days').toHaveCount(7)
    await expect
      .soft(
        page.getByRole('heading', { level: 2, name: 'Your week', exact: true }),
        'CLAIM (APP): the Week has a heading'
      )
      .toHaveCount(1, { timeout: 3_000 })
    const hint = page.locator('.wk-dock-hint')
    await expect(hint, 'SPEC: the dock’s hint shows').toBeVisible()
    await expect
      .soft(hint, 'CLAIM (APP): the hint says what happens without naming the mouse')
      .not.toHaveText(/\bclick\b/i, { timeout: 3_000 })

    await page.keyboard.press('Shift+Tab')
    expect(await activeText(page), 'SPEC: Shift+Tab is on Focus').toBe('Focus')
    await page.keyboard.press('Enter')
    await expect.soft(choice('Focus', true), 'CLAIM (APP): Enter presses Focus').toHaveCount(1)
    await expect.soft(choice('Week', false), 'CLAIM (APP): and lets Week go').toHaveCount(1)
    await expect(page.locator('.wk-grid'), 'SPEC: on screen, the Week is gone').toHaveCount(0)
  })

  test('A, B: the Week to its grid named and ringed; a past day’s done block at full strength', async ({
    page,
  }) => {
    await weekByKeys(page)
    const seen = await walk(page, cdp, (s) => !!s.block, 40)
    log('the Week', seen)
    const grid = seen.at(-1)
    expect(grid?.block, 'SPEC: the walk reaches the grid’s one stop').toBeTruthy()
    let done = grid!
    for (let i = 0; i < 40 && !done.pastDone; i++) {
      await noteRest(page)
      await page.keyboard.press(i < 20 ? 'ArrowLeft' : 'ArrowUp')
      await page.waitForTimeout(80) // the roving focus rides a frame
      done = (await at(page, cdp)) ?? done
    }
    test.info().annotations.push({
      type: 'the done block',
      description: `${done.what} | ${done.ring || 'no ring'} | opacity ${done.opacity}`,
    })
    expect(done.pastDone, `SPEC: arrows reach a done block in a past day: ${done.what}`).toBe(true)
    expect(done.rested, 'SPEC: its resting paint was noted').toBe(true)
    expect.soft(unrested(seen), 'SPEC: every stop had its resting paint noted').toEqual([])

    expect.soft(unnamed(seen), 'CLAIM (APP): every control is named').toEqual([])
    expect.soft(ringless(seen), 'CLAIM (APP): every stop shows a ring').toEqual([])
    expect.soft(done.name, 'CLAIM (APP): the done block’s name says done').toMatch(/, done\b/)
    expect.soft(done.ring, 'CLAIM (APP): the done block shows a ring').toBeTruthy()
    expect
      .soft(done.opacity, 'CLAIM (APP): at full strength: nothing it sits in fades it')
      .toBeGreaterThan(0.99)
  })

  test('F2: a block with keyboard focus shows its card beside it; a Tab out takes it away', async ({
    page,
  }) => {
    await weekByKeys(page)
    await toGrid(page)
    const card = page.locator('.wk-preview')
    const looked: string[] = []
    let shown = 0
    const before = await blocksOnDisk(page)
    for (let i = 0; i < 3; i++) {
      const { title, start, end } = spanOf(await activeLabel(page))
      looked.push(title)
      await expect
        .soft(card, `CLAIM (APP): ${title}: its card shows`)
        .toBeVisible({ timeout: 4_000 })
      if (await card.isVisible()) shown++
      await expect
        .soft(card.locator('.wk-preview-t'), `CLAIM (APP): ${title}: the card's title`)
        .toHaveText(new RegExp(`^(✓ )?${esc(title)}$`), { timeout: 4_000 })
      await expect
        .soft(card.locator('.wk-preview-m'), `CLAIM (APP): ${title}: the card's times`)
        .toHaveText(new RegExp(`^${start}–${end}`), { timeout: 4_000 })
      const apart = await page.evaluate(() => {
        const tile = document.activeElement?.getBoundingClientRect()
        const box = document.querySelector('.wk-preview')?.getBoundingClientRect()
        if (!tile || !box) return false
        return box.left >= tile.right - 0.5 || box.right <= tile.left + 0.5
      })
      expect.soft(apart, `CLAIM (APP): ${title}: the card beside the block, not over it`).toBe(true)
      await page.keyboard.press('ArrowDown')
      await page.waitForTimeout(80) // the roving focus rides a frame
    }
    /* both reads below are read only where a card showed: with none, they say nothing */
    await page.keyboard.press('Tab')
    const left = shown > 0 && (await soon(page, () => card.count(), 0)) === 0
    expect
      .soft(left, `CLAIM (APP): a card showed (${shown} of 3), and focus leaving the grid took it`)
      .toBe(true)

    /* the card is the one a pointer's dwell shows (#423 F2), a look: on disk, the
       blocks it showed are as they were */
    const same = (rows: Stored[]) =>
      rows
        .filter((b) => looked.includes(b.title) && b.dayKey === TODAY)
        .map((b) => `${b.title} ${b.startMin}-${b.endMin} ${b.status}`)
        .sort()
        .join('; ')
    const kept = shown > 0 && same(await blocksOnDisk(page)) === same(before)
    expect
      .soft(kept, `CLAIM (APP): with a card shown (${shown} of 3), the disk is unchanged`)
      .toBe(true)
  })

  test('A, C: Settings by keys: heading, names, no "click", one pressed per group, the theme flips', async ({
    page,
  }) => {
    expect(await keyToText(page, 'settings', 12), 'SPEC: Tab reaches the settings link').toBe(true)
    await page.keyboard.press('Enter')
    const pressed = (name: string, on: boolean) =>
      page.getByRole('button', { name, exact: true, pressed: on })
    await expect(pressed('Pet white', false), 'SPEC: Settings shows, in Carbon').toBeVisible()
    await page.waitForTimeout(500) // where the page puts focus, it has put it: the walk starts there
    await expect
      .soft(
        page.getByRole('heading', { level: 1, name: 'settings', exact: true }),
        'CLAIM (APP): Settings has a heading'
      )
      .toHaveCount(1, { timeout: 3_000 })

    const seen = (await walk(page, cdp, (s) => s.again, 200)).filter((s) => !s.again)
    log('Settings', seen)
    const model = seen.some((s) => s.what.startsWith('select.modelsel'))
    expect(model, 'SPEC: the walk visits the Model select').toBe(true)
    expect.soft(unrested(seen), 'SPEC: every stop had its resting paint noted').toEqual([])
    expect.soft(unnamed(seen), 'CLAIM (APP): every control is named').toEqual([])
    await expect
      .soft(page.locator('select.modelsel'), 'CLAIM (APP): the Model select is named "Model"')
      .toHaveAccessibleName('Model', { timeout: 3_000 })
    expect.soft(mouseWords(seen), 'CLAIM (APP): no name or description says "click"').toEqual([])
    expect.soft(ringless(seen), 'CLAIM (APP): every stop shows a ring').toEqual([])

    const groups = await pressedGroups(page)
    test.info().annotations.push({
      type: 'pressed groups',
      description: groups.map((g) => `"${g.name}" ${g.on}/${g.toggles}`).join('\n'),
    })
    expect(groups.length, 'SPEC: Settings has groups of pressed choices').toBeGreaterThanOrEqual(3)
    expect
      .soft(
        groups.filter((g) => g.on !== 1).map((g) => `"${g.name}" ${g.on}/${g.toggles}`),
        'CLAIM (APP): one choice pressed in every group'
      )
      .toEqual([])

    /* the theme, by keys: Space on Pet white, then Enter on Carbon */
    const reached =
      (await keyToText(page, 'Pet white', 200)) ||
      (await keyToText(page, 'Pet white', 200, 'Shift+Tab'))
    expect(reached, 'SPEC: Tab reaches Pet white').toBe(true)
    await page.keyboard.press('Space')
    await expect.soft(pressed('Pet white', true), 'CLAIM (APP): Space presses it').toHaveCount(1)
    await expect.soft(pressed('Carbon', false), 'CLAIM (APP): and lets Carbon go').toHaveCount(1)
    await expect.soft(page.locator('.sys--light'), 'CLAIM (APP): on screen, white').toHaveCount(1)
    const white = await soon(page, () => themeOnDisk(page), 'white')
    expect.soft(white, 'CLAIM (APP): on disk, white').toBe('white')

    await page.keyboard.press('Shift+Tab')
    expect(await activeText(page), 'SPEC: Shift+Tab is on Carbon').toBe('Carbon')
    await page.keyboard.press('Enter')
    await expect.soft(pressed('Carbon', true), 'CLAIM (APP): Enter presses it').toHaveCount(1)
    await expect.soft(pressed('Pet white', false), 'CLAIM (APP): and lets white go').toHaveCount(1)
    await expect.soft(page.locator('.sys--light'), 'CLAIM (APP): on screen, Carbon').toHaveCount(0)
    const carbon = await soon(page, () => themeOnDisk(page), 'carbon')
    expect.soft(carbon, 'CLAIM (APP): on disk, Carbon').toBe('carbon')
  })

  test('D: by keys, the card’s Hold, Release hold, Done, Open again and Remove are said in the Week’s status', async ({
    page,
  }) => {
    await weekByKeys(page)
    await toGrid(page)
    await expect(live(page), 'SPEC: the Week’s status is polite').toHaveAttribute(
      'aria-live',
      'polite'
    )
    await expect(live(page), 'SPEC: and a status').toHaveAttribute('role', 'status')
    const says = (line: string, what: string) =>
      expect.soft(live(page), `CLAIM (APP): ${what} is said`).toHaveText(line, { timeout: 5_000 })
    /* each act is read where it lands first, then what the Week said of it (the line
       stays until the next act or key). Hard: every act after it stands on it */
    const landed = async (title: string, re: RegExp, what: string) => {
      const read = await soon(page, () => onDisk(page, title), re)
      expect(read, `CLAIM (APP): the act landed: on disk, ${what}`).toMatch(re)
    }

    /* Hold, then Release hold: Reply to Sam */
    await dock(page, /^Reply to Sam, /, 'Hold (protect)')
    await landed('Reply to Sam', new RegExp(`^${TODAY} 870-900 open held$`), 'held')
    await expect(
      tileIn(page, TODAY, 'Reply to Sam'),
      'CLAIM (APP): the act landed: its name says held'
    ).toHaveAttribute('aria-label', /, held$/)
    await says('Reply to Sam, held', 'Hold')
    await dock(page, /^Reply to Sam, /, 'Release hold')
    await landed('Reply to Sam', new RegExp(`^${TODAY} 870-900 open$`), 'not held')
    await says('Reply to Sam, hold released', 'Release hold')

    /* Done, then Open again: the running Q3 deck */
    const q3 = (status: string) => new RegExp(`^${TODAY} \\d+-\\d+ ${status}( held)?$`)
    await dock(page, /^Q3 deck — deep work, /, 'Done — a mew')
    await landed('Q3 deck — deep work', q3('done'), 'done')
    await says('Q3 deck, done — a mew', 'Done')
    await dock(page, /^Q3 deck — deep work, .*, done\b/, 'Open again')
    await landed('Q3 deck — deep work', q3('open'), 'open')
    await says('Q3 deck, open again — its mew taken back', 'Open again')

    /* Remove, through its confirm: Team standup */
    await dock(page, /^Team standup, /, 'Remove')
    /* where the confirm takes focus, it is there; else it is a Tab or two away, either side */
    const confirm =
      (await keyToText(page, 'Remove?', 5)) ||
      (await keyToText(page, 'Remove?', 10, 'Shift+Tab')) ||
      (await keyToText(page, 'Remove?', 150))
    expect(confirm, 'SPEC: keys reach the confirm').toBe(true)
    await page.keyboard.press('Enter')
    await landed('Team standup', /^$/, 'gone')
    await expect(
      tileIn(page, TODAY, 'Team standup'),
      'CLAIM (APP): the act landed: on screen, gone'
    ).toHaveCount(0)
    await says('Team standup, removed', 'Remove')
  })

  test('F1: Shift+Alt+↑/↓ move the start a quarter hour, the end staying; the floor is said', async ({
    page,
  }) => {
    await weekByKeys(page)
    await toGrid(page)
    await arrowTo(page, /^Reply to Sam, 14:30 to 15:00/)
    const top0 = await topMin(page)
    const off0 = Math.abs((top0 ?? 0) - 870)
    expect(off0, `SPEC: on screen its top reads 14:30: ${top0}`).toBeLessThanOrEqual(5)
    const label = (re: RegExp) => soon(page, () => activeLabel(page), re)
    const disk = (want: string) => soon(page, () => onDisk(page, 'Reply to Sam'), want)

    await page.keyboard.press('Shift+Alt+ArrowUp')
    const up = /^Reply to Sam, 14:15 to 15:00/
    expect.soft(await label(up), 'CLAIM (APP): Shift+Alt+↑: 14:15 to 15:00').toMatch(up)
    await expect
      .soft(live(page), 'CLAIM (APP): the Week says it')
      .toHaveText('Reply to Sam, now 14:15 to 15:00', { timeout: 5_000 })
    const top1 = await topMin(page)
    const off1 = Math.abs((top1 ?? 0) - 855)
    expect.soft(off1, `CLAIM (APP): on screen its top at 14:15: ${top1}`).toBeLessThanOrEqual(5)
    const at1415 = `${TODAY} 855-900 open`
    expect.soft(await disk(at1415), 'CLAIM (APP): on disk, 14:15 to 15:00').toBe(at1415)

    await page.keyboard.press('Shift+Alt+ArrowDown')
    const back = /^Reply to Sam, 14:30 to 15:00/
    expect.soft(await label(back), 'CLAIM (APP): Shift+Alt+↓: back to 14:30').toMatch(back)
    await page.keyboard.press('Shift+Alt+ArrowDown')
    const later = /^Reply to Sam, 14:45 to 15:00/
    expect.soft(await label(later), 'CLAIM (APP): Shift+Alt+↓ again: 14:45').toMatch(later)
    const at1445 = `${TODAY} 885-900 open`
    expect.soft(await disk(at1445), 'CLAIM (APP): on disk, 14:45 to 15:00').toBe(at1445)

    await page.keyboard.press('Shift+Alt+ArrowDown')
    await expect
      .soft(live(page), 'CLAIM (APP): at the 15-minute floor the Week says so')
      .toHaveText('Reply to Sam is already at its smallest — 15 minutes', { timeout: 5_000 })
    expect.soft(await activeLabel(page), 'CLAIM (APP): and the block stays').toMatch(later)
    expect.soft(await onDisk(page, 'Reply to Sam'), 'CLAIM (APP): on disk too').toBe(at1445)
  })

  test('F3: at the week’s edge the same key again takes a block to next week, and back', async ({
    page,
  }) => {
    await weekByKeys(page)
    await toGrid(page)
    await arrowTo(page, /^Reply to Sam, 14:30 to 15:00/)
    for (const day of ['2027-01-14', '2027-01-15', '2027-01-16', SUNDAY]) {
      await page.keyboard.press('Shift+ArrowRight')
      await expect(tileIn(page, day, 'Reply to Sam'), `SPEC: Shift+→ to ${day}`).toHaveCount(1)
      expect(await soon(page, () => focusedDay(page), day), 'SPEC: focus rides').toBe(day)
    }
    const disk = (want: string) => soon(page, () => onDisk(page, 'Reply to Sam'), want)
    const onSunday = `${SUNDAY} 870-900 open`
    const onMonday = `${NEXT_MONDAY} 870-900 open`
    expect(await disk(onSunday), 'SPEC: on disk, Sunday').toBe(onSunday)

    await page.keyboard.press('Shift+ArrowRight')
    await expect
      .soft(live(page), 'CLAIM (APP): the edge is said, and the next step offered')
      .toHaveText(
        "that's the edge of this week — Reply to Sam stays on sunday; the same key again moves it to monday next week",
        { timeout: 5_000 }
      )
    const sunday = tileIn(page, SUNDAY, 'Reply to Sam')
    await expect(sunday, 'SPEC: the offer moves nothing').toHaveCount(1)
    expect(await onDisk(page, 'Reply to Sam'), 'SPEC: on disk, still Sunday').toBe(onSunday)

    await page.keyboard.press('Shift+ArrowRight')
    await expect
      .soft(live(page), 'CLAIM (APP): the same key again takes it to next Monday')
      .toHaveText('Reply to Sam, 14:30 to 15:00, moved to monday next week at 14:30', {
        timeout: 5_000,
      })
    await expect
      .soft(page.locator('.wk-label'), 'CLAIM (APP): on screen, the Week pages there')
      .toHaveText(/^week of /, { timeout: 5_000 })
    const away = await weekLabel(page)
    await expect
      .soft(tileIn(page, NEXT_MONDAY, 'Reply to Sam'), 'CLAIM (APP): on screen, on next Monday')
      .toHaveCount(1, { timeout: 5_000 })
    const followed = await soon(page, () => focusedDay(page), NEXT_MONDAY)
    expect.soft(followed, 'CLAIM (APP): focus follows it').toBe(NEXT_MONDAY)
    expect.soft(await disk(onMonday), 'CLAIM (APP): on disk, next Monday').toBe(onMonday)

    /* and back: the start of that week */
    await page.keyboard.press('Shift+ArrowLeft')
    await expect
      .soft(live(page), 'CLAIM (APP): the week’s start is said, and the step back offered')
      .toHaveText(
        "that's the start of this week — Reply to Sam stays on monday; the same key again moves it to sunday last week",
        { timeout: 5_000 }
      )
    await page.keyboard.press('Shift+ArrowLeft')
    await expect
      .soft(live(page), 'CLAIM (APP): the same key again takes it back to Sunday')
      .toHaveText('Reply to Sam, 14:30 to 15:00, moved to sunday last week at 14:30', {
        timeout: 5_000,
      })
    /* read only after the Week paged away: where it never left, "this week" says nothing */
    const back = await soon(page, () => weekLabel(page), 'this week')
    const pagedBack = /^week of /.test(away) && back === 'this week'
    expect.soft(pagedBack, `CLAIM (APP): on screen, "${away}", then "${back}"`).toBe(true)
    await expect
      .soft(tileIn(page, SUNDAY, 'Reply to Sam'), 'CLAIM (APP): on screen, on Sunday')
      .toHaveCount(1, { timeout: 5_000 })
    const home = await soon(page, () => focusedDay(page), SUNDAY)
    expect.soft(home, 'CLAIM (APP): focus follows it back').toBe(SUNDAY)
    expect.soft(await disk(onSunday), 'CLAIM (APP): on disk, Sunday').toBe(onSunday)
  })
})
