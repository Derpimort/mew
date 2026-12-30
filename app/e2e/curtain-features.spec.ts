/* PERF 26 E2E: Motion's animation features load once the boot curtain has
   lifted, so their request starts after the first screen's largest paint.
   The owner is already looking at the app by then, so nothing on the first
   screen may wait for them. Each Motion component that mounts before they
   land shows its final look by itself (useMotionCold): no element sits at a
   hidden or moved start (opacity 0, a transform, a blur) waiting for code
   that has not arrived.

   Two cases, each on the second visit of a fresh profile (the tour done):
   - the features' chunk held for 2 s from its request;
   - the chunk refused, for the whole session.
   At the lift + 100 ms, and in the refused case again later, every content
   element on the first screen looks as it does once everything has settled
   (the reference), unless it is in a CSS animation of its own. A tap works,
   and no page error is raised. Keyless, fixed clock, fresh seed. */

import { test, expect, type Browser, type Page } from '@playwright/test'
import { boot } from './helpers'

const FEATURES = /\/assets\/motionFeatures-[\w-]+\.js/

type Look = {
  key: string
  opacity: number
  transform: string
  blur: number
  moving: boolean
}

/** In the page before its scripts: when the curtain leaves the DOM. */
function watchLift() {
  const w = window as unknown as { __liftAt?: number }
  let seen = false
  new MutationObserver(() => {
    if (document.querySelector('[aria-label="MEW loading"]')) seen = true
    else if (seen && w.__liftAt === undefined) w.__liftAt = performance.now()
  }).observe(document, { childList: true, subtree: true })
}

/** Every content element in view on the first screen, keyed by its tag and its
    own text (and which one of those it is), with how it looks. */
function looksInPage(): Look[] {
  const root = document.querySelector('.stl')
  if (!root) return []
  const seen = new Map<string, number>()
  const out: Look[] = []
  for (const el of root.querySelectorAll<HTMLElement>('*')) {
    if (el.closest('[aria-label="MEW loading"], .ob-scrim')) continue
    const own = [...el.childNodes]
      .filter((n) => n.nodeType === Node.TEXT_NODE)
      .map((n) => n.textContent ?? '')
      .join('')
      .trim()
    const tag = el.tagName.toLowerCase()
    if (!own && !['img', 'svg', 'input', 'textarea', 'button'].includes(tag)) continue
    const r = el.getBoundingClientRect()
    if (r.width < 1 || r.height < 1) continue
    if (r.right < 0 || r.bottom < 0 || r.left > innerWidth || r.top > innerHeight) continue
    const base = `${tag}|${own.slice(0, 40)}`
    const n = seen.get(base) ?? 0
    seen.set(base, n + 1)
    let opacity = 1
    let moving = false
    for (let e: Element | null = el; e && e !== document.documentElement; e = e.parentElement) {
      const cs = getComputedStyle(e)
      opacity *= cs.visibility === 'hidden' && e === el ? 0 : Number(cs.opacity)
      if (e.getAnimations().some((a) => a.playState === 'running')) moving = true
    }
    const cs = getComputedStyle(el)
    out.push({
      key: `${base}|${n}`,
      opacity,
      transform: cs.transform,
      blur: Number(/blur\(([\d.]+)px\)/.exec(cs.filter)?.[1] ?? 0),
      moving,
    })
  }
  return out
}

/** What looks unlike the reference: fainter, moved from no transform, or blurred,
    while in no animation of its own. */
function unlike(looks: Look[], reference: Look[]): string[] {
  const ref = new Map(reference.map((l) => [l.key, l]))
  return looks.flatMap((l) => {
    const r = ref.get(l.key)
    if (!r || l.moving) return []
    const off: string[] = []
    if (l.opacity < r.opacity - 0.1)
      off.push(`opacity ${l.opacity.toFixed(2)} (${r.opacity.toFixed(2)})`)
    if (r.transform === 'none' && l.transform !== 'none') off.push(`transform ${l.transform}`)
    if (l.blur > r.blur + 0.5) off.push(`blur ${l.blur}px (${r.blur}px)`)
    return off.length ? [`${l.key}: ${off.join(', ')}`] : []
  })
}

/** The tour's answer is on disk. boot()'s "Skip all" is saved a moment after
    the scrim goes, and a plain reload aborts a write still on its way, so the
    second visit would open on the tour again. */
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

/** The first visit seeds the week and closes the tour; the second is the one read. */
async function secondVisit(page: Page, route?: Parameters<Page['route']>[1]) {
  await boot(page)
  await tourSaved(page)
  if (route) await page.route(FEATURES, route)
  await page.addInitScript(watchLift)
  await page.reload()
  await page.waitForFunction(() => {
    const at = (window as unknown as { __liftAt?: number }).__liftAt
    return at !== undefined && performance.now() >= at + 100
  })
}

const liftAt = (page: Page) =>
  page.evaluate(() => (window as unknown as { __liftAt?: number }).__liftAt ?? NaN)

/** a tap on the composer takes the owner's typing (then the screen is put back
    as it was, so what follows reads it unchanged) */
async function tapWorks(page: Page) {
  const box = page.getByLabel('compose message to MEW')
  await box.click({ timeout: 2_000 })
  await box.pressSequentially('hi')
  await expect(box).toHaveValue('hi')
  await box.fill('')
  await box.blur()
}

async function settledReference(browser: Browser): Promise<Look[]> {
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  await secondVisit(page)
  await page.waitForTimeout(2_500)
  const looks = await page.evaluate(looksInPage)
  await ctx.close()
  return looks
}

test.describe("PERF 26: Motion's features load once the boot curtain has lifted", () => {
  /* two visits each, and the refused case a third for its reference */
  test.describe.configure({ timeout: 60_000 })

  test('held for 2 s: at the lift + 100 ms the first screen is in its final look and takes a tap', async ({
    page,
  }) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    let asked = 0
    await secondVisit(page, async (route) => {
      asked += 1
      await new Promise((resolve) => setTimeout(resolve, 2_000))
      await route.continue().catch(() => {})
    })
    const early = await page.evaluate(looksInPage)
    expect(early.length, 'the first screen shows content').toBeGreaterThan(20)
    await tapWorks(page)

    /* the reference: the same screen once the features are in and it has settled */
    await expect.poll(() => asked, { timeout: 5_000 }).toBeGreaterThan(0)
    await page.waitForTimeout(2_000 + 1_500)
    const settled = await page.evaluate(looksInPage)
    expect(unlike(early, settled)).toEqual([])

    /* the request started at the lift, not before it */
    const lift = await liftAt(page)
    const started = await page.evaluate(
      () =>
        performance
          .getEntriesByType('resource')
          .find((e) => /\/assets\/motionFeatures-/.test(e.name))?.startTime ?? NaN
    )
    expect(
      started,
      `the features were asked for at ${started} ms, the curtain lifted at ${lift} ms`
    ).toBeGreaterThanOrEqual(lift)
    expect(errors).toEqual([])
  })

  test('refused: the first screen is in its final look for the whole session, takes a tap, and raises no error', async ({
    page,
    browser,
  }) => {
    const reference = await settledReference(browser)
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    let refused = 0
    await secondVisit(page, (route) => {
      refused += 1
      return route.abort('internetdisconnected')
    })
    const early = await page.evaluate(looksInPage)
    expect(early.length, 'the first screen shows content').toBeGreaterThan(20)
    expect(unlike(early, reference)).toEqual([])
    await tapWorks(page)

    await expect.poll(() => refused, { timeout: 5_000 }).toBeGreaterThan(0)
    await page.waitForTimeout(2_500)
    expect(unlike(await page.evaluate(looksInPage), reference)).toEqual([])
    expect(errors).toEqual([])
  })
})
