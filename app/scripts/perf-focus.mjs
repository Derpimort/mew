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
    longTaskStarts: [],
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
    for (const entry of list.getEntries()) {
      metrics.longTasks.push(entry.duration)
      metrics.longTaskStarts.push(entry.startTime)
    }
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
await page.evaluate(
  () =>
    new Promise((resolve) => {
      const second = Math.floor(Date.now() / 1000)
      const check = () => {
        if (Math.floor(Date.now() / 1000) !== second) resolve(undefined)
        else setTimeout(check, 10)
      }
      check()
    })
)
/* Quiet before the first sample. Three reds on CI came from work that is
   not hover work, landing at the sweep's start. Twice, 1 layout came in the
   sweep's first step and in no other, with no React commit beyond the
   hover's own 12 and no clock write counted. A timer wrote to the page just
   before the counts were reset (the seconds clocks write their text straight
   into the DOM each second, the 5 s store tick re-renders), and its layout
   was still owed, so step 0 paid it. Once, a 158 ms task came with no
   layout, no commit beyond the 12, no clock write and 7 to 18 ms more page
   script than the sweeps without it (29.0 to 40.3 ms). So the timers pause,
   two frames pass so a layout already owed is done, the heap is collected so
   the boot's and the controls' garbage is not collected mid-sweep, and only
   then do the counts start. Every limit below is as it was. */
const twoFrames = () =>
  new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
await page.evaluate(() => {
  window.__mewFocusPauseClock = true
})
await page.evaluate(twoFrames)
await cdp.send('HeapProfiler.collectGarbage')
await page.evaluate(twoFrames)
const sweepFrom = await page.evaluate(() => {
  const metrics = window.__mewFocusPerf
  metrics.commits = 0
  metrics.dialCommits = 0
  metrics.svgMutations = 0
  metrics.clockMutations = 0
  metrics.longTasks.length = 0
  metrics.longTaskStarts.length = 0
  metrics.frames.length = 0
  return performance.now()
})
const before = await cdp.send('Performance.getMetrics')
const layoutSteps = []
const stepMetric = (metrics, name) => metrics.metrics.find((item) => item.name === name)?.value ?? 0
let previousLayouts = stepMetric(before, 'LayoutCount')
let previousTask = stepMetric(before, 'TaskDuration')
for (let index = 0; index < count; index++) {
  await scroller.evaluate(
    (element, top) => element.scrollTo({ top, behavior: 'auto' }),
    index * rowH
  )
  await page.mouse.move(scrollerBox.x + 20, scrollerBox.y + rowH / 2)
  if (process.env.PERF_ARCS !== '0') await page.mouse.move(arcPoints[index].x, arcPoints[index].y)
  const pointMetrics = await cdp.send('Performance.getMetrics')
  const layouts = stepMetric(pointMetrics, 'LayoutCount')
  const task = stepMetric(pointMetrics, 'TaskDuration')
  layoutSteps.push({
    index,
    layouts: layouts - previousLayouts,
    taskMs: Number(((task - previousTask) * 1000).toFixed(1)),
  })
  previousLayouts = layouts
  previousTask = task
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
  /* where the sweep's main-thread time went, so a long task names itself */
  sweepMainThread: {
    taskMs: ((metric(after, 'TaskDuration') - metric(before, 'TaskDuration')) * 1000).toFixed(1),
    styleMs: (
      (metric(after, 'RecalcStyleDuration') - metric(before, 'RecalcStyleDuration')) *
      1000
    ).toFixed(1),
    layoutMs: ((metric(after, 'LayoutDuration') - metric(before, 'LayoutDuration')) * 1000).toFixed(
      1
    ),
    threadCpuMs: ((metric(after, 'ThreadTime') - metric(before, 'ThreadTime')) * 1000).toFixed(1),
    heapMB: [before, after].map((m) => (metric(m, 'JSHeapUsedSize') / 2 ** 20).toFixed(1)),
    longTasks: measured.longTasks.map((ms, i) => ({
      atMs: (measured.longTaskStarts[i] - sweepFrom).toFixed(1),
      ms: ms.toFixed(1),
    })),
  },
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
/* VIEW 5 (task 70): a hover on a chat chip draws the day its pick would make
   (the dial's ghost layer, the list's ghost rows, the panel's line). Eight
   enters and leaves on the morning proposal's "use this day" at 4x: the
   elements restyled and the style time from the trace, layouts, long tasks,
   and no commit of the dial and no write into its own svg. Beside the row and
   arc sweep above. */
const proposalChip = page.locator('.chip-choices button', { hasText: 'use this day' }).last()
await proposalChip.scrollIntoViewIfNeeded()
const chipBox = await proposalChip.boundingBox()
const chipCenter = () =>
  page.mouse.move(chipBox.x + chipBox.width / 2, chipBox.y + chipBox.height / 2)
/* The drawing code rides its own chunk and loads on the first hover: that
   hover is timed apart (page clock, hover to the first ghost on screen) with
   the scripts it fetched (the drawing code's chunks alone), and the eight
   below are warm and fetch none. */
const scriptsFetched = []
const onScript = (request) => {
  if (request.resourceType() === 'script') scriptsFetched.push(request.url().split('/').pop())
}
page.on('request', onScript)
await page.mouse.move(2, 2)
await page.waitForTimeout(400)
const firstFrom = await page.evaluate(() => performance.now())
await chipCenter()
await page.waitForSelector('[data-ghost]')
const firstAt = await page.evaluate(() => performance.now())
result.chipFirstHover = {
  drawnMs: (firstAt - firstFrom).toFixed(1),
  scriptsFetched: scriptsFetched.splice(0),
}
await page.mouse.move(2, 2)
await page.waitForFunction(() => !document.querySelector('[data-ghost]'))
await page.waitForTimeout(400)
/* the clocks paused as for the row sweep: the dial's second and minute
   ticks re-render it, and they are not hover work */
await page.evaluate(() => {
  const metrics = window.__mewFocusPerf
  metrics.longTasks = []
  metrics.longTaskStarts = []
  metrics.dialCommits = 0
  metrics.svgMutations = 0
  window.__mewFocusPauseClock = true
})
const chipBefore = await cdp.send('Performance.getMetrics')
await browser.startTracing(page, { categories: ['devtools.timeline'] })
for (let index = 0; index < 8; index++) {
  await chipCenter()
  await page.waitForSelector('[data-ghost]')
  await page.mouse.move(2, 2)
  await page.waitForFunction(() => !document.querySelector('[data-ghost]'))
}
const chipTrace = JSON.parse((await browser.stopTracing()).toString())
const chipAfter = await cdp.send('Performance.getMetrics')
const chipMeasured = await page.evaluate(() => {
  window.__mewFocusPauseClock = false
  return window.__mewFocusPerf
})
const styleEvents = chipTrace.traceEvents.filter(
  (event) => event.name === 'UpdateLayoutTree' && event.ph === 'X'
)
result.chipHover = {
  hovers: 8,
  elementsRestyled: styleEvents.reduce(
    (sum, event) => sum + (event.args?.elementCount ?? event.args?.data?.elementCount ?? 0),
    0
  ),
  styleMs: (styleEvents.reduce((sum, event) => sum + (event.dur ?? 0), 0) / 1000).toFixed(1),
  layouts: metric(chipAfter, 'LayoutCount') - metric(chipBefore, 'LayoutCount'),
  scriptMs: (
    (metric(chipAfter, 'ScriptDuration') - metric(chipBefore, 'ScriptDuration')) *
    1000
  ).toFixed(1),
  tasksOver50Ms: chipMeasured.longTasks.length,
  longestTaskMs: Math.max(0, ...chipMeasured.longTasks).toFixed(1),
  dialCommits: chipMeasured.dialCommits,
  mainSvgMutations: chipMeasured.svgMutations,
  scriptsFetched: scriptsFetched.splice(0),
}
page.off('request', onScript)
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
if (result.chipHover.tasksOver50Ms !== 0)
  throw new Error(`${result.chipHover.tasksOver50Ms} tasks of 50 ms or more on a chip hover`)
/* the drawing code's chunk, and the ghost model it shares with the Week
   grid's chunk when the grid has yet to load it */
const firstFetched = result.chipFirstHover.scriptsFetched
if (
  !firstFetched.some((name) => name.startsWith('ghostDrawing-')) ||
  firstFetched.some((name) => !name.startsWith('ghost'))
)
  throw new Error(
    `the first chip hover fetched ${JSON.stringify(firstFetched)}; the drawing code's chunks were expected`
  )
if (result.chipHover.scriptsFetched.length !== 0)
  throw new Error(`the warm chip hovers fetched ${result.chipHover.scriptsFetched.join(', ')}`)
if (result.chipHover.dialCommits !== 0)
  throw new Error(`a chip hover committed FocusOrbit ${result.chipHover.dialCommits} times`)
if (result.chipHover.mainSvgMutations !== 0)
  throw new Error(
    `a chip hover wrote into the dial's own svg ${result.chipHover.mainSvgMutations} times`
  )
if (errors.length) throw new Error(errors.join('\n'))
await browser.close()
