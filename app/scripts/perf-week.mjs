/* PERF 13's proof (task 126): the Week grid on a synthetic year, measured the
   way the review measured it: 6,500 blocks (5,000 owned
   over 365 days and 1,500 from two calendars), 20,000 memory events, 3,000
   chat messages and 40 rules, loaded through Settings' restore, with the CPU
   at 4x. Four passes:
   - a control: a tap on a block pins its card, so the grid renders, and the
     count below sees it;
   - pointer moves over the grid with no drag (rows across every day, through
     blocks and the gaps between them): how often the grid renders, every
     commit, long tasks and frame times;
   - the hover card, at 1x (task 178): from a block to an empty spot it goes
     within 200 ms, and back on the block it names it;
   - a 2 s drag across the days and hours: frame times (p50, p95, longest,
     frames over two frames' time) and long tasks.
   "The grid renders" is WeekColumns running: its first hook is a new object
   on each render and the same one when React skips it.
   Usage: node scripts/perf-week.mjs [base]. PERF_WEEK_ASSERT=0 reports
   without asserting (the tip's run). Clocks of a second or more are paused
   during the passes, as perf-focus.mjs does, so a tick is not pointer work. */
import { chromium } from 'playwright-core'
import { findChromium } from './lib/chromium.mjs'
import { clockUrl, SHOOT_DATE } from './lib/shootClock.mjs'

const base = process.argv[2] ?? 'http://localhost:5199'
const asserting = process.env.PERF_WEEK_ASSERT !== '0'
const RATE = 4

/* ── the synthetic year, seeded so every run loads the same ─────────── */
function rng(seed) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}
const pad = (n) => String(n).padStart(2, '0')
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
function year() {
  const r = rng(126)
  const pin = new Date(`${SHOOT_DATE}T12:00:00`)
  /* 335 days lived and 30 ahead */
  const days = Array.from({ length: 365 }, (_, i) => {
    const d = new Date(pin)
    d.setDate(pin.getDate() - 334 + i)
    return keyOf(d)
  })
  const today = keyOf(pin)
  const noonTs = (k) => new Date(`${k}T12:00:00`).getTime()
  const pick = (list) => list[Math.floor(r() * list.length)]
  const TITLES = [
    ['Deep work — report', 'work'],
    ['Deck review', 'work'],
    ['Standup', 'work'],
    ['Paperwork', 'private'],
    ['Lunch', 'private'],
    ['Gym', 'health'],
    ['Walk', 'health'],
    ['Reading', 'private'],
    ['Email', 'work'],
    ['Call with Sam', 'work'],
  ]
  const blocks = []
  for (let i = 0; i < 5000; i++) {
    const k = pick(days)
    const [title, tag] = pick(TITLES)
    const start = (6 * 4 + Math.floor(r() * 15 * 4)) * 15
    const lived = k < today
    blocks.push({
      id: `y-b${i}`,
      title,
      tag,
      dayKey: k,
      startMin: start,
      endMin: Math.min(24 * 60, start + (1 + Math.floor(r() * 8)) * 15),
      protected: false,
      status: lived ? (r() < 0.85 ? 'done' : 'rolled') : 'open',
      calendarRefs: [],
      estimateSource: 'user',
    })
  }
  for (let i = 0; i < 1500; i++) {
    const k = pick(days)
    const start = (8 * 4 + Math.floor(r() * 10 * 4)) * 15
    const calendarId = i % 2 ? 'cal-team' : 'cal-home'
    blocks.push({
      id: `y-c${i}`,
      title: pick(['Team sync', 'Client call', 'Dentist', 'School run', '1:1']),
      tag: 'work',
      dayKey: k,
      startMin: start,
      endMin: start + (2 + Math.floor(r() * 4)) * 15,
      protected: true,
      status: k < today ? 'done' : 'open',
      calendarRefs: [],
      estimateSource: 'user',
      external: { provider: 'google', calendarId, eventId: `ev-${i}` },
    })
  }
  const KINDS = [
    'completed',
    'completed',
    'completed',
    'rolled',
    'drift',
    'interruption',
    'nudge_outcome',
    'rest_kept',
    'rest_skipped',
  ]
  const lived = days.filter((k) => k < today)
  const memory = Array.from({ length: 20000 }, (_, i) => {
    const k = pick(lived)
    const [title, tag] = pick(TITLES)
    const start = (6 * 4 + Math.floor(r() * 15 * 4)) * 15
    return {
      id: `y-m${i}`,
      ts: noonTs(k) + i,
      kind: pick(KINDS),
      dayKey: k,
      tag,
      title,
      startMin: start,
      endMin: start + 60,
      plannedMin: 60,
    }
  })
  const RULES = [
    ['time-default', 'gym', 'starts 07:00', 'gym is always at 7:00'],
    ['duration-default', 'reading', '45m', 'reading takes 45 minutes'],
    ['flexibility', 'standup', 'stays where it is', 'standup stays where it is'],
    ['fact', 'sam', 'my manager', 'Sam is my manager'],
  ]
  for (let i = 0; i < 40; i++) {
    const [kind, match, value, stated] = RULES[i % RULES.length]
    memory.push({
      id: `y-r${i}`,
      ts: noonTs(lived[i]) + 1,
      kind: 'preference',
      dayKey: lived[i],
      pref: { kind, match: `${match}${i >= RULES.length ? ` ${i}` : ''}`, value, stated },
    })
  }
  const chat = Array.from({ length: 3000 }, (_, i) => {
    const k = lived[Math.floor((i / 3000) * lived.length)]
    return {
      id: `y-chat${i}`,
      role: i % 2 ? 'mew' : 'user',
      body:
        i % 2
          ? `Moved ${pick(TITLES)[0]} to make room.`
          : `move ${pick(TITLES)[0]} to ${pick(['9', '10', '14', '16'])}:00`,
      ts: noonTs(k) + i,
    }
  })
  return { blocks, captures: [], chat, memory, chatDigests: [] }
}

/* ── the page ────────────────────────────────────────────────────────── */
const browser = await chromium.launch({ executablePath: findChromium(), args: ['--disable-gpu'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const cdp = await page.context().newCDPSession(page)
const errors = []
page.on('pageerror', (error) => {
  errors.push(error.message)
  console.log('PAGE ERROR:', error.message)
})
await page.addInitScript(() => {
  window.__mewWeekPauseClock = false
  const nativeSetInterval = window.setInterval.bind(window)
  window.setInterval = (handler, timeout = 0, ...args) => {
    if (timeout < 1000) return nativeSetInterval(handler, timeout, ...args)
    return nativeSetInterval(() => {
      if (!window.__mewWeekPauseClock) handler(...args)
    }, timeout)
  }
  const m = { commits: 0, gridRenders: 0, watch: false, longTasks: [], frames: [], framesOn: false }
  window.__mewWeekPerf = m
  let lastHook = null
  /* WeekColumns is the function fiber above the grid's root div (.nxs1) */
  const gridFiber = (root) => {
    const stack = [root.current]
    while (stack.length) {
      const f = stack.pop()
      if (!f) continue
      if (typeof f.type === 'string' && f.memoizedProps?.className === 'nxs1') return f.return
      if (f.sibling) stack.push(f.sibling)
      if (f.child) stack.push(f.child)
    }
    return null
  }
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    isDev: false,
    supportsFiber: true,
    inject() {
      return 1
    },
    onCommitFiberRoot(_id, root) {
      m.commits++
      if (!m.watch) return
      const hook = gridFiber(root)?.memoizedState ?? null
      if (hook && lastHook && hook !== lastHook) m.gridRenders++
      lastHook = hook
    },
    onCommitFiberUnmount() {},
  }
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) m.longTasks.push(entry.duration)
  }).observe({ entryTypes: ['longtask'] })
  let previous
  const frame = (time) => {
    if (m.framesOn && previous !== undefined) m.frames.push(time - previous)
    previous = time
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
})

const boot = async () => {
  await page.goto(clockUrl(base, '9:40'))
  await page.waitForSelector('.nx-stage', { timeout: 30000 })
  await page.evaluate(() => window.__mewConfigure?.({ hasSeenOnboarding: true }))
  await page.waitForSelector('.ob-scrim', { state: 'detached', timeout: 5000 }).catch(() => {})
}

/* load the year through Settings' restore, then start again on it */
await boot()
await page.click('text=settings')
const restore = page.locator('input[type="file"][accept=".json,application/json"]')
await restore.waitFor({ state: 'attached' })
const json = JSON.stringify(year())
await restore.setInputFiles({
  name: 'year.json',
  mimeType: 'application/json',
  buffer: Buffer.from(json),
})
/* the receipt is in the chat, on the week's page: back there, and wait for
   it (or a line that the file was refused, or the Settings row's wait) */
await page.click('text=← back to your week')
const outcome = await page
  .waitForFunction(
    () => {
      const chat = [...document.querySelectorAll('[data-msg]')].map((m) => m.textContent ?? '')
      if (chat.some((t) => /Restored(\.| —) /.test(t))) return 'restored'
      if (chat.some((t) => /To restore, pick a MEW backup/.test(t))) return 'not-a-backup'
      return null
    },
    null,
    { timeout: 180000, polling: 500 }
  )
  .then((h) => h.jsonValue())
  .catch(async (err) => {
    const tail = await page.evaluate(() => document.body.innerText.slice(-800))
    return `timeout (${err.message.split('\n')[0]}): ${JSON.stringify(tail)}`
  })
if (outcome !== 'restored') throw new Error(`the year's restore: ${outcome}`)
await boot()
await page.click('.seg2 button:has-text("Week")')
await page.waitForSelector('.wk-grid .nxb-blk', { timeout: 30000 })
await page.waitForTimeout(1500)
const loaded = await page.evaluate(() => ({
  tiles: document.querySelectorAll('.wk-grid .nxb-blk').length,
  days: [...document.querySelectorAll('.wk-grid [data-daykey]')].map((c) => c.dataset.daykey),
}))

const stats = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  const at = (q) =>
    sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : 0
  return {
    frames: sorted.length,
    p50: +at(0.5).toFixed(1),
    p95: +at(0.95).toFixed(1),
    longest: +(sorted.at(-1) ?? 0).toFixed(1),
    overTwoFrames: sorted.filter((ms) => ms > 2 * (1000 / 60) + 1).length,
  }
}
const reset = () =>
  page.evaluate(() => {
    const m = window.__mewWeekPerf
    Object.assign(m, { commits: 0, gridRenders: 0, longTasks: [], frames: [] })
  })
const read = () => page.evaluate(() => ({ ...window.__mewWeekPerf }))

await cdp.send('Emulation.setCPUThrottlingRate', { rate: RATE })
await page.evaluate(() => {
  window.__mewWeekPauseClock = true
  window.__mewWeekPerf.watch = true
})

/* control: a tap pins a block's card, and the grid renders for it */
const tile = page.locator('.wk-grid .nxb-col:not(.past) .nxb-blk').first()
await reset()
await tile.click()
await page
  .waitForFunction(() => window.__mewWeekPerf.gridRenders > 0, null, { timeout: 10000 })
  .catch(() => {})
const control = (await read()).gridRenders
await page.click('.week-summary')
await page.waitForTimeout(300)

/* pointer moves over the grid with no drag */
const grid = await page.locator('.wk-grid').boundingBox()
const cols = await page.$$eval('.wk-grid [data-daykey]', (els) =>
  els.map((el) => {
    const r = el.getBoundingClientRect()
    return { left: r.left, right: r.right }
  })
)
const way = []
for (let row = 0; row < 24; row++) {
  const y = grid.y + 6 + ((grid.height - 12) * row) / 23
  const order = row % 2 ? [...cols].reverse() : cols
  for (const c of order)
    for (const f of row % 2 ? [0.8, 0.5, 0.2] : [0.2, 0.5, 0.8])
      way.push([c.left + (c.right - c.left) * f, y])
}
await page.mouse.move(...way[0])
await page.waitForTimeout(500)
await reset()
await page.evaluate(() => (window.__mewWeekPerf.framesOn = true))
const sweepStart = Date.now()
for (const point of way) {
  await page.mouse.move(...point)
  await page.waitForTimeout(8)
}
const sweepMs = Date.now() - sweepStart
await page.evaluate(() => (window.__mewWeekPerf.framesOn = false))
const swept = await read()
const scrub = await page.evaluate(() => {
  const line = document.querySelector('.wk-grid .scrub-line')
  const tag = document.querySelector('.wk-grid .scrub-tag')
  return {
    shown: !!line && getComputedStyle(line).display !== 'none',
    time: tag?.textContent ?? null,
  }
})
await page.mouse.move(grid.x + grid.width / 2, grid.y - 40)

/* the hover card names the block under the pointer, or none (task 178): it
   kept naming the last block over an empty spot until the pointer left the
   grid. From a block's middle to an empty spot (3:00, clear of every block)
   of its own column and of another, the card goes within 200 ms and stays
   gone; back on the block, it names that block. At 1x CPU: the time the
   owner sees. The grid renders 0 times here too. */
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
const aim = await page.evaluate(() => {
  const cols = [...document.querySelectorAll('.wk-grid .nxb-col')]
  const emptyAt = (col) => {
    const r = col.getBoundingClientRect()
    const x = (r.left + r.right) / 2
    const y = r.top + (3 / 24) * r.height
    const hit = document.elementFromPoint(x, y)
    if (!hit || hit.closest('.nxb-col') !== col || hit.closest('.nxb-blk')) return null
    return { x, y, at: `${col.dataset.daykey} 3:00` }
  }
  for (const col of cols) {
    const own = emptyAt(col)
    const other = cols
      .filter((c) => c !== col)
      .map(emptyAt)
      .find(Boolean)
    if (!own || !other) continue
    for (const b of col.querySelectorAll('.nxb-blk')) {
      const r = b.getBoundingClientRect()
      const x = (r.left + r.right) / 2
      const y = (r.top + r.bottom) / 2
      const said = /^(.*), (\d+:\d\d) to (\d+:\d\d)/.exec(b.getAttribute('aria-label') ?? '')
      if (r.height >= 24 && said && document.elementFromPoint(x, y)?.closest('.nxb-blk') === b)
        return { block: { x, y, names: `${said[1]} ${said[2]}–${said[3]}` }, own, other }
    }
  }
  return null
})
/* what the card names: its title and its time, or null with no card */
const cardNames = () =>
  page.evaluate(() => {
    const t = document.querySelector('.wk-preview .wk-preview-t')
    const m = document.querySelector('.wk-preview .wk-preview-m')
    if (!t || !m) return null
    return `${t.textContent.replace(/^✓ /, '')} ${m.textContent.split(' · ')[0]}`
  })
const cardSteps = []
/* the card shows `want` within `withinMs` of the move and holds it to 600 ms */
async function cardAt(over, point, want, withinMs) {
  await page.mouse.move(point.x, point.y)
  const t0 = Date.now()
  let ms = null
  let held = true
  while (Date.now() - t0 < 600) {
    const names = await cardNames()
    if (ms == null && names === want) ms = Date.now() - t0
    else if (ms != null && names !== want) held = false
    await page.waitForTimeout(10)
  }
  const after = await cardNames()
  const ok = ms != null && ms <= withinMs && held && after === want
  cardSteps.push({ over, want, withinMs, ms, held, after, ok })
}
await reset()
if (aim) {
  await cardAt(`block ${aim.block.names}`, aim.block, aim.block.names, 500)
  await cardAt(`empty, its column: ${aim.own.at}`, aim.own, null, 200)
  await cardAt(`block ${aim.block.names}`, aim.block, aim.block.names, 500)
  await cardAt(`empty, another column: ${aim.other.at}`, aim.other, null, 200)
}
const carded = await read()
await page.mouse.move(grid.x + grid.width / 2, grid.y - 40)
await cdp.send('Emulation.setCPUThrottlingRate', { rate: RATE })

/* a 2 s drag across the days and hours */
await page.evaluate(() => (window.__mewWeekPerf.watch = false))
const handle = page.locator('.wk-grid .nxb-col:not(.past) .nxb-blk:not(.done):not(.thin)').first()
const hb = await handle.boundingBox()
await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2)
await page.mouse.down()
await reset()
await page.evaluate(() => (window.__mewWeekPerf.framesOn = true))
const dragStart = Date.now()
let moves = 0
for (;;) {
  const t = (Date.now() - dragStart) / 2000
  if (t >= 1) break
  const across =
    cols[
      Math.min(cols.length - 1, Math.floor((0.5 - 0.5 * Math.cos(t * 2 * Math.PI)) * cols.length))
    ]
  const x = (across.left + across.right) / 2 + Math.sin(t * 40) * 10
  const y = grid.y + grid.height * (0.2 + 0.6 * (0.5 - 0.5 * Math.cos(t * 6 * Math.PI)))
  await page.mouse.move(x, y)
  moves++
  await page.waitForTimeout(16)
}
await page.evaluate(() => (window.__mewWeekPerf.framesOn = false))
const dragged = await read()
const ghost = await page.locator('.wk-grid .wk-ghost').count()
await page.keyboard.press('Escape')
await page.mouse.up()

const result = {
  base,
  year: {
    blocks: 6500,
    memory: 20040,
    chat: 3000,
    rules: 40,
    tilesThisWeek: loaded.tiles,
    week: `${loaded.days[0]}…${loaded.days.at(-1)}`,
  },
  cpu: `${RATE}x`,
  control: { gridRendersForATap: control },
  pointer: {
    moves: way.length,
    ms: sweepMs,
    gridRenders: swept.gridRenders,
    commits: swept.commits,
    longTasksOver50Ms: swept.longTasks.filter((ms) => ms >= 50).length,
    frameMs: stats(swept.frames),
    scrubber: scrub,
  },
  hoverCard: {
    cpu: '1x',
    steps: cardSteps,
    gridRenders: carded.gridRenders,
  },
  drag: {
    moves,
    ghostShown: ghost > 0,
    commits: dragged.commits,
    longTasksOver50Ms: dragged.longTasks.filter((ms) => ms >= 50).length,
    longestTaskMs: +Math.max(0, ...dragged.longTasks).toFixed(1),
    frameMs: stats(dragged.frames),
  },
}
console.log(JSON.stringify(result, null, 2))
await browser.close()
if (asserting) {
  if (control === 0) throw new Error('the control: a tap on a block did not render the grid')
  if (swept.gridRenders !== 0)
    throw new Error(`the grid rendered ${swept.gridRenders} times under the pointer`)
  if (!scrub.shown) throw new Error('the scrubber is hidden after the sweep')
  if (!aim) throw new Error('the hover card: no block with an empty spot in view')
  for (const s of cardSteps)
    if (!s.ok)
      throw new Error(
        `the hover card over ${s.over}: want ${s.want ?? 'no card'} within ${s.withinMs} ms, ` +
          `got ${s.after ?? 'no card'}${s.ms == null ? '' : ` (right after ${s.ms} ms, held ${s.held})`}`
      )
  if (carded.gridRenders !== 0)
    throw new Error(`the grid rendered ${carded.gridRenders} times for the hover card`)
  if (!ghost) throw new Error('the drag drew no ghost')
}
if (errors.length) throw new Error(errors.join('\n'))
