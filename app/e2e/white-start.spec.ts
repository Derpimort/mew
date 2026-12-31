/* Task 235: a start with the white theme stored paints white from its first frame. The theme class
   comes from settings.themeMode (App.tsx's rootClass), which is DEFAULT_SETTINGS' 'carbon' until
   the stored settings load, and they arrive with `hydrated`, in one set in the store's hydrate.
   The boot curtain and the app's root both paint var(--bg), so a white profile's first frames
   would be carbon's #060708, turning #fdfbf6 only once the store has loaded.

   The case, two ways:
   (1) a start in a new tab: the profile's one tab is closed as a person closes it, then MEW is
       opened in a new tab (a launch has no page before it);
   (2) a reload of the open tab.
   The profile: the suite's first boot at 09:40 (helpers.ts), the tour skipped, then the white
   theme set through the store's own updateSettings (__mewConfigure), the way the suite sets
   settings, and proved on disk and on screen before the tab closes or reloads.

   The read: an init script, installed before the start, so it runs at the new document's start,
   before any of the app's scripts. It asks for an animation frame at once, and again at the top
   of every frame, and on each frame records the time (performance.now(), from the navigation's
   start) and the background that covers the window:
   - while the boot curtain is in the DOM ([aria-label="MEW loading"]), the first background
     inside it (its panel);
   - else the app's root (.stl);
   - else, before the app has mounted, the page's own (rgba(0, 0, 0, 0) is the browser's blank).
   It stops once the app is whole: started(), then ten frames after the curtain's last.

   Why each record is the colour its frame paints:
   - a frame's animation callbacks run before its style, layout and paint, and this one is asked
     for first: it asks for the next at the top of each call, before anything later in the frame
     or in the tasks between frames can ask;
   - the theme changes only on a store commit, which runs in a task between frames, never in an
     animation callback (the store's start path waits on no frame), so nothing later in the same
     frame changes the colour read;
   - a frame the compositor draws alone (a fade of the letters) cannot change a background, which
     only a main-thread style change does, and that frame has a callback;
   - a long task paints no frame, so a gap between records is time nothing was painted.
   Each read has three preconditions: its first record is no later than the page's first paint
   (it covers the first frame), the curtain was read, and the root ends in white's background (the
   stored theme loaded). A reload is a same-origin navigation, where Chromium may keep the old
   page on screen until the new one's first contentful paint; the message gives that paint's
   time, and case (1) has no old page to keep.

   Expected RED on the tip: frames in carbon's background from the first paint until the store
   loads. The message gives every frame, as runs of one colour with their times.
   Clock: helpers.ts's ?t=09:40, no page.clock (nothing here waits on the time). Every host but
   this machine is refused; 0 page errors, 0 console errors and 0 refused requests asserted.
   Written by ui-tester-view while local runs were paused: CI's e2e job is its first run. */

import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { AT, boot } from './helpers'

/* the two themes' backgrounds (tokens.css: .nx.sys's --bg #060708, .nx.sys.sys--light's #fdfbf6) */
const CARBON_BG = 'rgb(6, 7, 8)'
const WHITE_BG = 'rgb(253, 251, 246)'
const CURTAIN = '[aria-label="MEW loading"]'
/** the frames read after the curtain's last one, before the read stops */
const AFTER = 10

interface Hooks {
  __mewConfigure?: (patch: Record<string, unknown>) => void
  __mewHydrated?: () => boolean
}
interface Row {
  [field: string]: unknown
}
interface Frame {
  /** its place in the record */
  n: number
  /** ms from the navigation's start (performance.now()), to a tenth */
  t: number
  /** what covers the window: the boot curtain, the app's root, or the page before the app */
  on: 'curtain' | 'root' | 'page'
  /** that cover's computed background */
  colour: string
}
interface Frames {
  frames: Frame[]
  stopped: boolean
}
interface Read {
  frames: Frame[]
  firstPaint: number | null
  firstContentful: number | null
}

/** The init script (see the header): from the document's start, every frame's background. */
function readEveryFrame(curtain: string) {
  const rec: Frames = { frames: [], stopped: false }
  ;(window as unknown as { __frames: Frames }).__frames = rec
  const background = (el: Element) => getComputedStyle(el).backgroundColor
  const clear = (c: string) => c === 'transparent' || /^rgba\(.*,\s*0\)$/.test(c)
  const frame = () => {
    if (rec.stopped) return
    requestAnimationFrame(frame)
    const t = Math.round(performance.now() * 10) / 10
    const cover = document.querySelector(curtain)
    const root = document.querySelector('#root .stl')
    let on: Frame['on'] = 'page'
    let colour = background(document.body ?? document.documentElement)
    if (cover) {
      on = 'curtain'
      const filled = [cover, ...cover.querySelectorAll('*')].find((el) => !clear(background(el)))
      colour = filled ? background(filled) : 'none'
    } else if (root) {
      on = 'root'
      colour = background(root)
    }
    rec.frames.push({ n: rec.frames.length, t, on, colour })
  }
  requestAnimationFrame(frame)
}

/** Every host but this machine is refused, and kept. */
async function profile(context: BrowserContext) {
  const refused: string[] = []
  await context.route('**/*', (route) => {
    const { hostname } = new URL(route.request().url())
    if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]')
      return route.continue()
    refused.push(route.request().url())
    return route.abort('blockedbyclient')
  })
  return refused
}

/** page errors and console errors, from the page's first load */
function watch(p: Page) {
  const w = { pageErrors: [] as string[], consoleErrors: [] as string[] }
  p.on('pageerror', (e) => w.pageErrors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') w.consoleErrors.push(m.text())
  })
  return w
}

function clean(at: string, w: ReturnType<typeof watch>, refused: string[]) {
  expect(w.pageErrors, `${at}: page errors`).toEqual([])
  expect(w.consoleErrors, `${at}: console errors`).toEqual([])
  expect(refused, 'requests to any host but this machine').toEqual([])
}

/** a table of this profile's copy, read straight from IndexedDB (close-journal.spec.ts) */
const stored = (p: Page, table: string) =>
  p.evaluate(
    (t) =>
      new Promise<Row[]>((done, fail) => {
        const open = indexedDB.open('mew')
        open.onerror = () => fail(open.error)
        open.onsuccess = () => {
          const db = open.result
          const all = db.transaction(t, 'readonly').objectStore(t).getAll()
          all.onerror = () => fail(all.error)
          all.onsuccess = () => {
            db.close()
            done(all.result as Row[])
          }
        }
      }),
    table
  )

/** the settings as stored on disk (the kv row 'settings') */
const storedSettings = async (p: Page) =>
  ((await stored(p, 'kv')).find((r) => r.key === 'settings')?.value ?? {}) as Row

/** the app root's background, as the page shows it now */
const rootBackground = (p: Page) =>
  p.evaluate(() => {
    const root = document.querySelector('#root .stl')
    return root ? getComputedStyle(root).backgroundColor : null
  })

/** a start of this profile: the week is in, the curtain gone and the store hydrated */
async function started(p: Page) {
  await expect(p.locator('.nx-stage')).toBeVisible({ timeout: 15_000 })
  await expect(p.locator(CURTAIN)).toHaveCount(0, { timeout: 15_000 })
  await p.waitForFunction(() => (window as unknown as Hooks).__mewHydrated?.() === true)
}

/** the suite's first boot, the tour skipped, then the white theme set as the suite sets settings:
    proved on disk, and on the open tab's screen */
async function whiteProfile(page: Page) {
  await boot(page)
  await page.waitForFunction(() => (window as unknown as Hooks).__mewHydrated?.() === true)
  await page.evaluate(() => (window as unknown as Hooks).__mewConfigure?.({ themeMode: 'white' }))
  await expect
    .poll(
      async () => {
        const s = await storedSettings(page)
        return `${s.themeMode} ${s.hasSeenOnboarding}`
      },
      { message: '(precondition) the white theme and the tour seen are on disk' }
    )
    .toBe('white true')
  await expect
    .poll(() => rootBackground(page), {
      message: "(precondition) the open tab shows white's background",
    })
    .toBe(WHITE_BG)
}

/** the start's frames, read once the app is whole and ten frames have followed the curtain */
async function readTheStart(page: Page): Promise<Read> {
  await started(page)
  await page.waitForFunction(
    (after) => {
      const rec = (window as unknown as { __frames?: Frames }).__frames
      if (!rec) return true // never installed: the preconditions below say so
      const last = rec.frames.map((f) => f.on).lastIndexOf('curtain')
      return rec.frames.length - 1 - last >= after
    },
    AFTER,
    { timeout: 15_000 }
  )
  return page.evaluate(() => {
    const rec = (window as unknown as { __frames?: Frames }).__frames
    if (rec) rec.stopped = true
    const paint = (name: string) => performance.getEntriesByName(name)[0]?.startTime ?? null
    return {
      frames: rec?.frames ?? [],
      firstPaint: paint('first-paint'),
      firstContentful: paint('first-contentful-paint'),
    }
  })
}

/** the frames as runs of one cover and colour: "#a–#b  t0–t1 ms  cover  colour" */
function runs(frames: Frame[]): string[] {
  const out: string[] = []
  let start = 0
  for (let i = 1; i <= frames.length; i++) {
    const a = frames[start]
    const b = frames[i]
    if (b && b.on === a.on && b.colour === a.colour) continue
    const end = frames[i - 1]
    const mark = a.colour === CARBON_BG ? '  <- carbon' : ''
    out.push(`#${a.n}–#${end.n}  ${a.t}–${end.t} ms  ${a.on}  ${a.colour}${mark}`)
    start = i
  }
  return out
}

/** the preconditions, then: no frame of the start paints carbon's background */
function noCarbonFrame(read: Read, at: string) {
  const { frames, firstPaint, firstContentful } = read
  const facts =
    `first paint at ${firstPaint} ms, first contentful paint at ${firstContentful} ms; ` +
    `${frames.length} frames, as runs of one colour:\n${runs(frames).join('\n')}`
  expect(frames.length, `${at}: (precondition) the frames were read\n${facts}`).toBeGreaterThan(0)
  const first = firstPaint ?? firstContentful
  expect(first, `${at}: (precondition) the page reports its first paint\n${facts}`).not.toBeNull()
  expect(
    frames[0].t,
    `${at}: (precondition) the read began by the first painted frame\n${facts}`
  ).toBeLessThanOrEqual(first ?? 0)
  expect(
    frames.some((f) => f.on === 'curtain'),
    `${at}: (precondition) the boot curtain was read\n${facts}`
  ).toBe(true)
  expect(
    frames.at(-1)?.colour,
    `${at}: (precondition) the stored theme loaded: the root ends in white's background\n${facts}`
  ).toBe(WHITE_BG)
  const dark = frames.filter((f) => f.colour === CARBON_BG)
  let said = ''
  if (dark.length) {
    const last = dark[dark.length - 1]
    const next = frames.find((f) => f.n > last.n)
    const painted = dark.filter((f) => f.t >= (first ?? 0)).length
    const lasted = next
      ? `; white came at ${next.t} ms, ${Math.round(next.t - dark[0].t)} ms after the first`
      : ''
    said =
      ` ${dark.length} of ${frames.length} frames were carbon, ${painted} of them at or after` +
      ` the first paint, from ${dark[0].t} ms to ${last.t} ms after the navigation began${lasted}.`
  }
  expect(
    dark.map((f) => `#${f.n} ${f.t} ms ${f.on}`),
    `${at}: no frame paints carbon's background (${CARBON_BG}).${said}\n${facts}`
  ).toEqual([])
}

test('a start in a new tab, with the white theme stored, paints no frame in carbon', async ({
  context,
}) => {
  test.setTimeout(120_000)
  const refused = await profile(context)
  const first = await context.newPage()
  const errsFirst = watch(first)
  await whiteProfile(first)

  /* the tab closes as a person closes it (beforeunload, then pagehide), and MEW opens anew */
  await Promise.all([first.waitForEvent('close'), first.close({ runBeforeUnload: true })])
  const next = await context.newPage()
  const errsNext = watch(next)
  await next.addInitScript(readEveryFrame, CURTAIN)
  await next.goto(`/${AT}`)
  const read = await readTheStart(next)

  clean('the first tab', errsFirst, refused)
  clean('the new tab', errsNext, refused)
  noCarbonFrame(read, 'a start in a new tab')
})

test('a reload, with the white theme stored, paints no frame in carbon', async ({ context }) => {
  test.setTimeout(120_000)
  const refused = await profile(context)
  const page = await context.newPage()
  const errs = watch(page)
  await whiteProfile(page)

  await page.addInitScript(readEveryFrame, CURTAIN)
  await page.reload()
  const read = await readTheStart(page)

  clean('the reload', errs, refused)
  noCarbonFrame(read, 'a reload')
})
