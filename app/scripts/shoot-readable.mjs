/* Readable text (task 89, A and B), measured from pixels in both themes.

   A · Each line the owner's-eye walk of the RC measured under 4.5:1, and the group
       heads of the thread box and the search palette, is shot twice at 2x: as drawn,
       and with its own text made transparent. The pixels that change are the text.
       Each one's contrast is read against the same pixel without the text, and the
       line's figure is the 98th percentile: a glyph's core, past its anti-aliased
       edge. Under 4.5:1 fails. A known line calibrates the method first: a title in
       --ink must read close to its tokens' own ratio.
   B · In every state shot, every visible text run is 10 px or more as drawn: its font
       size times the scale it is drawn at (an SVG label's screen matrix, a transformed
       box's ratio). Under 10 px fails, and the line names the run.
   C · Room for the glyphs (task 89, round 2), from pixels at 2x. Each one-line Week
       tile in view, at 1440x900 and 1280x720: its title is painted one vivid colour
       and shot as drawn and with nothing clipping it up or down; the two must show
       the same glyph height (none cut), and the glyphs sit 0.5 px or more inside the
       tile. The first-run dial: 'MIN LEFT' clears the needle's hub by 4 px or more
       and does not touch the ring.
   D · A Week tile 12 to 31 px tall whose time wrapped out of it (task 89, round 3)
       shows none of it: the time is painted one vivid colour and shot as drawn and
       with no text; not one pixel inside the tile changes. At 1440x900 and 1280x720.
   E · Two Week tiles back to back in one lane, the first 30 minutes or longer, leave
       1 px or more of clear space between them (round 3). At both sizes.
   C, D and E read the seeded week with eight blocks added the way round 3's check
   added them (blocks of 75 to 80 minutes, two that overlap, three half hours back to
   back): the seed has no tile of those heights.
   Shots: shots/readable/<state>-<theme>.png.
   Usage: node scripts/shoot-readable.mjs [baseUrl] */

import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { findChromium } from './lib/chromium.mjs'
import { clockUrl, shootDay } from './lib/shootClock.mjs'

const base = process.argv[2] ?? 'http://localhost:5199'
const outDir = path.resolve('shots/readable')
mkdirSync(outDir, { recursive: true })

const MIN_RATIO = 4.5
const MIN_PX = 10
const SCALE = 2

const browser = await chromium.launch({ executablePath: findChromium(), args: ['--disable-gpu'] })
/* bypassCSP: the proof hides a line's text with an inline style; the app's own CSP
   allows none, and nothing the app runs depends on that */
const ctx = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: SCALE,
  bypassCSP: true,
})
const page = await ctx.newPage()
const pageErrors = []
page.on('pageerror', (e) => {
  pageErrors.push(e.message)
  console.log('PAGE ERROR:', e.message)
})

/* the png is read on a blank page's canvas (no decoder in the tree) */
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

const fails = []
const check = (ok, msg) => {
  console.log(`${ok ? '✓' : '✗'} ${msg}`)
  if (!ok) fails.push(msg)
  return ok
}

/* wait out every finite animation (entrances, fades); an endless one never blocks */
const settle = async () => {
  for (let i = 0; i < 40; i++) {
    const busy = await page.evaluate(
      () =>
        document
          .getAnimations()
          .filter(
            (a) =>
              a.playState === 'running' && a.effect?.getComputedTiming().iterations !== Infinity
          ).length
    )
    if (!busy) break
    await page.waitForTimeout(100)
  }
  await page.waitForTimeout(150)
}

const boot = async (t) => {
  await page.goto(clockUrl(base, t))
  await page.waitForSelector('.nx-stage', { timeout: 15000 })
  await page.evaluate(() => window.__mewConfigure?.({ hasSeenOnboarding: true }))
  await page.waitForSelector('.ob-scrim', { state: 'detached', timeout: 5000 }).catch(() => {})
}

const theme = async (mode) => {
  await page.evaluate((m) => window.__mewConfigure?.({ themeMode: m }), mode)
  await settle()
}

/** A: the contrast of one element's own text, from pixels (see the header) */
const contrastOf = async (el) => {
  await el.scrollIntoViewIfNeeded().catch(() => {})
  const box = await el.boundingBox()
  if (!box) return null
  const vp = page.viewportSize()
  const x = Math.max(0, Math.floor(box.x) - 1)
  const y = Math.max(0, Math.floor(box.y) - 1)
  const clip = {
    x,
    y,
    width: Math.min(vp.width, Math.ceil(box.x + box.width) + 1) - x,
    height: Math.min(vp.height, Math.ceil(box.y + box.height) + 1) - y,
  }
  if (clip.width < 2 || clip.height < 2) return null
  const drawn = await page.screenshot({ clip })
  await el.evaluate((n) => {
    n.dataset.readableHide = n.getAttribute('style') ?? ''
    for (const prop of ['color', '-webkit-text-fill-color', 'fill'])
      n.style.setProperty(prop, 'transparent', 'important')
    n.style.setProperty('text-shadow', 'none', 'important')
  })
  const bare = await page.screenshot({ clip })
  await el.evaluate((n) => {
    const was = n.dataset.readableHide
    if (was) n.setAttribute('style', was)
    else n.removeAttribute('style')
    delete n.dataset.readableHide
  })
  const [a, b] = await Promise.all([pixels(drawn), pixels(bare)])
  const found = []
  for (let i = 0; i < a.length; i += 4) {
    if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) < 12)
      continue
    found.push(ratio(lum(a[i], a[i + 1], a[i + 2]), lum(b[i], b[i + 1], b[i + 2])))
  }
  if (found.length < 8) return null
  found.sort((p, q) => p - q)
  return { ratio: found[Math.floor(0.98 * (found.length - 1))], pixels: found.length }
}

/** A: the first few visible matches of a selector; the lowest of them is the line's figure */
const measure = async (label, sel, { take = 3, need = true } = {}) => {
  const all = page.locator(sel)
  const n = await all.count()
  const seen = []
  for (let i = 0; i < n && seen.length < take; i++) {
    const el = all.nth(i)
    if (!(await el.isVisible())) continue
    const text = ((await el.textContent()) ?? '').trim()
    if (!text) continue
    const got = await contrastOf(el)
    if (got) seen.push({ text, ...got })
  }
  if (!seen.length) {
    if (need) check(false, `${label}: nothing visible to measure (${sel})`)
    return null
  }
  const low = seen.reduce((p, q) => (q.ratio < p.ratio ? q : p))
  check(
    low.ratio >= MIN_RATIO,
    `${label}: ${low.ratio.toFixed(2)}:1 at its lowest ("${low.text.slice(0, 32)}", ${seen.length} measured)`
  )
  return low.ratio
}

/** B: every visible text run in the page, as drawn, at MIN_PX or more */
const SMALL_TEXT = (min) => {
  const out = []
  const vw = innerWidth
  const vh = innerHeight
  const hidden = (el) => {
    for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
      const s = getComputedStyle(n)
      if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return true
    }
    return false
  }
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    const text = t.textContent.trim()
    const el = t.parentElement
    if (!text || !el || ['SCRIPT', 'STYLE', 'NOSCRIPT', 'TITLE'].includes(el.tagName)) continue
    const range = document.createRange()
    range.selectNodeContents(t)
    const r = range.getBoundingClientRect()
    if (r.width < 1 || r.height < 1 || r.right < 0 || r.bottom < 0 || r.left > vw || r.top > vh)
      continue
    if (hidden(el)) continue
    let px = parseFloat(getComputedStyle(el).fontSize)
    if (el instanceof SVGElement) {
      const m = el.getScreenCTM()
      if (m) px *= Math.hypot(m.a, m.b)
    } else {
      /* a CSS transform on the way up: the drawn box over the laid-out one. Only
         where one is: offsetWidth is whole pixels, so a narrow tile 49.4 px wide
         would read as drawn at 0.988 */
      let moved = false
      for (let a = el; a && !moved; a = a.parentElement)
        moved = getComputedStyle(a).transform !== 'none'
      const box = el.getBoundingClientRect()
      if (moved && el.offsetWidth > 0 && Math.abs(box.width / el.offsetWidth - 1) > 0.01)
        px *= box.width / el.offsetWidth
    }
    if (px < min - 0.05) {
      const cls = typeof el.className === 'string' ? el.className.split(' ')[0] : ''
      out.push(
        `"${text.slice(0, 24)}" ${px.toFixed(1)} px (${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''})`
      )
    }
  }
  return out
}

/** C: the device pixels an element's own paint owns inside clip (at `scale`): the
    element painted vivid (so it shows on any background), then with `hide` applied.
    `deep` paints its descendants too. */
const VIVID = {
  color: '#ff00ff',
  '-webkit-text-fill-color': '#ff00ff',
  fill: '#ff00ff',
  opacity: '1',
}
const NO_TEXT = {
  color: 'transparent',
  '-webkit-text-fill-color': 'transparent',
  fill: 'transparent',
}
const inkOf = async (
  on,
  el,
  clip,
  { hide = NO_TEXT, paint = VIVID, deep = false, scale = SCALE } = {}
) => {
  const style = (props) =>
    el.evaluate(
      (n, [p, d]) => {
        for (const m of d ? [n, ...n.querySelectorAll('*')] : [n]) {
          if (m.dataset.inkWas === undefined) m.dataset.inkWas = m.getAttribute('style') ?? ''
          for (const [k, v] of Object.entries(p)) m.style.setProperty(k, v, 'important')
        }
      },
      [props, deep]
    )
  await style(paint)
  const drawn = await on.screenshot({ clip })
  await style(hide)
  const bare = await on.screenshot({ clip })
  await el.evaluate((n) => {
    for (const m of [n, ...n.querySelectorAll('[data-ink-was]')]) {
      const was = m.dataset.inkWas
      if (was === undefined) continue
      if (was) m.setAttribute('style', was)
      else m.removeAttribute('style')
      delete m.dataset.inkWas
    }
  })
  const [a, b] = await Promise.all([pixels(drawn), pixels(bare)])
  const w = Math.round(clip.width * scale)
  const out = []
  for (let i = 0; i < a.length; i += 4) {
    if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) < 12)
      continue
    out.push([(i / 4) % w, Math.floor(i / 4 / w)])
  }
  return out
}
const rowsOf = (pts) => {
  if (!pts.length) return null
  const ys = pts.map(([, y]) => y)
  const lo = Math.min(...ys)
  const hi = Math.max(...ys)
  return { lo, hi, h: hi - lo + 1 }
}
const nearest = (a, b, scale = SCALE) => {
  let best = Infinity
  for (const [x1, y1] of a)
    for (const [x2, y2] of b) best = Math.min(best, (x1 - x2) ** 2 + (y1 - y2) ** 2)
  return Math.sqrt(best) / scale
}

/** C: every one-line Week tile in view keeps its title's glyphs whole and inside it */
const glyphRoom = async (label, on) => {
  const tiles = on.locator('.nxb-blk.thin')
  const vp = on.viewportSize()
  let worstCut = 0
  let least = { clear: Infinity, text: '' }
  let n = 0
  for (let i = 0; i < (await tiles.count()); i++) {
    const tile = tiles.nth(i)
    const title = tile.locator('.t')
    if (!(await title.count()) || !(await tile.isVisible())) continue
    /* a line that shows its start time (.t.timed) holds the title in .tt: its ink is the
       title's, and a time that wrapped onto the hidden line is not (task 89) */
    const words = (await title.locator('.tt').count()) ? title.locator('.tt') : title
    const box = await tile.boundingBox()
    if (!box || box.y < 60 || box.y + box.height > vp.height - 4) continue
    const clip = {
      x: Math.max(0, Math.floor(box.x) - 2),
      y: Math.floor(box.y) - 8,
      width: Math.ceil(box.width) + 4,
      height: Math.ceil(box.height) + 16,
    }
    const drawn = rowsOf(await inkOf(on, words, clip, { deep: true }))
    /* the same title with nothing clipping it up or down (it still ends in its
       ellipsis across) */
    await tile.evaluate((t) => {
      for (const [m, props] of [
        [t, { overflow: 'visible', 'z-index': '60' }],
        [t.querySelector('.t'), { 'overflow-x': 'clip', 'overflow-y': 'visible' }],
      ]) {
        m.dataset.roomWas = m.getAttribute('style') ?? ''
        for (const [k, v] of Object.entries(props)) m.style.setProperty(k, v, 'important')
      }
    })
    const free = rowsOf(await inkOf(on, words, clip, { deep: true }))
    await tile.evaluate((t) => {
      for (const m of [t, t.querySelector('.t')]) {
        if (m.dataset.roomWas) m.setAttribute('style', m.dataset.roomWas)
        else m.removeAttribute('style')
        delete m.dataset.roomWas
      }
    })
    if (!drawn || !free) continue
    n++
    const text = ((await words.textContent()) ?? '').trim()
    worstCut = Math.max(worstCut, free.h - drawn.h)
    const top = (box.y - clip.y) * SCALE
    const bottom = (box.y + box.height - clip.y) * SCALE
    const clear = Math.min(drawn.lo - top, bottom - (drawn.hi + 1)) / SCALE
    if (clear < least.clear) least = { clear, text }
  }
  check(
    n > 0 && worstCut <= 1 && least.clear >= 0.5,
    n
      ? `${label}: ${n} one-line tiles, every title whole (the most any loses: ${worstCut} device px), its glyphs ${least.clear.toFixed(2)} px or more inside the tile ("${least.text.slice(0, 24)}")`
      : `${label}: no one-line tile in view to measure`
  )
}

/* the rows round 3's check added: days after the pinned Wednesday, minutes */
const SHORT = [
  ['Planning review — Q4 gaps', 0, 19 * 60, 20 * 60 + 15],
  ['Budget call with Jo', 3, 13 * 60, 14 * 60 + 15],
  ['Letters and parcels', 4, 12 * 60, 13 * 60 + 20],
  ['Call with the bank', 2, 14 * 60, 14 * 60 + 30],
  ['Quick notes', 2, 14 * 60 + 30, 15 * 60],
  ['Stretch', 2, 15 * 60, 15 * 60 + 30],
  ['Pairing on Jupyter', 1, 18 * 60, 19 * 60 + 15],
  ['Yoga, quiet', 1, 18 * 60 + 30, 19 * 60 + 45],
]
const keyOf = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
/** the Week at 11:09 with SHORT in the stored week (copies of a seeded block of the
    owner's), loaded again */
const weekWithShortTiles = async (on, mode) => {
  const rows = SHORT.map(([title, plus, startMin, endMin]) => {
    const d = shootDay()
    d.setDate(d.getDate() + plus)
    return { title, dayKey: keyOf(d), startMin, endMin }
  })
  await on.evaluate(
    (rows) =>
      new Promise((done, fail) => {
        const open = indexedDB.open('mew')
        open.onerror = () => fail(open.error)
        open.onsuccess = () => {
          const db = open.result
          const all = db.transaction('blocks').objectStore('blocks').getAll()
          all.onsuccess = () => {
            const proto = all.result.find((b) => !b.external && !b.rrule && b.status === 'open')
            const { external: _e, recurringBlockId: _r, rrule: _rr, ...own } = proto
            const tx = db.transaction('blocks', 'readwrite')
            rows.forEach((r, i) =>
              tx.objectStore('blocks').put({
                ...own,
                ...r,
                id: `readable-short-${i}`,
                status: 'open',
                protected: false,
                calendarRefs: [],
              })
            )
            tx.oncomplete = () => {
              db.close()
              done()
            }
            tx.onerror = () => fail(tx.error)
          }
        }
      }),
    rows
  )
  await on.goto(clockUrl(base, '11:09'))
  await on.waitForSelector('.nx-stage', { timeout: 15000 })
  await on.evaluate((m) => window.__mewConfigure?.({ hasSeenOnboarding: true, themeMode: m }), mode)
  await on.waitForSelector('.ob-scrim', { state: 'detached', timeout: 5000 }).catch(() => {})
  await on.click('.seg2 button:has-text("Week")')
  await on.waitForSelector('.nxb-hl')
  await on.waitForTimeout(800)
  const shown = await on.evaluate(
    (titles) =>
      titles.filter((t) =>
        [...document.querySelectorAll('.nxb-blk')].some((b) =>
          (b.getAttribute('aria-label') ?? '').startsWith(`${t}, `)
        )
      ).length,
    SHORT.map(([t]) => t)
  )
  check(shown === SHORT.length, `the round-3 rows in the Week: ${shown} of ${SHORT.length}`)
}

/** D: a tile 12 to 31 px tall whose time wrapped past its right edge shows none of it */
const hiddenTime = async (label, on) => {
  const tiles = on.locator('.nxb-blk')
  const vp = on.viewportSize()
  let n = 0
  let worst = { ink: 0, text: '' }
  for (let i = 0; i < (await tiles.count()); i++) {
    const tile = tiles.nth(i)
    const time = tile.locator('.m')
    if (!(await time.count()) || !(await tile.isVisible())) continue
    const box = await tile.boundingBox()
    if (!box || box.height < 12 || box.height > 31) continue
    if (box.y < 60 || box.y + box.height > vp.height - 4) continue
    /* the time took a column of its own: it is the line the tile hides */
    const hides = await tile.evaluate(
      (t) => t.querySelector('.m').offsetLeft > t.querySelector('.t').offsetLeft + 1
    )
    if (!hides) continue
    n++
    const x = Math.ceil(box.x)
    const y = Math.ceil(box.y)
    const clip = {
      x,
      y,
      width: Math.floor(box.x + box.width) - x,
      height: Math.floor(box.y + box.height) - y,
    }
    const ink = (await inkOf(on, time, clip)).length
    if (ink > worst.ink)
      worst = { ink, text: ((await tile.locator('.t').textContent()) ?? '').trim() }
  }
  check(
    n > 0 && worst.ink === 0,
    n
      ? `${label}: ${n} tile(s) 12 to 31 px tall hide their time, ${worst.ink ? `and "${worst.text.slice(0, 24)}" shows ${worst.ink} device px of it` : 'and none shows a pixel of it'}`
      : `${label}: no tile in view hides its time`
  )
}

/** E: two tiles back to back in one lane leave clear space between them */
const backToBack = async (label, on) => {
  const pairs = await on.evaluate(() => {
    const min = (s) => {
      const [h, m] = s.split(':').map(Number)
      return h * 60 + m
    }
    const out = []
    for (const col of document.querySelectorAll('.nxb-col')) {
      const tiles = [...col.querySelectorAll('.nxb-blk')].flatMap((t) => {
        const said = t.getAttribute('aria-label') ?? ''
        const at = said.match(/, (\d{1,2}:\d{2}) to (\d{1,2}:\d{2})/)
        return at
          ? [{ r: t.getBoundingClientRect(), start: min(at[1]), end: min(at[2]), said }]
          : []
      })
      for (const a of tiles)
        for (const b of tiles)
          if (
            a !== b &&
            a.end === b.start &&
            a.end - a.start >= 30 &&
            a.r.left < b.r.right &&
            b.r.left < a.r.right
          )
            out.push({ gap: b.r.top - a.r.bottom, names: `${a.said} | ${b.said}` })
    }
    return out
  })
  const least = pairs.reduce((m, p) => (p.gap < m.gap ? p : m), { gap: Infinity, names: '' })
  check(
    pairs.length > 0 && least.gap >= 1,
    pairs.length
      ? `${label}: ${pairs.length} back-to-back pair(s), the least clear space ${least.gap.toFixed(2)} px (${least.names.slice(0, 60)})`
      : `${label}: no back-to-back pair in view`
  )
}

const sizes = async (label, on = page) => {
  const small = await on.evaluate(SMALL_TEXT, MIN_PX)
  check(
    small.length === 0,
    small.length
      ? `${label}: ${small.length} text run(s) under ${MIN_PX} px: ${[...new Set(small)].slice(0, 8).join('; ')}`
      : `${label}: every visible text run is ${MIN_PX} px or more`
  )
}

/** C: the first-run dial's caption clears the needle's hub and the ring */
const dialRoom = async (mode, on) => {
  const art = await on.locator('.ob-art').first().boundingBox()
  const clip = {
    x: Math.floor(art.x),
    y: Math.floor(art.y),
    width: Math.ceil(art.width),
    height: Math.ceil(art.height),
  }
  const svg = '.ob-art-svg'
  const cap = await inkOf(on, on.locator('.ob-art-cap'), clip)
  const hub = await inkOf(on, on.locator(`${svg} circle[r="4"]`).first(), clip, {
    hide: { fill: 'transparent' },
    paint: { fill: '#ff00ff' },
  })
  const ring = await inkOf(on, on.locator(`${svg} circle[r="34"]`).first(), clip, {
    hide: { stroke: 'transparent' },
    paint: { stroke: '#ff00ff', opacity: '1' },
  })
  const toHub = nearest(cap, hub)
  const toRing = nearest(cap, ring)
  check(
    cap.length > 0 && hub.length > 0 && toHub >= 4 && toRing > 0.5,
    `${mode} onboarding dial: 'MIN LEFT' is ${toHub.toFixed(2)} px from the needle's hub (4 or more) and ${toRing.toFixed(2)} px from the ring`
  )
}

/* B on a fresh profile: the first-run tour's three cards and its three guided steps */
const onboarding = async (mode) => {
  const fresh = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: SCALE,
  })
  const tour = await fresh.newPage()
  tour.on('pageerror', (e) => pageErrors.push(e.message))
  await tour.goto(clockUrl(base, '9:40'))
  await tour.waitForSelector('.ob-scrim[role="dialog"]', { timeout: 15000 })
  await tour.evaluate((m) => window.__mewConfigure?.({ themeMode: m }), mode)
  for (const step of ['tour 1', 'tour 2', 'tour 3']) {
    await tour.waitForTimeout(400)
    await sizes(`${mode} onboarding ${step}`, tour)
    if (step === 'tour 1') await dialRoom(mode, tour)
    await tour.click('.ob-nav .btn-primary')
  }
  for (const step of ['step 1', 'step 2']) {
    await tour.waitForSelector('.ob-later', { timeout: 8000 })
    await tour.waitForTimeout(400)
    await sizes(`${mode} onboarding ${step}`, tour)
    await tour.click('.ob-later')
  }
  await tour.waitForSelector('.ob-foot .btn-primary', { timeout: 8000 })
  await tour.waitForTimeout(400)
  await sizes(`${mode} onboarding step 3`, tour)
  await tour.screenshot({ path: `${outDir}/onboarding-${mode}.png` })
  await fresh.close()
}

for (const mode of ['carbon', 'white']) {
  console.log(`\n— ${mode} —`)
  await onboarding(mode)

  /* the focus page in the morning: the thread rail, the companion's tag, a nudge's
     science line in the chat */
  await boot('9:40')
  await theme(mode)
  /* the method's own check: a coming row's title in --ink reads near its tokens' ratio */
  const ink = await measure(
    `${mode} calibration: a coming row's title (--ink)`,
    '.focus-row:not(.past) .focus-row-title',
    { take: 1 }
  )
  if (ink)
    check(
      ink >= 10,
      `${mode} calibration: --ink reads ${ink.toFixed(2)}:1 from pixels (the method sees a glyph's core)`
    )
  await measure(`${mode} "companion · vector"`, '.stage-tag')
  await measure(`${mode} a nudge's science line`, '.tui-nudge .research')
  await sizes(`${mode} focus 09:40`)
  await page.screenshot({ path: `${outDir}/focus-0940-${mode}.png` })

  /* the afternoon: the morning's rows are past */
  await boot('15:20')
  await theme(mode)
  await measure(`${mode} a past row's time`, '.focus-row.past .focus-row-chip')
  await measure(`${mode} a past row's title`, '.focus-row.past .focus-row-title')
  await measure(`${mode} a coming row's time`, '.focus-row:not(.past) .focus-row-chip')
  /* the thread rail: by the afternoon the morning's missed blocks are threads */
  await measure(`${mode} "THREADS"`, '.frail .vlabel')
  await sizes(`${mode} focus 15:20`)
  await page.screenshot({ path: `${outDir}/focus-1520-${mode}.png` })
  /* the rail opened: its group headers and rows */
  await page.click('.frail')
  await page.waitForSelector('.tbox')
  await settle()
  await measure(`${mode} a thread group's head`, '.tgrp')
  await sizes(`${mode} threads open`)
  await page.screenshot({ path: `${outDir}/threads-${mode}.png` })
  await page.keyboard.press('Escape')

  /* the Week: its hour labels and the dock's hint */
  await boot('11:09')
  await theme(mode)
  await page.click('.seg2 button:has-text("Week")')
  await page.waitForSelector('.nxb-hl')
  await settle()
  await measure(`${mode} the Week's hour labels`, '.nxb-hl', { take: 4 })
  await measure(`${mode} the Week dock's hint`, '.wk-dock-hint')
  await sizes(`${mode} week`)
  await page.screenshot({ path: `${outDir}/week-${mode}.png` })
  await weekWithShortTiles(page, mode)
  await glyphRoom(`${mode} week 1440x900`, page)
  await hiddenTime(`${mode} week 1440x900`, page)
  await backToBack(`${mode} week 1440x900`, page)
  /* the same tiles at laptop size */
  const laptop = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: SCALE,
    bypassCSP: true,
  })
  const small = await laptop.newPage()
  small.on('pageerror', (e) => pageErrors.push(e.message))
  await small.goto(clockUrl(base, '11:09'))
  await small.waitForSelector('.nx-stage', { timeout: 15000 })
  await small.evaluate(
    (m) => window.__mewConfigure?.({ hasSeenOnboarding: true, themeMode: m }),
    mode
  )
  await small.waitForSelector('.ob-scrim', { state: 'detached', timeout: 5000 }).catch(() => {})
  await small.click('.seg2 button:has-text("Week")')
  await small.waitForSelector('.nxb-hl')
  await small.waitForTimeout(800)
  await weekWithShortTiles(small, mode)
  await glyphRoom(`${mode} week 1280x720`, small)
  await hiddenTime(`${mode} week 1280x720`, small)
  await backToBack(`${mode} week 1280x720`, small)
  await laptop.close()

  /* the search palette: its group heads ("blocks", "captures", "chat") */
  await page.keyboard.press('Control+Shift+F')
  await page.waitForSelector('.cmdk-input')
  await page.keyboard.type('e')
  await page.waitForSelector('.cmdk-group-h')
  await settle()
  await measure(`${mode} a search group's head`, '.cmdk-group-h')
  await sizes(`${mode} search`)
  await page.screenshot({ path: `${outDir}/search-${mode}.png` })
  await page.keyboard.press('Escape')
  await page.waitForSelector('.cmdk', { state: 'detached', timeout: 5000 }).catch(() => {})

  /* Settings, top to bottom: "BY DESIGN" and every card's small print */
  await page.click('text=settings')
  await page.waitForSelector('.set-row')
  await settle()
  for (const part of ['top', 'middle', 'bottom']) {
    await page.evaluate((p) => {
      const s = document.scrollingElement
      const el = document.querySelector('.settings-page, .settings, main') ?? s
      const target = p === 'top' ? 0 : p === 'middle' ? el.scrollHeight / 2 : el.scrollHeight
      el.scrollTo?.(0, target)
      s.scrollTo(0, p === 'top' ? 0 : p === 'middle' ? s.scrollHeight / 2 : s.scrollHeight)
    }, part)
    await settle()
    await sizes(`${mode} settings (${part})`)
    await page.screenshot({ path: `${outDir}/settings-${part}-${mode}.png` })
  }
}

await browser.close()
for (const e of pageErrors) fails.push(`page error: ${e}`)
if (fails.length) {
  console.log(`\n✗ readable text: ${fails.length} failure(s)\n  - ${fails.join('\n  - ')}`)
  process.exit(1)
}
console.log(`\n✓ readable text: ${MIN_RATIO}:1 and ${MIN_PX} px or more in both themes → ${outDir}`)
