/* PERF 26: the boot curtain's frames, now that it moves in CSS.

   The curtain (src/ui/react-bits/preloader.tsx, preloader.css) was Motion
   components. Its letters entered over 0.6 s each, 0.1 s apart (opacity 0 to
   1, blur 10 px to 0). On leaving it slid right over 0.8 s, or with
   prefers-reduced-motion faded over 0.3 s. All of it ran on the curve
   cubic-bezier(0.65, 0, 0.35, 1), and Motion drew each frame from that curve.
   This proof reads the CSS curtain at the start, middle and end of the letters'
   entrance and of its leaving, and checks each frame against the curve's value
   at that time: within 1 px, and 0.02 of opacity. Those are the frames the
   base drew.

   The reading happens in the page and does not move the clock. An init script
   watches the curtain. When the letters mount, it moves each letter's
   entrance to a sample time, reads the letter and puts the time back, all in
   one task, so no frame paints in between. When the curtain starts to leave,
   it pauses that animation, which holds the curtain where it is. It reads the
   frames the same way, and the proof takes a shot at each before playing it
   on.

   The letters are the first content painted: the first contentful paint
   comes before the curtain leaves, not when the app shows beneath it.

   While the curtain is held, nothing may ask for Motion's animation features.
   Once it has gone, they load. With the features' chunk held (never
   answered), the curtain enters, leaves and goes the same way, and the app
   takes a click.

   Four boots, each the second visit of a fresh profile, so the theme is set
   and the tour is done: carbon, white, carbon with reduced motion, and carbon
   with the features held.
   Shots: curtain-{carbon,white,held}-{start,middle,end}.png, curtain-reduced-middle.png
   (the features-held boot keeps its own names, so the carbon boot's stay).
   Usage: node scripts/shoot-curtain.mjs [baseUrl] */

import { chromium } from 'playwright-core'
import { findChromium } from './lib/chromium.mjs'
import { configure } from './lib/configure.mjs'
import { clockUrl } from './lib/shootClock.mjs'
import { assertBuild, baseUrl, checks, shotsDir, until } from './lib/harness.mjs'

const base = baseUrl()
await assertBuild(base)
const out = shotsDir()
const browser = await chromium.launch({ executablePath: findChromium(), args: ['--disable-gpu'] })
const { check, finish } = checks()
const pageErrors = []

const W = 1280
const FEATURES = /\/assets\/motionFeatures-[^/]+\.js$/
const GONE = '[aria-label="MEW loading"]'

/** cubic-bezier(x1, y1, x2, y2) as a function of progress, as CSS and Motion solve it */
const bezier = (x1, y1, x2, y2) => {
  const at = (t, a, b) => 3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t ** 2 * b + t ** 3
  return (x) => {
    if (x <= 0) return 0
    if (x >= 1) return 1
    let lo = 0
    let hi = 1
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2
      if (at(mid, x1, x2) < x) lo = mid
      else hi = mid
    }
    return at((lo + hi) / 2, y1, y2)
  }
}
const curve = bezier(0.65, 0, 0.35, 1)
const clamp = (x) => Math.min(1, Math.max(0, x))
const near = (got, want, tol) => Number.isFinite(got) && Math.abs(got - want) <= tol
const f2 = (x) => (Number.isFinite(x) ? x.toFixed(2) : String(x))

/** Runs in the page before its scripts (see the header). */
function watchCurtain() {
  const hold = sessionStorage.getItem('mew-curtain-proof') === 'hold'
  const state = { letters: null, leave: null, goneAt: null, wipe: [] }
  window.__curtain = state
  const blur = (filter) => Number(/blur\(([\d.]+)px\)/.exec(filter)?.[1] ?? 0)
  const frame = (el) => {
    const cs = getComputedStyle(el)
    return {
      left: el.getBoundingClientRect().left,
      opacity: Number(cs.opacity),
      blur: blur(cs.filter),
    }
  }
  /* every animation moved to time t, the elements read, every time put back */
  const at = (anims, els, t) => {
    const was = anims.map((a) => a.currentTime)
    for (const a of anims) a.currentTime = t
    const read = els.map(frame)
    anims.forEach((a, i) => (a.currentTime = was[i]))
    return read
  }
  new MutationObserver(() => {
    const letters = [...document.querySelectorAll('.mew-curtain-letter')]
    if (!state.letters && letters.length) {
      const anims = letters.map((el) => el.getAnimations().find((a) => 'animationName' in a))
      state.letters = anims.every(Boolean)
        ? {
            text: letters.map((el) => el.textContent).join(''),
            frames: [0, 400, 800].map((t) => ({ t, letters: at(anims, letters, t) })),
          }
        : { error: 'a letter has no CSS animation' }
    }
    const panel = document.querySelector('.mew-curtain-panel')
    const kind = panel?.className.match(/\bis-(leaving|fading)\b/)?.[1]
    if (kind && !state.leave) {
      const anims = panel.getAnimations()
      if (!anims.length)
        state.leave = { kind, at: performance.now(), error: 'the curtain left with no animation' }
      else {
        if (hold) for (const a of anims) a.pause()
        const duration = Number(anims[0].effect.getTiming().duration)
        state.wipe = anims
        state.leave = {
          kind,
          at: performance.now(),
          duration,
          frames: [0, duration / 2, duration].map((t) => ({ t, panel: at(anims, [panel], t)[0] })),
          /* the letters' fade-out, which started 300 ms before the curtain left */
          fades: letters.map((el) => {
            const fade = el.getAnimations().find((a) => !('animationName' in a))
            const keyframes = fade?.effect.getKeyframes() ?? []
            return {
              duration: Number(fade?.effect.getTiming().duration),
              end: keyframes.at(-1) ? `${keyframes.at(-1).opacity} ${keyframes.at(-1).filter}` : '',
              ran: Number(fade?.currentTime),
            }
          }),
        }
      }
    }
    if (state.leave && state.goneAt === null && !document.querySelector('.mew-curtain'))
      state.goneAt = performance.now()
  }).observe(document, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class'],
  })
}

async function boot(name, { theme = 'carbon', reduced = false, holdFeatures = false } = {}) {
  const ctx = await browser.newContext({
    viewport: { width: W, height: 840 },
    reducedMotion: reduced ? 'reduce' : 'no-preference',
  })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => pageErrors.push(`${name}: ${e.message}`))
  const asked = []
  page.on('request', (r) => {
    if (FEATURES.test(new URL(r.url()).pathname)) asked.push(Date.now())
  })
  if (holdFeatures) await page.route(FEATURES, () => {}) // never answered
  await page.addInitScript(watchCurtain)
  /* the first visit seeds the week, sets the theme and closes the tour */
  await page.goto(clockUrl(base, '9:40'))
  await configure(page, { hasSeenOnboarding: true, themeMode: theme })
  await page.waitForSelector(GONE, { state: 'detached', timeout: 15000 }).catch(() => {})
  await until(async () => asked.length > 0, 5000) // this visit's own ask, before the count restarts
  await page.evaluate(() => sessionStorage.setItem('mew-curtain-proof', 'hold'))
  asked.length = 0
  await page.reload()
  return { ctx, page, asked }
}

/** One boot: the letters' entrance, the leaving's frames and shots, then the curtain goes. */
async function curtain(name, opts = {}) {
  console.log(`\n· ${name}`)
  const { ctx, page, asked } = await boot(name, opts)
  const state = () => page.evaluate(() => window.__curtain)

  const letters = (await until(async () => (await state())?.letters, 15000)) ?? {}
  check(
    !letters.error && letters.text === 'MEW',
    `${name}: the letters M, E, W enter in CSS (${letters.error ?? letters.text})`
  )
  for (const { t, letters: read } of letters.frames ?? []) {
    read.forEach((got, i) => {
      const y = curve(clamp((t - 100 * i) / 600))
      check(
        near(got.opacity, y, 0.02) && near(got.blur, 10 * (1 - y), 1),
        `${name}: letter ${i + 1} at ${t} ms: opacity ${f2(got.opacity)}, blur ${f2(got.blur)} px (the curve: ${f2(y)}, ${f2(10 * (1 - y))} px)`
      )
    })
  }

  const leave = (await until(async () => (await state())?.leave, 20000)) ?? {}
  const kind = opts.reduced ? 'fading' : 'leaving'
  check(
    leave.kind === kind && !leave.error,
    `${name}: the curtain leaves in CSS, ${opts.reduced ? 'fading' : 'wiping'} (${leave.kind ?? 'it never started'}${leave.error ? `: ${leave.error}` : ''})`
  )
  if (leave.frames) {
    const D = opts.reduced ? 300 : 800
    check(leave.duration === D, `${name}: it lasts ${leave.duration} ms (${D})`)
    for (const { t, panel } of leave.frames) {
      const y = curve(t / D)
      const [left, opacity] = opts.reduced ? [0, 1 - y] : [W * y, 1]
      check(
        near(panel.left, left, 1) && near(panel.opacity, opacity, 0.02),
        `${name}: at ${t} ms the curtain's left edge is at ${f2(panel.left)} px, opacity ${f2(panel.opacity)} (the curve: ${f2(left)} px, ${f2(opacity)})`
      )
    }
    for (const [i, fade] of leave.fades.entries())
      check(
        fade.duration === 300 && fade.end === '0 blur(10px)' && fade.ran > 0,
        `${name}: letter ${i + 1} fades over ${fade.duration} ms to "${fade.end}", ${f2(fade.ran)} ms in as the curtain leaves`
      )
    await page.waitForTimeout(500) // the curtain is held: time for an early ask to show
    check(
      asked.length === 0,
      `${name}: nothing asked for the animation features while the curtain was up (${asked.length})`
    )

    const shots = opts.reduced
      ? [['middle', D / 2]]
      : [
          ['start', 0],
          ['middle', D / 2],
          ['end', D],
        ]
    for (const [label, t] of shots) {
      await page.evaluate((time) => {
        for (const a of window.__curtain.wipe) a.currentTime = time
      }, t)
      await page.waitForTimeout(100)
      await page.screenshot({
        path: `${out}/curtain-${opts.reduced ? 'reduced' : opts.holdFeatures ? 'held' : (opts.theme ?? 'carbon')}-${label}.png`,
      })
    }
    await page.evaluate(() => {
      for (const a of window.__curtain.wipe) {
        a.currentTime = 0
        a.play()
      }
    })
  }

  const gone = await until(async () => (await page.locator(GONE).count()) === 0, 5000)
  check(gone === true, `${name}: the curtain is gone from the DOM once it has left`)
  /* the letters are the first content painted, as they were under Motion: the
     first contentful paint comes while the curtain is up, not when the app
     shows beneath it as the curtain leaves */
  const fcp = await page.evaluate(
    () => performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null
  )
  check(
    fcp !== null && Number.isFinite(leave.at) && fcp < leave.at,
    `${name}: the first contentful paint is at ${f2(fcp)} ms, while the curtain is up (it left at ${f2(leave.at)} ms)`
  )
  const after = await until(async () => asked.length > 0, 5000)
  check(
    after === true,
    `${name}: the animation features are asked for once the curtain has gone (${asked.length})`
  )
  return { ctx, page }
}

for (const theme of ['carbon', 'white']) {
  const { ctx } = await curtain(theme, { theme })
  await ctx.close()
}
{
  const { ctx } = await curtain('reduced motion', { reduced: true })
  await ctx.close()
}
{
  const { ctx, page } = await curtain('features held', { holdFeatures: true })
  const composer = page.locator('.prompt-row input, .prompt-row textarea').first()
  const clicked = await composer
    .click({ timeout: 3000 })
    .then(() => true)
    .catch(() => false)
  check(clicked, 'features held: the app takes a click once the curtain has gone')
  await ctx.close()
}

await finish(browser, pageErrors, `✓ the boot curtain's frames match the curve → ${out}`)
