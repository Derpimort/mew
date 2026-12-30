/* One writer per profile (task 77) in a real browser: two pages of ONE
   context share IndexedDB, the Web Lock and the BroadcastChannel, as two tabs
   of one profile do.
   - the first page writes; the second opens as a follower: one line says MEW
     is open in another tab, its chip "use MEW here" is the one thing the
     keyboard reaches, and the week behind it takes no tap or key (inert);
   - the line and chip read in carbon and in white (WCAG contrast measured);
   - a change made in the writer reaches the follower;
   - Enter on the chip takes the profile over, and the old writer follows;
   - the writing page closing hands the profile to the follower.
   Writes shots/latest/one-writer-*.png (no canon).
   Usage: node scripts/shoot-one-writer.mjs [baseUrl]  (default http://localhost:5199) */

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
const { browser, ctx, page: a, pageErrors } = await launch()
const { check, finish } = checks()
const LINE = '.follower-line'

const watch = (p, who) =>
  p.on('pageerror', (e) => {
    pageErrors.push(`${who}: ${e.message}`)
    console.log(`PAGE ERROR (${who}):`, e.message)
  })
const shows = (p) => p.locator(LINE).isVisible()
const light = (p) =>
  p.evaluate(() => document.querySelector('.sys')?.classList.contains('sys--light') ?? false)
/** WCAG contrast of the line's text and its chip against what is behind them */
const contrast = (p) =>
  p.evaluate(() => {
    const rgba = (c) => (c.match(/[\d.]+/g) ?? []).map(Number)
    const behind = (el) => {
      for (let e = el; e; e = e.parentElement) {
        const c = rgba(getComputedStyle(e).backgroundColor)
        if (c.length < 4 || c[3] === 1) return c
      }
      return [0, 0, 0]
    }
    const lum = ([r, g, b]) => {
      const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
    }
    const ratio = (el) => {
      const [x, y] = [lum(rgba(getComputedStyle(el).color)), lum(behind(el))]
      return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
    }
    const line = document.querySelector('.follower-line')
    return { text: ratio(line.querySelector('span')), chip: ratio(line.querySelector('button')) }
  })
/** the composer exists in the follower but no key or tap reaches it */
const composerLocked = (p) =>
  p.evaluate(() => {
    const box = document.querySelector('.prompt-row input, .prompt-row textarea')
    if (!box) return null
    box.focus()
    return box.closest('[inert]') !== null && document.activeElement !== box
  })

/* 1 · the first page opens the profile and writes */
watch(a, 'a')
await boot(a, base)
check(!(await shows(a)), 'the first page writes: no follower line')

/* 2 · the second page of the same context follows */
const b = await ctx.newPage()
watch(b, 'b')
await boot(b, base)
check(!!(await until(() => shows(b), 5000)), 'the second page follows: the line shows')
const text = (await b.locator(LINE).textContent())?.trim() ?? ''
console.log('follower line:', text)
check(text.includes('MEW is open in another tab'), 'the line says MEW is open in another tab')
check(
  (await b.locator(`${LINE} button`, { hasText: 'use MEW here' }).count()) === 1,
  'one chip: "use MEW here"'
)
check((await composerLocked(b)) === true, 'the week behind it takes no key (inert)')
const carbon = await contrast(b)
console.log(`carbon contrast: text ${carbon.text.toFixed(1)}, chip ${carbon.chip.toFixed(1)}`)
check(carbon.text >= 4.5 && carbon.chip >= 4.5, 'carbon: line and chip read at 4.5:1 or more')
await shot(b, `${out}/one-writer-1-follower-carbon.png`)

/* 3 · the writer's change reaches the follower: the writer turns white */
await a.evaluate(() => window.__mewConfigure?.({ themeMode: 'white' }))
check(!!(await until(() => light(b), 5000)), "the follower shows the writer's change (white)")
const white = await contrast(b)
console.log(`white contrast: text ${white.text.toFixed(1)}, chip ${white.chip.toFixed(1)}`)
check(white.text >= 4.5 && white.chip >= 4.5, 'white: line and chip read at 4.5:1 or more')
await shot(b, `${out}/one-writer-2-follower-white.png`)

/* 4 · keyboard: Tab from the top lands on the chip, Enter takes over */
await b.evaluate(() => document.activeElement?.blur?.())
await b.keyboard.press('Tab')
const focused = await b.evaluate(() => ({
  text: document.activeElement?.textContent?.trim(),
  visible: document.activeElement?.matches(':focus-visible') ?? false,
}))
check(focused.text === 'use MEW here', `Tab reaches the chip first (got "${focused.text}")`)
check(focused.visible, 'the chip shows its focus ring')
await shot(b, `${out}/one-writer-3-chip-focus.png`)
await b.keyboard.press('Enter')
check(!!(await until(async () => !(await shows(b)), 5000)), 'Enter: this page writes now')
check(!!(await until(() => shows(a), 5000)), 'the page that gave it up follows')
check((await composerLocked(a)) === true, 'the old writer takes no key now')
check((await composerLocked(b)) === false, 'the new writer takes keys')
await shot(a, `${out}/one-writer-4-old-writer-follows.png`)

/* 5 · the new writer's change reaches the old one */
await b.evaluate(() => window.__mewConfigure?.({ themeMode: 'carbon' }))
check(!!(await until(async () => !(await light(a)), 5000)), 'the old writer re-reads storage')

/* 6 · the writing page closes: the follower takes the profile */
await b.close()
check(
  !!(await until(async () => !(await shows(a)), 8000)),
  'the writer closed: the follower writes'
)
check((await composerLocked(a)) === false, 'and takes keys again')

await finish(browser, pageErrors, `✓ one writer per profile verified → ${out}`)
