/* PR #407 (task 89): a block that is on now has five actions on its Week dock card, and the
   PR's 'longer' and 'shorter' chips share their row. This file reads that card in the built app
   at 1280x720 and at 1440x900, in the carbon and the white theme, and attaches a shot of the dock
   for each to the run (dock-<size>-<theme>.png, with the numbers read beside it as .json).

   The clock: Wednesday 2026-09-16 at 09:40 on a shifted Date set by an init script (no
   page.clock), so the seed's 'Q3 deck — deep work' (09:00-11:30, held) is on now. Every host but
   this one is refused.

   The claims, each named, read at each size and in each theme:
   A  in reach: each action, chip and the close × lies inside the dock, inside the stage's
      visible box and inside the window, and a pointer at its centre reaches it;
   B  no two of them overlap (by more than half a pixel each way, week-hour.spec.ts' rule);
   C  the five actions and the two chips are each 24 px or more across and tall;
   D  the close × is 24 px or more across and tall (it was on the card before this PR);
   E  the title keeps a readable width: TITLE_PX (120 px), or its whole width where that is less;
   F  nothing on the card is cut: the time line shows whole; and every label is whole, the tag
      inside the title's column, the card's parts inside it and the card inside the dock.

   Why 120 px: the dock's title is Space Grotesk 600 at 14 px. 'Q3 deck — deep…' takes about
   117 px: the title through 'deep', the first whole word after the place where the week's two
   Q3 deck titles part ('Q3 deck — deep work' and 'Q3 deck — polish', at the 11th character),
   and the ellipsis. Any narrower and the card cannot say which Q3 deck block it is.

   Expected, from the CSS at 5378bd26 (the dock is the 730 px Week's at both sizes, so both read
   alike, and the themes change no box):
   - A, C and F's second claim green.
   - E RED: the card's row is 692 px inside its padding. The actions take about 517 px and the
     chips about 63, with two 18 px gaps, which leaves the title about 76 px ('Q3 deck …').
   - F's first claim RED: the time line '9:00 – 11:30 · 150 min · held' needs about 174 px.
   - D RED: the × is about 21 px across (a 9 px glyph, 6 px of padding each side) and 24 tall.
   - B on the line: the ×'s foot and Remove's top both sit about 31 px below the card's top,
     13 px across one another. A card body two pixels shorter than my estimate overlaps them. */

import { test, expect, type BrowserContext, type Page } from '@playwright/test'
import { boot } from './helpers'

const TODAY = '2026-09-16'
const TITLE = 'Q3 deck — deep work'
/** the title's readable floor (the header says why) */
const TITLE_PX = 120
const ACTIONS = [
  'split in two',
  'Done — a mew',
  'Interrupt — finish later',
  'Move',
  'Release hold',
  'Remove',
]
const CHIPS = ['longer', 'shorter']
/** the pinned card's ×, by its aria-label */
const CLOSE = 'close'
const EVERY = [...ACTIONS, ...CHIPS, CLOSE]
/** the faces the card draws with, loaded before any width is read */
const FACES = [
  '600 14px "Space Grotesk"',
  '700 11.5px "Hanken Grotesk"',
  '400 16px "Hanken Grotesk"',
  '400 10px "JetBrains Mono"',
  '700 10px "JetBrains Mono"',
]
const SIZES = [
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
]

interface Hooks {
  __mewConfigure?: (patch: Record<string, unknown>) => void
}
interface Box {
  x: number
  y: number
  w: number
  h: number
}
interface Control {
  name: string
  box: Box
  /** the label's width, and the room the button gives it */
  scrollW: number
  clientW: number
  /** what a pointer at the control's centre reaches */
  reached: string
}
interface Line {
  text: string
  box: Box
  need: number
  room: number
}
interface Read {
  viewport: Box
  /** the stage's client area: the part of it that its overflow does not clip */
  stage: Box
  dock: Box
  card: Box
  /** how far the card's contents reach past it, each way */
  cardOver: { w: number; h: number }
  parts: { name: string; box: Box }[]
  body: Box
  tag: Box | null
  title: Line
  time: Line
  controls: Control[]
}

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]'])
/** every host but this one is refused, and counted */
async function localOnly(context: BrowserContext) {
  const refused: string[] = []
  await context.route(
    (url) => !LOCAL.has(url.hostname),
    (route) => {
      refused.push(route.request().url())
      return route.abort('blockedbyclient')
    }
  )
  return refused
}
/** Wednesday 2026-09-16 at 09:40 on a shifted Date (week-hour.spec.ts'): the clock runs on */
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

/** page errors and console errors */
function watch(p: Page) {
  const w = { pageErrors: [] as string[], consoleErrors: [] as string[] }
  p.on('pageerror', (e) => w.pageErrors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') w.consoleErrors.push(m.text())
  })
  return w
}

/** each of FACES that the page could not load */
const unloadedFaces = (p: Page) =>
  p.evaluate(async (faces) => {
    const got = await Promise.all(faces.map((f) => document.fonts.load(f)))
    return faces.filter((face, i) => !got[i].some((f) => f.status === 'loaded'))
  }, FACES)

/** one read of the dock's card, every box in the window's pixels */
const measure = (p: Page) =>
  p.locator('.wk-dock .nx-card.dock').evaluate((card): Read => {
    const box = (el: Element): Box => {
      const r = el.getBoundingClientRect()
      return { x: r.x, y: r.y, w: r.width, h: r.height }
    }
    const line = (el: Element): Line => ({
      text: (el.textContent ?? '').trim(),
      box: box(el),
      need: el.scrollWidth,
      room: el.clientWidth,
    })
    const what = (el: Element | null) => {
      if (!el) return 'nothing'
      const cls = String(el.className).split(' ').join('.')
      return `${el.tagName.toLowerCase()}.${cls} "${(el.textContent ?? '').trim().slice(0, 30)}"`
    }
    const controls = Array.from(card.querySelectorAll('button')).map((b) => {
      const r = b.getBoundingClientRect()
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      return {
        name: b.getAttribute('aria-label') ?? (b.textContent ?? '').trim(),
        box: box(b),
        scrollW: b.scrollWidth,
        clientW: b.clientWidth,
        reached: hit && (hit === b || b.contains(hit)) ? 'itself' : what(hit),
      }
    })
    const parts = ['cbody', 'csteps', 'cacts'].map((name) => ({
      name,
      box: box(card.querySelector(`:scope > .${name}`)!),
    }))
    const stage = card.closest('.left-stage')!
    const s = stage.getBoundingClientRect()
    const tag = card.querySelector('.ctag, .cwhy')
    return {
      viewport: { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight },
      stage: {
        x: s.x + stage.clientLeft,
        y: s.y + stage.clientTop,
        w: stage.clientWidth,
        h: stage.clientHeight,
      },
      dock: box(card.closest('.wk-dock')!),
      card: box(card),
      cardOver: {
        w: card.scrollWidth - card.clientWidth,
        h: card.scrollHeight - card.clientHeight,
      },
      parts,
      body: box(card.querySelector('.cbody')!),
      tag: tag ? box(tag) : null,
      title: line(card.querySelector('.ct')!),
      time: line(card.querySelector('.cm')!),
      controls,
    }
  })

const inside = (a: Box, b: Box) =>
  a.x >= b.x - 0.5 &&
  a.y >= b.y - 0.5 &&
  a.x + a.w <= b.x + b.w + 0.5 &&
  a.y + a.h <= b.y + b.h + 0.5
const px = (n: number) => `${Math.round(n * 10) / 10} px`
const sized = (c: Control) => `${c.name}: ${px(c.box.w)} across, ${px(c.box.h)} tall`

/** CLAIM A: every control out of reach, and why */
function outOfReach(r: Read) {
  const out: string[] = []
  for (const c of r.controls) {
    if (!inside(c.box, r.dock)) out.push(`${c.name} reaches past the dock`)
    if (!inside(c.box, r.stage)) out.push(`${c.name} reaches past the stage's visible box`)
    if (!inside(c.box, r.viewport)) out.push(`${c.name} reaches past the window`)
    if (c.reached !== 'itself') out.push(`a pointer at ${c.name}'s centre reaches ${c.reached}`)
  }
  return out
}
/** CLAIM B: every pair of controls that overlap, by more than half a pixel each way */
function overlaps(r: Read) {
  const out: string[] = []
  r.controls.forEach((a, i) => {
    for (const b of r.controls.slice(i + 1)) {
      const across = Math.min(a.box.x + a.box.w, b.box.x + b.box.w) - Math.max(a.box.x, b.box.x)
      const down = Math.min(a.box.y + a.box.h, b.box.y + b.box.h) - Math.max(a.box.y, b.box.y)
      if (across > 0.5 && down > 0.5)
        out.push(`${a.name} and ${b.name} share ${px(across)} across, ${px(down)} down`)
    }
  })
  return out
}
/** CLAIMS C and D: the controls under 24 px either way */
const small = (controls: Control[]) =>
  controls.filter((c) => c.box.w < 24 || c.box.h < 24).map(sized)
/** CLAIM E: 'readable', or what the title keeps */
function titleRead(t: Line) {
  if (t.need <= t.room + 1 || t.box.w >= TITLE_PX) return 'readable'
  return `${px(t.box.w)}: under ${TITLE_PX} px, where ${t.need} px would show it whole`
}
/** CLAIM F, the time line: 'whole', or how much of it shows (1 px allowed for rounding) */
function timeRead(t: Line) {
  if (t.need <= t.room + 1) return 'whole'
  return `${t.room} px of the ${t.need} px it needs`
}
/** CLAIM F, the rest: everything else on the card that is cut */
function cut(r: Read) {
  const out: string[] = []
  for (const c of r.controls) {
    if (c.scrollW > c.clientW + 1)
      out.push(`${c.name}: its label needs ${c.scrollW} px of ${c.clientW}`)
  }
  const tagPast = r.tag ? r.tag.x + r.tag.w - (r.body.x + r.body.w) : 0
  if (tagPast > 0.5) out.push(`the tag reaches ${px(tagPast)} past the title's column`)
  for (const p of r.parts) if (!inside(p.box, r.card)) out.push(`.${p.name} reaches past the card`)
  if (r.cardOver.w > 1 || r.cardOver.h > 1)
    out.push(`the card's contents reach ${r.cardOver.w} px across, ${r.cardOver.h} px down past it`)
  if (!inside(r.card, r.dock)) out.push('the card reaches past the dock')
  return out
}

/** the claims, each named, on one read (soft, so each is read and each shot attached) */
function claims(r: Read, at: string) {
  expect
    .soft(outOfReach(r), `CLAIM A (${at}): every action, both chips and the × in reach`)
    .toEqual([])
  expect.soft(overlaps(r), `CLAIM B (${at}): no two of them overlap`).toEqual([])
  expect
    .soft(
      small(r.controls.filter((c) => c.name !== CLOSE)),
      `CLAIM C (${at}): the five actions and both chips are 24 px or more each way`
    )
    .toEqual([])
  expect
    .soft(
      small(r.controls.filter((c) => c.name === CLOSE)),
      `CLAIM D (${at}): the close × is 24 px or more each way`
    )
    .toEqual([])
  expect
    .soft(titleRead(r.title), `CLAIM E (${at}): the title keeps ${TITLE_PX} px, or its whole width`)
    .toBe('readable')
  expect
    .soft(timeRead(r.time), `CLAIM F (${at}): nothing cut: the time line '${r.time.text}' whole`)
    .toBe('whole')
  expect
    .soft(cut(r), `CLAIM F (${at}): nothing cut: each label, the tag, the card's parts, the card`)
    .toEqual([])
}

for (const size of SIZES)
  test.describe(`PR #407: the live block's dock card at ${size.width}x${size.height}`, () => {
    test.use({ viewport: size })

    test('every action and both chips in reach, apart and 24 px each; the title readable; nothing cut; a shot per theme', async ({
      page,
      context,
    }) => {
      test.setTimeout(90_000)
      const info = test.info()
      const refused = await localOnly(context)
      await wednesday(context)
      const errs = watch(page)
      await boot(page, { at: '' })

      /* the Week, on the shifted clock's Wednesday */
      await page.locator('.seg2 button', { hasText: 'Week' }).click()
      const today = page.locator(`.nxb-col[data-daykey="${TODAY}"]`)
      await expect(today, `SPEC: the Week shows today, ${TODAY}`).toBeVisible({ timeout: 15_000 })
      const tile = today.locator(`.nxb-blk[aria-label^="${TITLE}, "]`)
      await expect(tile, `SPEC: today holds one '${TITLE}' tile`).toHaveCount(1)
      await expect(tile, 'SPEC: that block is the one on now').toHaveClass(/(^|\s)now(\s|$)/)

      /* its card in the dock, pinned */
      await tile.click()
      const dock = page.locator('.wk-dock')
      const card = dock.locator('.nx-card.dock')
      await expect(card, 'SPEC: the dock holds one card').toHaveCount(1)
      await expect(card.locator('.ct'), `SPEC: the card is ${TITLE}'s`).toHaveText(TITLE)
      for (const name of EVERY)
        await expect(
          card.getByRole('button', { name, exact: true }),
          `SPEC: the card offers '${name}', once`
        ).toHaveCount(1)
      await expect(page.locator('.sys--light'), 'SPEC: carbon, the default theme').toHaveCount(0)

      /* the dock in view, the pointer resting on the card's title, the faces loaded: a shot of
         the dock, then one read of every box */
      const look = async (theme: 'carbon' | 'white') => {
        const at = `${size.width}x${size.height}, ${theme}`
        await dock.scrollIntoViewIfNeeded()
        const t = await card.locator('.ct').boundingBox()
        expect(t, `SPEC (${at}): the title is drawn`).not.toBeNull()
        await page.mouse.move(t!.x + t!.width / 2, t!.y + t!.height / 2)
        expect(await unloadedFaces(page), `SPEC (${at}): the card's faces loaded`).toEqual([])
        const name = `dock-${size.width}x${size.height}-${theme}`
        await info.attach(`${name}.png`, {
          body: await dock.screenshot({ animations: 'disabled' }),
          contentType: 'image/png',
        })
        const r = await measure(page)
        await info.attach(`${name}.json`, {
          body: JSON.stringify(r, null, 2),
          contentType: 'application/json',
        })
        expect(
          r.controls.map((c) => c.name).sort(),
          `SPEC (${at}): the card's buttons are the six actions, the two chips and the ×`
        ).toEqual([...EVERY].sort())
        expect(errs.pageErrors, `SPEC (${at}): no page error`).toEqual([])
        expect(errs.consoleErrors, `SPEC (${at}): no console error`).toEqual([])
        expect(refused, `SPEC (${at}): no request left this machine`).toEqual([])
        claims(r, at)
      }

      await look('carbon')

      /* the white theme, the same card */
      await page.evaluate(() =>
        (window as unknown as Hooks).__mewConfigure?.({ themeMode: 'white' })
      )
      await expect(
        page.locator('.sys--light .wk-dock .nx-card.dock'),
        'SPEC: the white theme, the card still open'
      ).toHaveCount(1)
      await expect(card.locator('.ct'), `SPEC: still ${TITLE}'s card`).toHaveText(TITLE)
      await look('white')
    })
  })
