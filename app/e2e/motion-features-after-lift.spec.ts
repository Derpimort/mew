/* Task 209 (PERF 26, the pair with #365): the boot curtain is CSS, and Motion's animation features
   (their own chunk, assets/motionFeatures-*.js, as #365 builds it; #376 @ fbfd9db gates it on the
   curtain's onLoadingComplete) are asked for only once the curtain has lifted. The ruling's
   condition: at the lift, nothing on the first screen waits for the features to
   be seen, and with the features chunk refused the first screen is whole and takes taps, with
   nothing invisible and nothing stuck. Against the built app.

   "The lift" is the moment the curtain ([aria-label="MEW loading"]) leaves the DOM. An init script
   watches for it and, 100 ms later, in the page, records every element on the first screen (in
   the viewport, with a size): its effective opacity (its own times its ancestors'), its transform,
   its filter and its visibility, under a key (its data-msg row, else its nearest aria-label, else
   its place among its siblings).
   - Held for 2 s: that record is taken before the chunk arrives (resource timing), and the request
     started at the lift, not before. A tap on the first screen opens its card while the chunk is
     still held. Once the features have landed and things have settled, every element of the
     record looks the same (elements that move by design, measured from two settled records
     300 ms apart, are left out). And from the lift through that settled read, the first screen's
     chat rows are read every frame and at every change in the log, in the page: none of them is
     ever faded, moved or blurred, so a row that ran its entrance again when the features landed
     shows. Read once at the end, never polled.
   - Refused, for the whole session: the curtain lifts and stays gone. The record at the lift and
     another 3 s later both match a settled record of the same profile with the features loaded.
     Taps work (a card, the Week and back), a line typed afterwards shows, and there are 0 page
     errors.
   Chat rows are checked directly, since their own looks change as later lines arrive: from each
   row up to the log, nothing is faded, moved or blurred (Motion's entrance is opacity 0, y 6,
   blur 3 px on the row's wrapper). With the features in, the rows read are the ones on the first
   screen at the lift: a row that arrives later (a tick's nudge) makes its entrance by design.

   A returning profile (onboarding done on a first start), so the first screen is the week. The
   clock: Wednesday 2026-11-25 at 09:40, on a shifted Date set by an init script. Every host but this
   one is refused. Written while local runs were paused: CI's e2e job is its first run. */

import { test, expect, type BrowserContext, type Page, type Route } from '@playwright/test'
import { boot } from './helpers'

/* #365's features chunk (PR #376 @ fbfd9db: scripts/shoot-curtain.mjs holds it the same way); the drag
   component's motionFeaturesMax-*.js does not match */
const FEATURES = /\/assets\/motionFeatures-[^/?]+\.js(\?.*)?$/
const CURTAIN = '[aria-label="MEW loading"]'

/** [key, effective opacity, transform, filter, visibility] */
type ShotRow = [string, number, string, string, string]
interface Shot {
  at: number
  rows: ShotRow[]
}
interface Lift {
  at: number
  s1?: Shot
}
/** every chat row's chain, read each frame and at each change in the log from the lift on
    (__rowWatch) */
interface RowWatch {
  frames: number
  /** the last frame read, and the longest wait between two frames (ms) */
  last: number
  maxGap: number
  /** row id → its first reading off its final look, with when */
  off: Record<string, string>
  stopped: boolean
}
type Probe = Window & {
  __lift?: Lift
  __shot?: () => Shot
  __chatChain?: (ids?: string[]) => string[]
  __rowWatch?: RowWatch
}

/** In the page, before any script: a record of the first screen (__shot), the chat rows' chain
    check (__chatChain), the lift, with its record 100 ms later (__lift), and from the lift on,
    every chat row's chain each frame and at each change in the log (__rowWatch) */
function liftWatch(curtain: string) {
  const w = window as Probe
  const norm = (v: string) =>
    v === 'none' || v === 'matrix(1, 0, 0, 1, 0, 0)' || v === 'blur(0px)' ? 'none' : v
  const onScreen = (el: Element) => {
    const r = el.getBoundingClientRect()
    return (
      r.width > 0 &&
      r.height > 0 &&
      r.bottom > 0 &&
      r.right > 0 &&
      r.top < innerHeight &&
      r.left < innerWidth
    )
  }
  const keyOf = (el: Element) => {
    const parts: string[] = []
    for (let n: Element | null = el; n && n !== document.body; n = n.parentElement) {
      const msg = n.getAttribute('data-msg')
      if (msg) return ['msg:' + msg, ...parts].join('>')
      const label = n.getAttribute('aria-label')
      if (label) return ['[' + label + ']', ...parts].join('>')
      const i = n.parentElement ? Array.prototype.indexOf.call(n.parentElement.children, n) : 0
      parts.unshift(n.tagName.toLowerCase() + ':' + i)
    }
    return parts.join('>')
  }
  w.__shot = () => {
    const cache = new Map<Element, number>()
    const eff = (n: Element | null): number => {
      if (!n) return 1
      const known = cache.get(n)
      if (known !== undefined) return known
      const v = parseFloat(getComputedStyle(n).opacity) * eff(n.parentElement)
      cache.set(n, v)
      return v
    }
    const seen = new Map<string, number>()
    const rows: ShotRow[] = []
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      if (!onScreen(el)) continue
      const s = getComputedStyle(el)
      let key = keyOf(el)
      const n = seen.get(key) ?? 0
      seen.set(key, n + 1)
      if (n) key += '#' + n
      rows.push([
        key,
        Math.round(eff(el) * 100) / 100,
        norm(s.transform),
        norm(s.filter),
        s.visibility,
      ])
    }
    return { at: performance.now(), rows }
  }
  /* from a chat row up to the log: what is faded (above the row), moved or blurred */
  const chainOff = (el: Element) => {
    const id = el.getAttribute('data-msg') ?? ''
    const off: string[] = []
    for (
      let n: Element | null = el;
      n && !n.classList.contains('session-scroll');
      n = n.parentElement
    ) {
      const s = getComputedStyle(n)
      const faded = n !== el && parseFloat(s.opacity) < 0.99
      if (faded || norm(s.transform) !== 'none' || norm(s.filter) !== 'none')
        off.push(
          `${id}: <${n.tagName.toLowerCase()}> opacity ${s.opacity}, transform ${s.transform}, filter ${s.filter}`
        )
    }
    return off
  }
  /* from each chat row on screen (or each of `ids`) up to the log: nothing faded, moved or blurred */
  w.__chatChain = (ids?: string[]) => {
    const bad: string[] = []
    for (const el of Array.from(document.querySelectorAll('.session-scroll [data-msg]'))) {
      const id = el.getAttribute('data-msg') ?? ''
      if (ids ? !ids.includes(id) : !onScreen(el)) continue
      bad.push(...chainOff(el))
    }
    return bad
  }
  let there = false
  const look = () => {
    if (document.querySelector(curtain)) there = true
    else if (there && !w.__lift) {
      const lift: Lift = { at: performance.now() }
      w.__lift = lift
      setTimeout(() => (lift.s1 = w.__shot!()), 100)
      /* from the lift until the test stops it: every chat row's chain, keeping a row's first
         reading off its final look (the test keeps the first screen's rows, s1's) */
      const watch: RowWatch = { frames: 0, last: lift.at, maxGap: 0, off: {}, stopped: false }
      w.__rowWatch = watch
      const read = (how: string) => {
        const t = performance.now()
        for (const el of Array.from(document.querySelectorAll('.session-scroll [data-msg]'))) {
          const id = el.getAttribute('data-msg') ?? ''
          if (id in watch.off) continue
          const off = chainOff(el)
          if (off.length)
            watch.off[id] =
              `${Math.round(t - lift.at)} ms after the lift (${how}): ${off.join('; ')}`
        }
      }
      /* each frame */
      const frame = () => {
        if (watch.stopped) return
        const t = performance.now()
        watch.maxGap = Math.max(watch.maxGap, t - watch.last)
        watch.last = t
        watch.frames++
        read('a frame')
        requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
      /* and at each change in the log between frames (a row mounted again, a style written on a
         wrapper), so an entrance's first look is read even if a long frame follows it */
      const changes = new MutationObserver((records) => {
        if (watch.stopped) {
          changes.disconnect()
          return
        }
        const inLog = records.some((r) =>
          (r.target instanceof Element ? r.target : r.target.parentElement)?.closest(
            '.session-scroll'
          )
        )
        if (inLog) read('a change in the log')
      })
      changes.observe(document, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['style', 'class'],
      })
    }
  }
  new MutationObserver(look).observe(document, { childList: true, subtree: true })
}

const same = (a: ShotRow, b: ShotRow) =>
  Math.abs(a[1] - b[1]) <= 0.02 && a[2] === b[2] && a[3] === b[3] && a[4] === b[4]
const fmt = (r: ShotRow) => `opacity ${r[1]}, transform ${r[2]}, filter ${r[3]}, ${r[4]}`
/** the keys whose look changed between two records of a settled screen: they move by design */
function moving(x: Shot, y: Shot) {
  const later = new Map(y.rows.map((r) => [r[0], r]))
  return new Set(
    x.rows.filter((r) => later.has(r[0]) && !same(r, later.get(r[0])!)).map((r) => r[0])
  )
}
/** what looked other at `early` than once settled: chat rows aside (checked by their chain) */
function drift(early: Shot, settled: Shot, skip: Set<string>) {
  const then = new Map(settled.rows.map((r) => [r[0], r]))
  return early.rows
    .filter((r) => !r[0].startsWith('msg:') && !skip.has(r[0]))
    .filter((r) => then.has(r[0]) && !same(r, then.get(r[0])!))
    .map((r) => `${r[0]}: ${fmt(r)}; settled: ${fmt(then.get(r[0])!)}`)
}
/* the first screen's landmarks, each in the record and fully shown */
const LANDMARKS = [
  '[focus dial: 12-hour clock',
  '[Current time slot]',
  '[Blocks for today]',
  '[compose message to MEW]',
]
function landmarksShown(s: Shot) {
  for (const mark of LANDMARKS) {
    const own = s.rows.find((r) => r[0].startsWith(mark) && !r[0].includes('>'))
    expect(own, `${mark}… is on the first screen`).toBeTruthy()
    expect(own![1], `${mark}… is fully shown`).toBeGreaterThanOrEqual(0.99)
  }
  expect(
    s.rows.filter((r) => r[0].startsWith('msg:') && !r[0].includes('>')).length,
    'chat rows on the first screen'
  ).toBeGreaterThan(0)
}

const shot = (p: Page) => p.evaluate(() => (window as Probe).__shot!())
const chatChain = (p: Page, ids?: string[]) =>
  p.evaluate((ids) => (window as Probe).__chatChain!(ids), ids)
/** the chat rows a record holds: the rows on screen when it was taken (their keys are msg:<id>) */
const rowsOf = (s: Shot) =>
  s.rows.filter((r) => r[0].startsWith('msg:') && !r[0].includes('>')).map((r) => r[0].slice(4))
async function settled(p: Page) {
  await p.waitForTimeout(1200)
  const a = await shot(p)
  await p.waitForTimeout(300)
  const b = await shot(p)
  return { shot: b, moving: moving(a, b) }
}
/** the measured start: a reload, its lift and the record 100 ms after it */
async function reloadToLift(p: Page): Promise<Lift> {
  await p.reload()
  await p.waitForFunction(() => !!(window as Probe).__lift?.s1, undefined, { timeout: 15_000 })
  await expect(p.locator(CURTAIN), 'the curtain is gone').toHaveCount(0)
  await expect(p.locator('.ob-scrim'), 'a returning profile: no onboarding').toHaveCount(0)
  return p.evaluate(() => (window as Probe).__lift!)
}
const featuresEntry = (p: Page) =>
  p.evaluate(
    (source) =>
      performance
        .getEntriesByType('resource')
        .filter((e) => new RegExp(source).test(e.name))
        .map((e) => ({
          startTime: e.startTime,
          responseEnd: (e as PerformanceResourceTiming).responseEnd,
        }))[0] ?? null,
    FEATURES.source
  )
/** a tap on the first screen: Q3 deck's row opens its card (the dial's, at this width), and the
    card's own "close" closes it (FocusOrbit's BlockCard onClose). Not Escape: from a focused row
    nothing closes the dial's card on Escape, features or not (rowKeyAction maps Enter and Space;
    the dial's Escape lives on its arcs).
    Task 248: the card sits inside the dial's stage, so the close click puts the stage in its hover
    look (data-dial-hover, from React's enter), and the card goes from under the pointer. A jump
    away from there carries no leave: the node the pointer left is gone, so no mouseout comes
    (e2e 52860207087's trace). The pointer first moves 1 px where it is, over the stage the card
    left, then leaves for (1, 1): that mouseout carries the stage's leave. */
async function tapWorks(page: Page) {
  await page.locator('.focus-row-hit[aria-label^="Q3 deck,"]').first().click()
  const card = page.locator('.nx-card.center').first()
  await expect(card, "Q3 deck's card opens").toBeVisible()
  const at = await page.evaluate(() => performance.now())
  const close = card.getByRole('button', { name: 'close', exact: true })
  const box = (await close.boundingBox())!
  await close.click()
  await expect(page.locator('.nx-card.center'), "the card's close closes it").toHaveCount(0)
  await page.mouse.move(box.x + box.width / 2 + 1, box.y + box.height / 2)
  await page.mouse.move(1, 1)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await expect(page.locator('.focus-row.lit'), 'nothing lit after the tap').toHaveCount(0)
  return at
}
/** The tour's answer is on disk (curtain-features.spec.ts's tourSaved): boot()'s "Skip all" is
    saved a moment after the scrim goes, and a plain reload aborts a write still on its way, so the
    next start would open on the tour again */
const tourSaved = (page: Page) =>
  page.waitForFunction(
    () =>
      new Promise<boolean>((done) => {
        const open = indexedDB.open('mew')
        /* a missing database is not made here */
        open.onupgradeneeded = () => open.transaction?.abort()
        open.onerror = () => done(false)
        open.onsuccess = () => {
          const db = open.result
          const get = db.transaction('kv', 'readonly').objectStore('kv').get('settings')
          get.onsuccess = () => {
            db.close()
            const kv = get.result as { value?: { hasSeenOnboarding?: boolean } } | undefined
            done(!!kv?.value?.hasSeenOnboarding)
          }
          get.onerror = () => {
            db.close()
            done(false)
          }
        }
      }),
    undefined,
    { timeout: 10_000 }
  )

function watch(p: Page) {
  const w = { pageErrors: [] as string[], consoleErrors: [] as { text: string; url: string }[] }
  p.on('pageerror', (e) => w.pageErrors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') w.consoleErrors.push({ text: m.text(), url: m.location().url })
  })
  return w
}
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]'])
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
const wednesday = (context: BrowserContext) =>
  context.addInitScript({
    content: `(() => {
  const Real = Date
  const t0 = ${Date.now()}
  const at = new Real(2026, 10, 25, 9, 40, 0, 0)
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

test.describe('task 209: the animation features load after the curtain has lifted', () => {
  test.describe.configure({ timeout: 60_000 })
  let errs: ReturnType<typeof watch>
  let refused: string[]
  /* the features chunk: through, held 2 s, or refused */
  let mode: 'pass' | 'hold' | 'refuse' = 'pass'
  let asked: number
  test.beforeEach(async ({ context, page }) => {
    mode = 'pass'
    asked = 0
    refused = await localOnly(context)
    await wednesday(context)
    await page.route(FEATURES, async (route: Route) => {
      if (mode === 'pass') return route.continue()
      asked++
      if (mode === 'refuse') return route.abort('failed')
      await new Promise((r) => setTimeout(r, 2000))
      return route.continue()
    })
    await page.addInitScript(liftWatch, CURTAIN)
    errs = watch(page)
    /* the first start: onboarding is done, and saved before any reload, so the next start is a
       returning profile's */
    await boot(page, { at: '' })
    await tourSaved(page)
    await expect
      .poll(() => page.evaluate(() => new Date().getHours()), { message: 'the clock took: 9:xx' })
      .toBe(9)
  })
  test.afterEach(() => {
    expect(errs.pageErrors, 'page errors').toEqual([])
    expect(refused, 'requests to another host').toEqual([])
  })

  test('held for 2 s: at the lift + 100 ms every first-screen element is in its final look, and a tap works', async ({
    page,
  }) => {
    mode = 'hold'
    const lift = await reloadToLift(page)
    const s1 = lift.s1!
    expect(s1.at - lift.at, 'the record is taken about 100 ms after the lift').toBeLessThan(600)
    landmarksShown(s1)
    /* the rows on the first screen at the lift (a tick's nudge that lands later is no part of it) */
    const liftRows = rowsOf(s1)
    expect(await chatChain(page, liftRows), 'chat rows: faded, moved or blurred').toEqual([])
    /* a tap while the chunk is still held */
    const tapped = await tapWorks(page)

    /* the chunk arrives once the hold ends: it was asked for at the lift, and arrived after the
       record and the tap */
    await expect
      .poll(() => featuresEntry(page), { message: 'the features chunk arrives', timeout: 10_000 })
      .not.toBeNull()
    const entry = (await featuresEntry(page))!
    expect(asked, 'the features chunk is asked for').toBeGreaterThan(0)
    expect(entry.startTime, 'asked for at the lift, not before').toBeGreaterThanOrEqual(
      lift.at - 100
    )
    expect(entry.responseEnd, 'it arrives after the record').toBeGreaterThan(s1.at)
    expect(entry.responseEnd, 'and after the tap').toBeGreaterThan(tapped)

    /* task 248: the pointer is off the dial, so the settled record is the dial at rest, as the
       record at the lift is */
    await expect(
      page.locator('.nx-stage[data-dial-hover="true"]'),
      "(precondition) the pointer has left the dial: the stage's hover look is off"
    ).toHaveCount(0)
    /* settled with the features in: the record at the lift looked the same */
    const end = await settled(page)
    expect(
      drift(s1, end.shot, end.moving),
      'first-screen elements that changed once the features came'
    ).toEqual([])
    /* the same rows, settled with the features in. Not every row on screen: a nudge a tick posts
       now makes its entrance with the features, by design (e2e 52833321686 read learn-offer and
       break-smaller, posted together between the two settled records, 3.6-3.9 s after the lift) */
    expect(
      await chatChain(page, liftRows),
      "the first screen's chat rows, settled: faded, moved or blurred"
    ).toEqual([])
    /* and at no moment between: the watch, stopped here and read once, saw none of those rows
       faded, moved or blurred from the lift through the settled read (a row that ran its entrance
       again when the features came would have been) */
    const watched = await page.evaluate(() => {
      const watch = (window as Probe).__rowWatch!
      watch.stopped = true
      return { frames: watch.frames, last: watch.last, maxGap: watch.maxGap, off: watch.off }
    })
    test.info().annotations.push({
      type: 'row watch',
      description: `${watched.frames} frames from the lift, the longest gap ${Math.round(watched.maxGap)} ms`,
    })
    expect(watched.last, 'the watch read frames after the features arrived').toBeGreaterThan(
      entry.responseEnd
    )
    expect(
      liftRows.filter((id) => id in watched.off).map((id) => watched.off[id]),
      "the first screen's chat rows, every frame and every change in the log from the lift to the settled read: faded, moved or blurred"
    ).toEqual([])
    expect(
      errs.consoleErrors.map((m) => m.text),
      'console errors'
    ).toEqual([])
  })

  test('refused: the first screen is whole and takes taps for the whole session, with nothing invisible, nothing stuck and the curtain gone', async ({
    page,
  }) => {
    /* the same profile with the features in, settled: the reference */
    await reloadToLift(page)
    await expect
      .poll(() => featuresEntry(page), { message: 'the features load (the reference)' })
      .not.toBeNull()
    const ref = await settled(page)
    landmarksShown(ref.shot)

    mode = 'refuse'
    const lift = await reloadToLift(page)
    const s1 = lift.s1!
    expect(asked, 'the features chunk was asked for, and refused').toBeGreaterThan(0)
    landmarksShown(s1)
    expect(drift(s1, ref.shot, ref.moving), 'at the lift + 100 ms, unlike the reference').toEqual(
      []
    )
    expect(await chatChain(page), 'chat rows: faded, moved or blurred').toEqual([])

    /* the rest of the session: nothing stuck, nothing arrives late, the curtain stays gone */
    await page.waitForTimeout(3000)
    const later = await settled(page)
    expect(
      drift(later.shot, ref.shot, new Set([...ref.moving, ...later.moving])),
      '3 s on, unlike the reference'
    ).toEqual([])
    await expect(page.locator(CURTAIN)).toHaveCount(0)

    /* taps: a card, the Week and back; a line typed now shows in full */
    await tapWorks(page)
    await page.locator('.seg2 button', { hasText: 'Week' }).click()
    await expect(page.locator('.nxb-blk').first(), 'the Week shows its blocks').toBeVisible()
    await page.locator('.seg2 button', { hasText: 'Focus' }).click()
    await expect(page.getByRole('region', { name: 'Current time slot' })).toBeVisible()
    const before = new Set(
      await page
        .locator('.session-scroll [data-msg]')
        .evaluateAll((els) => els.map((e) => e.getAttribute('data-msg') ?? ''))
    )
    const box = page.getByLabel('compose message to MEW')
    await box.click()
    await box.fill('block 1h for the shelf fitting today')
    await box.press('Enter')
    await expect(page.locator('.mew-thinking')).toHaveCount(0, { timeout: 15_000 })
    await expect(
      page.locator('.session-scroll .log').getByText(/held for .*shelf fitting/i)
    ).toBeVisible()
    const fresh = (
      await page
        .locator('.session-scroll [data-msg]')
        .evaluateAll((els) => els.map((e) => e.getAttribute('data-msg') ?? ''))
    ).filter((id) => !before.has(id))
    expect(fresh.length, 'the typed line and the reply are new rows').toBeGreaterThan(1)
    expect(await chatChain(page, fresh), 'new rows: faded, moved or blurred').toEqual([])
    await expect(page.locator(CURTAIN)).toHaveCount(0)

    /* the one console error allowed is the refused chunk's own */
    expect(
      errs.consoleErrors
        .filter((m) => !FEATURES.test(m.url) && !/motionFeatures-/.test(m.text))
        .map((m) => m.text),
      'console errors other than the refused chunk'
    ).toEqual([])
  })
})

/* Task 248: the dial's hover look (.nx-stage[data-dial-hover]: the callouts and the focus chip
   shown) ends once the pointer is off the dial, also when a card closes under the pointer and the
   pointer leaves the dial in one move. React's leave comes from the node the pointer leaves; the
   card's node is gone, so that move brought no leave, and the look stayed until the pointer next
   crossed the dial (e2e 52860207087's trace, the held case above). The race: a layout after the
   card goes lets the browser look under the pointer again on its own, and then a leave does come.
   So the page closes the card and is kept busy for 1.5 s, and the move is made in that time: the
   browser reads the move before any layout after the close. A precondition says it did: after
   the close, nothing the page heard put the pointer on the dial. The unit rows are
   src/ui/components/__tests__/dialHover.test.ts. */
test.describe("task 248: the dial's hover look ends once the pointer is off the dial", () => {
  test.describe.configure({ timeout: 60_000 })
  let errs: ReturnType<typeof watch>
  let refused: string[]
  test.beforeEach(async ({ context, page }) => {
    refused = await localOnly(context)
    await wednesday(context)
    errs = watch(page)
    await boot(page, { at: '' })
    await tourSaved(page)
    await expect
      .poll(() => page.evaluate(() => new Date().getHours()), { message: 'the clock took: 9:xx' })
      .toBe(9)
  })
  test.afterEach(() => {
    expect(errs.pageErrors, 'page errors').toEqual([])
    expect(refused, 'requests to another host').toEqual([])
  })

  test('a card closes under the pointer and the pointer leaves the dial in one move: the look is off', async ({
    page,
  }) => {
    const looks = page.locator('.nx-stage[data-dial-hover="true"]')
    await page.locator('.focus-row-hit[aria-label^="Q3 deck,"]').first().click()
    const card = page.locator('.nx-card.center').first()
    await expect(card, "Q3 deck's card opens").toBeVisible()
    const close = card.getByRole('button', { name: 'close', exact: true })
    await close.hover()
    await expect(
      looks,
      "(precondition) the pointer is on the card's close: the look is on"
    ).toHaveCount(1)
    const handle = await close.elementHandle()
    /* the close, then the page busy for 1.5 s; what the page hears of the pointer from then on */
    const busy = page.evaluate(async (el) => {
      const heard: { type: string; onDial: boolean }[] = []
      ;(window as unknown as { __heard: typeof heard }).__heard = heard
      for (const type of ['mouseover', 'mousemove'])
        document.addEventListener(
          type,
          (e) =>
            heard.push({
              type,
              onDial: !!document.querySelector('.nx-stage')?.contains(e.target as Node),
            }),
          true
        )
      ;(el as HTMLElement).click()
      /* the card's close commits in a microtask (React's sync lane) */
      await new Promise<void>((r) => queueMicrotask(r))
      await new Promise<void>((r) => queueMicrotask(r))
      const gone = document.querySelectorAll('.nx-card.center').length === 0
      const from = performance.now()
      while (performance.now() - from < 1500) {
        /* the page is busy: the move below waits for it */
      }
      return gone
    }, handle)
    await page.waitForTimeout(400)
    await page.mouse.move(1, 1)
    expect(await busy, '(precondition) the card was gone before the pointer moved').toBe(true)
    const heard = await page.evaluate(
      () => (window as unknown as { __heard: { type: string; onDial: boolean }[] }).__heard
    )
    expect(heard.length, '(precondition) the page heard the move').toBeGreaterThan(0)
    expect(
      heard.filter((h) => h.onDial),
      '(precondition) after the close, nothing the page heard put the pointer on the dial'
    ).toEqual([])
    await expect(
      looks,
      "the dial's hover look is off once the pointer is off the dial"
    ).toHaveCount(0)
  })
})
