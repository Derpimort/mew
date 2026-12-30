import { chromium } from 'playwright-core'
import { findChromium } from './lib/chromium.mjs'
import { clockUrl } from './lib/shootClock.mjs'
import { watchCsp } from './lib/cspWatch.mjs'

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
await page.evaluate(() => window.__mewConfigure?.({ hasSeenOnboarding: true }))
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
  longTasksOver16Ms: measured.longTasks.filter((duration) => duration > 16).length,
  longestTaskMs: Math.max(0, ...measured.longTasks).toFixed(1),
  dialCommits: measured.dialCommits,
  totalCommits: measured.commits,
  mainSvgMutations: measured.svgMutations,
  layouts: metric(after, 'LayoutCount') - metric(before, 'LayoutCount'),
  sweepScriptMs: (
    (metric(after, 'ScriptDuration') - metric(before, 'ScriptDuration')) *
    1000
  ).toFixed(1),
  idleScriptMs: ((metric(idle, 'ScriptDuration') - metric(after, 'ScriptDuration')) * 1000).toFixed(
    1
  ),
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
if (result.longTasksOver16Ms !== 0)
  throw new Error(`${result.longTasksOver16Ms} tasks exceeded 16 ms`)
if (result.layouts !== 0) throw new Error(`${result.layouts} layouts during the hover sweep`)
if (errors.length) throw new Error(errors.join('\n'))
await browser.close()
