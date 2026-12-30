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
   Shots: shots/readable/<state>-<theme>.png.
   Usage: node scripts/shoot-readable.mjs [baseUrl] */

import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { findChromium } from './lib/chromium.mjs'
import { clockUrl } from './lib/shootClock.mjs'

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
      /* a CSS transform on the way up: the drawn box over the laid-out one */
      const box = el.getBoundingClientRect()
      if (el.offsetWidth > 0 && Math.abs(box.width / el.offsetWidth - 1) > 0.01)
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

const sizes = async (label, on = page) => {
  const small = await on.evaluate(SMALL_TEXT, MIN_PX)
  check(
    small.length === 0,
    small.length
      ? `${label}: ${small.length} text run(s) under ${MIN_PX} px: ${[...new Set(small)].slice(0, 8).join('; ')}`
      : `${label}: every visible text run is ${MIN_PX} px or more`
  )
}

/* B on a fresh profile: the first-run tour's three cards and its three guided steps */
const onboarding = async (mode) => {
  const fresh = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const tour = await fresh.newPage()
  tour.on('pageerror', (e) => pageErrors.push(e.message))
  await tour.goto(clockUrl(base, '9:40'))
  await tour.waitForSelector('.ob-scrim[role="dialog"]', { timeout: 15000 })
  await tour.evaluate((m) => window.__mewConfigure?.({ themeMode: m }), mode)
  for (const step of ['tour 1', 'tour 2', 'tour 3']) {
    await tour.waitForTimeout(400)
    await sizes(`${mode} onboarding ${step}`, tour)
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
