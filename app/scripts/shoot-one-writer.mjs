/* One writer per profile (task 77) in a real browser: pages of ONE context
   share IndexedDB, the Web Lock and the BroadcastChannel, as tabs of one
   profile do.
   - the first page writes; the second opens as a follower: one line, in its
     own band above the pages (it covers nothing they show at 900, 1280 and
     1440 px), with the chip "use MEW here", the chat's own tinted chip;
   - the follower reads: its chat scrolls, and no typed key or Ctrl+K reaches
     anything; Tab from the top lands on the chip first;
   - looking is not writing: the follower switches Focus / Week for itself,
     and the writer's view stays as it was;
   - the line and chip read in carbon and in white (WCAG contrast measured);
   - a change made in the writer reaches the follower;
   - Enter on the chip takes the profile over, and the old writer follows;
   - the writing page closing hands the profile to the follower.
   Then the same where Web Locks are missing (hidden in a second context):
   - three pages, the writer closes: exactly one other writes, never two;
   - a writer frozen while the owner takes the profile elsewhere wakes and
     writes nothing over the other page's change.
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
    const chip = line.querySelector('button')
    /* the chip's fill as painted: its tint over the band */
    const [r, g, b, a = 1] = rgba(getComputedStyle(chip).backgroundColor)
    const under = behind(line)
    const fill = [r, g, b].map((v, i) => a * v + (1 - a) * under[i])
    const [f, u] = [lum(fill), lum(under)]
    /* the chat's own tinted chip (a choice under a message), for the same fill */
    const send = document.querySelector('.chip-choices button')
    return {
      text: ratio(line.querySelector('span')),
      chip: ratio(chip),
      fill: (Math.max(f, u) + 0.05) / (Math.min(f, u) + 0.05),
      sameTint:
        !!send && getComputedStyle(send).backgroundColor === getComputedStyle(chip).backgroundColor,
    }
  })
/** typed keys reach the composer? (null when there is none) */
const composerLocked = async (p) => {
  const box = p.locator('.prompt-row textarea, .prompt-row input').first()
  if (!(await box.count())) return null
  await box.focus()
  await p.keyboard.type('zq')
  const took = (await box.inputValue()).includes('zq')
  if (took) await box.fill('')
  return !took
}
/** nothing the pages show sits under the line's band */
const coversNothing = (p) =>
  p.evaluate(() => {
    const band = document.querySelector('.follower-line').getBoundingClientRect()
    const under = ['.brand', '.seg2', '.right-col', '.left-stage'].filter((sel) => {
      const el = document.querySelector(sel)
      return el && el.getBoundingClientRect().top < band.bottom - 0.5
    })
    return { height: Math.round(band.height), under }
  })
const writers = (pages) => Promise.all(pages.map(async (p) => !(await shows(p))))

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
check((await composerLocked(b)) === true, 'the composer takes no typed key')
await b.keyboard.press('Control+k')
check((await b.getByRole('dialog').count()) === 0, 'Ctrl+K opens nothing in a follower')
const carbon = await contrast(b)
console.log(
  `carbon contrast: text ${carbon.text.toFixed(1)}, chip ${carbon.chip.toFixed(1)}, chip fill on the band ${carbon.fill.toFixed(2)}`
)
check(carbon.text >= 4.5 && carbon.chip >= 4.5, 'carbon: line and chip read at 4.5:1 or more')
check(carbon.sameTint, "carbon: the chip's fill is the chat's tinted chip")
await shot(b, `${out}/one-writer-1-follower-carbon.png`)

/* 2b · the line covers nothing at 900, 1280 and 1440 wide */
for (const width of [900, 1280, 1440]) {
  await b.setViewportSize({ width, height: 800 })
  const c = await until(async () => {
    const r = await coversNothing(b)
    return r.under.length === 0 ? r : null
  }, 3000)
  const r = c ?? (await coversNothing(b))
  console.log(`${width} px: band ${r.height} px, under it: ${r.under.join(', ') || 'nothing'}`)
  check(r.under.length === 0 && r.height < 44, `${width} px: one line, covering nothing`)
  await shot(b, `${out}/one-writer-1b-follower-${width}.png`)
}
/* 2c · the follower's chat scrolls: a short window gives it room */
await b.setViewportSize({ width: 1280, height: 520 })
const scroll = b.locator('.session-scroll')
const room = await scroll.evaluate((el) => el.scrollHeight - el.clientHeight)
const top0 = await scroll.evaluate((el) => el.scrollTop)
await scroll.hover()
await b.mouse.wheel(0, -1500)
const top1 = await until(async () => {
  const t = await scroll.evaluate((el) => el.scrollTop)
  return t < top0 ? t + 1 : null
}, 3000)
console.log(`follower chat: room ${room} px, scrollTop ${top0} -> ${top1 ? top1 - 1 : top0}`)
check(room > 0 && top1 !== null, 'the follower scrolls its chat')
await b.setViewportSize({ width: 1280, height: 840 })

/* 2d · looking is not writing: the follower switches Focus / Week for itself
   (the switch lives in the tab, and nothing is written) */
const view = (p, name) => p.getByRole('group', { name: 'View' }).getByRole('button', { name })
const pressed = (p, name) => view(p, name).getAttribute('aria-pressed')
const writerWeek = await pressed(a, 'Week')
await view(b, 'Week').click()
check(
  !!(await until(async () => (await pressed(b, 'Week')) === 'true', 3000)),
  'the follower switches to Week'
)
await shot(b, `${out}/one-writer-1c-follower-week.png`)
await view(b, 'Focus').click()
check(
  !!(await until(async () => (await pressed(b, 'Focus')) === 'true', 3000)),
  'and back to Focus'
)
check((await pressed(a, 'Week')) === writerWeek, "the writer's view stays as it was")
check(await shows(b), 'the follower still follows')

/* 3 · the writer's change reaches the follower: the writer turns white */
await a.evaluate(() => window.__mewConfigure?.({ themeMode: 'white' }))
check(!!(await until(() => light(b), 5000)), "the follower shows the writer's change (white)")
await new Promise((r) => setTimeout(r, 600)) // the chip's colour transition settles
const white = await contrast(b)
console.log(`white contrast: text ${white.text.toFixed(1)}, chip ${white.chip.toFixed(1)}`)
console.log(`white chip fill on the band ${white.fill.toFixed(2)}`)
check(white.text >= 4.5 && white.chip >= 4.5, 'white: line and chip read at 4.5:1 or more')
check(white.sameTint, "white: the chip's fill is the chat's tinted chip")
await shot(b, `${out}/one-writer-2-follower-white.png`)

/* 4 · keyboard: Tab from the top lands on the chip, Enter takes over. The
   follower's pages take focus now (they are read, not inert), so the walk
   starts from the top: a click on the band's own empty edge */
await b.evaluate(() => document.activeElement?.blur?.())
await b.mouse.click(3, 3)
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
await a.close()

/* 7 · where Web Locks are missing (a plain-http page): a context without
   them; its pages say who is open on a BroadcastChannel, and the seat row
   in storage decides */
const fb = await browser.newContext({ viewport: { width: 1280, height: 840 } })
await fb.addInitScript(() =>
  Object.defineProperty(Navigator.prototype, 'locks', { get: () => undefined })
)
const [x, y, z] = [await fb.newPage(), await fb.newPage(), await fb.newPage()]
for (const [p, who] of [
  [x, 'x'],
  [y, 'y'],
  [z, 'z'],
]) {
  watch(p, who)
  await boot(p, base)
  await until(() => p.locator('.nx-stage').isVisible(), 5000)
}
check(
  !!(await until(async () => (await writers([x, y, z])).join() === 'true,false,false', 5000)),
  'no Web Locks: the first page writes, two follow'
)
check(await x.evaluate(() => navigator.locks === undefined), 'no Web Locks in this context')
/* the writer closes: sample who writes every 25 ms for 2 s */
await x.close({ runBeforeUnload: true })
let most = 0
let last = []
for (let t = 0; t < 80; t++) {
  last = await writers([y, z])
  most = Math.max(most, last.filter(Boolean).length)
  await new Promise((r) => setTimeout(r, 25))
}
console.log(`after the goodbye: at most ${most} writer(s) at once, ending with ${last}`)
check(
  most === 1 && last.filter(Boolean).length === 1,
  'the goodbye: exactly one page writes, never two'
)

/* 8 · the writer's page freezes; the owner takes the profile in the other */
const [w, f] = last[0] ? [y, z] : [z, y]
const cdp = await fb.newCDPSession(w)
await cdp.send('Page.setWebLifecycleState', { state: 'frozen' })
await f.getByRole('button', { name: 'use MEW here' }).click()
check(
  !!(await until(async () => !(await shows(f)), 5000)),
  'frozen writer: the other page takes it'
)
await f.evaluate(() => window.__mewConfigure?.({ themeMode: 'white' }))
await new Promise((r) => setTimeout(r, 300))
/* it wakes, and writes before it hears: the change is refused */
await cdp.send('Page.setWebLifecycleState', { state: 'active' })
await w.evaluate(() => window.__mewConfigure?.({ themeMode: 'carbon' }))
check(!!(await until(() => shows(w), 5000)), 'the woken page follows')
await new Promise((r) => setTimeout(r, 900))
const lostLine = ((await w.locator(LINE).textContent()) ?? '').trim()
console.log('woken page line:', lostLine)
check(
  (await light(f)) && !!(await until(() => light(w), 5000)),
  "the other page's change stands, and the woken page shows it"
)
await shot(w, `${out}/one-writer-5-woken-writer-follows.png`)
await fb.close()

await finish(browser, pageErrors, `✓ one writer per profile verified → ${out}`)
