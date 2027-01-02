/* Task 312: "copy link" beside every door MEW opens to the system browser.

   The desktop app, against the built preview: the Tauri stub records every
   address handed to the system browser (window.__tauri.openedUrls), and the
   clipboard is the browser's own, read back after each tap. For each door the
   proof taps the door, then its chip, and checks the clipboard holds exactly
   the address the door opened:
   1. a reply with three links, the owner's look: at rest no chip shows and
      none takes room; a hover on a link shows its chip alone, and it stays
      while the pointer moves onto it; keyboard focus on a link shows its chip,
      Tab reaches the chip right after its link, Enter copies and it says so;
      a refused clipboard leaves the address in a field that takes focus and
      selects it; in a 320-wide window each chip stays inside its reply;
   2. the sources list: each web row's chip, always shown, and none on a row
      that opens nothing;
   3. the cards: the ChatGPT plan's Manage usage, the Claude Code setup line,
      the key setup flow's keys page;
   4. the onboarding cards: the keys link and the Google Cloud console;
   5. a link that did not open (the opener refuses): in the chat the note
      carries the one copy chip, named for the address's site, and it copies
      that address; in the key setup and the tour the note points at the
      door's own chip, which is on screen, and carries none.
   Each chip is a button named "copy link: <what it opens>", reads at 4.5:1
   or more, and no copy reaches the chat, a log line, the stored state or a
   backup. Carbon and white.
   Writes to shots/latest (shotsDir), so a run leaves the tracked canon as it is.
   Usage: node scripts/shoot-copy-link.mjs [baseUrl]  (default http://localhost:5199) */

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
import { installTauriStub } from './lib/tauri-stub.mjs'

const base = baseUrl()
await assertBuild(base)
const out = shotsDir()
const { browser, ctx, page, pageErrors } = await launch()
const { check, finish } = checks()
await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(base).origin })

/* every console line, to show no copied address reaches a log */
const consoleLines = []
page.on('console', (m) => consoleLines.push(m.text()))
/* a link the hook let through would open a second window */
let popups = 0
ctx.on('page', () => popups++)
/* nothing leaves the box */
await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (route) => route.abort())

await page.addInitScript(installTauriStub)
/* the plan cards' shell answers: a ChatGPT plan in use, and Claude Code not
   installed, so each card shows its door */
await page.addInitScript(() => {
  const invoke = window.__TAURI__.core.invoke
  window.__TAURI__.core.invoke = async (cmd, args) => {
    if (cmd === 'chatgpt_status')
      return { email: null, planUsage: true, storage: 'OS secret store' }
    if (cmd === 'claude_probe')
      return {
        installed: false,
        path: null,
        version: null,
        supported: false,
        loggedIn: false,
        authMethod: null,
      }
    return invoke(cmd, args)
  }
})
await boot(page, base)
/* the demo morning posts its nudge a few seconds after boot; it lands first,
   so no message scrolls the log under the pointer mid-check */
await until(async () => (await page.locator('.tui-nudge').count()) > 0, 15000)
await page.waitForTimeout(500)

/* a theme change, once the chips' colour transitions (0.18 s) have run */
const theme = async (themeMode) => {
  await configure(page, { themeMode })
  await page.waitForTimeout(400)
}
const clip = () => page.evaluate(() => navigator.clipboard.readText())
const opened = () => page.evaluate(() => window.__tauri.openedUrls.slice())

/** Tap a door: the address the system browser is handed. */
async function opens(door) {
  const before = (await opened()).length
  await door.click()
  return await until(async () => {
    const all = await opened()
    return all.length > before ? all[all.length - 1] : null
  }, 3000)
}

/** Tap a chip (or press Enter on it): what the clipboard then holds. */
async function copies(chip, how = 'click') {
  await page.evaluate(() => navigator.clipboard.writeText(''))
  if (how === 'enter') await page.keyboard.press('Enter')
  else await chip.click()
  return await until(async () => (await clip()) || null, 3000)
}

/* every address a chip copied, for the checks that nothing kept one */
const copied = new Set()
/** A door and its chip: the chip copies what the door opens. */
async function doorCopies(where, door, chip) {
  const url = await opens(door)
  const got = await copies(chip)
  if (got) copied.add(got)
  check(
    !!url && got === url,
    `${where}: the chip copies what the door opens (${url ?? 'nothing opened'})`
  )
  return url
}

/** The lowest contrast of the shown chips' words on their own ground. The
    compact chip's ground is its tint over the raised surface; the card
    chip's is its tint over the nearest solid ground behind it. */
const chipContrast = (scope) =>
  scope.evaluate((root) => {
    const probe = (prop, value) => {
      const s = document.createElement('span')
      s.style[prop] = value
      root.appendChild(s)
      const c = getComputedStyle(s)[prop]
      s.remove()
      return c
    }
    /* rgb()/rgba(), or color(srgb r g b / a) with channels from 0 to 1 (what
       a color-mix() computes to) */
    const rgba = (c) => {
      const [r, g, b, a = 1] = (c.match(/[\d.]+/g) ?? []).map(Number)
      const k = c.startsWith('color(srgb') ? 255 : 1
      return { r: r * k, g: g * k, b: b * k, a }
    }
    const over = (top, under) => ({
      r: top.r * top.a + under.r * (1 - top.a),
      g: top.g * top.a + under.g * (1 - top.a),
      b: top.b * top.a + under.b * (1 - top.a),
      a: 1,
    })
    /* the grounds behind an element: its nearest painted ancestor's colour
       over what is behind that, or each stop of its gradient (a card is a
       gradient from top to bottom; the worst stop counts) */
    const groundsBehind = (el) => {
      const layers = []
      const under = (c) => layers.reduceRight((acc, l) => over(l, acc), c)
      for (let e = el.parentElement; e; e = e.parentElement) {
        const css = getComputedStyle(e)
        const stops = css.backgroundImage.startsWith('linear-gradient')
          ? (css.backgroundImage.match(/rgba?\([^)]*\)/g) ?? []).map(rgba)
          : []
        if (stops.length && stops.every((c) => c.a >= 1)) return stops.map(under)
        const c = rgba(css.backgroundColor)
        if (c.a >= 1) return [under(c)]
        if (c.a > 0) layers.push(c)
      }
      return [under({ r: 255, g: 255, b: 255, a: 1 })]
    }
    const lum = ({ r, g, b }) => {
      const [R, G, B] = [r, g, b].map((v) => {
        v /= 255
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * R + 0.7152 * G + 0.0722 * B
    }
    const tint = rgba(probe('backgroundColor', 'var(--ice-soft)'))
    const raised = rgba(probe('backgroundColor', 'var(--panel2)'))
    const ratios = [...root.querySelectorAll('button[aria-label^="copy link: "]')]
      .filter((b) => getComputedStyle(b.closest('.link-copy-pop') ?? b).opacity === '1')
      .flatMap((b) => {
        const grounds = b.classList.contains('link-copy')
          ? [over(tint, raised)]
          : groundsBehind(b).map((g) => over(rgba(getComputedStyle(b).backgroundColor), g))
        const fg = lum(rgba(getComputedStyle(b).color))
        return grounds.map((ground) => {
          const bg = lum(ground)
          return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05)
        })
      })
    /* floored, so a line printed at 4.5 is at 4.5 or more */
    return ratios.length ? Math.floor(Math.min(...ratios) * 100) / 100 : 0
  })

/* ── 1 · a reply with three links, the owner's look ─────────────────────── */
const LINKS = [
  ['Leroy, 2009', 'https://doi.org/10.1016/j.obhdp.2009.04.002'],
  ['a study of ultradian rhythms', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC6534416/'],
  ['a review of breaks', 'https://research.example.com/focus?topic=breaks&year=2024'],
]
const REPLY = `Three reads on focus blocks: [${LINKS[0][0]}](${LINKS[0][1]}) on what switching mid-task leaves behind, [${LINKS[1][0]}](${LINKS[1][1]}) on the 90-minute rhythm, and [${LINKS[2][0]}](${LINKS[2][1]}) on how long a pause should be.`

const before = await page.locator('[data-msg]').count()
await page.evaluate((b) => window.__mewSay?.(b, 'mew'), REPLY)
await until(async () => (await page.locator('[data-msg]').count()) > before)
const replyId = await page.locator('[data-msg]').last().getAttribute('data-msg')
const reply = page.locator(`[data-msg="${replyId}"]`)
const link = (i) => reply.locator('.md-link-at > a').nth(i)
const chipOf = (i) => reply.locator('.md-link-at .link-copy').nth(i)

/** Each link's chip: shown or not, whether the pointer passes it, its name,
    whether it sits inside the reply and where the link ends. */
const chipsNow = () =>
  reply.evaluate((el) => {
    const art = el.getBoundingClientRect()
    return [...el.querySelectorAll('.md-link-at')].map((w) => {
      const a = w.querySelector('a')
      const pop = w.querySelector('.link-copy-pop')
      const btn = pop.querySelector('button')
      const css = getComputedStyle(pop)
      const p = pop.getBoundingClientRect()
      const ends = [...a.getClientRects()].at(-1)
      return {
        shown: css.opacity === '1',
        passes: css.pointerEvents === 'none',
        name: btn.getAttribute('aria-label'),
        inside: p.left >= art.left - 0.5 && p.right <= art.right + 0.5,
        atEnd:
          p.left >= ends.right - 3 &&
          p.left <= ends.right + 1 &&
          p.top < ends.bottom &&
          p.bottom > ends.top,
        focused: btn === document.activeElement,
        /* where the chip starts against the link's end, and the reply's edges */
        /* the chip itself: where it starts against the link's end, and the
           room it leaves to the reply's edge */
        chip: (() => {
          const c = btn.getBoundingClientRect()
          return {
            fromEnd: Math.round(c.left - ends.right),
            toEdge: Math.round(art.right - c.right),
          }
        })(),
      }
    })
  })
const shownNow = async () => (await chipsNow()).map((c) => c.shown)
const settle = () => page.waitForTimeout(220)
const rest = async () => {
  await page.evaluate(() => document.activeElement?.blur?.())
  await page.mouse.move(1, 1)
  await settle()
}

/* where every link sits, with the chips in and with them taken out */
const linkRects = () =>
  reply.evaluate((el) =>
    [...el.querySelectorAll('.md-link-at > a')].map((a) =>
      [...a.getClientRects()].map((r) => [r.left, r.top, r.width, r.height].map(Math.round))
    )
  )

for (const mode of ['carbon', 'white']) {
  await theme(mode)
  await rest()
  await reply.scrollIntoViewIfNeeded()

  /* at rest: no chip shows, the pointer passes through, and none takes room */
  const still = await chipsNow()
  check(
    still.length === 3 && still.every((c) => !c.shown && c.passes),
    `${mode}: at rest none of the three chips shows, and the pointer passes through`
  )
  const withChips = await linkRects()
  const hideChips = (hide) =>
    reply.evaluate((el, h) => {
      for (const pop of el.querySelectorAll('.link-copy-pop')) pop.style.display = h ? 'none' : ''
    }, hide)
  await hideChips(true)
  const without = await linkRects()
  await hideChips(false)
  check(
    JSON.stringify(withChips) === JSON.stringify(without),
    `${mode}: the chips take no room: every link sits where it would with none`
  )
  await shot(page, path.join(out, `copy-link-1-reply-rest-${mode}.png`))

  /* hover: the hovered link's chip alone, at the link's end, inside the reply */
  await link(1).hover()
  await settle()
  const hovered = await chipsNow()
  check(
    hovered.map((c) => c.shown).join() === 'false,true,false',
    `${mode}: a hover on the second link shows its chip alone`
  )
  check(
    hovered[1].atEnd && hovered[1].inside,
    `${mode}: the chip sits where the link ends, inside the reply`
  )
  await shot(page, path.join(out, `copy-link-2-reply-hover-${mode}.png`))
  /* the pointer moves from the link's end onto the chip: it stays. Each step
     reads where the two are now (a message landing meanwhile can move the
     log), and waits out the chip's fade before it looks */
  const trail = []
  for (let step = 0; step <= 6; step++) {
    const at = await reply.evaluate((el, k) => {
      const w = el.querySelectorAll('.md-link-at')[1]
      const end = [...w.querySelector('a').getClientRects()].at(-1)
      const b = w.querySelector('.link-copy').getBoundingClientRect()
      const from = end.right - 2
      return { x: from + ((b.left + b.width / 2 - from) * k) / 6, y: end.top + end.height / 2 }
    }, step)
    await page.mouse.move(at.x, at.y)
    await page.waitForTimeout(160)
    const under = await page.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y)?.className ?? '',
      at
    )
    trail.push({
      step,
      x: Math.round(at.x),
      y: Math.round(at.y),
      shown: (await shownNow())[1],
      under,
    })
  }
  const stayed = trail.every((p) => p.shown)
  check(
    stayed,
    `${mode}: the chip stays while the pointer moves from the link onto it${stayed ? '' : ` ${JSON.stringify(trail)}`}`
  )
  await rest()

  /* keyboard focus: the link's chip shows; Tab reaches it right after its link */
  await link(0).focus()
  await settle()
  check(
    (await shownNow()).join() === 'true,false,false',
    `${mode}: keyboard focus on the first link shows its chip alone`
  )
  await page.keyboard.press('Tab')
  await settle()
  const onChip = await chipsNow()
  check(
    onChip[0].focused && onChip[0].shown,
    `${mode}: Tab from the link lands on its chip, which stays shown`
  )
  check(
    onChip.map((c) => c.name).join(' | ') ===
      LINKS.map(([label]) => `copy link: ${label}`).join(' | '),
    `${mode}: each chip is named "copy link: <the link's words>"`
  )
  await shot(page, path.join(out, `copy-link-3-reply-focus-${mode}.png`))
  await page.keyboard.press('Tab')
  await settle()
  check(
    (await shownNow()).join() === 'false,true,false',
    `${mode}: Tab on to the next link hides the first chip and shows the next`
  )
  check(
    (await chipContrast(reply)) >= 4.5,
    `${mode}: a shown chip's words read at ${await chipContrast(reply)}:1 (4.5 or more)`
  )
  await rest()
}

/* each link's chip copies exactly what the link opens */
const chatBefore = await page.locator('[data-msg]').count()
for (const i of [0, 1, 2]) {
  await link(i).hover()
  await settle()
  await doorCopies(`the reply's link ${i + 1}`, link(i), chipOf(i))
  await rest()
}
/* Enter on a focused chip copies too, and it says so */
const firstOpened = (await opened()).find((u) => u.startsWith('https://doi.org/'))
await link(0).focus()
await page.keyboard.press('Tab')
const byKey = await copies(chipOf(0), 'enter')
check(byKey === firstOpened, `Enter on a focused chip copies its link (${byKey})`)
const said = await reply.locator('.md-link-at').nth(0).locator('[role="status"]').textContent()
check(said === 'Copied.', `a screen reader hears "Copied." (${said})`)
check((await chipOf(0).textContent()) === 'copied', 'the chip reads "copied" after it copies')

/* a refused clipboard: the address in a read-only field that takes focus and
   selects it, on its own line under the reply, in flow. The chip stays at its
   link's end, the link still opens with a click, and the field goes when a
   copy works, on Escape, when focus leaves the reply by keyboard, or once a
   click that ended outside the reply is done; a press inside the reply (its
   link, a chip) keeps it. The pointer moves by hand here: a box over the link
   would make a locator's click fail before the open is counted. */
await rest()
const refuseClipboard = () =>
  page.evaluate(() => {
    window.__clipboard ??= navigator.clipboard
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async () => {
          throw new DOMException('refused', 'NotAllowedError')
        },
      },
    })
  })
const restoreClipboard = () =>
  page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: window.__clipboard })
  )
const field = reply.locator('input.link-copy-field')
/** the middle of an element's first box */
const middleOf = (loc) =>
  loc.evaluate((el) => {
    const r = el.getClientRects()[0]
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  })
/** the third link's chip, tapped with the clipboard refused: is the field up? */
async function refusedTap(r = reply) {
  await refuseClipboard()
  const at = await middleOf(r.locator('.md-link-at > a').nth(2))
  await page.mouse.move(at.x, at.y, { steps: 4 })
  await settle()
  const chip = await middleOf(r.locator('.md-link-at .link-copy').nth(2))
  await page.mouse.move(chip.x, chip.y, { steps: 4 })
  await page.mouse.click(chip.x, chip.y)
  return !!(await until(async () => (await r.locator('input.link-copy-field').count()) === 1, 3000))
}
const thirdOpened = (await opened()).find((u) => u.startsWith('https://research.example.com/'))
check(await refusedTap(), 'a refused clipboard leaves the address in a read-only field')
const byHand = await field.evaluate((f) => ({
  value: f.value,
  readOnly: f.readOnly,
  focused: f === document.activeElement,
  selected: f.selectionStart === 0 && f.selectionEnd === f.value.length,
  name: f.getAttribute('aria-label'),
}))
check(byHand.value === thirdOpened, `the field holds the address the link opens (${byHand.value})`)
check(
  byHand.readOnly && byHand.focused && byHand.selected,
  'the field is read-only, takes focus and selects the address, so Ctrl+C copies it'
)
check(byHand.name === 'link: a review of breaks', `the field is named (${byHand.name})`)
check(
  (await reply.locator('.md-link-at').nth(2).locator('[role="status"]').textContent()) ===
    'Select the address and copy it.',
  'a screen reader hears "Select the address and copy it."'
)
/* its own line under the reply: it meets no line box of the reply's text */
const lay = await reply.evaluate((el) => {
  const f = el.querySelector('input.link-copy-field')?.getBoundingClientRect()
  const boxes = []
  const walk = document.createTreeWalker(el.querySelector('.md'), NodeFilter.SHOW_TEXT)
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (!n.textContent.trim() || n.parentElement.closest('.link-copy-pop, .md-byhand')) continue
    const range = document.createRange()
    range.selectNodeContents(n)
    for (const r of range.getClientRects()) boxes.push(r)
  }
  const meets = boxes.filter(
    (b) => f && b.left < f.right && b.right > f.left && b.top < f.bottom && b.bottom > f.top
  ).length
  return {
    boxes: boxes.length,
    meets,
    under: !!f && f.top >= Math.max(...boxes.map((b) => b.bottom)) - 0.5,
  }
})
check(
  lay.boxes > 0 && lay.meets === 0,
  `the field meets no text of the reply (${lay.meets} of ${lay.boxes} line boxes)`
)
check(lay.under, 'the field takes its own line under the reply')
const held = (await chipsNow())[2]
/* its usual spot: just after its link's end, or moved back only as far as
   the reply's edge needs */
const spot = held.chip
check(
  spot.toEdge >= -1 && ((spot.fromEnd >= 0 && spot.fromEnd <= 8) || spot.toEdge <= 1),
  `the chip stays in its usual spot: after its link's end, or against the reply's edge (${spot.fromEnd} px from the link's end, ${spot.toEdge} px to the edge)`
)
await shot(page, path.join(out, 'copy-link-4-reply-refused-carbon.png'))

/* with the field up, a click on the middle of the link opens it, once */
const shownAtClick = (await field.count()) === 1
const opensBefore = (await opened()).length
const mid = await middleOf(link(2))
await page.mouse.move(mid.x, mid.y, { steps: 4 })
await settle()
const found = await page.evaluate(({ x, y }) => {
  const at = document.elementFromPoint(x, y)
  return at?.closest('a') ? 'the link' : (at?.className ?? 'nothing')
}, mid)
await page.mouse.click(mid.x, mid.y)
await page.waitForTimeout(300)
const afterClick = await opened()
check(
  shownAtClick && afterClick.length === opensBefore + 1 && afterClick.at(-1) === thirdOpened,
  `with the field up, a click on the middle of the link opens it once (${afterClick.length - opensBefore} opens; the pointer found ${found})`
)

/* its ways out: Escape; focus leaving the reply by keyboard; a copy that
   works; a click that ended outside the reply */
await rest()
check(await refusedTap(), 'refused again, the field is up')
await page.keyboard.press('Escape')
await settle()
check((await field.count()) === 0, 'Escape takes the field away')
check(
  await chipOf(2).evaluate((b) => b === document.activeElement),
  'and focus goes back to the chip that asked'
)

await rest()
check(await refusedTap(), 'refused again, the field is up')
await page.mouse.move(1, 1)
await settle()
check((await field.count()) === 1, 'the field stays while it holds focus, with the pointer away')
await page.keyboard.press('Tab')
await settle()
check((await field.count()) === 0, 'once focus leaves the reply by keyboard (Tab), the field goes')
const again = await middleOf(link(2))
await page.mouse.move(again.x, again.y, { steps: 4 })
await settle()
check((await field.count()) === 0, 'and a later hover on the link does not bring it back')

await rest()
check(await refusedTap(), 'refused again, the field is up')
await restoreClipboard()
await page.mouse.move(1, 1)
await page.keyboard.press('Shift+Tab')
await settle()
check(
  (await field.count()) === 1 && (await chipOf(2).evaluate((b) => b === document.activeElement)),
  'Shift+Tab to its own chip keeps the field, the pointer away: focus is still in the reply'
)
const worked = await copies(chipOf(2), 'enter')
check(
  worked === thirdOpened && !!(await until(async () => (await field.count()) === 0, 3000)),
  `a copy that works takes the field away (${worked})`
)
await rest()

/* a fresh reply at the log's end, where every reply lands: the field's line
   grows the log, which keeps its end, so the reply moves up under a still
   pointer. The chip stays shown all the same, and a press inside the reply
   (its link, its chip) keeps the field and the layout until the click is
   done, so the click lands where it was aimed. */
const endBefore = await page.locator('[data-msg]').count()
await page.evaluate((b) => window.__mewSay?.(b, 'mew'), REPLY)
await until(async () => (await page.locator('[data-msg]').count()) > endBefore)
const endId = await page.locator('[data-msg]').last().getAttribute('data-msg')
const fresh = page.locator(`[data-msg="${endId}"]`)
const endLink = fresh.locator('.md-link-at > a').nth(2)
const endChip = fresh.locator('.md-link-at .link-copy').nth(2)
const endField = fresh.locator('input.link-copy-field')
const endSaid = () => fresh.locator('.md-link-at').nth(2).locator('[role="status"]').textContent()
const endShown = () =>
  fresh
    .locator('.md-link-at .link-copy-pop')
    .nth(2)
    .evaluate((p) => getComputedStyle(p).opacity === '1')
const log = page.locator('.session-scroll')
/** the log's place, and whether the fresh reply is its last row, in view */
const logNow = () =>
  log.evaluate((el, id) => {
    const view = el.getBoundingClientRect()
    const rows = el.querySelectorAll('[data-msg]')
    const r = el.querySelectorAll(`[data-msg="${id}"] .md-link-at > a`)[2].getBoundingClientRect()
    return {
      top: Math.round(el.scrollTop),
      scrolls: el.scrollHeight > el.clientHeight + 40,
      atEnd: el.scrollHeight - el.clientHeight - el.scrollTop <= 1,
      last: rows[rows.length - 1]?.getAttribute('data-msg') === id,
      linkIn: r.top >= view.top && r.bottom <= view.bottom,
    }
  }, endId)
const toEnd = async () => {
  await log.evaluate((el) => (el.scrollTop = el.scrollHeight))
  await settle()
}
await rest()
await toEnd()
const end = await logNow()
check(
  end.scrolls && end.atEnd && end.last && end.linkIn,
  `the log scrolls and sits at its end, the fresh reply its last row, in view (${JSON.stringify(end)})`
)
check(await refusedTap(fresh), "at the log's end, a refused tap brings the field up")
await settle()
const grown = await logNow()
check(
  grown.atEnd && grown.top > end.top && (await endShown()),
  `the chip stays shown after the refused tap, though the log moved the reply up under the pointer (${grown.top - end.top} px)`
)
const endOpens = (await opened()).length
const endMid = await middleOf(endLink)
await page.mouse.move(endMid.x, endMid.y, { steps: 4 })
await settle()
await page.mouse.click(endMid.x, endMid.y)
await page.waitForTimeout(300)
const endOpened = await opened()
check(
  endOpened.length === endOpens + 1 && endOpened.at(-1) === thirdOpened,
  `at the log's end, with the field up, a click on the middle of the link opens it once (${endOpened.length - endOpens} opens)`
)
const keptByClick = (await endField.count()) === 1
check(keptByClick, 'a click inside the reply keeps the field')
await page.keyboard.press('Escape')
await settle()
check(
  keptByClick &&
    (await endField.count()) === 0 &&
    (await endLink.evaluate((a) => a === document.activeElement)),
  'Escape from the link takes that field away, and focus stays on the link'
)
await rest()
await toEnd()
check(await refusedTap(fresh), "at the log's end, refused again, the field is up")
await settle()
await restoreClipboard()
await page.evaluate(() => navigator.clipboard.writeText(''))
const retap = await middleOf(endChip)
await page.mouse.move(retap.x, retap.y, { steps: 4 })
await settle()
await page.mouse.click(retap.x, retap.y)
const retapped = await until(async () => (await clip()) || null, 3000)
check(
  retapped === thirdOpened &&
    (await endChip.textContent()) === 'copied' &&
    (await endSaid()) === 'Copied.',
  `a second tap on the chip, the clipboard working, copies and says so (${retapped ?? 'nothing copied'})`
)
check(
  !!(await until(async () => (await endField.count()) === 0, 3000)),
  'and the field goes with that copy'
)
await rest()
await toEnd()
check(await refusedTap(fresh), "at the log's end, refused once more, the field is up")
await restoreClipboard()
const composer = page.locator('.prompt-card textarea')
await composer.click()
check(
  !!(await until(async () => (await endField.count()) === 0, 3000)) &&
    (await composer.evaluate((c) => c === document.activeElement)),
  'a click outside the reply takes the field away once it is done: the composer has the click'
)
await rest()

/* a fresh reply with sources, its field up for the third link: a copy of
   another link that works keeps that field (it is the third chip's to end),
   and in the reply's open sources list, Escape is the list's: it closes the
   list and keeps the field */
const twoBefore = await page.locator('[data-msg]').count()
await page.evaluate(
  (b) =>
    window.__mewSay?.(b, 'mew', [
      {
        url: 'https://www.example.org/studies/walks-and-mood',
        title: 'Short walks and mood across a working day',
      },
    ]),
  REPLY
)
await until(async () => (await page.locator('[data-msg]').count()) > twoBefore)
const twoId = await page.locator('[data-msg]').last().getAttribute('data-msg')
const two = page.locator(`[data-msg="${twoId}"]`)
const twoField = two.locator('input.link-copy-field')
const twoHolds = () =>
  two.evaluate((el) => el.querySelector('input.link-copy-field')?.value ?? null)
await rest()
await toEnd()
check(await refusedTap(two), 'on a reply with sources, a refused tap brings the field up')
await restoreClipboard()
await page.evaluate(() => navigator.clipboard.writeText(''))
const firstAt = await middleOf(two.locator('.md-link-at > a').nth(0))
await page.mouse.move(firstAt.x, firstAt.y, { steps: 4 })
await settle()
const firstChip = await middleOf(two.locator('.md-link-at .link-copy').nth(0))
await page.mouse.move(firstChip.x, firstChip.y, { steps: 4 })
await page.mouse.click(firstChip.x, firstChip.y)
const other = await until(async () => (await clip()) || null, 3000)
await settle()
const stillHolds = await twoHolds()
check(
  other === LINKS[0][1] && stillHolds === thirdOpened,
  `another link's copy that works keeps the third link's field (copied ${other ?? 'nothing'}; the field holds ${stillHolds ?? 'nothing'})`
)
await rest()
await until(async () => (await twoField.count()) === 0, 1000)
await toEnd()
check(await refusedTap(two), 'on that reply, refused again, the field is up')
await restoreClipboard()
await two.locator('.src-chip').click()
const twoList = two.locator('.src-list')
const listOpened = !!(await until(async () => (await twoList.count()) === 1, 3000))
await page.keyboard.press('Escape')
await settle()
check(
  listOpened && (await twoList.count()) === 0 && (await twoField.count()) === 1,
  `in the reply's open sources list, Escape closes the list and keeps the field (the list ${listOpened ? 'opened' : 'never opened'}; ${await twoField.count()} field)`
)
/* a press on the reply's own words keeps the field and leaves focus on the
   page itself; Escape then still takes the field away */
await rest()
await until(async () => (await twoField.count()) === 0, 1000)
await toEnd()
check(await refusedTap(two), 'on that reply, refused once more, the field is up')
await restoreClipboard()
const words = await two.evaluate((el) => {
  const first = el.querySelector('.md p')?.firstChild
  const range = document.createRange()
  range.setStart(first, 0)
  range.setEnd(first, Math.min(8, first.textContent.length))
  const r = range.getClientRects()[0]
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
})
await page.mouse.move(words.x, words.y, { steps: 4 })
await page.mouse.click(words.x, words.y)
await settle()
const onPage = await page.evaluate(() => document.activeElement === document.body)
const keptByWords = (await twoField.count()) === 1
await page.keyboard.press('Escape')
await settle()
check(
  onPage && keptByWords && (await twoField.count()) === 0,
  `after a press on the reply's words (focus on the page${onPage ? '' : ': no'}), Escape takes the field away`
)
await rest()

/* 320 wide: every chip stays inside its reply, the one at a line's end too */
await page.setViewportSize({ width: 320, height: 840 })
const toggle = page.locator('.main-chat-toggle')
await toggle.waitFor()
if (!(await page.locator('.main-page.chat-open').count())) await toggle.click()
await reply.scrollIntoViewIfNeeded()
const narrow = []
for (const i of [0, 1, 2]) {
  await link(i).hover()
  await settle()
  narrow.push((await chipsNow())[i])
}
check(
  narrow.every((c) => c.shown && c.inside),
  `at 320 wide every chip shows inside its reply (${narrow.map((c) => c.inside).join(', ')})`
)
await link(2).hover()
await settle()
await shot(page, path.join(out, 'copy-link-5-reply-320-carbon.png'))
await page.setViewportSize({ width: 1280, height: 840 })
await rest()
const added = await page.evaluate(
  (n) => [...document.querySelectorAll('[data-msg]')].slice(n).map((m) => m.textContent),
  chatBefore
)
/* a nudge may come on its own clock meanwhile; no message holds a copied address */
check(
  added.every((text) => ![...copied].some((u) => text.includes(u))),
  `the copies add nothing to the chat (${added.length} message(s) came meanwhile, none holding a copied address)`
)

/* ── 2 · the sources list: each web row's chip, always shown ─────────────── */
const SOURCES = [
  {
    url: 'https://www.example.org/studies/walks-and-mood',
    title: 'Short walks and mood across a working day',
    preview: 'A ten-minute walk between tasks lifted mood for the hour that followed.',
  },
  { url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC6534416/' },
  { url: 'file:///restored/notes.txt', title: 'A note from a restored backup' },
  { url: 'https://research.example.com/focus', title: 'Focus and breaks: a review' },
]
const sourcesBefore = await page.locator('.sources').count()
await page.evaluate(
  (s) => window.__mewSay?.('Short breaks between focus blocks help most people.', 'mew', s),
  SOURCES
)
const sources = await until(async () => {
  const all = page.locator('.sources')
  return (await all.count()) > sourcesBefore ? all.last() : null
})
await sources.locator('.src-chip').click()
const list = sources.locator('.src-list')
const rowsNow = () =>
  list.evaluate((el) =>
    [...el.querySelectorAll('.src-row')].map((row) => {
      const btn = row.querySelector('button.link-copy')
      const r = row.getBoundingClientRect()
      const b = btn?.getBoundingClientRect()
      return {
        link: !!row.querySelector('a.src-title'),
        chip: btn?.getAttribute('aria-label') ?? null,
        shown: !!btn && getComputedStyle(btn).opacity === '1' && b.width > 0,
        inRow: !!b && b.left >= r.left - 0.5 && b.right <= r.right + 0.5,
      }
    })
  )
for (const mode of ['carbon', 'white']) {
  await theme(mode)
  await page.mouse.move(1, 1)
  await list.scrollIntoViewIfNeeded()
  const rows = await rowsNow()
  check(
    rows.filter((r) => r.link).every((r) => r.chip && r.shown && r.inRow),
    `${mode}: each web row shows its chip at rest, inside its row`
  )
  check(
    rows.filter((r) => !r.link).every((r) => !r.chip),
    `${mode}: a row that opens nothing has no chip`
  )
  check(
    (await chipContrast(list)) >= 4.5,
    `${mode}: the rows' chips read at ${await chipContrast(list)}:1 (4.5 or more)`
  )
  await shot(page, path.join(out, `copy-link-6-sources-${mode}.png`))
}
const titles = list.locator('a.src-title')
const rowChips = list.locator('button.link-copy')
check(
  (await rowChips.evaluateAll((bs) => bs.map((b) => b.getAttribute('aria-label')))).join(' | ') ===
    'copy link: Short walks and mood across a working day | copy link: Articles › PMC6534416 | copy link: Focus and breaks: a review',
  'each row chip is named for its title'
)
for (let i = 0; i < 3; i++) await doorCopies(`sources row ${i + 1}`, titles.nth(i), rowChips.nth(i))
await titles.nth(0).focus()
await page.keyboard.press('Tab')
check(
  await rowChips.nth(0).evaluate((b) => b === document.activeElement),
  'Tab from a row title lands on its chip'
)
await page.keyboard.press('Escape')

/* ── 3 · the cards in Settings ──────────────────────────────────────────── */
await page.click('.navlink:has-text("settings")')
await page.waitForSelector('.set-card h2')

const cardChip = (name) => page.locator(`button[aria-label="copy link: ${name}"]`)
/* `again` brings the door back after a theme change, for a dialog that keeps
   the theme it opened in */
async function cardDoor(where, door, name, file, again) {
  await door.scrollIntoViewIfNeeded()
  const chip = cardChip(name)
  check((await chip.count()) === 1, `${where}: one chip, named "copy link: ${name}"`)
  const url = await doorCopies(where, door, chip)
  const line = chip.locator('xpath=following-sibling::*[@role="status"][1]')
  if ((await line.count()) === 1)
    check(
      (await line.textContent()) === 'Copied.',
      `${where}: the line beside the chip says "Copied."`
    )
  for (const mode of ['carbon', 'white']) {
    await theme(mode)
    if (again && mode === 'white') await again()
    await page.mouse.move(1, 1)
    check(
      (await chipContrast(chip.locator('xpath=..'))) >= 4.5,
      `${where}, ${mode}: the chip reads at ${await chipContrast(chip.locator('xpath=..'))}:1 (4.5 or more)`
    )
    await shot(page, path.join(out, `${file}-${mode}.png`))
  }
  await theme('carbon')
  return url
}

await configure(page, { modelLocation: 'remote', remoteProvider: 'openai', modelAccess: 'plan' })
const manage = page.locator('button', { hasText: 'Manage usage' })
check(
  !!(await until(async () => (await manage.count()) === 1, 5000)),
  'the ChatGPT plan card shows Manage usage'
)
const usage = await cardDoor(
  'the ChatGPT plan card',
  manage,
  'the ChatGPT usage page',
  'copy-link-7-chatgpt-card'
)

await configure(page, { remoteProvider: 'anthropic', modelAccess: 'plan' })
const setup = page.locator('.plan-fix a.md-link')
check(
  !!(await until(async () => (await setup.count()) === 1, 5000)),
  'the Claude plan card shows its install line'
)
const setupUrl = await cardDoor(
  'the Claude plan card',
  setup,
  'the Claude Code setup page',
  'copy-link-8-claude-card'
)

await configure(page, { modelAccess: 'key' })
const openSetup = async () => {
  await page.locator('button', { hasText: 'Set up AI' }).click()
  await page.locator('[role="dialog"] button', { hasText: 'next →' }).click()
}
await openSetup()
const keys = page.locator('[role="dialog"] a', { hasText: 'Open Anthropic keys' })
const keysUrl = await cardDoor(
  'the key setup flow',
  keys,
  'the Anthropic keys page',
  'copy-link-9-keys',
  async () => {
    await page.keyboard.press('Escape')
    await openSetup()
  }
)
await page.keyboard.press('Escape')

/* ── 4 · the onboarding cards ───────────────────────────────────────────── */
await page.locator('button, a', { hasText: 'back to your week' }).first().click()
await page.waitForSelector('.nx-stage')
await configure(page, { hasSeenOnboarding: false })
await page.waitForSelector('.ob-scrim[role="dialog"]', { timeout: 8000 })
for (let i = 0; i < 6 && !(await page.locator('.ob-later').count()); i++)
  await page.click('.ob-nav .btn-primary')
const obKeys = page.locator('.ob-card a', { hasText: 'open Anthropic keys' })
const obKeysUrl = await cardDoor(
  'the onboarding key card',
  obKeys,
  'the Anthropic keys page',
  'copy-link-10-onboarding-keys'
)
await page.click('.ob-later')
const cloud = page.locator('.ob-card a', { hasText: 'Google Cloud console' })
await cloud.waitFor({ timeout: 5000 })
const cloudUrl = await cardDoor(
  'the onboarding calendar card',
  cloud,
  'the Google Cloud console',
  'copy-link-11-onboarding-calendar'
)
await page.keyboard.press('Escape')

/* ── 5 · a link that did not open: the note's one copy (with #536) ─────────
   The opener refuses from here on, as when the system browser cannot start.
   In the chat the note carries the one copy chip; beside a door with its own
   chip (the key setup, the tour) it points at that chip and has none. */
const NOT_OPENED = 'That link did not open in your browser. Copy it and paste it there to open it:'
const BESIDE =
  'That link did not open in your browser. Tap "copy link" beside it, then paste it there to open it:'
await page.evaluate(() => {
  window.__TAURI__.opener.openUrl = async () => {
    throw new Error('refused')
  }
})
const note = page.locator('.link-note')
const noteChips = note.locator('button[aria-label^="copy link: "]')
/** How many copy chips on screen (painted, in view) copy this address. */
const onScreen = (url) =>
  page.evaluate(
    (url) =>
      [...document.querySelectorAll('button[aria-label^="copy link: "]')].filter((b) => {
        const r = b.getBoundingClientRect()
        const painted = getComputedStyle(b.closest('.link-copy-pop') ?? b).opacity === '1'
        return b.value === url && painted && r.width > 0 && r.bottom > 0 && r.top < innerHeight
      }).length,
    url
  )
/* `again` brings the note back after a theme change, for a dialog that keeps
   the theme it opened in (reopening it takes the note away) */
async function noteAt(where, link, file, beside, again) {
  await link.scrollIntoViewIfNeeded()
  const url = await link.evaluate((a) => a.href)
  await link.click()
  check(
    !!(await until(async () => (await note.count()) === 1, 3000)),
    `${where}: a link that did not open leaves its note`
  )
  const words = (await note.locator('.link-note-text').textContent()) ?? ''
  check(
    words.startsWith(beside ? BESIDE : NOT_OPENED) && words.replace(/\s/g, '').includes(url),
    `${where}: the note says ${beside ? 'to tap the chip beside the link' : 'to copy it'}, then the address`
  )
  if (beside) {
    check((await noteChips.count()) === 0, `${where}: the note carries no chip of its own`)
    check(
      (await onScreen(url)) === 1,
      `${where}: the door's own chip for that address is on screen beside the link`
    )
  } else {
    check((await noteChips.count()) === 1, `${where}: the note carries one copy chip`)
    const name = await noteChips.getAttribute('aria-label')
    check(
      name === `copy link: ${new URL(url).host}`,
      `${where}: it is named for the address's site (${name})`
    )
    const got = await copies(noteChips)
    if (got) copied.add(got)
    check(got === url, `${where}: the note's chip copies the address that did not open`)
    check(
      (await note.locator('.link-copy-said').textContent()) === 'Copied.',
      `${where}: the line beside the chip says "Copied."`
    )
  }
  for (const mode of ['carbon', 'white']) {
    await theme(mode)
    if (again && mode === 'white') await again()
    await page.mouse.move(1, 1)
    if (!beside)
      check(
        (await chipContrast(note)) >= 4.5,
        `${where}, ${mode}: the note's chip reads at ${await chipContrast(note)}:1 (4.5 or more)`
      )
    await shot(page, path.join(out, `${file}-${mode}.png`))
  }
  await theme('carbon')
}

await noteAt(
  'a link in a reply',
  reply.locator('a.md-link').first(),
  'copy-link-12-note-chat',
  false
)
await note.locator('button', { hasText: 'ok' }).click()

await page.click('.navlink:has-text("settings")')
await page.waitForSelector('.set-card h2')
await openSetup()
await noteAt('the key setup', keys, 'copy-link-13-note-keys', true, async () => {
  await page.keyboard.press('Escape')
  await openSetup()
  await keys.click()
  await note.waitFor({ timeout: 3000 })
})
await page.keyboard.press('Escape')
await page.locator('button, a', { hasText: 'back to your week' }).first().click()
await page.waitForSelector('.nx-stage')

await configure(page, { hasSeenOnboarding: false })
await page.waitForSelector('.ob-scrim[role="dialog"]', { timeout: 8000 })
for (let i = 0; i < 6 && !(await page.locator('.ob-later').count()); i++)
  await page.click('.ob-nav .btn-primary')
await noteAt('the tour', obKeys, 'copy-link-14-note-tour', true)
await page.keyboard.press('Escape')

/* ── 6 · nothing kept ───────────────────────────────────────────────────── */
const fixed = [usage, setupUrl, keysUrl, obKeysUrl, cloudUrl].filter(Boolean)
check(fixed.length === 5, `every card door opened (${fixed.length} of 5)`)
await page.evaluate(() => window.__tauri.requestClose())
await page.waitForTimeout(300)
const kept = await page.evaluate(() => ({
  stored: JSON.stringify({ ...localStorage }),
  files: [...window.__tauri.files.values()].join('\n'),
  written: window.__tauri.writes,
}))
check(kept.written > 0, `a backup was written after the copies (${kept.written} writes)`)
check(
  fixed.every((u) => !kept.stored.includes(u) && !kept.files.includes(u)),
  'no card address copied reaches the stored state or the backup'
)
check(
  [...copied].every((u) => !consoleLines.some((line) => line.includes(u))),
  `no copied address reaches a log line (${copied.size} addresses, ${consoleLines.length} lines)`
)
check(popups === 0, 'no door opened a second window: every one went to the system browser')

await finish(browser, pageErrors, 'copy link: every door copies what it opens, in both themes')
