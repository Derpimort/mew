/* Keys only: a keyboard owner never loses their place, and a key never acts on
   something they cannot see (task 91, from the keyboard-only walk of the RC).
   Every checked step is keyboard.press / keyboard.type; the dev seams only set
   the stage (a fresh profile, a chat reply with choices, two learned rules).
   After each action the focused element is read back and named; `body` is a
   finding wherever it appears.

   1. The first-run tour holds focus: focus is inside it on open, 40 Tabs and 40
      Shift+Tabs never leave it, Enter at every stop of its first card changes
      nothing behind it, and every way out lands on the chat input.
   2. After an action, focus is on a named place: a chat chip -> the chat input;
      a Week dock action -> the block, or its neighbour when the block is gone;
      opening Settings -> its heading; leaving it -> "settings".
   3. The memory console: "edit" by keys edits the rule it was opened on; Escape
      cancels back to its "edit"; "forget" leaves a receipt in chat whose "undo
      that" brings the rule back.
   4. Escape closes the top layer only and returns focus: the Week dock, the dial
      card, Settings, the memory editor, the weekly review, and the palette, which
      returns focus to the Week block it was opened from.

   Usage: node scripts/shoot-keys.mjs [baseUrl] */

import path from 'node:path'
import { baseUrl, boot, checks, launch, shot, shotsDir, until } from './lib/harness.mjs'
import { clockUrl } from './lib/shootClock.mjs'

const base = baseUrl()
const outDir = path.join(shotsDir(), 'keys')
const { mkdirSync } = await import('node:fs')
mkdirSync(outDir, { recursive: true })
const { browser, ctx, page, pageErrors } = await launch()
const { check, finish } = checks()

/* ── reading focus ─────────────────────────────────────────────────── */

/** the focused element, named the way a reader of this log can find it */
const focused = () =>
  page.evaluate(() => {
    const el = document.activeElement
    if (!el || el === document.body) return { body: true, name: '<body>' }
    const label =
      el.getAttribute('aria-label') ??
      (el.getAttribute('aria-labelledby')
        ? document.getElementById(el.getAttribute('aria-labelledby'))?.textContent
        : null) ??
      (el.innerText || el.value || el.getAttribute('placeholder') || '')
    const name = `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : ''} "${String(label).replace(/\s+/g, ' ').trim().slice(0, 60)}"`
    return {
      body: false,
      name,
      text: String(label).replace(/\s+/g, ' ').trim(),
      tag: el.tagName,
      inTour: !!el.closest('.ob-scrim'),
      chatInput: el.matches('.prompt-row textarea'),
      /* a block by its title: its label gains ", held" when it is held */
      block: el.matches('.nxb-blk') ? el.getAttribute('aria-label').split(',')[0] : null,
      arc: el.matches('.pri-arc, [data-arc]') ? el.getAttribute('aria-label') : null,
      inDock: !!el.closest('.wk-dock'),
      inCard: !!el.closest('.nx-card'),
      heading: /^H[1-6]$/.test(el.tagName) ? el.textContent.trim() : null,
      nav: el.matches('.navlink') ? el.textContent.trim() : null,
      match: el.closest('[data-match]')?.getAttribute('data-match') ?? null,
    }
  })

const press = async (key, settle = 60) => {
  await page.keyboard.press(key)
  await page.waitForTimeout(settle)
  return focused()
}

/** Tab (or Shift+Tab) until `want(focus)` holds; the stop, or null after `max` */
async function tabTo(want, { back = false, max = 60 } = {}) {
  for (let i = 0; i < max; i++) {
    const f = await press(back ? 'Shift+Tab' : 'Tab', 30)
    if (want(f)) return f
  }
  return null
}

/** what sits behind the tour: the dial's arcs, the day it shows, the chat */
const behind = () =>
  page.evaluate(() => ({
    arcs: [...document.querySelectorAll('.nx-stage [role="button"][aria-label]')]
      .map((e) => e.getAttribute('aria-label'))
      .join(' | '),
    day: document.querySelector('.nx-stage')?.textContent?.match(/showing [^·]+/)?.[0] ?? '',
    chat: document.querySelectorAll('[role="log"] > *').length,
    view: document.querySelector('.seg2 .on')?.textContent ?? '',
  }))

const fresh = async () => {
  await page.goto(clockUrl(base, '9:40'))
  await page.waitForSelector('.nx-stage', { timeout: 15000 })
  await page.evaluate(() => window.__mewReset?.())
  await page.waitForSelector('.ob-scrim[role="dialog"]', { timeout: 8000 })
  await page.waitForTimeout(500)
}

/* ── 1. the first-run tour holds focus ─────────────────────────────── */

await fresh()
const before = await behind()
let f = await focused()
check(f.inTour, `1 the tour opens with focus inside it (focus: ${f.name})`)

let out = null
for (let i = 1; i <= 40 && !out; i++) {
  f = await press('Tab', 25)
  if (!f.inTour) out = `Tab ${i} -> ${f.name}`
}
check(!out, `1 40 Tabs stay inside the tour${out ? ` (left at ${out})` : ''}`)
out = null
for (let i = 1; i <= 40 && !out; i++) {
  f = await press('Shift+Tab', 25)
  if (!f.inTour) out = `Shift+Tab ${i} -> ${f.name}`
}
check(!out, `1 40 Shift+Tabs stay inside the tour${out ? ` (left at ${out})` : ''}`)

/* the first card's stops, then Enter at each from a fresh tour */
await fresh()
const stops = []
for (let i = 0; i < 12; i++) {
  f = await press('Tab', 25)
  if (stops.includes(f.name)) break
  stops.push(f.name)
}
for (let k = 1; k <= stops.length; k++) {
  await fresh()
  for (let i = 0; i < k; i++) await press('Tab', 25)
  const at = await focused()
  await press('Enter', 500)
  const now = await behind()
  const same = now.arcs === before.arcs && now.day === before.day && now.chat === before.chat
  check(same, `1 Enter at stop ${k} (${at.name}) changes nothing behind the tour`)
}

/* every way out lands on the chat input: Escape on the first card */
await fresh()
f = await press('Escape', 600)
check(
  !(await page.locator('.ob-scrim').count()) && f.chatInput,
  `1 Escape closes the tour onto the chat input (focus: ${f.name})`
)

/* …and the long way: every card by keys, out through "later — an empty week" */
await fresh()
for (let card = 0; card < 8 && (await page.locator('.ob-scrim').count()); card++) {
  const plan = await page.locator('.ob-card textarea').count()
  const exit = plan ? /^later — an empty week/i : /^(next|start)$|^later —/i
  const hit = await tabTo((x) => exit.test(x.text ?? ''), { max: 14 })
  if (!hit) {
    check(false, `1 the tour's card ${card + 1} reaches ${exit} by Tab`)
    break
  }
  f = await press('Enter', 700)
  if (await page.locator('.ob-scrim').count())
    check(f.inTour, `1 after "${hit.text}" focus stays in the tour (focus: ${f.name})`)
}
f = await focused()
check(f.chatInput, `1 the tour's last "later" lands on the chat input (focus: ${f.name})`)
const afterTour = await behind()
check(afterTour.arcs === before.arcs, '1 the long way out placed nothing on the dial')
await shot(page, `${outDir}/1-after-tour.png`)

/* ── 2. a chat chip hands focus to the chat input ─────────────────── */

await boot(page, base, '9:40')
await page.evaluate(() =>
  window.__mewSayChoices?.(
    [
      { id: 'a', label: 'what do you know', reply: 'what do you know about me?' },
      { id: 'b', label: 'leave it', reply: 'leave it' },
    ],
    'which would help?'
  )
)
await page.waitForTimeout(400)
await page.locator('.prompt-row textarea').focus() // the start point; the walk took 1 Shift+Tab
f = await tabTo((x) => /what do you know/i.test(x.text), { back: true, max: 12 })
check(!!f, '2 Shift+Tab reaches the reply\'s chip "what do you know"')
f = await press('Enter', 800)
check(f.chatInput, `2 a chat chip's Enter lands on the chat input (focus: ${f.name})`)

/* ── 2/4. the Week: dock actions and Escape ───────────────────────── */

/** from a fresh boot, by keys: the Week view, then its grid's one Tab stop */
async function toWeekGrid() {
  await boot(page, base, '9:40')
  await tabTo((x) => x.text === 'Week', { max: 12 })
  await press('Enter', 600)
  return tabTo((x) => !!x.block, { max: 40 })
}

/** walk the grid by arrows to a block whose dock offers `action` (Enter opens
    each block's dock; the arrows move on from the block, the dock follows) */
async function blockWith(action, skip = null) {
  for (let i = 0; i < 60; i++) {
    const at = await focused()
    if (!at.block) return null
    if (at.block !== skip) {
      await press('Enter', 250)
      const offers = await page
        .locator('.wk-dock .nx-card button')
        .allInnerTexts()
        .catch(() => [])
      if (offers.some((t) => action.test(t.trim()))) return at
    }
    const next = await press('ArrowDown', 120)
    if (next.block === at.block) await press('ArrowRight', 120)
  }
  return null
}

const grid = await toWeekGrid()
check(!!grid, `2 Tab reaches the Week grid (focus: ${grid?.name})`)

/* Escape on the open dock, from inside it: it closes, focus on its block */
await press('Enter', 300)
const dockOpen = await page.locator('.wk-dock .nx-card').count()
const inDock = await tabTo((x) => x.inDock, { max: 4 })
f = await press('Escape', 300)
check(
  dockOpen && !(await page.locator('.wk-dock .nx-card').count()) && f.block === grid?.block,
  `4 Escape in the Week dock closes it onto its block (focus: ${f.name}${inDock ? '' : '; Tab never reached the dock'})`
)

/* Hold / Release hold: focus back on the block it acted on */
await toWeekGrid()
const held = await blockWith(/hold/i)
if (check(!!held, '2 a Week block offers Hold')) {
  await tabTo((x) => /hold/i.test(x.text) && x.inDock, { max: 10 })
  f = await press('Enter', 500)
  check(f.block === held.block, `2 after Hold, focus is on the block it held (focus: ${f.name})`)
}

/* Remove: the confirm takes focus, then the neighbour does */
await toWeekGrid()
const doomed = await blockWith(/^remove$/i)
if (check(!!doomed, '2 a Week block offers Remove')) {
  await tabTo((x) => /^remove$/i.test(x.text) && x.inDock, { max: 10 })
  f = await press('Enter', 300)
  check(/remove\?/i.test(f.text ?? ''), `2 "Remove" hands focus to its confirm (focus: ${f.name})`)
  if (!/remove\?/i.test(f.text ?? '')) f = await tabTo((x) => /remove\?/i.test(x.text), { max: 12 })
  if (f) {
    f = await press('Enter', 600)
    check(
      !!f.block && f.block !== doomed.block,
      `2 after "Remove?", focus is on a neighbouring block (focus: ${f.name})`
    )
  }
}

/* the palette from a Week block: Escape returns focus to that block */
const from = (await toWeekGrid())?.block
await press('Control+k', 400)
const inPalette = await page.locator('.cmdk[role="dialog"]').count()
f = await press('Escape', 400)
check(
  inPalette && f.block === from,
  `4 the palette's Escape returns focus to the Week block it was opened from (focus: ${f.name})`
)

/* the weekly review from the palette: Escape returns focus to the block */
await toWeekGrid()
await press('Control+k', 400)
await page.keyboard.type('weekly review')
await press('Enter', 700)
const review = await page.locator('.wkr[role="dialog"]').count()
f = await focused()
check(
  review && !f.body && f.name !== '<body>',
  `4 the weekly review opens with focus inside it (focus: ${f.name})`
)
f = await press('Escape', 500)
check(
  review && !(await page.locator('.wkr').count()) && f.block === from,
  `4 the weekly review's Escape returns focus to the Week block (focus: ${f.name})`
)

/* ── 2/4. Settings: its heading on open; Escape and back land on "settings" */

await boot(page, base, '9:40')
await tabTo((x) => x.nav === 'settings', { max: 12 })
f = await press('Enter', 900)
check(
  !!f.heading && /settings/i.test(f.heading),
  `2 opening Settings lands on its heading (focus: ${f.name})`
)
f = await press('Escape', 900)
check(f.nav === 'settings', `4 Escape leaves Settings onto the "settings" link (focus: ${f.name})`)

await boot(page, base, '9:40')
await tabTo((x) => x.nav === 'settings', { max: 12 })
await press('Enter', 900)
f = await tabTo((x) => /back to your week/i.test(x.text), { max: 6 })
f = await press('Enter', 900)
check(f.nav === 'settings', `2 "back to your week" lands on the "settings" link (focus: ${f.name})`)

/* ── 3. the memory console by keys ────────────────────────────────── */

await boot(page, base, '9:40')
await page.evaluate(() => {
  window.__mewConfirmRule?.({ match: 'inbox sweep', durationMin: 30 })
  window.__mewConfirmRule?.({ match: 'gym', durationMin: 60 })
})
await page.waitForTimeout(300)
await tabTo((x) => x.nav === 'settings', { max: 12 })
await press('Enter', 900)
const ruleText = (m) =>
  page.evaluate((m) => document.querySelector(`[data-match="${m}"]`)?.textContent ?? null, m)
const gymBefore = await ruleText('gym')
f = await tabTo((x) => x.match === 'inbox sweep' && x.text === 'edit', { max: 120 })
check(!!f, '3 Tab reaches "edit" on the rule "inbox sweep"')
if (f) {
  f = await press('Enter', 400)
  check(
    f.match === 'inbox sweep' && /^(INPUT|SELECT)$/.test(f.tag),
    `3 "edit" puts focus in that rule's editor (focus: ${f.name})`
  )
  check(
    /edit rule/i.test(f.name),
    `3 the editor's field is named "edit rule: …" (focus: ${f.name})`
  )
}
if (f?.match === 'inbox sweep' && f.tag === 'INPUT') {
  await page.keyboard.press('Control+a')
  await page.keyboard.type('45')
  f = await press('Enter', 500)
  check(
    /45/.test((await ruleText('inbox sweep')) ?? '') && (await ruleText('gym')) === gymBefore,
    '3 Enter saves the edit on "inbox sweep" and leaves "gym" as it was'
  )
  check(
    f.match === 'inbox sweep' && f.text === 'edit',
    `3 after the save, focus is on that rule's "edit" (focus: ${f.name})`
  )
  if (f.match === 'inbox sweep' && f.text === 'edit') {
    await press('Enter', 400)
    await page.keyboard.type('9')
    f = await press('Escape', 500)
    check(
      f.match === 'inbox sweep' &&
        f.text === 'edit' &&
        /45/.test((await ruleText('inbox sweep')) ?? '') &&
        (await page.locator('.set-grid').count()) > 0,
      `3 Escape cancels the edit, stays in Settings, focus on its "edit" (focus: ${f.name})`
    )
  }
}
f = await tabTo((x) => x.match === 'inbox sweep' && x.text === 'forget', { max: 120 })
if (check(!!f, '3 Tab reaches "forget" on the rule "inbox sweep"')) {
  f = await press('Enter', 600)
  check(
    !(await ruleText('inbox sweep')) && !f.body,
    `3 "forget" lets the rule go and focus stays on a named place (focus: ${f.name})`
  )
  await tabTo((x) => /back to your week/i.test(x.text), { back: true, max: 120 })
  await press('Enter', 900)
  await page.locator('.prompt-row textarea').focus() // the start point, as in 2
  const undo = await tabTo((x) => /undo that/i.test(x.text), { back: true, max: 12 })
  check(!!undo, '3 the forget left a receipt in chat with "undo that"')
  if (undo) {
    await press('Enter', 1500)
    await tabTo((x) => x.nav === 'settings', { back: true, max: 80 })
    await press('Enter', 900)
    check(!!(await ruleText('inbox sweep')), '3 "undo that" brought the rule "inbox sweep" back')
  }
}
await shot(page, `${outDir}/3-console.png`)

/* ── 4. the dial card ─────────────────────────────────────────────── */

await boot(page, base, '9:40')
const arc = await tabTo((x) => !!x.arc, { max: 30 })
if (check(!!arc, '4 Tab reaches an arc of the dial')) {
  await press('Space', 400)
  const card = await page.locator('.nx-card.center').count()
  await tabTo((x) => x.inCard, { max: 6 })
  f = await press('Escape', 400)
  check(
    card && !(await page.locator('.nx-card.center').count()) && f.arc === arc.arc,
    `4 Escape in the dial card closes it onto its arc (focus: ${f.name})`
  )
}

await finish(browser, pageErrors, '✓ keys: every check held')
void ctx
void until
