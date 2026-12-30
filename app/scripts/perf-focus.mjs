import { chromium } from 'playwright-core'
import { findChromium } from './lib/chromium.mjs'
import { clockUrl } from './lib/shootClock.mjs'
import { watchCsp } from './lib/cspWatch.mjs'
import { configure } from './lib/configure.mjs'

const base = process.argv[2] ?? 'http://localhost:5199'
const browser = await chromium.launch({ executablePath: findChromium(), args: ['--disable-gpu'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const cdp = await page.context().newCDPSession(page)
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
await cdp.send('Performance.enable')
const errors = []
page.on('pageerror', (error) => {
  errors.push(error.message)
  console.log('PAGE ERROR:', error.message)
})
/* the requests on their way, for settled() */
let inFlight = 0
page.on('request', () => inFlight++)
page.on('requestfinished', () => inFlight--)
page.on('requestfailed', () => inFlight--)
const layoutsSoFar = async () =>
  (await cdp.send('Performance.getMetrics')).metrics.find((item) => item.name === 'LayoutCount')
    ?.value ?? 0
/** Resolve once nothing is on its way: no request in flight, the fonts
    loaded, and two frames in a row that lay nothing out with no request in
    flight. Throws, naming what still moves, when the page does not settle. */
async function settled() {
  const start = Date.now()
  while (inFlight > 0 || !(await page.evaluate(() => document.fonts.status === 'loaded'))) {
    if (Date.now() - start > 10_000)
      throw new Error(`the page did not settle before the sweep: ${inFlight} requests in flight`)
    await page.waitForTimeout(20)
  }
  let last = await layoutsSoFar()
  for (let quiet = 0, frames = 0; quiet < 2; frames++) {
    if (frames > 120)
      throw new Error('the page laid out in every frame for 120 frames before the sweep')
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))
    )
    const now = await layoutsSoFar()
    /* a request that starts during the frames resets the count too */
    quiet = now === last && inFlight === 0 ? quiet + 1 : 0
    last = now
  }
}

await page.addInitScript(() => {
  /* The sweep pauses every periodic timer of a second or more: the seconds
     clock and countdown (1 s) and the store clock (App.tsx TICK_MS, 5 s, which
     re-renders the dial with the new time). Their ticks are not hover work, and
     a 5 s tick landing inside the multi-second sweep read as a dial commit.
     This also hides any periodic work a hover might start, so the sweep
     measures hover work only. The 10 s idle sample after it reports the
     clocks' script time and asserts nothing. */
  window.__mewFocusPauseClock = false
  const nativeSetInterval = window.setInterval.bind(window)
  window.setInterval = (handler, timeout = 0, ...args) => {
    if (timeout < 1000) return nativeSetInterval(handler, timeout, ...args)
    return nativeSetInterval(() => {
      if (!window.__mewFocusPauseClock) handler(...args)
    }, timeout)
  }
  const metrics = {
    commits: 0,
    dialCommits: 0,
    svgMutations: 0,
    clockMutations: 0,
    longTasks: [],
    frames: [],
  }
  window.__mewFocusPerf = metrics
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    isDev: false,
    supportsFiber: true,
    inject() {
      return 1
    },
    onCommitFiberRoot(_rendererID, root) {
      metrics.commits++
      const visit = (fiber) => {
        if (!fiber) return
        const props = fiber.memoizedProps
        if (
          props &&
          typeof props === 'object' &&
          'textMode' in props &&
          'dialScale' in props &&
          Object.keys(props).length === 2 &&
          fiber.flags & 1
        )
          metrics.dialCommits++
        visit(fiber.child)
        visit(fiber.sibling)
      }
      visit(root.current)
    },
    onCommitFiberUnmount() {},
  }
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) metrics.longTasks.push(entry.duration)
  }).observe({ entryTypes: ['longtask'] })
  let previous
  const frame = (time) => {
    if (previous !== undefined) metrics.frames.push(time - previous)
    previous = time
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
})

const csp = await watchCsp(page, base)
await page.goto(clockUrl(base, '9:40'))
await page.waitForSelector('.nx-stage > svg', { state: 'attached' })
await page.evaluate(() => {
  const svg = document.querySelector('.nx-stage > svg')
  if (!svg) throw new Error('Focus perf: the main dial SVG is missing')
  const metrics = window.__mewFocusPerf
  window.__mewFocusSvgObserver = new MutationObserver((records) => {
    metrics.svgMutations += records.length
  })
  window.__mewFocusSvgObserver.observe(svg, {
    attributes: true,
    childList: true,
    characterData: true,
    subtree: true,
  })
  window.__mewFocusClockObserver = new MutationObserver((records) => {
    metrics.clockMutations += records.length
  })
  for (const node of document.querySelectorAll('.nx-time, .nx-count'))
    window.__mewFocusClockObserver.observe(node, {
      childList: true,
      characterData: true,
      subtree: true,
    })
})
await configure(page, { hasSeenOnboarding: true })
await page.waitForTimeout(1400)
const arcs = page.locator('.nx-stage > svg path[role="button"]')
const count = await arcs.count()
const arcPoints = await arcs.evaluateAll((elements) =>
  elements.map((arc) => {
    const midpoint = arc.getPointAtLength(arc.getTotalLength() / 2)
    const screen = new DOMPoint(midpoint.x, midpoint.y).matrixTransform(arc.getScreenCTM())
    return { x: screen.x, y: screen.y }
  })
)

await page.evaluate(() => {
  const metrics = window.__mewFocusPerf
  metrics.dialCommits = 0
  metrics.svgMutations = 0
  metrics.clockMutations = 0
})
await page.mouse.click(arcPoints[0].x, arcPoints[0].y)
await page.waitForSelector('.nx-card.center', { state: 'visible' })
await page.waitForFunction(() => window.__mewFocusPerf.dialCommits > 0)
const controlDialCommits = await page.evaluate(() => window.__mewFocusPerf.dialCommits)
await page.locator('.nx-card.center .cx').click()
await page.waitForSelector('.nx-card.center', { state: 'detached' })
await page
  .locator('.nx-stage > svg')
  .first()
  .evaluate((svg) => {
    svg.setAttribute('data-perf-positive-control', '1')
  })
await page.waitForFunction(() => window.__mewFocusPerf.svgMutations > 0)
const controlSvgMutations = await page.evaluate(() => window.__mewFocusPerf.svgMutations)
await page
  .locator('.nx-stage > svg')
  .first()
  .evaluate((svg) => {
    svg.removeAttribute('data-perf-positive-control')
  })

const scroller = page.locator('.focus-day-list')
const scrollerBox = await scroller.boundingBox()
const rowH = await scroller.evaluate((element) =>
  parseFloat(
    getComputedStyle(element.querySelector('.focus-day-track')).getPropertyValue('--row-h')
  )
)
await page.mouse.move(arcPoints[0].x, arcPoints[0].y)
/* The sweep starts from a settled page (task 130). It waits for the moment a
   clock writes the dial's time, the worst moment to start: once, the write
   landed just before the clocks paused, and the frame that laid it out came
   after the count below began, one layout at the first step that no hover
   caused. So the clocks pause, and the sweep waits until that frame and
   anything else on its way has landed: no request in flight (a chunk or a
   font that lands lays out what it brings), the fonts loaded, and two frames
   in a row that lay nothing out. The bound stays 0.
   The wait has a deadline: the clock writes once a second, so a write that
   has not come in 3 s fails the proof by name, as does a dial with no time. */
await page.evaluate(
  (deadlineMs) =>
    new Promise((resolve, reject) => {
      const time = document.querySelector('.nx-time')
      if (!time) {
        reject(new Error('the dial shows no time (.nx-time) to wait on before the sweep'))
        return
      }
      const late = setTimeout(() => {
        written.disconnect()
        reject(
          new Error(
            `the dial's time (.nx-time) was not written within ${deadlineMs} ms before the sweep`
          )
        )
      }, deadlineMs)
      const written = new MutationObserver(() => {
        clearTimeout(late)
        written.disconnect()
        resolve(undefined)
      })
      written.observe(time, { childList: true, characterData: true, subtree: true })
    }),
  3000
)
await page.evaluate(() => {
  window.__mewFocusPauseClock = true
})
await settled()
await page.evaluate(() => {
  const metrics = window.__mewFocusPerf
  metrics.commits = 0
  metrics.dialCommits = 0
  metrics.svgMutations = 0
  metrics.clockMutations = 0
  metrics.longTasks.length = 0
  metrics.frames.length = 0
  window.__mewFocusPauseClock = true
})
const before = await cdp.send('Performance.getMetrics')
const layoutSteps = []
let previousLayouts = before.metrics.find((item) => item.name === 'LayoutCount')?.value ?? 0
for (let index = 0; index < count; index++) {
  await scroller.evaluate(
    (element, top) => element.scrollTo({ top, behavior: 'auto' }),
    index * rowH
  )
  await page.mouse.move(scrollerBox.x + 20, scrollerBox.y + rowH / 2)
  if (process.env.PERF_ARCS !== '0') await page.mouse.move(arcPoints[index].x, arcPoints[index].y)
  const pointMetrics = await cdp.send('Performance.getMetrics')
  const layouts = pointMetrics.metrics.find((item) => item.name === 'LayoutCount')?.value ?? 0
  layoutSteps.push({ index, layouts: layouts - previousLayouts })
  previousLayouts = layouts
}
const after = await cdp.send('Performance.getMetrics')
const measured = await page.evaluate(() => window.__mewFocusPerf)

/* The gap sweep (task 36): along every arc in time order, from the middle of an
   arc to its end, across the empty dial, in from the start of the next. The
   sweep above goes row to arc and never through an empty dial; this one crosses
   the gaps, twice. The pointer keeps a set pace in px/s by the clock, a move
   about every frame, so what each move costs the harness changes how often it
   moves, not how fast it goes:
   - at 1x and 600 px/s, a person's pace from arc to arc: a gap crossed inside
     the let-go (focusLink.ts LET_GO_MS) never shows the dial with nothing lit,
     so the readout's idle hint stays hidden in every frame of it;
   - at 4x CPU and 240 px/s, where most gaps outlast the let-go: every let-go
     runs on a slow machine, and none of them is a task of 50 ms or more.
   Both lay nothing out, the idle hint included, and both pause the clocks as
   the sweep above does. A third pass, 4x and 240 px/s with the clocks running,
   reports its tasks and asserts nothing. Each crossing is timed from the page's
   own leave and enter events, so a slow machine changes which gaps count as
   short, not the verdict on them. The longtask observer sees tasks of 50 ms or
   more and nothing shorter; the frames the sweep records show the rest: the
   1x pass holds every frame inside a short crossing to two frames' time. */
const LET_GO_MS = 160
// two frames at 60 Hz, and a millisecond for the clock's own jitter
const FRAME_LIMIT_MS = 2 * (1000 / 60) + 1
const arcTracks = await arcs.evaluateAll((elements) =>
  elements.map((arc) => {
    const length = arc.getTotalLength()
    return [0.03, 0.1, 0.3, 0.5, 0.7, 0.9, 0.97].map((fraction) => {
      const point = arc.getPointAtLength(length * fraction)
      const screen = new DOMPoint(point.x, point.y).matrixTransform(arc.getScreenCTM())
      return [screen.x, screen.y]
    })
  })
)
const gapWay = arcTracks.flatMap((track, index) =>
  track.filter((_, at) => (index > 0 || at >= 3) && (index < count - 1 || at <= 3))
)
await page.evaluate(() => {
  const gap = { on: false, frames: [], crossings: [], tasks: [] }
  window.__mewFocusGap = gap
  // when each long task began, to tell a let-go's task from anything else's
  new PerformanceObserver((list) => {
    if (!gap.on) return
    for (const entry of list.getEntries())
      gap.tasks.push({ start: entry.startTime, ms: entry.duration })
  }).observe({ type: 'longtask' })
  const idle = document.querySelector('.nx-stage .pri-idle')
  const frame = (time) => {
    if (gap.on) gap.frames.push({ time, idle: idle !== null && idle.style.opacity !== '0' })
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
  const isArc = (target) =>
    target instanceof Element && target.matches('.nx-stage > svg path[role="button"]')
  document.addEventListener(
    'mouseout',
    (event) => {
      if (gap.on && isArc(event.target) && !isArc(event.relatedTarget))
        gap.crossings.push({ left: performance.now(), reached: null })
    },
    true
  )
  document.addEventListener(
    'mouseover',
    (event) => {
      const open = gap.crossings.at(-1)
      if (gap.on && isArc(event.target) && open && open.reached === null)
        open.reached = performance.now()
    },
    true
  )
})
const layoutCount = (metrics) =>
  metrics.metrics.find((item) => item.name === 'LayoutCount')?.value ?? 0
// the way as distances: gapAt[i] is how far along it gapWay[i] sits
const gapAt = gapWay.map(() => 0)
for (let at = 1; at < gapWay.length; at++)
  gapAt[at] =
    gapAt[at - 1] + Math.hypot(gapWay[at][0] - gapWay[at - 1][0], gapWay[at][1] - gapWay[at - 1][1])
const gapLength = gapAt.at(-1)
const gapPoint = (distance) => {
  const at = Math.max(
    1,
    gapAt.findIndex((reach) => reach >= distance)
  )
  const [x0, y0] = gapWay[at - 1]
  const [x1, y1] = gapWay[at]
  const part = (distance - gapAt[at - 1]) / (gapAt[at] - gapAt[at - 1] || 1)
  return [x0 + (x1 - x0) * part, y0 + (y1 - y0) * part]
}
const gapSweep = async (rate, pxPerSecond, clocks = 'paused') => {
  await cdp.send('Emulation.setCPUThrottlingRate', { rate })
  await page.evaluate((paused) => {
    window.__mewFocusPauseClock = paused
  }, clocks === 'paused')
  await page.mouse.move(...gapWay[0])
  await page.waitForTimeout(400)
  const tasksFrom = await page.evaluate(() => {
    Object.assign(window.__mewFocusGap, { on: true, frames: [], crossings: [], tasks: [] })
    return window.__mewFocusPerf.longTasks.length
  })
  const before = await cdp.send('Performance.getMetrics')
  const start = performance.now()
  let moves = 0
  for (;;) {
    const distance = Math.min(gapLength, ((performance.now() - start) / 1000) * pxPerSecond)
    await page.mouse.move(...gapPoint(distance))
    moves++
    if (distance >= gapLength) break
    await page.waitForTimeout(16)
  }
  const sweepMs = performance.now() - start
  await page.waitForTimeout(100)
  const after = await cdp.send('Performance.getMetrics')
  const sweep = await page.evaluate(
    ({ letGoMs, tasksFrom }) => {
      const { frames, crossings, tasks: timedTasks } = window.__mewFocusGap
      window.__mewFocusGap.on = false
      const timed = crossings.filter((crossing) => crossing.reached !== null)
      // a margin under the let-go, so a crossing that ends right at it is not judged
      const short = timed.filter((crossing) => crossing.reached - crossing.left < letGoMs - 20)
      const unlitIn = (crossing) =>
        frames.filter(
          (frame) => frame.time > crossing.left && frame.time < crossing.reached && frame.idle
        ).length
      // the time from the frame before to each frame that lands inside the crossing
      const frameMsIn = (crossing) =>
        frames
          .map((frame, at) =>
            at > 0 ? { time: frame.time, ms: frame.time - frames[at - 1].time } : null
          )
          .filter((step) => step && step.time > crossing.left && step.time <= crossing.reached)
          .map((step) => step.ms)
      const intervals = frames.slice(1).map((frame, at) => frame.time - frames[at].time)
      const tasks = window.__mewFocusPerf.longTasks.slice(tasksFrom)
      return {
        crossings: crossings.length,
        shortCrossings: short.length,
        longCrossings: timed.length - short.length,
        crossingMs: timed.map((crossing) => Math.round(crossing.reached - crossing.left)),
        unlitFramesInShortCrossings: short.reduce((sum, crossing) => sum + unlitIn(crossing), 0),
        unlitFramesInLongCrossings: timed
          .filter((crossing) => !short.includes(crossing))
          .reduce((sum, crossing) => sum + unlitIn(crossing), 0),
        longestFrameMs: Math.max(0, ...intervals).toFixed(1),
        longestFrameMsInShortCrossings: Math.max(0, ...short.flatMap(frameMsIn)).toFixed(1),
        // what the longtask observer sees: tasks of 50 ms or more, nothing shorter
        tasksOver50Ms: tasks.length,
        longestTaskMs: Math.max(0, ...tasks).toFixed(1),
        // each of those tasks, and how long after the last leave from an arc it began
        longTaskTimes: timedTasks.map((task) => {
          const leave = crossings.filter((crossing) => crossing.left <= task.start).at(-1)
          return {
            ms: Math.round(task.ms),
            afterLeaveMs: leave ? Math.round(task.start - leave.left) : null,
          }
        }),
      }
    },
    { letGoMs: LET_GO_MS, tasksFrom }
  )
  return {
    rate,
    pxPerSecond,
    clocks,
    wayPx: Math.round(gapLength),
    moves,
    pxPerMove: Math.round(gapLength / moves),
    sweepMs: Math.round(sweepMs),
    ...sweep,
    layouts: layoutCount(after) - layoutCount(before),
    after,
  }
}
const gapAtPace = await gapSweep(1, 600)
const gapAt4x = await gapSweep(4, 240)
// report only: the clocks' own ticks land inside this one, as they do for a person
const gapClocksRunning = await gapSweep(4, 240, 'running')
const gapAfter = gapClocksRunning.after
delete gapAtPace.after
delete gapAt4x.after
delete gapClocksRunning.after

await page.evaluate(() => {
  window.__mewFocusPauseClock = false
})
await page.waitForTimeout(10_000)
const idle = await cdp.send('Performance.getMetrics')
const metric = (metrics, name) => metrics.metrics.find((item) => item.name === name)?.value ?? 0
const result = {
  base,
  rows: count,
  arcs: count,
  controlDialCommits,
  controlSvgMutations,
  layoutSteps,
  clockMutations: measured.clockMutations,
  clockPausedForSweep: true,
  framesOverBudget: measured.frames.filter((duration) => duration > 16.7).length,
  longestFrameMs: Math.max(0, ...measured.frames).toFixed(1),
  // what the longtask observer sees: tasks of 50 ms or more, nothing shorter
  tasksOver50Ms: measured.longTasks.length,
  longestTaskMs: Math.max(0, ...measured.longTasks).toFixed(1),
  dialCommits: measured.dialCommits,
  totalCommits: measured.commits,
  mainSvgMutations: measured.svgMutations,
  layouts: metric(after, 'LayoutCount') - metric(before, 'LayoutCount'),
  sweepScriptMs: (
    (metric(after, 'ScriptDuration') - metric(before, 'ScriptDuration')) *
    1000
  ).toFixed(1),
  gapSweeps: [gapAtPace, gapAt4x],
  gapSweepClocksRunning: gapClocksRunning,
  idleScriptMs: (
    (metric(idle, 'ScriptDuration') - metric(gapAfter, 'ScriptDuration')) *
    1000
  ).toFixed(1),
  pageErrors: errors,
}
/* Resizing across the layout thresholds (VIEW 4): each step may switch the
   layout once and must settle there. A mode or arrangement that flips more than
   once in a step is the jump the slice forbids. Layouts, long tasks and script
   time are reported per step and in total. */
await page.evaluate(() => {
  window.__mewFocusFlips = []
  new MutationObserver((records) => {
    for (const record of records) window.__mewFocusFlips.push(record.attributeName)
  }).observe(document.querySelector('.focus-view'), {
    attributes: true,
    attributeFilter: ['data-mode', 'data-arrangement', 'data-minimised'],
  })
})
const resizeBefore = await cdp.send('Performance.getMetrics')
const resizeTaskStart = await page.evaluate(() => window.__mewFocusPerf.longTasks.length)
const resizeSteps = []
for (const [width, height] of [
  [960, 1080],
  [800, 600],
  [520, 360],
  [1100, 740],
  [1920, 1080],
  [1280, 720],
  [1440, 900],
]) {
  const stepBefore = await cdp.send('Performance.getMetrics')
  const stepTaskStart = await page.evaluate(() => {
    window.__mewFocusFlips = []
    return window.__mewFocusPerf.longTasks.length
  })
  await page.setViewportSize({ width, height })
  await page.waitForTimeout(300)
  const stepAfter = await cdp.send('Performance.getMetrics')
  const step = await page.evaluate((taskStart) => {
    const view = document.querySelector('.focus-view')
    return {
      shows: `${view.dataset.mode}/${view.dataset.arrangement}${view.dataset.minimised === 'true' ? '/minimised' : ''}`,
      flips: window.__mewFocusFlips,
      longTasks: window.__mewFocusPerf.longTasks.slice(taskStart),
    }
  }, stepTaskStart)
  for (const attribute of ['data-mode', 'data-arrangement', 'data-minimised']) {
    const changes = step.flips.filter((name) => name === attribute).length
    if (changes > 1)
      throw new Error(`resize to ${width}x${height}: ${attribute} changed ${changes} times`)
  }
  resizeSteps.push({
    viewport: `${width}x${height}`,
    shows: step.shows,
    layouts: metric(stepAfter, 'LayoutCount') - metric(stepBefore, 'LayoutCount'),
    longestTaskMs: Math.max(0, ...step.longTasks).toFixed(1),
  })
}
const resizeAfter = await cdp.send('Performance.getMetrics')
const resizeTasks = await page.evaluate(() => window.__mewFocusPerf.longTasks)
result.resize = {
  steps: resizeSteps,
  layouts: metric(resizeAfter, 'LayoutCount') - metric(resizeBefore, 'LayoutCount'),
  longTasksOver16Ms: resizeTasks.slice(resizeTaskStart).filter((duration) => duration > 16).length,
  scriptMs: (
    (metric(resizeAfter, 'ScriptDuration') - metric(resizeBefore, 'ScriptDuration')) *
    1000
  ).toFixed(1),
}
console.log(JSON.stringify(result, null, 2))
await csp.assertNone('the hover sweep')
if (controlDialCommits === 0) throw new Error('dial-commit positive control did not register')
if (controlSvgMutations === 0) throw new Error('SVG-mutation positive control did not register')
if (result.dialCommits !== 0) throw new Error(`FocusOrbit committed ${result.dialCommits} times`)
if (result.mainSvgMutations !== 0)
  throw new Error(`main SVG mutated ${result.mainSvgMutations} times`)
if (result.tasksOver50Ms !== 0)
  throw new Error(`${result.tasksOver50Ms} tasks of 50 ms or more during the hover sweep`)
if (result.layouts !== 0) throw new Error(`${result.layouts} layouts during the hover sweep`)
if (gapAtPace.shortCrossings < 3)
  throw new Error(
    `the gap sweep at a person's pace crossed ${gapAtPace.shortCrossings} gaps inside the let-go: too few to prove the hold`
  )
if (gapAt4x.longCrossings < 3)
  throw new Error(
    `the gap sweep at 4x outlasted the let-go in ${gapAt4x.longCrossings} gaps: too few to prove the let-go runs light`
  )
for (const sweep of [gapAtPace, gapAt4x]) {
  if (sweep.unlitFramesInShortCrossings !== 0)
    throw new Error(
      `${sweep.rate}x: ${sweep.unlitFramesInShortCrossings} frames showed nothing lit inside a gap crossed within the let-go`
    )
  if (sweep.layouts !== 0)
    throw new Error(`${sweep.rate}x: ${sweep.layouts} layouts in the gap sweep`)
  if (sweep.tasksOver50Ms !== 0)
    throw new Error(
      `${sweep.rate}x: ${sweep.tasksOver50Ms} tasks of 50 ms or more in the gap sweep`
    )
}
if (Number(gapAtPace.longestFrameMsInShortCrossings) > FRAME_LIMIT_MS)
  throw new Error(
    `1x: a frame inside a gap crossed within the let-go took ${gapAtPace.longestFrameMsInShortCrossings} ms, over two frames' time`
  )
if (errors.length) throw new Error(errors.join('\n'))
await browser.close()
