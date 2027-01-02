/* Text-overlap guard — the "for everything" net.
   Drives the built app across views and crowded clock times, then PROVES no two
   text runs collide. One pass covers DOM text AND SVG <text> because it measures
   in viewport coordinates via Range.getClientRects() (not SVG-local getBBox()).
   A second dial-specific pass PROVES the centre text stack stays inside the
   drawn inner ring (text↔ring is a different failure mode than text↔text — the
   ri=150-era bug where long titles lapped the ring line). Any collision prints
   the offending pair and exits non-zero, so neither can ship again.
   Usage: node scripts/shoot-overlap.mjs [baseUrl] */

import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { findChromium } from './lib/chromium.mjs'
import { installTauriStub } from './lib/tauri-stub.mjs'
import { clockUrl, SHOOT_DATE } from './lib/shootClock.mjs'
import { configure, whenHydrated } from './lib/configure.mjs'

const base = process.argv[2] ?? 'http://localhost:5199'
const outDir = path.resolve('shots/overlap')
mkdirSync(outDir, { recursive: true })

/* unpinned chromium: shared resolver (PW_CHROMIUM seam → newest cached build →
   pinned fallback), so both CI nets in ui-overlap.yml pick the same browser */
const exe = findChromium()

/* Runs IN the page. Returns every pair of text runs whose *rendered* boxes
   intersect. The honesty of the gate lives here — it must report what the eye
   sees, not what the layout engine measures. Three corrections make that true:
     · CLIP to overflow:hidden ancestors — Range.getClientRects() ignores
       text-overflow:ellipsis and returns the full unclipped text width, so a
       tidy "Feature work…" label would phantom-collide with its neighbour.
     · INSET vertically — a line box carries leading above/below the glyphs;
       two cleanly-stacked lines touch by a few px of leading that no one sees.
     · drop hidden / zero-area / off-screen / fully-clipped runs.
   Same text node wrapped across lines is never a self-collision. `skip` is a
   CSS selector for intentional overlays (open cards, tooltips). */
const DETECTOR = (pad, skipSel) => {
  const PAD = pad ?? 2
  const vw = innerWidth
  const vh = innerHeight
  const hidden = (el) => {
    for (let n = el; n && n !== document.body; n = n.parentElement) {
      const s = getComputedStyle(n)
      if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) return true
      if (n.getAttribute?.('aria-hidden') === 'true') return true
      if (skipSel && n.matches?.(skipSel)) return true
    }
    return false
  }
  // intersect a rect with every clipping ancestor's box (overflow != visible)
  const clip = (r, el) => {
    let box = { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
    for (let n = el; n && n !== document.body; n = n.parentElement) {
      const s = getComputedStyle(n)
      if (s.overflowX !== 'visible' || s.overflowY !== 'visible') {
        const c = n.getBoundingClientRect()
        box = {
          left: Math.max(box.left, c.left),
          top: Math.max(box.top, c.top),
          right: Math.min(box.right, c.right),
          bottom: Math.min(box.bottom, c.bottom),
        }
      }
    }
    return box
  }
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  const boxes = []
  let owner = 0
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const txt = node.nodeValue.trim()
    if (!txt) continue
    const el = node.parentElement
    if (!el || hidden(el)) continue
    const range = document.createRange()
    range.selectNodeContents(node)
    const id = owner++
    for (const raw of range.getClientRects()) {
      const r = clip(raw, el)
      let w = r.right - r.left
      let h = r.bottom - r.top
      if (w < 1 || h < 1) continue // fully clipped (ellipsis) or empty
      if (r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw) continue
      // strip line-box leading so cleanly-stacked lines don't graze
      const vi = Math.min(h * 0.16, 6)
      boxes.push({
        id,
        txt: txt.slice(0, 36),
        left: r.left,
        top: r.top + vi,
        right: r.right,
        bottom: r.bottom - vi,
      })
    }
  }
  const seen = new Set()
  const hits = []
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]
      const b = boxes[j]
      if (a.id === b.id) continue
      const ix = Math.min(a.right, b.right) - Math.max(a.left, b.left)
      const iy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
      if (ix > PAD && iy > PAD) {
        const key = `${a.txt}|${b.txt}|${Math.round(Math.max(a.left, b.left))}`
        if (seen.has(key)) continue
        seen.add(key)
        hits.push({
          a: a.txt,
          b: b.txt,
          overlap: `${Math.round(ix)}×${Math.round(iy)}px`,
          at: `${Math.round(Math.max(a.left, b.left))},${Math.round(Math.max(a.top, b.top))}`,
        })
      }
    }
  return hits
}

/* Runs IN the page. The dial-specific companion net: the centre stack
   (.clk-center — countdown → meta → task) must stay INSIDE the drawn inner
   ring, never touch or cross its stroke. Geometry is read from the live SVG
   (circle.r × getScreenCTM), not re-derived from OG constants, so the gate
   follows any future retune of OG.ri / .clk-center width for free and measures
   what the eye sees. The clear limit is the stroke's INNER edge minus antialias
   slack: touching the drawn line fails; daylight inside it — including the
   designed worst case (text-box corners ≈168 vs ri=170, see .clk-center's
   comment in components.css) — passes. */
const RING_DETECTOR = () => {
  const centerBox = document.querySelector('.clk-center')
  if (!centerBox) return { engaged: false, hits: [] } // not on the dial view
  // the two drawn rings are the only fill="none" var(--line2) circles;
  // the inner ring is the smaller radius (ri < pm)
  const rings = [...document.querySelectorAll('.nx-stage svg circle[fill="none"]')]
    .filter((c) => (c.getAttribute('stroke') ?? '').includes('--line2'))
    .sort((a, b) => a.r.baseVal.value - b.r.baseVal.value)
  const ring = rings[0]
  const ctm = ring?.getScreenCTM()
  if (!ring || !ctm) return { engaged: false, hits: [] }
  const scale = Math.hypot(ctm.a, ctm.b) // dial svg scales uniformly
  const cx = ctm.a * ring.cx.baseVal.value + ctm.c * ring.cy.baseVal.value + ctm.e
  const cy = ctm.b * ring.cx.baseVal.value + ctm.d * ring.cy.baseVal.value + ctm.f
  const halfStroke = (parseFloat(ring.getAttribute('stroke-width') ?? '1.6') / 2) * scale
  const limit = ring.r.baseVal.value * scale - halfStroke - 0.5
  // hidden-ANCESTOR walk, mirroring the text↔text net's `hidden()` semantics
  const hidden = (el) => {
    for (let n = el; n && n !== document.body; n = n.parentElement) {
      const s = getComputedStyle(n)
      if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) return true
    }
    return false
  }
  const hits = []
  const walker = document.createTreeWalker(centerBox, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const txt = node.nodeValue.trim()
    if (!txt) continue
    const el = node.parentElement
    if (!el || hidden(el)) continue
    const range = document.createRange()
    range.selectNodeContents(node)
    for (const r of range.getClientRects()) {
      if (r.width < 1 || r.height < 1) continue
      // strip line-box leading like the text↔text net — glyphs graze, not leading
      const vi = Math.min(r.height * 0.16, 6)
      const corners = [
        [r.left, r.top + vi],
        [r.right, r.top + vi],
        [r.left, r.bottom - vi],
        [r.right, r.bottom - vi],
      ]
      let worst = 0
      for (const [x, y] of corners) worst = Math.max(worst, Math.hypot(x - cx, y - cy))
      if (worst > limit) {
        hits.push({
          a: txt.slice(0, 36),
          b: 'inner ring',
          overlap: `corner ${(worst - limit).toFixed(1)}px past the clear limit (${worst.toFixed(1)} > ${limit.toFixed(1)})`,
          at: `${Math.round(cx)},${Math.round(cy)}`,
        })
      }
    }
  }
  return { engaged: true, hits }
}

const browser = await chromium.launch({ executablePath: exe })
const page = await (await browser.newContext({ viewport: { width: 1280, height: 840 } })).newPage()
page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message))

// intentional overlays whose text legitimately sits over content
const SKIP = '.nx-card, .detail-card, [role="dialog"], .toast, .tooltip'
const PAD = 2 // sub-pixel antialias slack — only real overlaps clear this

// re-define the detectors on every fresh document (runs before page scripts)
await page.addInitScript((src) => {
  window.__overlapDetect = (0, eval)('(' + src + ')')
}, DETECTOR.toString())
await page.addInitScript((src) => {
  window.__ringClear = (0, eval)('(' + src + ')')
}, RING_DETECTOR.toString())

const findings = []
let ringEngagements = 0
const detect = async (label, shot = true) => {
  const textHits = await page.evaluate(([p, s]) => window.__overlapDetect(p, s), [PAD, SKIP])
  const ring = await page.evaluate(() => window.__ringClear())
  if (ring.engaged) ringEngagements++
  const hits = [...textHits, ...ring.hits]
  if (shot) await page.screenshot({ path: `${outDir}/${label.replace(/[^a-z0-9]+/gi, '-')}.png` })
  if (hits.length) {
    console.log(`✗ ${label}: ${hits.length} overlap(s)`)
    for (const h of hits.slice(0, 12))
      console.log(`    "${h.a}" ⟂ "${h.b}"  (${h.overlap} @ ${h.at})`)
  } else {
    console.log(`✓ ${label}: clean`)
  }
  findings.push({ label, hits })
}

// .nx-stage is the dial container — always present; .nx-count is conditional
// (only when a block is active), so it can't be the readiness signal.
const ready = () => page.waitForSelector('.nx-stage', { timeout: 20000 })

/* Measure a SETTLED page, never after a fixed time. Settled = no finite CSS or
   Web animation still running AND every element that holds text keeping the same
   box and opacity for SETTLE_FRAMES frames in a row. The second half catches the
   dial title's word-by-word entrance (StaggeredText on motion), whose tweens run
   on requestAnimationFrame and never show in document.getAnimations(). A fixed
   1.3 s wait raced it under CI load: focus-15:20 measured the title mid-fade.
   Infinite animations (a pulse) have no end and are not waited for. */
const SETTLE_FRAMES = 12
const settle = async (label, on = page) => {
  await on.evaluate(() => {
    window.__settle = { sig: '', frames: 0 }
  })
  await on
    .waitForFunction(
      (need) => {
        const running = document
          .getAnimations()
          .some(
            (a) =>
              a.playState === 'running' &&
              Number.isFinite(a.effect?.getComputedTiming().endTime ?? Infinity)
          )
        const parts = []
        for (const el of document.body.querySelectorAll('*')) {
          let text = false
          for (const n of el.childNodes) if (n.nodeType === 3 && n.data.trim()) text = true
          if (!text) continue
          const r = el.getBoundingClientRect()
          const s = getComputedStyle(el)
          parts.push(
            `${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.width)},${Math.round(r.height)},${s.opacity},${s.filter}`
          )
        }
        const sig = parts.join('|')
        const state = window.__settle
        if (running || sig !== state.sig) {
          state.sig = sig
          state.frames = 0
          return false
        }
        return ++state.frames >= need
      },
      SETTLE_FRAMES,
      { polling: 'raf', timeout: 15000 }
    )
    .catch(() => {
      throw new Error(
        `${label}: the page never settled within 15 s (an animation that never ends?)`
      )
    })
}
const seed = async (cmds) => {
  for (const cmd of cmds) {
    await page.fill('.prompt-row input, .prompt-row textarea', cmd).catch(() => {})
    await page.press('.prompt-row input, .prompt-row textarea', 'Enter').catch(() => {})
    await page.waitForTimeout(550)
  }
}

/* start clean, then seed a real day spread across the clock so the time sweep
   exercises block labels at many angles (seeded at 00:05 so all are ahead).
   Every goto carries the pinned DAY (scripts/lib/shootClock.mjs) so the two
   gates in ui-overlap.yml drive the same calendar day on any weekday. */
await page.goto(clockUrl(base, '00:05'))
await ready()
await page.evaluate(() => window.__mewReset?.())
await ready()
/* the wipe re-seeds, so the first-run concept tour (#160) reopens — dismiss it
   (persists to storage, so it stays gone across every later goto) before the
   composer seed, which the modal would otherwise cover */
await configure(page, { hasSeenOnboarding: true })
await page.waitForSelector('.ob-scrim', { state: 'detached', timeout: 5000 }).catch(() => {})
await seed([
  'block 1h for standup today at 9',
  'block 1.5h for design review today at 11',
  'block 1h for lunch with sam today at 12:30',
  // deliberately long title: at 15:20 it wraps to a tall centre stack, so the
  // focus-15:20 state exercises the text↔inner-ring net (RING_DETECTOR) at the
  // designed envelope — on the ri=150 geometry this exact state lapped the ring
  'block 2h for quarterly investor narrative deck review with legal and finance today at 15',
  'block 1h for gym today at 18:30',
])

/* The focus ring on a segment, from pixels (#290's browser check: on a PRESSED
   segment the ring sat where the pressed ring is, so only 158-185 px changed
   and the segment looked the same focused or not). The segment is shot with
   focus elsewhere, then focused with keyboard focus; a pixel that changes by
   3:1 or more is ring. WCAG 2.4.13's floor is the measure: that area is at
   least a 2 px thick perimeter of the segment, which follows its rounded
   corners (a rounded box's area is w*h - (4 - PI) * r^2). The png is read on a blank page's
   canvas (no decoder in the tree); the shots are shots/overlap/ring-*.png. */
const decoder = await (await browser.newContext()).newPage()
const pixels = (buf) =>
  decoder.evaluate(async (b64) => {
    const img = new Image()
    img.src = `data:image/png;base64,${b64}`
    await img.decode()
    const c = new OffscreenCanvas(img.width, img.height)
    const g = c.getContext('2d')
    g.drawImage(img, 0, 0)
    return [...g.getImageData(0, 0, img.width, img.height).data]
  }, buf.toString('base64'))
const lum = (r, g, b) => {
  const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}
const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
const ringOn = async (sel, label) => {
  const el = page.locator(sel).first()
  if (!(await el.count())) {
    console.log(`✗ ${label}: no ${sel} on the page`)
    findings.push({ label, hits: [{ a: sel, b: 'page', overlap: 'missing', at: label }] })
    return
  }
  await el.scrollIntoViewIfNeeded()
  await page.mouse.move(1, 1)
  await page.evaluate(() => document.activeElement?.blur?.())
  await settle(`${label}-off`)
  const box = await el.boundingBox()
  const radius = await el.evaluate((e) => parseFloat(getComputedStyle(e).borderTopLeftRadius) || 0)
  const clip = { x: box.x - 6, y: box.y - 6, width: box.width + 12, height: box.height + 12 }
  const off = await page.screenshot({ clip })
  await page.keyboard.press('Shift') // keyboard focus, so :focus-visible draws
  await el.focus()
  const visible = await el.evaluate((e) => e.matches(':focus-visible'))
  await settle(`${label}-on`)
  const on = await page.screenshot({ clip, path: `${outDir}/${label}.png` })
  const [a, b] = await Promise.all([pixels(off), pixels(on)])
  let ring = 0
  let best = 1
  for (let i = 0; i < a.length; i += 4) {
    const r = ratio(lum(a[i], a[i + 1], a[i + 2]), lum(b[i], b[i + 1], b[i + 2]))
    best = Math.max(best, r)
    if (r >= 3) ring++
  }
  const rounded = (w, h, r) => w * h - (4 - Math.PI) * Math.min(r, w / 2, h / 2) ** 2
  const need = Math.round(
    rounded(box.width, box.height, radius) -
      rounded(box.width - 4, box.height - 4, Math.max(radius - 2, 0))
  )
  const what = `${ring} px change by 3:1 or more (its 2 px perimeter is ${need}; the ring at ${best.toFixed(2)}:1)`
  await page.evaluate(() => document.activeElement?.blur?.())
  if (!visible || ring < need) {
    console.log(`✗ ${label}: ${visible ? what : 'focus drew no :focus-visible ring'}`)
    findings.push({ label, hits: [{ a: sel, b: 'focus ring', overlap: what, at: label }] })
  } else {
    console.log(`✓ ${label}: ${what}`)
  }
}

/* 1 · focus dial across the clock — the now-hand, date, countdown and block
   labels must never stack. 11:09 is the time from the user's bug report. */
const TIMES = ['00:05', '06:30', '09:40', '11:09', '12:00', '15:20', '18:45', '23:59']
for (const t of TIMES) {
  await page.goto(clockUrl(base, t))
  await ready()
  await settle(`focus-${t}`) // the entrance (title words, toasts) has ended
  await detect(`focus-${t}`)
}

/* 2 · week columns */
await page.goto(clockUrl(base, '11:09'))
await ready()
await page.click('.seg2 button:has-text("Week")').catch(() => {})
await settle('week')
await detect('week')

/* 2a · a 1280x800 window, where the week's day headers reach the top band: the
   Focus/Week switch and the inbox/settings links sit clear of every header (the
   'Sun sep 20' header once sat under the links), in both views. */
await page.setViewportSize({ width: 1280, height: 800 })
await settle('week-1280x800')
await detect('week-1280x800')
await page.click('.seg2 button:has-text("Focus")').catch(() => {})
await settle('focus-1280x800')
await detect('focus-1280x800')

/* 2a' · the chat's chips are tap targets (task 74), in carbon and in white:
   every nudge action and every option chip under a mew question is 24 px tall
   or more and carries a fill of its own (the app's `.stl button` reset once
   stripped the nudge chips to 18.7 px of bare text). The seeded nudges always
   bring chips; none drawing is a finding too, so the check cannot pass on an
   empty chat. The shots are the browser proofs: a nudge card with two chips
   and a chat choice row, shots/overlap/chips-<theme>-nudge.png / -choices.png */
for (const theme of ['carbon', 'white']) {
  const label = `chips-${theme}-1280x800`
  await configure(page, { themeMode: theme })
  await page
    .waitForSelector('.tui-acts .tui-btn', { state: 'visible', timeout: 15000 })
    .catch(() => {})
  await settle(label)
  const chips = await page.$$eval('.tui-acts .tui-btn, .chip-choices button', (els) =>
    els
      .filter((e) => e.getClientRects().length)
      .map((e) => {
        const r = e.getBoundingClientRect()
        const cs = getComputedStyle(e)
        const none = (c) => c === 'transparent' || /rgba\([^)]*,\s*0\)$/.test(c)
        const clear = none(cs.backgroundColor)
        /* one family: a tinted chip, never an outlined one */
        const outlined = ['Top', 'Right', 'Bottom', 'Left'].some(
          (side) =>
            parseFloat(cs[`border${side}Width`]) > 0 &&
            cs[`border${side}Style`] !== 'none' &&
            !none(cs[`border${side}Color`])
        )
        return { label: e.textContent?.trim() ?? '', height: r.height, clear, outlined }
      })
  )
  const problems = []
  if (!chips.length) problems.push('no chat chip drew')
  for (const c of chips) {
    if (c.height + 0.01 < 24) problems.push(`"${c.label}" is ${c.height.toFixed(1)} px tall`)
    if (c.clear) problems.push(`"${c.label}" has no fill`)
    if (c.outlined) problems.push(`"${c.label}" is outlined`)
  }
  const nudge = page.locator('.tui-nudge:has(.tui-acts .tui-btn + .tui-btn)').first()
  if (await nudge.count()) {
    await nudge.scrollIntoViewIfNeeded()
    await nudge.screenshot({ path: `${outDir}/chips-${theme}-nudge.png` })
  } else problems.push('no nudge card with two chips drew')
  const choices = page.locator('.chip-choices').first()
  if (await choices.count()) {
    await choices.scrollIntoViewIfNeeded()
    await choices.locator('xpath=..').screenshot({ path: `${outDir}/chips-${theme}-choices.png` })
  } else problems.push('no chat choice row drew')
  if (problems.length) {
    console.log(`✗ ${label}: ${problems.join('; ')}`)
    findings.push({
      label,
      hits: problems.map((a) => ({ a, b: 'a 24 px tinted chip', overlap: 'short', at: 'chat' })),
    })
  } else {
    console.log(
      `✓ ${label}: ${chips.length} chips, every one 24 px or taller with a fill and no outline`
    )
  }
}
/* 2a'' · the Focus/Week switch's focus ring, in carbon and in white: on the
   pressed "Focus" (Focus is the view here) and on the unpressed "Week" */
for (const theme of ['carbon', 'white']) {
  await configure(page, { themeMode: theme })
  await settle(`ring-${theme}`)
  await ringOn('.seg2 button[aria-pressed="true"]', `ring-${theme}-view-pressed`)
  await ringOn('.seg2 button[aria-pressed="false"]', `ring-${theme}-view`)
}
await configure(page, { themeMode: 'carbon' })
await settle('focus-1280x800-carbon')
await page.click('.seg2 button:has-text("Week")').catch(() => {})

/* 2b · the top row against the week's day headers, by box (the #271 browser
   check found the switch over Sat and Sun at 1366x768, which the text net
   above does not see when the boxes cover without the glyphs touching). At
   1366x768 and wider nothing in the top row covers a header, and the stage
   scrolls to the week's last line. The top row is the wordmark, the switch
   and the page links. 1100x740 was the narrow Week (task 69: the wordmark
   covered Mon and the switch Fri, Sat and Sun, 3739 px² in all); since task
   294 the Week folds its chat there and shows whole, so nothing may cover. */
const topRowCover = () =>
  page.evaluate(() => {
    const nav = document.querySelector('.stage-nav')
    const brand = document.querySelector('.brand')
    const heads = [...document.querySelectorAll('.nxb-dl')]
    const covers = []
    for (const part of [brand, ...(nav ? nav.children : [])].filter(Boolean)) {
      const a = part.getBoundingClientRect()
      for (const h of heads) {
        const b = h.getBoundingClientRect()
        const ix = Math.min(a.right, b.right) - Math.max(a.left, b.left)
        const iy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
        if (ix > 0.5 && iy > 0.5)
          covers.push({
            what: part.textContent?.trim() ?? '',
            day: h.querySelector('.d')?.textContent?.trim() ?? '?',
            area: ix * iy,
            box: `${ix.toFixed(1)}x${iy.toFixed(1)}`,
          })
      }
    }
    /* the week's last line can be reached: scroll the stage to its end */
    const stage = document.querySelector('.left-stage')
    const week = document.querySelector('.nxs1')
    let unreached = 0
    if (stage && week) {
      stage.scrollTop = stage.scrollHeight
      unreached = week.getBoundingClientRect().bottom - stage.getBoundingClientRect().bottom
      stage.scrollTop = 0
    }
    return { navFound: !!nav && !!brand, heads: heads.length, covers, unreached }
  })
for (const [width, height] of [
  [1366, 768],
  [1440, 900],
  [1536, 864],
  [1920, 1080],
  [1280, 800],
  [1100, 740],
]) {
  const label = `week-top-${width}x${height}`
  await page.setViewportSize({ width, height })
  await settle(label)
  const r = await topRowCover()
  const problems = []
  if (!r.navFound || r.heads !== 7) problems.push(`top row ${r.navFound} / ${r.heads} day headers`)
  if (r.covers.length) problems.push(...r.covers.map((c) => `${c.what} covers ${c.day} (${c.box})`))
  if (r.unreached > 1)
    problems.push(`the week's last ${Math.round(r.unreached)}px are out of reach`)
  if (problems.length) {
    console.log(`✗ ${label}: ${problems.join('; ')}`)
    findings.push({
      label,
      hits: problems.map((a) => ({ a, b: 'day headers', overlap: 'covered', at: label })),
    })
  } else {
    console.log(`✓ ${label}: no day header under the top row, the whole week reachable`)
  }
  await page.screenshot({ path: `${outDir}/${label}.png` })
}
await page.setViewportSize({ width: 1280, height: 840 })
await settle('week')

/* 3 · settings */
await page.click('text=settings').catch(() => {})
await settle('settings')
await detect('settings')

/* 3a · settings with the brain on and its chunk cut off (PERF 2, #293): the
   Brain row offers "reload MEW". Besides the text net, the row's own shape is
   measured, since a squeezed line collides with nothing: a button beside the
   line once pressed it into a 40 px column, one word to a line. The button
   sits under the line, and the line keeps a reading width. The brain's
   address is on the app origin, which the web policy offers; with its chunk
   cut off, the brain calls answer on the device. Silence is failure: the
   button must show. */
const brainChunk = (url) => /\/brainStack-[^/]*\.js$/.test(url.pathname)
await page.route(brainChunk, (route) => route.abort())
await configure(page, { brainEnabled: true, brainUrl: new URL('/brainstub', page.url()).href })
const reloadShown = await page
  .waitForSelector('.set-row button:has-text("reload MEW")', { timeout: 15000 })
  .then(
    () => true,
    () => false
  )
await page.waitForTimeout(400)
const brainRow = await page.evaluate(() => {
  const row = [...document.querySelectorAll('.set-row')].find(
    (r) => r.querySelector('.rt')?.textContent.trim() === 'Brain'
  )
  const line = row?.querySelector('.rs')?.getBoundingClientRect()
  const button = [...(row?.querySelectorAll('button') ?? [])]
    .find((b) => b.textContent.trim() === 'reload MEW')
    ?.getBoundingClientRect()
  return line && button
    ? { lineWidth: line.width, lineBottom: line.bottom, buttonTop: button.top }
    : null
})
await detect('settings-brain-chunk-cut-off')
const rowHits = []
if (!reloadShown || !brainRow)
  rowHits.push({ a: 'reload MEW', b: 'Brain row', overlap: 'never showed', at: '-' })
else {
  if (brainRow.lineWidth < 120)
    rowHits.push({
      a: 'Brain row line',
      b: 'reload MEW',
      overlap: `line squeezed to ${Math.round(brainRow.lineWidth)} px`,
      at: '-',
    })
  if (brainRow.buttonTop < brainRow.lineBottom - 0.5)
    rowHits.push({
      a: 'reload MEW',
      b: 'Brain row line',
      overlap: `button starts ${Math.round(brainRow.lineBottom - brainRow.buttonTop)} px above the line's end`,
      at: '-',
    })
}
console.log(
  rowHits.length
    ? `✗ settings-brain-row: ${rowHits.map((h) => h.overlap).join('; ')}`
    : `✓ settings-brain-row: line ${Math.round(brainRow.lineWidth)} px wide, reload MEW under it`
)
findings.push({ label: 'settings-brain-row', hits: rowHits })
/* the brain goes off again, and its chunk is let through for the passes below */
await configure(page, { brainEnabled: false })
await page.unroute(brainChunk)

/* Settings at one window size: the page never scrolls sideways, every card is
   whole across and reachable by the grid's scroll, and every row's controls
   (.set-row .rc) sit inside the card's padding. Returns what is cut off, in
   words. */
const settingsCut = (on) =>
  on.evaluate(() => {
    const grid = document.querySelector('.set-grid')
    if (!grid) return ['no .set-grid on the Settings page']
    const problems = []
    if (grid.scrollWidth > grid.clientWidth + 1)
      problems.push(`the grid is ${grid.scrollWidth - grid.clientWidth}px wider than the window`)
    const doc = document.scrollingElement
    if (doc && doc.scrollWidth > doc.clientWidth + 1)
      problems.push(`the page scrolls ${doc.scrollWidth - doc.clientWidth}px sideways`)
    for (const card of grid.querySelectorAll('.set-card')) {
      const name = card.querySelector('h2')?.textContent?.trim() || 'a card'
      /* rows are told apart by spacing: a row with an edge on some sides and
         not others (a divider line) is a finding (task 74) */
      for (const row of card.querySelectorAll('.set-row')) {
        const cs = getComputedStyle(row)
        const edges = ['Top', 'Right', 'Bottom', 'Left'].filter(
          (side) => parseFloat(cs[`border${side}Width`]) > 0 && cs[`border${side}Style`] !== 'none'
        )
        if (edges.length && edges.length < 4) {
          const t = row.querySelector('.rt')?.textContent?.trim() || 'a row'
          problems.push(`${name} / ${t}: a ${edges.join('/').toLowerCase()} edge only`)
        }
      }
      /* nor by a line drawn with a fill: an element (or its ::before / ::after)
         1-2 px tall or wide, longer than 8 px, with a background and no text
         (#290's browser check found two in the calendar matrix) */
      const filled = (cs) =>
        cs.backgroundImage !== 'none' ||
        !(cs.backgroundColor === 'transparent' || /rgba\([^)]*,\s*0\)$/.test(cs.backgroundColor))
      const thin = (w, h) => (h > 0 && h <= 2 && w >= 8) || (w > 0 && w <= 2 && h >= 8)
      for (const el of card.querySelectorAll('*')) {
        const r = el.getBoundingClientRect()
        if (thin(r.width, r.height) && filled(getComputedStyle(el)) && !el.textContent?.trim())
          problems.push(
            `${name}: a ${Math.round(r.width)}x${Math.round(r.height)} line (${el.tagName.toLowerCase()})`
          )
        for (const pseudo of ['::before', '::after']) {
          const ps = getComputedStyle(el, pseudo)
          if (ps.content === 'none' || ps.display === 'none') continue
          const w = parseFloat(ps.width)
          const h = parseFloat(ps.height)
          if (thin(w, h) && filled(ps))
            problems.push(`${name}: a ${Math.round(w)}x${Math.round(h)} line (${pseudo})`)
        }
      }
      card.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
      const box = grid.getBoundingClientRect()
      const view = {
        left: box.left,
        right: box.left + grid.clientWidth,
        top: box.top,
        bottom: box.top + grid.clientHeight,
      }
      const c = card.getBoundingClientRect()
      if (c.left < view.left - 1 || c.right > view.right + 1)
        problems.push(`${name}: cut off across`)
      const fits = c.height <= view.bottom - view.top
      if (c.top < view.top - 1 || (fits ? c.bottom > view.bottom + 1 : c.top > view.bottom - 40))
        problems.push(`${name}: the grid cannot scroll to it whole`)
      /* a row's controls stay inside the card's padding: a column narrower than
         its widest row wraps the row's text, and the controls must still fit */
      const pad = getComputedStyle(card)
      const inner = {
        left: c.left + parseFloat(pad.borderLeftWidth) + parseFloat(pad.paddingLeft),
        right: c.right - parseFloat(pad.borderRightWidth) - parseFloat(pad.paddingRight),
      }
      for (const rc of card.querySelectorAll('.set-row .rc')) {
        const r = rc.getBoundingClientRect()
        if (r.width === 0) continue
        const row = rc.closest('.set-row')?.querySelector('.rt')?.textContent?.trim() || 'a row'
        if (r.right > inner.right + 1 || r.left < inner.left - 1)
          problems.push(
            `${name} / ${row}: its controls reach ${Math.round(r.right - inner.right)}px past the card`
          )
      }
      /* a Settings row's text stays inside the card too, and keeps a readable
         measure: a title or description that wraps is at least as wide as 24
         characters of its own type (the controls take their own line before
         the text gets narrower). Text that fits on one line may be narrower:
         a short label sized to itself is fine. The column is the title's
         parent (SetRow's .rx), found by shape so an older row is measured
         too; a row that is not drawn is skipped, and a drawn column squeezed
         to 0 px wide (one word a line) is the worst case */
      for (const title of card.querySelectorAll('.set-row .rt')) {
        const rx = title.parentElement
        if (!rx || !rx.getClientRects().length) continue
        const r = rx.getBoundingClientRect()
        const row = title.textContent?.trim() || 'a row'
        if (r.right > inner.right + 1 || r.left < inner.left - 1)
          problems.push(`${name} / ${row}: its text reaches past the card`)
        for (const line of rx.querySelectorAll('.rt, .rs')) {
          if (line.scrollWidth > line.clientWidth + 1)
            problems.push(`${name} / ${row}: a line of its text runs past its box`)
          /* lines, counted by the gaps between word boxes' tops (more than
             half a line apart), so inline spans on one line count once */
          const words = document.createRange()
          words.selectNodeContents(line)
          const css = getComputedStyle(line)
          const lineHeight = parseFloat(css.lineHeight) || parseFloat(css.fontSize) * 1.2
          const tops = [...words.getClientRects()]
            .filter((b) => b.width > 0)
            .map((b) => b.top)
            .sort((a, b) => a - b)
          const lines = tops.filter((t, i) => i === 0 || t - tops[i - 1] > lineHeight / 2).length
          if (lines < 2) continue
          const probe = document.createElement('span')
          probe.textContent = '0'.repeat(24)
          probe.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap'
          line.appendChild(probe)
          const measure = probe.getBoundingClientRect().width
          probe.remove()
          const width = line.getBoundingClientRect().width
          if (width + 1 < measure)
            problems.push(
              `${name} / ${row}: its ${line.classList.contains('rt') ? 'title' : 'description'} wraps at ${Math.round(width)}px, under 24 characters (${Math.round(measure)}px)`
            )
        }
      }
    }
    grid.scrollTop = 0
    return problems
  })

/* 3 · Settings in both themes, top, middle and bottom of the page (task 74's
   browser proofs): rows are told apart by spacing, with no edge on one side
   (settingsCut also checks every row for that), and each part of the page is
   shot: shots/overlap/settings-<theme>-<top|middle|bottom>.png */
for (const theme of ['carbon', 'white']) {
  await configure(page, { themeMode: theme })
  await settle(`settings-${theme}`)
  const cut = await settingsCut(page)
  if (cut.length) {
    console.log(`✗ settings-${theme}: ${cut.join('; ')}`)
    findings.push({
      label: `settings-${theme}-rows`,
      hits: cut.map((a) => ({ a, b: 'window', overlap: 'cut off', at: `settings-${theme}` })),
    })
  } else {
    console.log(`✓ settings-${theme}: every row whole, no row edged on one side`)
  }
  /* a pressed Settings choice's focus ring (the Mode row: the theme in use) */
  await ringOn('.segc button[aria-pressed="true"]', `ring-${theme}-settings-pressed`)
  for (const [part, at] of [
    ['top', 0],
    ['middle', 0.5],
    ['bottom', 1],
  ]) {
    await page.$eval(
      '.set-grid',
      (g, f) => (g.scrollTop = (g.scrollHeight - g.clientHeight) * f),
      at
    )
    await settle(`settings-${theme}-${part}`)
    await page.screenshot({ path: `${outDir}/settings-${theme}-${part}.png` })
  }
  await page.$eval('.set-grid', (g) => (g.scrollTop = 0))
}
await configure(page, { themeMode: 'carbon' })
await settle('settings')

/* 3a · Settings on short and narrow windows (a 720 px tall laptop, a 720 px wide
   window): every card is whole across, and the grid scrolls to each card, so
   nothing is cut off without a way to reach it. 1024 and 961 sit just above the
   960 px breakpoint, where the two columns are narrowest: every row's controls
   (.set-row .rc) stay inside their card's padding there too. The shots join the
   Settings proofs: shots/overlap/settings-<w>x<h>.png */
for (const [width, height] of [
  [1280, 720],
  [1440, 720],
  [1024, 720],
  [961, 720],
  [720, 720],
]) {
  const label = `settings-${width}x${height}`
  await page.setViewportSize({ width, height })
  await settle(label)
  const cut = await settingsCut(page)
  if (cut.length) {
    console.log(`✗ ${label}: ${cut.join('; ')}`)
    findings.push({
      label: `${label}-reach`,
      hits: cut.map((a) => ({ a, b: 'window', overlap: 'cut off', at: label })),
    })
  } else {
    console.log(`✓ ${label}: every card whole and reachable, every row's controls inside it`)
  }
  await detect(label)
}
/* 3a'' · the Brain row at its widest (the #271 browser check): the brain on,
   'My gbrain' chosen and a long address, so the row holds its status, the
   three-way choice, the URL field and the switch. Where the card is narrower
   than text and controls together, the controls take their own line inside
   the card and wrap there; the text keeps 24 characters a line; the page
   never scrolls sideways. 1280x720 is where the base fitted and the first
   round spilled by 30px. */
await configure(page, {
  brainEnabled: true,
  brainMode: 'endpoint',
  brainUrl: 'http://localhost:3131/a-long-path/for-the-brain-address/that-keeps-going',
})
for (const [width, height] of [
  [1280, 720],
  [1100, 740],
  [1024, 720],
  [961, 720],
]) {
  const label = `settings-brain-${width}x${height}`
  await page.setViewportSize({ width, height })
  await settle(label)
  const drawn = await page.$$eval('.set-row .rt', (els) =>
    els.some((e) => e.textContent?.trim() === 'Brain')
  )
  const cut = drawn ? await settingsCut(page) : ['the Brain row never drew']
  if (cut.length) {
    console.log(`✗ ${label}: ${cut.join('; ')}`)
    findings.push({
      label: `${label}-reach`,
      hits: cut.map((a) => ({ a, b: 'window', overlap: 'cut off', at: label })),
    })
  } else {
    console.log(
      `✓ ${label}: the Brain row's text and controls inside its card, 24 characters a line`
    )
  }
  await detect(label)
}
await configure(page, {
  brainEnabled: false,
  brainMode: 'sidecar',
  brainUrl: 'http://localhost:3131',
})
await page.setViewportSize({ width: 1280, height: 840 })

/* 3a' · the desktop Settings page: the rows only the desktop shell draws (Local
   tool server, Global quick-capture with its key field, the brain's endpoint)
   measured the same way, through the shell stand-in (scripts/lib/tauri-stub.mjs) */
{
  const desk = await (
    await browser.newContext({ viewport: { width: 1280, height: 720 } })
  ).newPage()
  desk.on('pageerror', (e) => console.log('PAGE ERROR (desktop):', e.message))
  await desk.addInitScript(installTauriStub)
  await desk.goto(clockUrl(base, '09:40'))
  await desk.waitForSelector('.nx-stage', { timeout: 20000 })
  await configure(desk, { hasSeenOnboarding: true })
  await desk.waitForSelector('.ob-scrim', { state: 'detached', timeout: 5000 }).catch(() => {})
  await desk.click('text=settings')
  await desk.waitForSelector('.set-grid')
  const rows = await desk.$$eval('.set-row .rt', (els) => els.map((e) => e.textContent?.trim()))
  const shellRows = ['Local tool server', 'Global quick-capture']
  const missing = shellRows.filter((t) => !rows.includes(t))
  if (missing.length) {
    console.log(`✗ settings-desktop: the shell's rows never drew: ${missing.join(', ')}`)
    findings.push({
      label: 'settings-desktop-rows',
      hits: missing.map((a) => ({ a, b: 'desktop Settings', overlap: 'not drawn', at: '-' })),
    })
  }
  for (const [width, height] of [
    [1280, 720],
    [1024, 720],
    [961, 720],
    [720, 720],
  ]) {
    const label = `settings-desktop-${width}x${height}`
    await desk.setViewportSize({ width, height })
    await settle(label, desk)
    const cut = await settingsCut(desk)
    await desk.screenshot({ path: `${outDir}/${label}.png` })
    if (cut.length) {
      console.log(`✗ ${label}: ${cut.join('; ')}`)
      findings.push({
        label: `${label}-reach`,
        hits: cut.map((a) => ({ a, b: 'window', overlap: 'cut off', at: label })),
      })
    } else {
      console.log(`✓ ${label}: every card whole and reachable, every row's controls inside it`)
    }
  }
  await desk.close()
}

/* 3b · the quick-capture inbox (#348) — the capture field, waiting items, and
   each item's fitting-slot offer must never collide at any width */
await page.goto(clockUrl(base, '15:20'))
await ready()
await page.click('.navlink:has-text("inbox")').catch(() => {})
await page.waitForTimeout(400)
for (const t of ['call the bank', 'ship the deck for the review']) {
  await page.fill('.inbox-input', t).catch(() => {})
  await page.click('.inbox-capture button:has-text("add")').catch(() => {})
  await page.waitForTimeout(200)
}
await settle('inbox')
await detect('inbox')

/* 4 · crowded focus — pile blocks onto one morning so dial labels must de-collide */
await page.goto(clockUrl(base, '09:40'))
await ready()
await seed([
  'block 1h for candidate interview today at 10',
  'block 45m for code review today at 9:45',
  'block 30m for sync today at 9:15',
])
await settle('focus-crowded')
await detect('focus-crowded')

/* 4b · one meeting on two calendars with long names (#80): the Week dock card
   names both on one line. At 1280x720, with the names #288's browser check
   used (56 + 51 characters), the line ends in its ellipsis, the card stays
   inside the week and clear of the chat column, and the full names are the
   line's title. Two simulated calendars (only a live one syncs) and one
   simulated pull through the real merge. Shot: week-dock-two-calendars.png */
{
  const label = 'week-dock-two-calendars'
  const WORK = 'Work — shared team calendar for the whole platform group'
  const FAMILY = 'Family and friends and the neighbours on our street'
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto(clockUrl(base, '09:40'))
  await ready()
  /* the calendars and the pull go in one evaluate, as before, so nothing runs between them */
  await whenHydrated(page)
  await page.evaluate(
    ([work, family]) => {
      const cal = (id, name, defaultTag) => ({
        id,
        name,
        who: 'overlap proof',
        provider: 'google',
        kind: 'simulated',
        defaultTag,
      })
      window.__mewConfigure({
        calendars: [cal('proof-work', work, 'work'), cal('proof-family', family, 'private')],
      })
      const at = { title: 'Shared planning', startMin: 20 * 60, endMin: 21 * 60 }
      window.__mewSimulatePull?.([
        { eventId: 'shared-1', calId: 'proof-work', ...at },
        { eventId: 'shared-2', calId: 'proof-family', ...at },
      ])
    },
    [WORK, FAMILY]
  )
  await page.click('.seg2 button:has-text("Week")').catch(() => {})
  await page
    .locator('.nxb-blk', { hasText: 'Shared planning' })
    .first()
    .click()
    .catch(() => {})
  await page
    .locator('.wk-dock .nx-card.dock')
    .scrollIntoViewIfNeeded()
    .catch(() => {})
  await settle(label)
  const dock = await page.evaluate(() => {
    const card = document.querySelector('.wk-dock .nx-card.dock')
    const cm = card?.querySelector('.cm')
    const stage = document.querySelector('.left-stage')?.getBoundingClientRect()
    const chat = document.querySelector('.right-col')?.getBoundingClientRect()
    if (!card || !cm || !stage || !chat) return null
    const r = card.getBoundingClientRect()
    return {
      width: r.width,
      right: r.right,
      stageRight: stage.right,
      chatLeft: chat.left,
      line: cm.textContent ?? '',
      title: cm.getAttribute('title') ?? '',
      cut: cm.scrollWidth > cm.clientWidth + 1,
    }
  })
  await page.screenshot({ path: `${outDir}/${label}.png` })
  const problems = []
  if (!dock) problems.push('the dock card for "Shared planning" did not open')
  else {
    if (!dock.line.includes(`on ${WORK} and ${FAMILY}`))
      problems.push(`the line names the two calendars wrongly: "${dock.line}"`)
    if (dock.right > dock.stageRight + 0.5)
      problems.push(`the card ends ${(dock.right - dock.stageRight).toFixed(0)} px past the week`)
    if (dock.right > dock.chatLeft + 0.5)
      problems.push(`the card runs ${(dock.right - dock.chatLeft).toFixed(0)} px over the chat`)
    if (!dock.cut) problems.push('the line shows whole, so no long pair was tested')
    if (!dock.title.includes(WORK) || !dock.title.includes(FAMILY))
      problems.push(`the line's title lacks a full name: "${dock.title}"`)
  }
  if (problems.length) {
    console.log(`✗ ${label}: ${problems.join('; ')}`)
    findings.push({
      label,
      hits: problems.map((a) => ({ a, b: 'the week', overlap: 'card', at: label })),
    })
  } else {
    console.log(
      `✓ ${label}: the card is ${dock.width.toFixed(0)} px, inside the week and clear of the chat; the line ends in its ellipsis and its title names both`
    )
  }
}

/* 2c · the Week at 720 to 1280 px wide (task 294), 800 px tall, in
   carbon and in white, on a fresh sample week at 11:44. The release walk met
   three looks here:
   F1 · at 900 wide the page links lay over the Fri and Sat day headers, Focus
        over the next-week arrow, Mon and Tue ran past the left edge, Sat under
        the chat, and the foot line was cut at both ends. By centre-hit: every
        piece of the top band (the wordmark, the switch, the page links, the
        chat toggle), every day header, the week's arrows and its foot line
        (where the stage's own scroll brings it) is what shows at its own
        centre; no top-band piece's centre lies on a day
        header, an arrow or a block; and nothing the Week draws runs past the
        stage's edges (where the chat shows, its edge is the stage's).
   F2b · the current 30-minute block (Team standup, 11:30 to 12:00): at the
        middle of its words, on the now line, what shows is the title, not the
        line. That the line crosses the words' ink there is its own check.
   F2a · where a chat card and the Week show together (the chat beside the
        Week), a 45-minute preview ghost keeps its title's ink inside its box,
        as the placed 45-minute block (Lunch, away from screen) does. The ink
        comes from the page's own font metrics (canvas measureText).
   The fold itself: in the Week, under 1236 px, the chat folds behind its
   toggle, and never in Focus (1000 wide). On a stage with no room for the Week
   (a 720 px window, or 1000 with the chat opened) the Week gives way to its
   line alone. In Focus at 800 to 859 with the chat open (task 317), the top
   row keeps each label on one line ("close chat" wrapped to two there), lies
   inside the stage and over nothing of Focus's. */
const FOLD_AT = 1236
/* the Week's line, by what it is true of (round 2): no room in this window, or
   room once the chat that shares the window closes (weekRoom.ts) */
const ROOM_LINE = 'The Week reads best in a wider window. Focus fits this one.'
const FOLD_LINE = 'The Week shows whole with the chat closed.'
const FOLD_WIDTHS = [720, 800, 900, 1000, 1236, 1280]
const FOCUS_CHAT_WIDTHS = [800, 840, 859]
/* what the top row must not lie over in Focus */
const FOCUS_UNDER = '.focus-view button, .focus-now, .focus-row'
const foldPage = await (
  await browser.newContext({ viewport: { width: 1280, height: 800 } })
).newPage()
await foldPage.addInitScript(() => {
  /* a text element's ink, from the font the page draws it in: the line box is
     the element's own (a block with a px line-height), its baseline the strut's */
  window.__ink = (el) => {
    const cs = getComputedStyle(el)
    window.__inkCtx ??= document.createElement('canvas').getContext('2d')
    const ctx = window.__inkCtx
    ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
    const m = ctx.measureText(el.textContent ?? '')
    const r = el.getBoundingClientRect()
    const lh = parseFloat(cs.lineHeight)
    const base =
      r.top +
      (lh - m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2 +
      m.fontBoundingBoxAscent
    return {
      top: base - m.actualBoundingBoxAscent,
      bottom: base + m.actualBoundingBoxDescent,
      left: r.left,
      width: Math.min(m.width, r.width),
      boxTop: r.top,
      boxBottom: r.bottom,
      lh,
    }
  }
  /* the ink against what clips it: the host's inside (its border off) and the
     element's own box (it clips its overflow too) */
  window.__inkInside = (el, host) => {
    const ink = window.__ink(el)
    const h = host.getBoundingClientRect()
    const hs = getComputedStyle(host)
    const top = Math.max(h.top + parseFloat(hs.borderTopWidth), ink.boxTop)
    const bottom = Math.min(h.bottom - parseFloat(hs.borderBottomWidth), ink.boxBottom)
    return {
      text: el.textContent,
      hostH: +h.height.toFixed(2),
      font: `${getComputedStyle(el).fontSize}/${ink.lh}px`,
      above: +(top - ink.top).toFixed(2),
      below: +(ink.bottom - bottom).toFixed(2),
    }
  }
})
const foldErrors = []
foldPage.on('pageerror', (e) => foldErrors.push(String(e)))
await foldPage.goto(clockUrl(base, '11:44'))
await foldPage.waitForSelector('.nx-stage', { timeout: 20000 })
/* quiet hours over the proof's clock hold the engine's own nudges, so the chat
   (and the toggle's count) moves only by the proof's own lines */
await configure(foldPage, {
  hasSeenOnboarding: true,
  themeMode: 'carbon',
  quietHours: { startMin: 9 * 60, endMin: 23 * 60 },
})
await foldPage.waitForSelector('.ob-scrim', { state: 'detached', timeout: 5000 }).catch(() => {})
/* the 45-minute place, today at 15:00 (clear of the sample day's blocks) */
await foldPage.evaluate(() =>
  window.__mewSayScenarios?.([
    {
      name: 'a lunch at three',
      line: 'lunch at three, for 45 minutes',
      places: [
        {
          title: 'Lunch, away from screen',
          tag: 'private',
          dayOffset: 0,
          startMin: 900,
          durationMin: 45,
        },
      ],
    },
  ])
)
const lunchCard = foldPage.locator('.scn-card', { hasText: 'a lunch at three' }).last()
await lunchCard.waitFor({ timeout: 5000 })
await foldPage.click('.seg2 button:has-text("Week")')
await foldPage.waitForSelector('.nxs1', { timeout: 10000 })
const todayCol = `.wk-grid [data-daykey="${SHOOT_DATE}"]`

const FOLD_LOOK = (under) => {
  const shown = (el) =>
    !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
  const name = (el) =>
    (el.getAttribute?.('aria-label') || el.textContent || el.className || el.tagName || '')
      .toString()
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 36)
  const stage = document.querySelector('.left-stage')
  const s = stage.getBoundingClientRect()
  const chat = document.querySelector('#main-chat')
  const toggle = document.querySelector('.main-chat-toggle')
  const week = document.querySelector('.nxs1')
  const line = document.querySelector('[data-week-room]')
  /* the Week stays mounted under its line (round 2, m2): read what lays out */
  const heads = [...document.querySelectorAll('.nxb-dl')].filter(shown)
  const arrows = [...document.querySelectorAll('.week-nav button')].filter(shown)
  const foot = [...document.querySelectorAll('.week-summary')].filter(shown)
  const top = [
    document.querySelector('.brand'),
    ...document.querySelectorAll('.stage-nav button'),
  ].filter(shown)
  const lineParts = line ? [...line.querySelectorAll('span, button')].filter(shown) : []
  const mid = (el) => {
    const r = el.getBoundingClientRect()
    return [r.left + r.width / 2, r.top + r.height / 2]
  }
  const problems = []
  for (const el of [...top, ...heads, ...arrows, ...lineParts]) {
    const [x, y] = mid(el)
    const at = document.elementFromPoint(x, y)
    if (!at || !el.contains(at))
      problems.push(
        `"${name(el)}": its centre (${Math.round(x)}, ${Math.round(y)}) shows ${at ? `"${name(at)}"` : 'nothing (off the window)'}`
      )
  }
  for (const el of top) {
    const [x, y] = mid(el)
    const hit = document
      .elementsFromPoint(x, y)
      .map((e) => e.closest(under))
      .find((e) => e && !e.contains(el) && !el.contains(e))
    if (hit) problems.push(`"${name(el)}" lies over "${name(hit)}"`)
  }
  /* round 2 (m1): each top-row label keeps one line (its text's line boxes) */
  for (const el of top.filter((e) => e.tagName === 'BUTTON')) {
    const range = document.createRange()
    range.selectNodeContents(el)
    const rects = [...range.getClientRects()]
      .filter((r) => r.width > 0 && r.height > 0)
      .sort((a, b) => a.top - b.top)
    let lines = 0
    let bottom = -Infinity
    for (const r of rects) {
      if (r.top >= bottom - 1) lines++
      bottom = r.top >= bottom - 1 ? r.bottom : Math.max(bottom, r.bottom)
    }
    if (lines > 1) problems.push(`"${name(el)}" wraps onto ${lines} lines`)
  }
  for (const el of [...heads, ...arrows, ...foot]) {
    const r = el.getBoundingClientRect()
    if (r.left < s.left - 0.5 || r.right > s.right + 0.5)
      problems.push(
        `"${name(el)}" runs past the stage's ${r.left < s.left - 0.5 ? 'left' : 'right'} edge (${Math.round(r.left)} to ${Math.round(r.right)}; the stage ${Math.round(s.left)} to ${Math.round(s.right)})`
      )
  }
  /* the stage scrolls up and down (a short window; a wrapped top row starts
     the week lower), so the foot line is read where that scroll brings it,
     as a wheel or a focus would; the stage goes back to its top after */
  for (const el of foot) {
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const [x, y] = mid(el)
    const at = document.elementFromPoint(x, y)
    if (!at || !el.contains(at))
      problems.push(
        `"${name(el)}": scrolled into view, its centre (${Math.round(x)}, ${Math.round(y)}) shows ${at ? `"${name(at)}"` : 'nothing (off the window)'}`
      )
  }
  stage.scrollTop = 0
  stage.scrollLeft = 0
  const nav = document.querySelector('.stage-nav')
  const seg = document.querySelector('.stage-nav .seg2')
  const wn = document.querySelector('.week-nav')
  const wnBox = wn
    ? [...wn.querySelectorAll('button')].reduce(
        (b, el) => {
          const r = el.getBoundingClientRect()
          return [Math.min(b[0], r.left), Math.max(b[1], r.right)]
        },
        [Infinity, -Infinity]
      )
    : null
  const col = document.querySelector('.wk-grid .nxb-col')
  return {
    problems,
    chatShown: shown(chat),
    toggle: shown(toggle) ? toggle.textContent.trim() : null,
    week: shown(week),
    line: shown(line),
    lineText: shown(line) ? (line.querySelector('span')?.textContent ?? '').trim() : null,
    lineButton: shown(line) ? (line.querySelector('button')?.textContent ?? '').trim() : null,
    geometry: {
      stage: `${s.left.toFixed(1)}..${s.right.toFixed(1)} (${stage.offsetWidth} offset, ${stage.clientWidth} client)`,
      nav: nav
        ? `${nav.getBoundingClientRect().left.toFixed(1)}..${nav.getBoundingClientRect().right.toFixed(1)} x ${nav.getBoundingClientRect().top.toFixed(1)}..${nav.getBoundingClientRect().bottom.toFixed(1)}`
        : 'none',
      seg: seg
        ? `${seg.getBoundingClientRect().width.toFixed(1)}x${seg.getBoundingClientRect().height.toFixed(2)}`
        : 'none',
      links: top
        .filter((el) => el.classList.contains('navlink'))
        .map((el) => `${el.textContent.trim()}=${el.getBoundingClientRect().width.toFixed(1)}`)
        .join(' '),
      weekNav: wnBox
        ? `${wnBox[0].toFixed(1)}..${wnBox[1].toFixed(1)} top ${wn.getBoundingClientRect().top.toFixed(1)}`
        : 'none',
      block: week
        ? `${week.getBoundingClientRect().left.toFixed(1)}..${week.getBoundingClientRect().right.toFixed(1)} top ${week.getBoundingClientRect().top.toFixed(1)}`
        : 'none',
      heads: heads.length ? `top ${heads[0].getBoundingClientRect().top.toFixed(1)}` : 'none',
      columnH: col ? col.getBoundingClientRect().height.toFixed(2) : 'none',
    },
  }
}
const UNDER = '.nxb-dl, .week-nav button, .nxb-blk, .week-summary, [data-week-room]'

const NOW_TITLE = () => {
  const tile = document.querySelector('.nxs1 .nxb-blk.now')
  const line = document.querySelector('.nxs1 .nxb-now')
  if (!tile || !line)
    return { premise: `${tile ? 'a' : 'no'} current block, ${line ? 'a' : 'no'} now line` }
  const t = tile.querySelector('.tt') ?? tile.querySelector('.t')
  const ink = window.__ink(t)
  const l = line.getBoundingClientRect()
  const tb = tile.getBoundingClientRect()
  const y = l.top + l.height / 2
  const x = ink.left + ink.width / 2
  const at = document.elementFromPoint(x, y)
  return {
    title: t.textContent,
    crosses: y >= ink.top && y <= ink.bottom,
    shows:
      x < 0 || x > innerWidth
        ? 'nothing (the block is off the window)'
        : !at
          ? 'nothing'
          : at.closest('.nxb-now')
            ? 'the now line'
            : t.contains(at)
              ? 'the title'
              : at.className || at.tagName,
    at: `${x.toFixed(1)}, ${y.toFixed(2)}`,
    inkBand: `${(ink.top - tb.top).toFixed(2)}..${(ink.bottom - tb.top).toFixed(2)} of a ${tb.height.toFixed(2)} px tile`,
    inside: window.__inkInside(t, tile),
  }
}

const foldProblems = (label, problems) => {
  if (problems.length) {
    console.log(`✗ ${label}: ${problems.join('; ')}`)
    findings.push({
      label,
      hits: problems.map((a) => ({ a, b: 'the Week', overlap: 'fold', at: label })),
    })
  } else console.log(`✓ ${label}`)
}

let mewLines = 0
for (const theme of ['carbon', 'white']) {
  await configure(foldPage, { themeMode: theme })
  for (const width of FOLD_WIDTHS) {
    const label = `week-fold-${width}-${theme}`
    await foldPage.setViewportSize({ width, height: 800 })
    /* two lines of MEW's own at each width, so a folded chat's toggle carries
       a count that grows (the nav at its widest by the last widths) */
    if (theme === 'carbon') {
      mewLines += 2
      await foldPage.evaluate((n) => {
        window.__mewSay?.(`a line of MEW's own, ${n} (proof)`)
        window.__mewSay?.(`a line of MEW's own, ${n + 1} (proof)`)
      }, mewLines - 1)
    }
    await settle(label, foldPage)
    const r = await foldPage.evaluate(FOLD_LOOK, UNDER)
    const problems = [...r.problems]
    const folds = width < FOLD_AT
    if (folds && (r.chatShown || r.toggle === null))
      problems.push(
        `the chat ${r.chatShown ? 'shows beside the Week' : 'is gone with no toggle'} under ${FOLD_AT} px`
      )
    if (!folds && (!r.chatShown || r.toggle !== null))
      problems.push(`the chat does not show beside the Week at ${width} px`)
    if (width === 720 && (r.week || !r.line))
      problems.push(
        `the Week ${r.week ? 'still draws' : 'is gone'} and its line ${r.line ? 'shows' : 'is missing'} (the Week gives way to its line alone here)`
      )
    if (width === 720 && r.line && (r.lineText !== ROOM_LINE || r.lineButton !== 'Focus view'))
      problems.push(
        `at 720 with the chat folded the line reads "${r.lineText}" with "${r.lineButton}" (no window this wide holds the Week)`
      )
    if (width > 720 && (!r.week || r.line))
      problems.push(
        `the Week ${r.week ? 'draws' : 'does not draw'} and its room line ${r.line ? 'shows' : 'does not'} at ${width} px`
      )
    if (theme === 'carbon')
      console.log(
        `  ${label} geometry: ${JSON.stringify(r.geometry)} toggle=${JSON.stringify(r.toggle)}`
      )
    foldProblems(label, problems)
    await foldPage.screenshot({ path: `${outDir}/${label}.png` })

    /* F2b, wherever the Week draws today's column */
    if (r.week && (await foldPage.locator(todayCol).count())) {
      const now = await foldPage.evaluate(NOW_TITLE)
      const nowProblems = []
      if (now.premise) nowProblems.push(`premise: ${now.premise}`)
      else {
        if (!now.crosses)
          nowProblems.push(
            `premise: the now line (${now.at}) misses the words' ink (${now.inkBand})`
          )
        if (now.shows !== 'the title')
          nowProblems.push(
            `at the middle of "${now.title}" on the now line (${now.at}) shows ${now.shows}`
          )
        if (now.inside.above > 0.25 || now.inside.below > 0.25)
          nowProblems.push(
            `"${now.title}" ink runs ${now.inside.above} px over its tile's top and ${now.inside.below} px under its bottom`
          )
      }
      console.log(`  now-title-${width}-${theme}: ${JSON.stringify(now)}`)
      foldProblems(`now-title-${width}-${theme}`, nowProblems)
      const tile = await foldPage.locator('.nxs1 .nxb-blk.now').boundingBox()
      if (tile)
        await foldPage.screenshot({
          path: `${outDir}/now-title-${width}-${theme}.png`,
          clip: {
            x: Math.max(0, tile.x - 40),
            y: Math.max(0, tile.y - 30),
            width: tile.width + 80,
            height: tile.height + 60,
          },
        })
    }

    /* F2a, where a chat card and the Week show together */
    if (r.week && r.chatShown && (await foldPage.locator(todayCol).count())) {
      await lunchCard.hover()
      const ghostSel = `${todayCol} .wk-preview-ghost[data-ghost="add"]`
      const drawn = await foldPage
        .waitForSelector(ghostSel, { timeout: 3000 })
        .then(() => true)
        .catch(() => false)
      const ghostProblems = []
      if (!drawn)
        ghostProblems.push(
          "premise: no preview ghost on today's column while the card is pointed at"
        )
      else {
        const inks = await foldPage.evaluate((sel) => {
          const ghost = document.querySelector(sel)
          const placed = [...document.querySelectorAll('.nxs1 .nxb-blk')].find((b) =>
            b.textContent.includes('Lunch, away from screen')
          )
          return {
            ghost: window.__inkInside(ghost.querySelector('.wk-preview-title'), ghost),
            placed: placed
              ? window.__inkInside(
                  placed.querySelector('.tt') ?? placed.querySelector('.t'),
                  placed
                )
              : null,
          }
        }, ghostSel)
        console.log(`  ghost-title-${width}-${theme}: ${JSON.stringify(inks)}`)
        if (!inks.placed) ghostProblems.push('premise: no placed Lunch block to hold it against')
        else if (inks.placed.above > 0.25 || inks.placed.below > 0.25)
          ghostProblems.push(
            `premise: the placed block's title is cut too (${inks.placed.above} / ${inks.placed.below} px)`
          )
        if (Math.abs(inks.ghost.hostH - (inks.placed?.hostH ?? 0)) > 0.5)
          ghostProblems.push(
            `the ghost is ${inks.ghost.hostH} px tall, the placed block ${inks.placed?.hostH} px`
          )
        if (inks.ghost.above > 0.25 || inks.ghost.below > 0.25)
          ghostProblems.push(
            `the ghost's "${inks.ghost.text}" ink runs ${inks.ghost.above} px over its box's inside and ${inks.ghost.below} px under it`
          )
        const g = await foldPage.locator(ghostSel).boundingBox()
        if (g)
          await foldPage.screenshot({
            path: `${outDir}/ghost-title-${width}-${theme}.png`,
            clip: {
              x: Math.max(0, g.x - 40),
              y: Math.max(0, g.y - 150),
              width: g.width + 80,
              height: g.height + 180,
            },
          })
      }
      foldProblems(`ghost-title-${width}-${theme}`, ghostProblems)
      await foldPage.mouse.move(2, 2)
      await foldPage.waitForSelector(ghostSel, { state: 'detached', timeout: 3000 }).catch(() => {})
    }
  }

  /* Focus at 1000 keeps its chat beside it: the fold is the Week's alone */
  await foldPage.setViewportSize({ width: 1000, height: 800 })
  await foldPage.click('.seg2 button:has-text("Focus")')
  await settle(`focus-1000-${theme}`, foldPage)
  const focus = await foldPage.evaluate(FOLD_LOOK, UNDER)
  foldProblems(
    `focus-1000-${theme}`,
    focus.chatShown && focus.toggle === null ? [] : ['the chat folds in Focus at 1000 px']
  )
  await foldPage.screenshot({ path: `${outDir}/focus-1000-${theme}.png` })

  /* back in the Week at 1000 with the chat opened: no room, so the line alone */
  await foldPage.click('.seg2 button:has-text("Week")')
  await settle(`week-fold-1000-back-${theme}`, foldPage)
  const opened = await foldPage
    .locator('.main-chat-toggle')
    .click({ timeout: 2000 })
    .then(() => true)
    .catch(() => false)
  const openProblems = []
  if (!opened) openProblems.push('no chat toggle to open in the Week at 1000 px')
  else {
    await settle(`week-fold-1000-chat-open-${theme}`, foldPage)
    const o = await foldPage.evaluate(FOLD_LOOK, UNDER)
    openProblems.push(...o.problems)
    if (!o.chatShown) openProblems.push('the toggle did not open the chat')
    if (o.week || !o.line)
      openProblems.push(
        `with the chat open the Week ${o.week ? 'still draws' : 'is gone'} and its line ${o.line ? 'shows' : 'is missing'}`
      )
    /* round 2: closing the chat gives this window the Week, so the line says
       that, and its button closes the chat (the fold's toggle, in the line) */
    if (o.line && (o.lineText !== FOLD_LINE || o.lineButton !== 'close chat'))
      openProblems.push(
        `with the chat open the line reads "${o.lineText}" with "${o.lineButton}", not "${FOLD_LINE}" with "close chat"`
      )
    await foldPage.screenshot({ path: `${outDir}/week-fold-1000-chat-open-${theme}.png` })
    const closed = await foldPage
      .locator('[data-week-room] button', { hasText: 'close chat' })
      .click({ timeout: 2000 })
      .then(() => true)
      .catch(() => false)
    if (!closed) {
      openProblems.push('the line has no "close chat" to tap')
      await foldPage.locator('.main-chat-toggle').click()
    } else {
      await settle(`week-fold-1000-chat-closed-${theme}`, foldPage)
      const c = await foldPage.evaluate(FOLD_LOOK, UNDER)
      openProblems.push(...c.problems)
      if (c.chatShown || !c.week || c.line)
        openProblems.push(
          `after "close chat" the chat ${c.chatShown ? 'still shows' : 'folds'}, the Week ${c.week ? 'draws' : 'does not draw'} and the line ${c.line ? 'still shows' : 'is gone'}`
        )
    }
  }
  foldProblems(`week-fold-1000-chat-open-${theme}`, openProblems)

  /* task 317: Focus at 800 to 859 with the chat open beside it */
  await foldPage.setViewportSize({ width: FOCUS_CHAT_WIDTHS[0], height: 800 })
  await foldPage.click('.seg2 button:has-text("Focus")')
  await settle(`focus-${FOCUS_CHAT_WIDTHS[0]}-${theme}`, foldPage)
  if ((await foldPage.locator('.main-chat-toggle').getAttribute('aria-expanded')) !== 'true')
    await foldPage.locator('.main-chat-toggle').click()
  for (const width of FOCUS_CHAT_WIDTHS) {
    const label = `focus-${width}-chat-open-${theme}`
    await foldPage.setViewportSize({ width, height: 800 })
    await settle(label, foldPage)
    const f = await foldPage.evaluate(FOLD_LOOK, FOCUS_UNDER)
    const problems = [...f.problems]
    if (!f.chatShown) problems.push('the chat is not open beside Focus')
    /* the top row stays on the stage: no label runs past its left or right */
    const outside = await foldPage.evaluate(() => {
      const s = document.querySelector('.left-stage').getBoundingClientRect()
      return [...document.querySelectorAll('.stage-nav button')]
        .filter((el) => el.getClientRects().length)
        .map((el) => [el.textContent.trim(), el.getBoundingClientRect()])
        .filter(([, r]) => r.left < s.left - 0.5 || r.right > s.right + 0.5)
        .map(
          ([text, r]) =>
            `"${text}" runs past the stage (${Math.round(r.left)} to ${Math.round(r.right)}; the stage ${Math.round(s.left)} to ${Math.round(s.right)})`
        )
    })
    problems.push(...outside)
    if (theme === 'carbon') console.log(`  ${label} geometry: ${JSON.stringify(f.geometry)}`)
    foldProblems(label, problems)
    await foldPage.screenshot({ path: `${outDir}/${label}.png` })
  }
  await foldPage.locator('.main-chat-toggle').click()
  await foldPage.click('.seg2 button:has-text("Week")')
  await foldPage.setViewportSize({ width: 1280, height: 800 })
}
foldProblems(
  'week-fold page errors',
  foldErrors.map((e) => `page error: ${e.slice(0, 160)}`)
)

await browser.close()

/* the ring net must have ENGAGED on the dial states — if a design drop renames
   .clk-center or restyles the ring circles, the detector would silently skip
   instead of measuring, and "0 collisions" would be a lie. Silence is failure. */
if (ringEngagements === 0) {
  console.log('✗ ring-clearance net never engaged — .clk-center / inner-ring selector drift?')
  findings.push({
    label: 'ring-net-engagement',
    hits: [{ a: 'ring net', b: 'dial states', overlap: 'never engaged', at: '-' }],
  })
} else {
  console.log(`✓ ring-clearance net engaged on ${ringEngagements} dial state(s)`)
}

const total = findings.reduce((n, f) => n + f.hits.length, 0)
console.log(
  `\n${total === 0 ? '✓' : '✗'} overlap guard: ${total} collision(s) across ${findings.length} states → ${outDir}`
)
if (total > 0) process.exit(1)
