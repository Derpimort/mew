/* The working line of a research turn: while a turn searches, the line beside
   the dots says what MEW is doing (the search, its query in the model's words,
   what came back, the weighing, the writing), a failed or empty search says
   so, and a plain turn keeps "thinking it through…".

   Keyless, against the built preview. The line's words and when each comes are
   the adapters' rows (research-line*.test.ts, claude-stream.test.ts) and the
   store's (research-line-store.test.ts: a research line brings the row back
   under a reply line that already streamed). Here each line is put on the row
   the store shows (__mewSetTurn), under an ask and a preamble reply, as a
   research turn leaves them, and the proof checks:
   - the row shows each line in full, under the preamble, its dots on the
     line's first row, and it is hidden from a screen reader (the turn's start
     and end are spoken once, elsewhere);
   - no line is a chat message;
   - the longest line (a results line with a 60-character query and a page
     count) wraps inside the chat column, two lines at most, with nothing
     spilling sideways and the row clear of the composer, at 1280 wide and in
     a 320-wide window, where the chat column is at its floor (there a line
     past two lines ends in an ellipsis);
   - every line reads at 4.5:1 or more on the log, in carbon and white.
   Shots of each state in both themes. Writes to shots/latest (shotsDir), so a
   run leaves the tracked canon as it is.
   Usage: node scripts/shoot-research-line.mjs [baseUrl]  (default http://localhost:5199) */

import path from 'node:path'
import { configure } from './lib/configure.mjs'
import {
  assertBuild,
  baseUrl,
  boot,
  checks,
  launch,
  shot,
  shotsDir,
  until,
} from './lib/harness.mjs'

const base = baseUrl()
await assertBuild(base)
const out = shotsDir()
const { browser, page, pageErrors } = await launch()
const { check, finish } = checks()

const ASK = 'how long should a focus block be?'
const PREAMBLE = 'Let me look that up.'
/* each state, with its file name: the words as researchLine.ts writes them */
const STATES = [
  ['searching', 'searching the web…'],
  ['query', 'searching: focus block length studies…'],
  ['reading', 'reading what came back · 5 pages…'],
  ['weighing', 'weighing what came back…'],
  ['writing', 'writing the answer…'],
  ['failed', "this turn's searches are all used; writing from what came back…"],
  ['empty', 'the search came back empty; writing from what MEW knows…'],
  ['plain', 'thinking it through…'],
]
const LONGEST =
  'reading what came back for how long should a deep focus block last for a software en… · 12 pages…'

const setTurn = (thinking, label) =>
  page.evaluate(({ t, l }) => window.__mewSetTurn?.(t, l), { t: thinking, l: label })

/* the row as the page draws it: its words, where it sits, and how it reads */
const row = () =>
  page.evaluate(() => {
    const el = document.querySelector('.mew-thinking')
    if (!el) return null
    const label = el.querySelector('.working')
    const dots = el.querySelector('.typing')
    const col = el.closest('.right-col')?.getBoundingClientRect()
    const scroll = el.closest('.session-scroll')
    const rgb = (c) => (c.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number)
    const lum = (c) => {
      const [r, g, b] = rgb(c).map((v) => {
        v /= 255
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    /* the nearest painted surface behind the row */
    let surface = 'rgb(0, 0, 0)'
    for (let n = el; n; n = n.parentElement) {
      const c = getComputedStyle(n).backgroundColor
      if (c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') {
        surface = c
        break
      }
    }
    const fg = lum(getComputedStyle(label ?? el).color)
    const bg = lum(surface)
    const r = el.getBoundingClientRect()
    const l = label?.getBoundingClientRect()
    const d = dots?.getBoundingClientRect()
    const lineHeight = parseFloat(getComputedStyle(label ?? el).lineHeight)
    return {
      text: label?.textContent ?? '',
      hidden: el.getAttribute('aria-hidden') === 'true',
      lines: l ? Math.round(l.height / lineHeight) : 0,
      clipped: label ? label.scrollHeight > label.clientHeight + 1 : false,
      inColumn: !!col && !!l && l.left >= col.left - 0.5 && l.right <= col.right + 0.5,
      noSideways: !!scroll && scroll.scrollWidth <= scroll.clientWidth + 1,
      dotsOnFirstLine: !!d && !!l && Math.abs(d.top + d.height / 2 - (l.top + lineHeight / 2)) <= 2,
      contrast: Math.round(((Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05)) * 100) / 100,
      top: r.top,
      /* with the row scrolled into view, it ends above the composer */
      clearOfComposer: (() => {
        const card = document.querySelector('.prompt-card')?.getBoundingClientRect()
        return !!card && r.bottom <= card.top + 0.5
      })(),
    }
  })

/* whether a line shows anywhere in the chat outside the row */
const inChat = (label) =>
  page.evaluate(
    (l) =>
      [...document.querySelectorAll('.session-scroll *')].some(
        (n) => !n.closest('.mew-thinking') && n.children.length === 0 && n.textContent?.includes(l)
      ),
    label
  )

const preambleBottom = () =>
  page.evaluate((body) => {
    const rows = [...document.querySelectorAll('.session-scroll *')].filter(
      (n) => n.children.length === 0 && n.textContent?.trim() === body
    )
    return rows.at(-1)?.getBoundingClientRect().bottom ?? null
  }, PREAMBLE)

/* a shot with the row in view and nothing hovered or focused */
const still = async (file) => {
  await page.evaluate(() => document.activeElement?.blur?.())
  await page.mouse.move(1, 1)
  await page.evaluate(() =>
    document.querySelector('.mew-thinking')?.scrollIntoView({ block: 'end' })
  )
  await shot(page, path.join(out, file))
}

const show = async (label) => {
  await setTurn(true, label)
  return until(async () => {
    await page.evaluate(() =>
      document.querySelector('.mew-thinking')?.scrollIntoView({ block: 'end' })
    )
    const got = await row()
    return got?.text === label ? got : null
  }, 2000)
}

/* `clamped`: a line too long for two lines of the column ends in an ellipsis
   (only past the desktop minimum: the column is 452 px at every desktop width) */
const checkState = async (where, label, clamped = false) => {
  const got = await show(label)
  check(!!got, `${where}: the row shows "${label}"`)
  if (!got) return
  const below = await preambleBottom()
  check(below !== null && got.top >= below - 0.5, `${where}: the row sits under the preamble reply`)
  check(got.hidden, `${where}: the row is hidden from a screen reader`)
  if (clamped)
    check(
      got.lines === 2 && got.clipped,
      `${where}: the line takes two lines and ends in an ellipsis (${got.lines} line(s))`
    )
  else
    check(got.lines <= 2 && !got.clipped, `${where}: the line reads whole (${got.lines} line(s))`)
  check(got.inColumn && got.noSideways, `${where}: the line stays inside the chat column`)
  check(got.clearOfComposer, `${where}: the row ends above the composer`)
  check(got.dotsOnFirstLine, `${where}: the dots sit on the line's first row`)
  check(got.contrast >= 4.5, `${where}: the line reads at ${got.contrast}:1 (4.5 or more)`)
  check(!(await inChat(label)), `${where}: the line is not a chat message`)
}

/* an ask and a preamble reply, as a research turn leaves them */
await boot(page, base)
await page.evaluate(
  ({ ask, pre }) => {
    window.__mewSay?.(ask, 'user')
    window.__mewSay?.(pre, 'mew')
  },
  { ask: ASK, pre: PREAMBLE }
)
await until(async () => (await preambleBottom()) !== null, 3000)

for (const theme of ['carbon', 'white']) {
  await configure(page, { themeMode: theme })
  await page.waitForTimeout(300)
  let n = 0
  for (const [name, label] of STATES) {
    await checkState(`${theme}, ${name}`, label)
    await still(`research-line-${++n}-${name}-${theme}.png`)
  }
  /* the longest line wraps inside the column, two lines at most */
  const long = await show(LONGEST)
  check(!!long && long.lines === 2, `${theme}: the longest line wraps to two lines at 1280 wide`)
  await checkState(`${theme}, longest at 1280`, LONGEST)
}

/* a 320-wide window: the chat column at its floor */
await page.setViewportSize({ width: 320, height: 720 })
const toggle = page.locator('.main-chat-toggle')
await toggle.waitFor({ timeout: 5000 }).catch(() => {})
if (!(await page.locator('.main-page.chat-open').count())) await toggle.click()
await page.locator('.right-col').waitFor()
await checkState('320 wide, longest', LONGEST, true)
await still('research-line-9-longest-320-white.png')
await configure(page, { themeMode: 'carbon' })
await page.waitForTimeout(300)
await checkState('320 wide, carbon, query', STATES[1][1])
await still('research-line-10-query-320-carbon.png')

/* the turn ends: the row goes, and no line stays behind in the chat */
await setTurn(false, null)
check(
  !!(await until(async () => (await row()) === null, 2000)),
  'the turn ends: the row goes with it'
)
const chatText = (await page.textContent('.session-scroll')) ?? ''
check(!STATES.some(([, label]) => chatText.includes(label)), 'no line stays behind in the chat')

await finish(browser, pageErrors, 'research line: each state, both themes, widths asserted')
