/* PERF 15 (task 129), the Week chunk's cold path (lazy-load-rule.md §5 and
   §7). The Week's columns load behind import() (ui/pages/weekStage.ts): the
   quiet start asks once the first paint is up and the page is idle, and the
   switch to the Week asks too; both share the one loader. Each test starts
   with a fresh module registry, so the chunk is cold while the store and the
   rest of the page are in. The stage is read from MainPage's server render,
   which takes the live state (the same seam as pressed.test.tsx). Every case
   awaits the load itself; none waits by time. */

import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NOT_LOADED } from '../../../state/firstUse'

/* the positive-voice ratchet's negation pattern (positive-voice.test.ts) */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i

/* the stage's two faces render a marker; the rest of the page renders nothing
   (they read the window, the canvas or a lazy import, none of which this is about) */
vi.mock('../../focus/FocusView', () => ({ FocusView: () => 'FOCUS-DIAL' }))
vi.mock('../../components/CompanionStage', () => ({ CompanionStage: () => null }))
vi.mock('../../components/SessionLog', () => ({ SessionLog: () => null }))
vi.mock('../../components/CommandPalette', () => ({ CommandPalette: () => null }))
vi.mock('../../components/WeeklyReview', () => ({ WeeklyReviewFromStore: () => null }))
vi.mock('../../../state/store', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../state/store')>()
  const live = <T,>(selector: (state: ReturnType<typeof real.useMew.getState>) => T) =>
    selector(real.useMew.getState())
  return { ...real, useMew: Object.assign(live, real.useMew) }
})

/* the chunk, counted: it can be held until the test lets it through, and its
   next load can fail the way a browser fails to fetch a chunk while offline.
   Registered per test (doMock, after resetModules), so each test's first
   import runs it afresh. */
const chunk = { loads: 0, failNext: false, held: null as Promise<void> | null }
const weekChunk = async () => {
  chunk.loads++
  if (chunk.held) await chunk.held
  if (chunk.failNext) {
    chunk.failNext = false
    throw new TypeError('Failed to fetch dynamically imported module')
  }
  return { WeekColumns: () => 'WEEK-GRID' }
}
function hold() {
  let release!: () => void
  chunk.held = new Promise<void>((r) => (release = r))
  return () => {
    chunk.held = null
    release()
  }
}

/* the browser's frame and idle callbacks, run by hand */
let frames: FrameRequestCallback[] = []
let idles: IdleRequestCallback[] = []
const runFrame = () => frames.splice(0).forEach((cb) => cb(0))
const runIdle = () =>
  idles.splice(0).forEach((cb) => cb({ didTimeout: false, timeRemaining: () => 50 }))

type Store = typeof import('../../../state/store')
type Stage = typeof import('../weekStage')
let useMew: Store['useMew']
let MainPage: typeof import('../MainPage').MainPage
let stage: Stage

beforeEach(async () => {
  vi.resetModules()
  vi.doMock('../../components/WeekColumns', weekChunk)
  chunk.loads = 0
  chunk.failNext = false
  chunk.held = null
  frames = []
  idles = []
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
  vi.stubGlobal('cancelAnimationFrame', () => {})
  vi.stubGlobal('requestIdleCallback', (cb: IdleRequestCallback) => idles.push(cb))
  vi.stubGlobal('cancelIdleCallback', () => {})
  ;({ useMew } = await import('../../../state/store'))
  ;({ MainPage } = await import('../MainPage'))
  stage = await import('../weekStage')
})
afterEach(() => {
  vi.unstubAllGlobals()
})

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')

/** The left stage as it paints now: which face, and the reload line if any. */
function stageNow() {
  const html = renderToStaticMarkup(<MainPage />)
  const at = html.indexOf('class="left-stage')
  const end = html.indexOf('id="main-chat"')
  const own = html.slice(at, end)
  return {
    face: own.includes('WEEK-GRID') ? 'week' : own.includes('FOCUS-DIAL') ? 'focus' : 'none',
    weekStage: own.startsWith('class="left-stage week-stage"'),
    line: own.includes('data-week-reload')
      ? text(own.slice(own.indexOf('data-week-reload')))
      : null,
    status: /role="status"/.test(own),
  }
}

describe('PERF 15 — the Week chunk, cold', () => {
  it('a. the quiet start loads it after the first paint, at idle; the Week then shows at once', async () => {
    const asks = vi.spyOn(stage.weekColumns, 'load')
    const cancel = stage.startWeekAtIdle()
    expect(asks).not.toHaveBeenCalled() // the first paint goes first
    runFrame()
    expect(asks).not.toHaveBeenCalled() // then the page's idle time
    runIdle()
    expect(asks).toHaveBeenCalledTimes(1)
    expect(await asks.mock.results[0].value).not.toBeNull()
    expect(chunk.loads).toBe(1)
    cancel()
    expect(stageNow().face).toBe('focus') // in, and Focus is still the view

    useMew.getState().setView('week')
    expect(stageNow()).toEqual({ face: 'week', weekStage: true, line: null, status: true })
    expect(await stage.askWeek()).toBe(true)
    expect(chunk.loads).toBe(1) // one loader: the ask finds it in
  })

  it('a. an engine with no idle callback starts it at the turn after the first paint', async () => {
    vi.stubGlobal('requestIdleCallback', undefined)
    const asks = vi.spyOn(stage.weekColumns, 'load')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }) // the frame stays ours
    try {
      stage.startWeekAtIdle()
      runFrame()
      expect(asks).not.toHaveBeenCalled()
      vi.runOnlyPendingTimers()
      expect(asks).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
    expect(await asks.mock.results[0].value).not.toBeNull()
    expect(chunk.loads).toBe(1)
  })

  it('b. a tap on Week while it loads keeps Focus on screen, and the Week shows once it lands', async () => {
    const release = hold()
    stage.startWeekAtIdle()
    runFrame()
    runIdle() // the quiet start is on its way …
    useMew.getState().setView('week') // … and the owner taps Week
    const asked = stage.askWeek()
    expect(stageNow()).toEqual({ face: 'focus', weekStage: false, line: null, status: true })

    release()
    expect(await asked).toBe(true)
    expect(stageNow()).toEqual({ face: 'week', weekStage: true, line: null, status: true })
    expect(chunk.loads).toBe(1) // the tap and the start shared the one load
  })

  it('c. a Week that did not arrive says a reload brings it, over a Focus that stays; the next ask loads it', async () => {
    chunk.failNext = true
    useMew.getState().setView('week')
    expect(await stage.askWeek()).toBe(false)
    const missing = stageNow()
    expect(missing.face).toBe('focus')
    expect(missing.status).toBe(true)
    expect(missing.line).toContain(NOT_LOADED.week)
    expect(missing.line).toContain('reload MEW')
    expect(NOT_LOADED.week).not.toMatch(NEGATION)

    useMew.getState().setView('focus') // leaving the Week puts the line away
    expect(stageNow()).toEqual({ face: 'focus', weekStage: false, line: null, status: true })

    useMew.getState().setView('week')
    const again = stage.askWeek()
    expect(stageNow().line).toBeNull() // the new ask is on its way
    expect(await again).toBe(true)
    expect(stageNow()).toEqual({ face: 'week', weekStage: true, line: null, status: true })
    expect(chunk.loads).toBe(2)
  })

  it('c. a quiet start that did not arrive stays quiet; the owner’s ask loads it', async () => {
    chunk.failNext = true
    stage.startWeekAtIdle()
    runFrame()
    runIdle()
    expect(await stage.weekColumns.load()).toBeNull()
    expect(stageNow()).toEqual({ face: 'focus', weekStage: false, line: null, status: true })

    useMew.getState().setView('week')
    expect(await stage.askWeek()).toBe(true)
    expect(stageNow()).toEqual({ face: 'week', weekStage: true, line: null, status: true })
    expect(chunk.loads).toBe(2)
  })
})
