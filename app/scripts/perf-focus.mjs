import { chromium } from 'playwright-core'
import { findChromium } from './lib/chromium.mjs'
import { clockUrl } from './lib/shootClock.mjs'

const base = process.argv[2] ?? 'http://localhost:5199'
const browser = await chromium.launch({ executablePath: findChromium(), args: ['--disable-gpu'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const cdp = await page.context().newCDPSession(page)
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
await cdp.send('Performance.enable')
const errors = []
page.on('pageerror', (error) => errors.push(error.message))

await page.addInitScript(() => {
  const metrics = {
    commits: 0,
    dialCommits: 0,
    svgMutations: 0,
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
    onCommitFiberRoot(root) {
      metrics.commits++
      const visit = (fiber) => {
        if (!fiber) return
        if (fiber.type?.name === 'FocusOrbit' && fiber.flags & 1) metrics.dialCommits++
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
  document.addEventListener('DOMContentLoaded', () => {
    const svg = document.querySelector('.nx-stage > svg')
    if (svg) {
      new MutationObserver(() => {
        metrics.svgMutations++
      }).observe(svg, { attributes: true, childList: true, characterData: true, subtree: true })
    }
    let previous
    const frame = (time) => {
      if (previous !== undefined) metrics.frames.push(time - previous)
      previous = time
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  })
})

await page.goto(clockUrl(base, '9:40'))
await page.waitForSelector('.nx-stage')
await page.evaluate(() => window.__mewConfigure?.({ hasSeenOnboarding: true }))
await page.waitForTimeout(1400)
const arcs = page.locator('.nx-stage path[role="button"]')
const count = await arcs.count()
const arcPoints = await arcs.evaluateAll((elements) =>
  elements.map((arc) => {
    const midpoint = arc.getPointAtLength(arc.getTotalLength() / 2)
    const screen = new DOMPoint(midpoint.x, midpoint.y).matrixTransform(arc.getScreenCTM())
    return { x: screen.x, y: screen.y }
  })
)
const scroller = page.locator('.focus-day-list')
const scrollerBox = await scroller.boundingBox()
const rowH = await scroller.evaluate((element) =>
  parseFloat(
    getComputedStyle(element.querySelector('.focus-day-track')).getPropertyValue('--row-h')
  )
)
await page.mouse.move(arcPoints[0].x, arcPoints[0].y)
await page.evaluate(() => {
  const metrics = window.__mewFocusPerf
  metrics.commits = 0
  metrics.dialCommits = 0
  metrics.svgMutations = 0
  metrics.longTasks.length = 0
  metrics.frames.length = 0
})
const before = await cdp.send('Performance.getMetrics')
for (let index = 0; index < count; index++) {
  await scroller.evaluate(
    (element, top) => element.scrollTo({ top, behavior: 'auto' }),
    index * rowH
  )
  await page.mouse.move(scrollerBox.x + 20, scrollerBox.y + rowH / 2)
  if (process.env.PERF_ARCS !== '0') await page.mouse.move(arcPoints[index].x, arcPoints[index].y)
}
const after = await cdp.send('Performance.getMetrics')
const measured = await page.evaluate(() => window.__mewFocusPerf)
await page.waitForTimeout(10_000)
const idle = await cdp.send('Performance.getMetrics')
const metric = (metrics, name) => metrics.metrics.find((item) => item.name === name)?.value ?? 0
const result = {
  base,
  rows: count,
  arcs: count,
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
console.log(JSON.stringify(result, null, 2))
if (result.dialCommits !== 0) throw new Error(`FocusOrbit committed ${result.dialCommits} times`)
if (result.mainSvgMutations !== 0)
  throw new Error(`main SVG mutated ${result.mainSvgMutations} times`)
if (result.longTasksOver16Ms !== 0)
  throw new Error(`${result.longTasksOver16Ms} tasks exceeded 16 ms`)
if (result.layouts !== 0) throw new Error(`${result.layouts} layouts during the hover sweep`)
if (errors.length) throw new Error(errors.join('\n'))
await browser.close()
