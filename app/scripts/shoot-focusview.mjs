import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { findChromium } from './lib/chromium.mjs'
import { clockUrl, SHOOT_DATE } from './lib/shootClock.mjs'
import { watchCsp } from './lib/cspWatch.mjs'
import { PROPOSAL_CHIPS, useTheDay } from './lib/dayProposal.mjs'
import { configure } from './lib/configure.mjs'

const base = process.argv[2] ?? 'http://localhost:5199'
const outDir = path.resolve('shots/latest')
mkdirSync(outDir, { recursive: true })
const assert = (condition, message) => {
  if (!condition) throw new Error(`Focus view proof: ${message}`)
}

const browser = await chromium.launch({ executablePath: findChromium(), args: ['--disable-gpu'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('pageerror', (error) => console.log('PAGE ERROR:', error.message))
const csp = await watchCsp(page, base)
await page.goto(clockUrl(base, '9:40'))
await page.waitForSelector('.nx-stage')
await configure(page, { hasSeenOnboarding: true })
await page.waitForSelector('.ob-scrim', { state: 'detached', timeout: 5000 }).catch(() => {})
/* the day's meals and breather land on the morning proposal's tap (PLANNER 6) */
await useTheDay(page)
await page.waitForSelector('.focus-now-title')
await page.waitForTimeout(1400)

assert((await page.locator('.focus-now-title').textContent())?.includes('Q3 deck'), 'panel name')
assert((await page.locator('.focus-now-range').textContent())?.includes('9:00'), 'panel range')
assert((await page.locator('.focus-now-left').textContent())?.includes('left'), 'panel time left')
assert(await page.locator('.focus-row.current').isVisible(), 'NOW row rendered')
assert((await page.locator('.focus-row.current').textContent())?.includes('NOW'), 'NOW pill')

const arcs = page.locator('.nx-stage > svg path[role="button"]')
const arcCount = await arcs.count()
assert(arcCount === 8, `expected the original 8 arc buttons, found ${arcCount}`)
const arcPoint = (arc) =>
  arc.evaluate((element) => {
    const midpoint = element.getPointAtLength(element.getTotalLength() / 2)
    const screen = new DOMPoint(midpoint.x, midpoint.y).matrixTransform(element.getScreenCTM())
    return { x: screen.x, y: screen.y }
  })
const waitForCanvasArc = (point, drawn = true) =>
  page.waitForFunction(
    ({ point: screen, drawn: expected }) => {
      const canvas = document.querySelector('.focus-dial-overlay')
      const rect = canvas.getBoundingClientRect()
      const x = Math.round(((screen.x - rect.left) * canvas.width) / rect.width)
      const y = Math.round(((screen.y - rect.top) * canvas.height) / rect.height)
      const alpha = canvas.getContext('2d').getImageData(x, y, 1, 1).data[3]
      return expected ? alpha > 0 : alpha === 0
    },
    { point, drawn }
  )
for (let index = 0; index < arcCount; index++) {
  console.log('arc click:', index + 1, await arcs.nth(index).getAttribute('aria-label'))
  const point = await arcs.nth(index).evaluate((arc) => {
    const midpoint = arc.getPointAtLength(arc.getTotalLength() / 2)
    const screen = new DOMPoint(midpoint.x, midpoint.y).matrixTransform(arc.getScreenCTM())
    return { x: screen.x, y: screen.y }
  })
  await page.mouse.click(point.x, point.y)
  await page.waitForSelector('.nx-card.center', { state: 'visible', timeout: 3000 })
  await page.locator('.nx-card.center .cx').click()
  await page.waitForSelector('.nx-card.center', { state: 'detached' })
}
await csp.assertNone('the arc clicks')

const labelBounds = await page.locator('.pri-lbl').evaluateAll((labels) =>
  labels.map((label) => {
    const box = label.getBBox()
    const view = label.ownerSVGElement.viewBox.baseVal
    return {
      text: label.textContent,
      left: box.x,
      right: box.x + box.width,
      viewLeft: view.x,
      viewRight: view.x + view.width,
    }
  })
)
assert(
  labelBounds.every(
    (label) => label.left >= label.viewLeft - 0.5 && label.right <= label.viewRight + 0.5
  ),
  `every label stays inside the dial viewBox: ${JSON.stringify(labelBounds)}`
)
const labelText = labelBounds.map((label) => label.text).join(' ')
assert(labelText.includes('@ 13:00'), '13:00 is never clipped to @ 1')
for (const label of labelBounds) {
  const text = label.text ?? ''
  assert(!/@ \d{1,2}$/.test(text), `no label ends at a clipped hour: ${text}`)
  const ellipsis = text.indexOf('…')
  if (ellipsis >= 0) {
    const letters = (text.slice(0, ellipsis).match(/[\p{L}\p{N}]/gu) ?? []).length
    assert(letters >= 3, `an ellipsized title keeps at least 3 letters: ${text}`)
  }
}

const revealFor = async (name, time) => {
  await page.locator(`.nx-stage path[role="button"][aria-label^="${name}"]`).focus()
  await page.waitForTimeout(80)
  return page
    .locator('.focus-dial-reveal-label')
    .filter({ hasText: time })
    .evaluate((label) => {
      const box = (element) => {
        const rect = element.getBoundingClientRect()
        return {
          text: element.textContent,
          fontSize: parseFloat(getComputedStyle(element).fontSize),
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
        }
      }
      return {
        lines: [...label.querySelectorAll('.focus-reveal-line')].map(box),
        twelve: box([...document.querySelectorAll('.nx-num')].find((n) => n.textContent === '12')),
      }
    })
}
const overlaps = (a, b) =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
const assertRevealLines = (reveal) => {
  for (let index = 1; index < reveal.lines.length; index++) {
    assert(
      reveal.lines[index - 1].bottom <= reveal.lines[index].top,
      `reveal lines stay separate: ${JSON.stringify(reveal.lines)}`
    )
  }
}
const lunchReveal = await revealFor('Lunch', '@ 13:00')
assert(
  lunchReveal.lines
    .slice(0, -1)
    .map((line) => line.text)
    .join(' ') === 'Lunch, away from screen',
  `reveal keeps whole words: ${JSON.stringify(lunchReveal.lines)}`
)
assertRevealLines(lunchReveal)
const readoutSizes = await page
  .locator('.pri-readout')
  .evaluate((readout) =>
    ['.pri-range', '.pri-sub'].map((selector) =>
      parseFloat(getComputedStyle(readout.querySelector(selector)).fontSize)
    )
  )
assert(
  readoutSizes.every((size) => size >= 10),
  `HTML readout stays readable: ${readoutSizes}`
)
await page.screenshot({ path: path.join(outDir, 'focusview-reveal.png') })
const breatherReveal = await revealFor('Breather', '@ 12:00')
assertRevealLines(breatherReveal)
assert(
  !overlaps(breatherReveal.lines.at(-1), breatherReveal.twelve),
  `reveal time stays clear of the 12 numeral: ${JSON.stringify(breatherReveal)}`
)
const standupReveal = await revealFor('Team standup', '@ 11:30')
assertRevealLines(standupReveal)
const standupTime = standupReveal.lines.at(-1)
const standupGap = Math.max(
  standupReveal.twelve.top - standupTime.bottom,
  standupTime.top - standupReveal.twelve.bottom,
  standupReveal.twelve.left - standupTime.right,
  standupTime.left - standupReveal.twelve.right
)
assert(standupGap >= 2, `standup time leaves 2px clear of 12: ${JSON.stringify(standupReveal)}`)
assert(
  standupReveal.lines[0].fontSize === 11 && standupTime.fontSize === 10,
  `HTML reveal uses 11/10px screen text: ${JSON.stringify(standupReveal.lines)}`
)

const hiddenReply = page.locator('.pri-lbl').filter({ hasText: 'Reply to Sam' })
assert((await hiddenReply.count()) === 0, 'the readable fit rule hides the Reply label at rest')
await page.locator('.nx-stage path[role="button"][aria-label^="Reply to Sam"]').focus()
await page.waitForFunction(
  () => getComputedStyle(document.querySelector('.pri-readout')).opacity === '1'
)
assert((await hiddenReply.count()) === 0, 'a fit-hidden label stays hidden on keyboard focus')
const keyboardReveal = page.locator('.focus-dial-reveal-label').filter({ hasText: 'Reply to Sam' })
assert(
  await keyboardReveal
    .evaluate((label) => {
      /* the chip fades in over 0.14 s; the readout was already up from the last arc */
      const shown = () => getComputedStyle(label).opacity === '1'
      return new Promise((resolve) => {
        const started = performance.now()
        const poll = () =>
          shown() || performance.now() - started > 2000
            ? resolve(shown())
            : requestAnimationFrame(poll)
        poll()
      })
    })
    .catch(() => false),
  'keyboard focus reveals a fit-hidden label in the overlay'
)
const keyboardReadout = await page.locator('.focus-readout-item[aria-hidden="false"]').textContent()
assert(
  keyboardReadout?.includes('14:30') &&
    keyboardReadout.includes('15:00') &&
    keyboardReadout.includes('Reply to Sam'),
  'keyboard focus drives the same range and title readout as hover'
)
/* Every reveal, by keyboard and by hover: exactly one opaque chip, its own
   resting callout hidden, and its box clear of every hour numeral, the top bar
   and the readout. Fit-hidden callouts (Reply to Sam beside the 3) included. */
const revealClearance = async (where) => {
  const total = await page.locator('.focus-dial-reveal-label').count()
  const checked = new Set()
  let minGap = Infinity
  for (let index = 0; index < (await arcs.count()); index++) {
    const arc = arcs.nth(index)
    const name = await arc.getAttribute('aria-label')
    for (const how of ['keyboard', 'hover']) {
      await page.mouse.move(2, 2)
      await page.evaluate(() => document.activeElement?.blur())
      await page.waitForFunction(() => !document.querySelector('.focus-row.lit'))
      if (how === 'keyboard') await arc.focus()
      else await page.mouse.move(...Object.values(await arcPoint(arc)))
      await page.waitForSelector('.focus-row.lit')
      await page.waitForTimeout(240) // past the 0.14 s chip and 0.18 s callout fades
      const state = await page.evaluate(() => {
        const box = (element) => {
          const rect = element.getBoundingClientRect()
          return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }
        }
        const gap = (a, b) =>
          Math.max(b.left - a.right, a.left - b.right, b.top - a.bottom, a.top - b.bottom)
        const shown = [...document.querySelectorAll('.focus-dial-reveal-label')].filter(
          (label) => getComputedStyle(label).opacity !== '0'
        )
        if (shown.length === 0) return { shown: 0 }
        const reveal = shown[0]
        const chip = box(reveal)
        const id = reveal.dataset.blockId
        const resting = document.querySelector(`.pri-lbl[data-block-id="${id}"]`)
        const named = (element) => element.textContent?.trim() || element.className
        const blockers = [
          ...[...document.querySelectorAll('.nx-num')].map((n) => ['numeral ' + n.textContent, n]),
          ...[...document.querySelectorAll('.nx-topbar *')]
            .filter(
              (element) =>
                element.getBoundingClientRect().width > 1 &&
                getComputedStyle(element).opacity !== '0'
            )
            .map((element) => ['top bar ' + named(element), element]),
          ...[...document.querySelectorAll('.focus-readout-item[aria-hidden="false"]')].map(
            (element) => ['readout', element]
          ),
        ].map(([what, element]) => ({ what, gap: gap(chip, box(element)) }))
        const background = getComputedStyle(reveal)
          .backgroundColor.match(/[\d.]+/g)
          .map(Number)
        return {
          shown: shown.length,
          id,
          text: reveal.textContent,
          opacity: getComputedStyle(reveal).opacity,
          opaque: background.length === 3 || background[3] === 1,
          restingOpacity: resting ? getComputedStyle(resting).opacity : null,
          /* the other callouts a pointer brings up step back (focus.css, data-reveal-lit) */
          brightestNeighbour: Math.max(
            0,
            ...[...document.querySelectorAll('.pri-lbl')]
              .filter((label) => label.dataset.blockId !== id)
              .map((label) => Number(getComputedStyle(label).opacity))
          ),
          /* callouts hidden at rest (opacity 0 on the element) must stay hidden */
          surfaced: [...document.querySelectorAll('.pri-lbl')]
            .filter(
              (label) =>
                label.getAttribute('opacity') === '0' && getComputedStyle(label).opacity !== '0'
            )
            .map((label) => label.textContent),
          tightest: blockers.sort((a, b) => a.gap - b.gap)[0],
        }
      })
      if (state.shown === 0) continue // a done block keeps no callout, so no reveal
      const label = `${where} ${how} ${name}`
      assert(state.shown === 1 && state.opacity === '1', `${label}: one reveal shows`)
      assert(state.opaque, `${label}: the reveal chip is opaque`)
      assert(
        state.restingOpacity === null || state.restingOpacity === '0',
        `${label}: its resting callout hides under the reveal (${state.restingOpacity})`
      )
      if (how === 'hover')
        assert(
          state.brightestNeighbour <= 0.25,
          `${label}: the other callouts step back (brightest ${state.brightestNeighbour})`
        )
      if (how === 'keyboard')
        assert(
          state.surfaced.length === 0,
          `${label}: a keyboard reveal surfaces no hidden callout: ${state.surfaced}`
        )
      assert(
        state.tightest.gap >= 1.5,
        `${label}: reveal "${state.text}" clears ${state.tightest.what} (gap ${state.tightest.gap.toFixed(1)} px)`
      )
      minGap = Math.min(minGap, state.tightest.gap)
      checked.add(state.id)
    }
  }
  assert(checked.size === total, `${where}: checked ${checked.size} of ${total} reveals`)
  await page.mouse.move(2, 2)
  await page.evaluate(() => document.activeElement?.blur())
  console.log(
    `reveal clearance ${where}: ${total} reveals x 2 ways, tightest gap ${minGap.toFixed(1)} px`
  )
}
await revealClearance('1440x900 9:40')
await csp.assertNone('every reveal at 1440x900')

/* A hover over another arc and away hands the readout back to the keyboard. */
await page.locator('.nx-stage path[role="button"][aria-label^="Reply to Sam"]').focus()
await page.mouse.move(
  ...Object.values(
    await arcPoint(page.locator('.nx-stage path[role="button"][aria-label^="Walk"]'))
  )
)
await page.waitForFunction(() =>
  document.querySelector('.focus-readout-item[aria-hidden="false"]')?.textContent?.includes('Walk')
)
await page.mouse.move(1000, 100)
await page
  .waitForFunction(
    () =>
      document
        .querySelector('.focus-readout-item[aria-hidden="false"]')
        ?.textContent?.includes('Reply to Sam'),
    undefined,
    { timeout: 3000 }
  )
  .catch(() =>
    assert(false, 'leaving a hovered arc hands the readout back to the keyboard-focused arc')
  )
await page
  .waitForFunction(
    () =>
      [...document.querySelectorAll('.focus-dial-reveal-label')].some(
        (label) =>
          label.textContent.includes('Reply to Sam') && getComputedStyle(label).opacity === '1'
      ),
    undefined,
    { timeout: 3000 }
  )
  .catch(() => assert(false, 'leaving a hovered arc restores the keyboard-focused reveal'))

await page.mouse.move(1000, 100)
for (let index = 0; index < 4; index++) {
  await page.keyboard.press('Tab')
  if (
    await page.evaluate(
      () => !document.querySelector('.nx-stage')?.contains(document.activeElement)
    )
  )
    break
}
await page.waitForFunction(
  () => getComputedStyle(document.querySelector('.pri-readout')).opacity === '0'
)
assert((await hiddenReply.count()) === 0, 'leaving arc focus restores the idle dial')

const keyboard = await page.locator('.focus-row-hit').evaluateAll((rows) =>
  rows.map((row) => ({
    tabIndex: row.tabIndex,
    label: row.getAttribute('aria-label') ?? '',
  }))
)
assert(keyboard.length === arcCount, 'every dial block also has a day row')
assert(
  keyboard.filter((row) => row.tabIndex === 0).length === 1 &&
    keyboard.every((row) => row.tabIndex <= 0 && /\d{1,2}:\d{2}/.test(row.label)),
  'one roving tab stop and every row announces its time'
)
await page.locator('.focus-row-hit[tabindex="0"]').focus()
await page.keyboard.press('ArrowDown')
await page.waitForFunction(() => document.activeElement?.getAttribute('tabindex') === '0')
assert(
  await page
    .locator('.focus-row-hit[tabindex="0"]')
    .evaluate((row) => row === document.activeElement),
  'arrow keys move the row tab stop'
)
await page.evaluate(() => document.activeElement?.blur())

let lastArcPoint
for (let index = 0; index < arcCount; index++) {
  await page.mouse.move(1000, 100)
  await page.waitForFunction(() => !document.querySelector('.focus-row.lit'))
  const row = page.locator('.focus-row').nth(index)
  const id = await row.getAttribute('data-block-id')
  const point = await arcPoint(arcs.nth(index))
  lastArcPoint = point
  await row.evaluate((element, rowIndex) => {
    const list = element.closest('.focus-day-list')
    const rowH = parseFloat(
      getComputedStyle(list.querySelector('.focus-day-track')).getPropertyValue('--row-h')
    )
    list.scrollTo({ top: rowIndex * rowH, behavior: 'auto' })
  }, index)
  await row.hover()
  await page.waitForSelector(`.focus-row.lit[data-block-id="${id}"]`)
  await waitForCanvasArc(point)
  assert(
    (await page.locator('.focus-row.lit').count()) === 1,
    `row ${index + 1} lights exactly one row`
  )

  await page.mouse.move(point.x, point.y)
  await page.waitForSelector(`.focus-row.lit[data-block-id="${id}"]`)
  await waitForCanvasArc(point)
  const visible = await row.evaluate((element) => {
    const list = element.closest('.focus-day-list').getBoundingClientRect()
    const rect = element.getBoundingClientRect()
    return rect.top >= list.top - 1 && rect.bottom <= list.bottom + 1
  })
  assert(visible, `arc ${index + 1} scrolls its row into view`)
  if (index === 3) {
    const reveal = await page
      .locator('.focus-dial-reveal-label')
      .filter({ hasText: 'Lunch' })
      .textContent()
    assert(
      reveal?.includes('Lunch') && reveal.includes('from screen'),
      'mouse arc reveals full title'
    )
  }
}
/* the sweep scrolled the list itself, as an owner would: leaving keeps that place */
const ownerTop = await page.locator('.focus-day-list').evaluate((list) => list.scrollTop)
await page.mouse.move(0, 0)
await page.waitForFunction(() => !document.querySelector('.focus-row.lit'))
await waitForCanvasArc(lastArcPoint, false)
await page.waitForTimeout(150)
assert(
  (await page.locator('.focus-day-list').evaluate((list) => list.scrollTop)) === ownerTop,
  'leaving keeps the list where the owner scrolled it'
)
await arcs.first().focus()
await page.waitForSelector('.focus-row.lit')
await waitForCanvasArc(await arcPoint(arcs.first()))
await page.evaluate(() => document.activeElement?.blur())
await page.waitForFunction(() => !document.querySelector('.focus-row.lit'))
await page.goto(clockUrl(base, '9:40'))
await page.waitForSelector('.focus-row.current')
await configure(page, { hasSeenOnboarding: true })
await page.waitForTimeout(500)

const nowInView = await page.locator('.focus-row.current').evaluate((row) => {
  const list = row.closest('.focus-day-list').getBoundingClientRect()
  const rect = row.getBoundingClientRect()
  return rect.top >= list.top - 1 && rect.bottom <= list.bottom + 1
})
assert(nowInView, 'NOW row is visible inside the faded list window')

/* The list follows now until the owner scrolls it, by any means; then it stays.
   A dial item that scrolls its row into view hands the list back on leave. */
const list = page.locator('.focus-day-list')
const listTop = () => list.evaluate((element) => element.scrollTop)
const settle = () => page.waitForTimeout(200)
const rowSweep = async (where) => {
  const before = await listTop()
  const targets = await page.locator('.focus-row').evaluateAll((rows) => {
    const box = rows[0].closest('.focus-day-list').getBoundingClientRect()
    return rows
      .map((row) => ({ id: row.dataset.blockId, rect: row.getBoundingClientRect() }))
      .filter(({ rect }) => rect.top >= box.top && rect.bottom <= box.bottom)
      .map(({ id, rect }) => ({ id, x: rect.left + 24, y: rect.top + rect.height / 2 }))
  })
  assert(targets.length >= 2, `${where}: at least two whole rows to sweep`)
  for (const target of targets) {
    await page.mouse.move(target.x, target.y, { steps: 4 })
    await page.waitForSelector(`.focus-row.lit[data-block-id="${target.id}"]`)
    assert(
      (await page.locator('.focus-row.lit').getAttribute('data-block-id')) === target.id &&
        (await listTop()) === before,
      `${where}: the pointer lights the row under it and the list stays put`
    )
  }
  await page.mouse.move(2, 2)
  await settle()
  assert((await listTop()) === before, `${where}: leaving the rows keeps the list put`)
  return before
}
const offscreenArc = async () => {
  const rows = await page.locator('.focus-row').evaluateAll((all) => {
    const box = all[0].closest('.focus-day-list').getBoundingClientRect()
    return all.map((row) => {
      const rect = row.getBoundingClientRect()
      return rect.bottom <= box.top || rect.top >= box.bottom
    })
  })
  const index = rows.findIndex(Boolean)
  assert(index >= 0, 'some row sits off screen')
  return index
}

// following now: an arc whose row is off screen scrolls it in, and leaving returns to now
const nowTop = await listTop()
let hidden = await offscreenArc()
await page.mouse.move(...Object.values(await arcPoint(arcs.nth(hidden))))
await page.waitForFunction(
  (top) => document.querySelector('.focus-day-list').scrollTop !== top,
  nowTop
)
await page.mouse.move(2, 2)
await page.waitForFunction(
  (top) => document.querySelector('.focus-day-list').scrollTop === top,
  nowTop
)

// PageDown from a focused row: the list stays where the keys put it
await page.locator('.focus-row-hit[tabindex="0"]').focus()
await page.keyboard.press('PageDown')
await page.waitForFunction(
  (top) => document.querySelector('.focus-day-list').scrollTop !== top,
  nowTop
)
await settle()
const pagedTop = await rowSweep('after PageDown')
// an arc over a row now off screen scrolls it in; leaving hands back the owner's place
hidden = await offscreenArc()
await page.mouse.move(...Object.values(await arcPoint(arcs.nth(hidden))))
await page.waitForFunction(
  (top) => document.querySelector('.focus-day-list').scrollTop !== top,
  pagedTop
)
await page.mouse.move(2, 2)
await page
  .waitForFunction((top) => document.querySelector('.focus-day-list').scrollTop === top, pagedTop, {
    timeout: 3000,
  })
  .catch(() => assert(false, 'leaving an arc returns the list to the owner’s own position'))
await page.evaluate(() => document.activeElement?.blur())

// a plain scroll (what a scrollbar drag sends, no wheel or key) counts the same
await page.goto(clockUrl(base, '9:40'))
await page.waitForSelector('.focus-row.current')
await configure(page, { hasSeenOnboarding: true })
await page.waitForTimeout(500)
const plainTop = await list.evaluate((element) => {
  element.scrollTop = element.scrollHeight - element.clientHeight
  return element.scrollTop
})
await settle()
assert((await rowSweep('after a plain scroll')) === plainTop, 'a plain scroll keeps its place')
console.log(`list follows the owner: now ${nowTop}, PageDown ${pagedTop}, plain scroll ${plainTop}`)
await page.goto(clockUrl(base, '9:40'))
await page.waitForSelector('.focus-row.current')
await configure(page, { hasSeenOnboarding: true })
await page.waitForTimeout(500)
await page.screenshot({ path: path.join(outDir, 'focusview-1440.png') })

await page.setViewportSize({ width: 960, height: 1080 })
await page.waitForSelector('.focus-view[data-mode="list"]')
assert((await page.locator('.nx-stage').count()) === 0, 'half-screen list mode hides the dial')
assert(await page.locator('.focus-now-title').isVisible(), 'half-screen panel remains')
assert((await page.locator('.focus-row').count()) === arcCount, 'half-screen keeps every row')
await page.locator('.focus-list-day button').first().click()
await page.waitForFunction(() =>
  document.querySelector('.focus-now-eyebrow')?.textContent?.includes('SEP 15')
)
assert(
  (await page.locator('.focus-now-left').textContent()) === 'on this day',
  'list mode describes the selected past day without a live countdown'
)
await page.locator('.focus-list-today').click()
await page.waitForFunction(() =>
  document.querySelector('.focus-now-eyebrow')?.textContent?.startsWith('NOW')
)
await page.screenshot({ path: path.join(outDir, 'focusview-half.png') })

const openAt = async (time) => {
  await page.goto(clockUrl(base, time))
  await page.waitForSelector('.focus-view')
  await configure(page, { hasSeenOnboarding: true })
  await page.waitForSelector('.ob-scrim', { state: 'detached', timeout: 5000 }).catch(() => {})
  await page.waitForSelector('.focus-now-title')
  await page.waitForTimeout(1400)
}

await page.setViewportSize({ width: 1440, height: 600 })
await openAt('10:05')
await page.waitForSelector('.focus-view[data-mode="list"]')
assert(
  await page.locator('.focus-day-list').evaluate((list) => list.getBoundingClientRect().height > 0),
  '1440x600 keeps day rows visible'
)
assert(
  await page
    .locator('.focus-now')
    .evaluate((panel) => panel.getBoundingClientRect().bottom <= innerHeight),
  '1440x600 keeps the whole panel in view'
)

await page.setViewportSize({ width: 1100, height: 500 })
await page.waitForSelector('.focus-view[data-mode="list"]')
assert(
  await page.locator('.focus-day-list').evaluate((list) => list.getBoundingClientRect().height > 0),
  '1100x500 keeps day rows visible'
)
assert(
  await page
    .locator('.focus-now')
    .evaluate((panel) => panel.getBoundingClientRect().bottom <= innerHeight),
  '1100x500 keeps the whole panel in view'
)
await page.screenshot({ path: path.join(outDir, 'focusview-short.png') })

await page.setViewportSize({ width: 1280, height: 720 })
await page.waitForSelector('.focus-view[data-mode="dial"]')
assert(
  await page
    .locator('.focus-day-list')
    .evaluate((list) => list.getBoundingClientRect().height >= 115),
  '1280x720 preserves three compact rows'
)

await page.setViewportSize({ width: 1920, height: 1080 })
await openAt('12:12')
await page.waitForSelector('.focus-view[data-arrangement="side"]')
const navOverlaps = await page.locator('.navlink').evaluateAll((links) => {
  const panel = document.querySelector('.focus-now').getBoundingClientRect()
  return links.filter((link) => {
    const rect = link.getBoundingClientRect()
    return (
      rect.left < panel.right &&
      rect.right > panel.left &&
      rect.top < panel.bottom &&
      rect.bottom > panel.top
    )
  }).length
})
assert(navOverlaps === 0, 'side layout keeps nav links off the now panel')
await revealClearance('1920x1080 side 12:12')
await csp.assertNone('every reveal at 1920x1080')
await page.screenshot({ path: path.join(outDir, 'focusview-side.png') })

await page.setViewportSize({ width: 1440, height: 900 })
await openAt('10:05')
await page.locator('.nx-day-step.prev').click()
await page.waitForFunction(() =>
  document.querySelector('.focus-now-eyebrow')?.textContent?.includes('SEP 15')
)
assert(
  (await page.locator('.focus-now-left').textContent()) === 'on this day',
  'past day panel uses its date, not TODAY'
)
await page.locator('.nx-day-step.next').click()
await page.locator('.nx-day-step.next').click()
await page.waitForFunction(() =>
  document.querySelector('.focus-now-eyebrow')?.textContent?.includes('SEP 17')
)
assert(
  (await page.locator('.focus-now-left').textContent()) === 'on this day',
  'future day panel uses its date, not NEXT 0:00'
)

await openAt('12:12')
for (let index = 0; index < 10; index++) await page.locator('.nx-day-step.prev').click()
assert(
  (await page.locator('.focus-now-title').textContent()) === 'A clear day.',
  'past empty title'
)
assert(
  (await page.locator('.focus-now-meta').count()) === 0 &&
    (await page.locator('.focus-now-next').count()) === 0,
  'past empty panel has no second line'
)
assert((await page.locator('.focus-day-empty').textContent()) === 'A clear day.', 'past empty list')
assert(
  (await page.locator('.clk-center .nx-meta').textContent()) === 'a clear day',
  'past empty centre'
)
await openAt('12:12')
for (let index = 0; index < 10; index++) await page.locator('.nx-day-step.next').click()
const futurePanel = await page.locator('.focus-now').textContent()
assert(
  futurePanel?.includes('Open time all day') &&
    futurePanel.includes('Room for whatever you choose.'),
  'future empty panel keeps open time and choice'
)
assert(
  (await page.locator('.focus-day-empty').textContent()) === 'A clear day — room for what matters.',
  'future empty list'
)
assert(
  (await page.locator('.clk-center .nx-meta').textContent()) === 'a clear day · open all day',
  'future empty centre'
)

await page.setViewportSize({ width: 1440, height: 900 })
await openAt('11:45')
await page.waitForSelector('.focus-row.current')
await page.waitForTimeout(500)
assert(
  (await page.locator('.focus-day-list').evaluate((list) => list.scrollTop)) === 0,
  'initial scroll lands exactly on the row above NOW'
)
await page.screenshot({ path: path.join(outDir, 'focusview-initial.png') })
await openAt('12:12')
await page.waitForSelector('.focus-next-pill')
await page.waitForTimeout(100)
assert(
  (await page.locator('.focus-day-list').evaluate((list) => list.scrollTop)) === 56,
  'initial NEXT scroll lands on one past row without a cancelled animation'
)

await page.setViewportSize({ width: 1100, height: 740 })
await openAt('10:05')
const textSizes = await page.locator('.focus-view').evaluate((root) => {
  const scale = Number(root.style.getPropertyValue('--dial-s'))
  return ['.nx-num', '.nx-meta', '.pri-demote'].map((selector) => {
    const element = root.querySelector(selector)
    return parseFloat(getComputedStyle(element).fontSize) * scale
  })
})
assert(
  textSizes.every((size) => size >= 9.9),
  `dial text stays readable: ${textSizes.join(', ')}`
)
await page.screenshot({ path: path.join(outDir, 'focusview-compact.png') })

for (const mode of ['readable', 'none', 'all']) {
  const url = new URL(clockUrl(base, '10:05'))
  url.searchParams.set('dial', '0.8')
  url.searchParams.set('dialtext', mode)
  await page.goto(url.toString())
  await page.waitForSelector('.focus-view')
  await configure(page, { hasSeenOnboarding: true })
  await page.waitForTimeout(1400)
  assert(
    (await page.locator('.focus-view').getAttribute('data-dial-text')) === mode,
    `${mode} variant selected`
  )
  assert(
    (await page
      .locator('.focus-view')
      .evaluate((root) => root.style.getPropertyValue('--dial-s'))) === '0.8',
    `${mode} honours dial=0.8`
  )
  const variantArcs = page.locator('.nx-stage path[role="button"]')
  assert((await variantArcs.count()) === arcCount, `${mode} keeps every arc`)
  if (mode === 'none') {
    assert((await page.locator('.pri-lbl').count()) === 0, 'none hides arc labels')
    assert((await page.locator('.nx-num').count()) === 0, 'none hides numerals')
    assert(
      (await page.locator('.clk-center').evaluate((center) => getComputedStyle(center).opacity)) ===
        '0',
      'none hides centre text'
    )
  }
  const point = await variantArcs.first().evaluate((arc) => {
    const midpoint = arc.getPointAtLength(arc.getTotalLength() / 2)
    const screen = new DOMPoint(midpoint.x, midpoint.y).matrixTransform(arc.getScreenCTM())
    return { x: screen.x, y: screen.y }
  })
  await page.mouse.click(point.x, point.y)
  await page.waitForSelector('.nx-card.center', { state: 'visible' })
  await page.locator('.nx-card.center .cx').click()
}

await openAt('9:40')
await page.locator('.pri-demote').focus()
await page.keyboard.press('Enter')
await page.waitForSelector('.focus-now[data-kind="gap"]')
assert((await page.locator('.focus-row.current').count()) === 0, 'demote clears NOW in the list')
assert(
  (await page.locator('.focus-row.next').count()) === 1,
  'demote selects the next foreground block with the panel rule'
)
/* the panel phase below starts from this demote, two page loads later: wait
   until the block's row is stored, since a navigation can drop an IndexedDB
   write still in flight (a slow runner, #269's d5a7cfe ui-proofs) */
const storedAttention = (title, day) =>
  page.evaluate(
    ({ title, day }) =>
      new Promise((resolve) => {
        const open = indexedDB.open('mew')
        open.onerror = () => resolve(null)
        open.onsuccess = () => {
          const db = open.result
          const rows = db.transaction('blocks').objectStore('blocks').getAll()
          rows.onerror = () => (db.close(), resolve(null))
          rows.onsuccess = () => {
            db.close()
            const block = rows.result.find(
              (row) => row.dayKey === day && row.title?.startsWith(title)
            )
            resolve(block ? (block.attention ?? 'focus') : null)
          }
        }
      }),
    { title, day }
  )
for (let tries = 0; (await storedAttention('Q3 deck', SHOOT_DATE)) !== 'background'; tries++) {
  assert(tries < 30, 'the demote is stored before the page moves on')
  await page.waitForTimeout(100)
}

/* Escape on the dial lets go: the readout, the reveal and the lit row clear. */
await openAt('12:12')
await page.mouse.move(2, 2)
await page.locator('.nx-stage path[role="button"][aria-label^="Dinner"]').focus()
await page.waitForSelector('.focus-row.lit')
await page.waitForFunction(
  () => getComputedStyle(document.querySelector('.pri-readout')).opacity === '1'
)
await page.keyboard.press('Escape')
await page
  .waitForFunction(
    () =>
      !document.querySelector('.focus-row.lit') &&
      getComputedStyle(document.querySelector('.pri-readout')).opacity === '0' &&
      [...document.querySelectorAll('.focus-dial-reveal-label')].every(
        (label) => getComputedStyle(label).opacity === '0'
      ),
    undefined,
    { timeout: 3000 }
  )
  .catch(() => assert(false, 'Escape clears the readout, the reveal and the lit row'))
await page.evaluate(() => document.activeElement?.blur())

/* Keyboard focus on an all-day badge drives its readout, as a hover does. */
await openAt('9:40')
await page.evaluate(
  (dayKey) =>
    window.__mewSimulatePull?.([
      { eventId: 'fv-offsite', title: 'Offsite', startMin: 0, endMin: 0, allDay: true, dayKey },
    ]),
  SHOOT_DATE
)
const badge = page.locator('.dial-badges .dial-badge:not(.more)').first()
await badge.waitFor({ timeout: 5000 })
await page.mouse.move(1000, 100)
await badge.focus()
await page.waitForFunction(
  () => getComputedStyle(document.querySelector('.pri-readout')).opacity === '1'
)
const badgeReadout = await page.evaluate(() => ({
  item: document.querySelector('.focus-readout-item[aria-hidden="false"]')?.textContent ?? '',
  idle: document.querySelector('.pri-idle')?.getAttribute('aria-hidden'),
}))
assert(
  badgeReadout.item.includes('all day') && badgeReadout.item.includes('Offsite'),
  `keyboard focus on a badge shows its whole-day readout: ${JSON.stringify(badgeReadout)}`
)
assert(badgeReadout.idle === 'true', 'the idle hint steps aside for the badge readout')
await page.evaluate(() => document.activeElement?.blur())
await page.waitForFunction(
  () => document.querySelector('.pri-idle')?.getAttribute('aria-hidden') === 'false'
)

/* VIEW 4: the mode switch, remembered, and the dial's actions with the dial hidden. */
const storedMode = () => page.evaluate(() => localStorage.getItem('mew.focus.mode'))
const viewCard = '.focus-view > .nx-card.center'
const closeCard = async () => {
  await page.locator('.nx-card.center .cx').click()
  await page.waitForSelector('.nx-card.center', { state: 'detached' })
}
await openAt('9:40')
assert(
  (await page.locator('.focus-view').getAttribute('data-mode')) === 'dial',
  'auto shows the dial at 1440x900'
)
// with the dial on screen a row opens the dial's own card, never a second one
await page.locator('.focus-row.next').click()
await page.waitForSelector('.nx-stage .nx-card.center')
assert(
  (await page.locator('.nx-card.center').count()) === 1 &&
    (await page.locator(viewCard).count()) === 0,
  'in dial mode a row opens the dial’s one card'
)
assert(
  (await page.locator('.nx-card.center .ct').textContent()) === 'Team standup',
  'the dial card names the clicked row'
)
await closeCard()
// a closed card hands focus back to what opened it, the dial's card too (part B)
const dialModeRow = page.locator('.focus-row.next .focus-row-hit')
await dialModeRow.focus()
await page.keyboard.press(' ')
await page.waitForSelector('.nx-stage .nx-card.center')
await closeCard()
assert(
  await dialModeRow.evaluate((row) => row === document.activeElement),
  'closing the dial’s card hands focus back to the row that opened it'
)

await page.getByRole('button', { name: 'list', exact: true }).click()
await page.waitForSelector('.focus-view[data-mode="list"]')
assert((await storedMode()) === 'list', 'list choice is stored')
assert(
  (await page.locator('.focus-mode-switch button[aria-pressed="true"]').textContent()) === 'list',
  'the switch shows list pressed'
)
const nextRow = page.locator('.focus-row.next .focus-row-hit')
await nextRow.click()
await page.waitForSelector(viewCard)
assert(
  (await page.locator(`${viewCard} .ct`).textContent()) === 'Team standup',
  'a row click opens its card with the dial hidden'
)
await closeCard()
await nextRow.focus()
await page.keyboard.press('Enter')
await page.waitForSelector(viewCard)
await closeCard()
await nextRow.focus()
await page.keyboard.press(' ')
await page.waitForSelector(viewCard)
await closeCard()
assert(
  await nextRow.evaluate((row) => row === document.activeElement),
  'closing the view’s card hands focus back to its row'
)
// the view's card closes as the dial's does: Escape, or a press outside it (part B)
await page.keyboard.press(' ')
await page.waitForSelector(viewCard)
await page.keyboard.press('Escape')
await page
  .waitForSelector(viewCard, { state: 'detached', timeout: 2000 })
  .catch(() => assert(false, 'Escape closes the view’s card'))
assert(
  await nextRow.evaluate((row) => row === document.activeElement),
  'Escape hands focus back to the row'
)
await nextRow.click()
await page.waitForSelector(viewCard)
await page.locator('.focus-now-eyebrow').click() // outside the card, and inert
await page
  .waitForSelector(viewCard, { state: 'detached', timeout: 2000 })
  .catch(() => assert(false, 'a press outside closes the view’s card'))
/* The panel carries the dial centre. Q3 deck is still in the background from the
   demote phase above, so the panel names the next block, Team standup. */
const deckRow = page.locator('.focus-row-hit[aria-label^="Q3 deck"]')
const deckInBackground = async () =>
  (await deckRow.getAttribute('aria-label'))?.includes('in the background') ?? false
assert(await deckInBackground(), 'Q3 deck starts in the background (the demote phase above)')
assert(
  (await page.locator('.focus-now-demote').count()) === 0,
  'no demote chip while nothing runs in focus'
)
await page.locator('.focus-now-open').click()
await page.waitForSelector(viewCard)
assert(
  (await page.locator(`${viewCard} .ct`).textContent()) === 'Team standup',
  'the panel title opens the block it names'
)
await closeCard()
// Enter on a background row brings it to focus, as Enter does on the dial
await deckRow.focus()
await page.keyboard.press('Enter')
await page.waitForSelector('.focus-now-demote')
assert(
  (await page.locator('.focus-now-title').textContent())?.startsWith('Q3 deck') &&
    !(await deckInBackground()) &&
    (await page.locator(viewCard).count()) === 0,
  'Enter on a background row brings it to focus without opening a card'
)
// the panel's chip lets the running block run in the background, as the dial centre's does
assert(
  await page
    .locator('.focus-now-demote')
    .evaluate((chip) => getComputedStyle(chip).backgroundColor !== 'rgba(0, 0, 0, 0)'),
  'the demote chip is tinted'
)
await page.locator('.focus-now-demote').click()
await page.waitForSelector('.focus-now[data-kind="gap"]')
assert(
  (await deckInBackground()) && (await page.locator('.focus-now-demote').count()) === 0,
  'the panel chip lets the running block run in the background'
)
await deckRow.focus()
await page.keyboard.press('Enter')
await page.waitForSelector('.focus-now-demote')
// the all-day labels sit above the list as chips that open their card. Offsite
// was pulled in by the badge phase above and is still there after the reload.
const offsiteChip = page.locator('.focus-allday-chip', { hasText: 'Offsite' })
assert((await offsiteChip.count()) === 1, 'the all-day label shows as one chip above the list')
assert(
  await offsiteChip.evaluate(
    (chip) => getComputedStyle(chip).backgroundColor !== 'rgba(0, 0, 0, 0)'
  ),
  'the all-day chip is tinted'
)
await offsiteChip.click()
await page.waitForSelector(viewCard)
assert(
  (await page.locator(`${viewCard} .ct`).textContent()) === 'Offsite',
  'an all-day chip opens its card'
)
await closeCard()

/* The dial's loose-threads rail stays reachable with the dial hidden (#269
   review, red 2). A meeting that ended unmarked this morning is a slipped
   thread: the rail sits in the list head in panel and list mode, expands, and
   its action runs. */
await page.evaluate(
  (dayKey) =>
    window.__mewSimulatePull?.([
      { eventId: 'fv-slipped', title: 'Vendor call', startMin: 480, endMin: 510, dayKey },
    ]),
  SHOOT_DATE
)
const rail = page.locator('.focus-list-head .frail')
await rail.waitFor({ timeout: 5000 })
assert(
  /^loose threads — [1-9]\d* open$/.test((await rail.getAttribute('aria-label')) ?? ''),
  'list mode carries the loose-threads rail'
)
await page.getByRole('button', { name: 'panel', exact: true }).click()
await page.waitForSelector('.focus-view[data-mode="panel"]')
assert(await rail.isVisible(), 'panel mode carries the loose-threads rail')
// panel mode: after "run in background", the panel offers the way back (part B)
await page.locator('.focus-now-demote').click()
const resume = page.getByRole('button', { name: 'bring Q3 deck back to focus', exact: true })
await resume.waitFor({ timeout: 3000 })
await page.screenshot({ path: path.join(outDir, 'focusmode-panel-resume.png') })
await resume.click()
await page.waitForSelector('.focus-now-demote')
assert(
  (await page.locator('.focus-now-title').textContent())?.startsWith('Q3 deck') &&
    (await resume.count()) === 0,
  'the panel brings the block it let run in the background back to focus'
)
await page.getByRole('button', { name: 'list', exact: true }).click()
await page.waitForSelector('.focus-view[data-mode="list"]')
await rail.click()
const slippedRow = page.locator('.focus-list-head .tbox .trow', { hasText: 'Vendor call' })
await slippedRow.waitFor()
assert(
  (await slippedRow.textContent())?.includes('was '),
  'the rail lists the slipped meeting with when it was'
)
await page.screenshot({ path: path.join(outDir, 'focusmode-list-threads.png') })
/* a rail chip's name carries its row's title (task 92) */
await slippedRow.getByRole('button', { name: 'done: Vendor call', exact: true }).click()
await page
  .waitForFunction(
    () =>
      ![...document.querySelectorAll('.trow')].some((row) =>
        row.textContent.includes('Vendor call')
      )
  )
  .catch(() => assert(false, 'the rail’s done action completes the slipped thread'))
// the date between the arrows opens the dial's day picker (part B)
const datePick = page.locator('.focus-list-pick')
await datePick.click()
await page.waitForSelector('.focus-list-dp [role="dialog"]')
await page.waitForTimeout(300) // the picker's rise settles
await page.screenshot({ path: path.join(outDir, 'focusmode-list-daypicker.png') })
await page.keyboard.press('ArrowRight')
await page.keyboard.press('Enter')
await page.waitForSelector('.focus-list-dp', { state: 'detached' })
assert(
  (await page.locator('.focus-list-today').count()) === 1 &&
    (await datePick.evaluate((button) => button === document.activeElement)),
  'a picked day shows, and focus is back on the date'
)
await page.locator('.focus-list-today').click()
await page.waitForSelector('.focus-list-today', { state: 'detached' })

await page.reload()
await configure(page, { hasSeenOnboarding: true })
await page.waitForSelector('.focus-view[data-mode="list"]')
assert((await page.locator('.nx-stage').count()) === 0, 'reload remembers list mode')
await page.setViewportSize({ width: 1920, height: 1080 })
await page.waitForTimeout(150)
assert(
  (await page.locator('.focus-view').getAttribute('data-mode')) === 'list',
  'explicit list wins over auto at a wide viewport'
)
await page.getByRole('button', { name: 'auto', exact: true }).click()
await page.waitForSelector('.focus-view[data-arrangement="side"]')
assert((await storedMode()) === 'auto', 'picking auto is stored')
await page.reload()
await configure(page, { hasSeenOnboarding: true })
await page.waitForSelector('.focus-view[data-mode="dial"][data-arrangement="side"]')
assert(
  (await page.locator('.focus-mode-switch button[aria-pressed="true"]').textContent()) === 'auto',
  'reload keeps auto'
)
await page.waitForTimeout(1400)
await page.screenshot({ path: path.join(outDir, 'focusmode-wide.png') })
await page.setViewportSize({ width: 1440, height: 900 })
await page.waitForSelector('.focus-view[data-mode="dial"][data-arrangement="stack"]')
await page.screenshot({ path: path.join(outDir, 'focusmode-laptop.png') })
await page.setViewportSize({ width: 960, height: 1080 })
await page.waitForSelector('.focus-view[data-mode="list"]')
await page.screenshot({ path: path.join(outDir, 'focusmode-half.png') })
await page.setViewportSize({ width: 800, height: 600 })
// loaded at this width, so the chat column mounts folded
await page.reload()
await configure(page, { hasSeenOnboarding: true })
await page.waitForSelector('.focus-view[data-mode="list"]')
await page.waitForTimeout(1400) // the boot splash fades out
const chatToggle = page.locator('.main-chat-toggle')
assert(await chatToggle.isVisible(), 'narrow width offers the chat toggle')
assert(!(await page.locator('.right-col').isVisible()), 'narrow width folds the chat column')
/* the folded toggle counts MEW's new turns, in its name too (#269 review, yellow 4) */
const OFFER = 'A new offer is waiting in chat.'
await page.evaluate((body) => window.__mewSay?.(body), OFFER)
const foldedName = (await chatToggle.getAttribute('aria-label')) ?? ''
assert(
  /^chat, [1-9]\d* new$/.test(foldedName),
  `the folded toggle names its new turns: ${foldedName}`
)
assert(
  /^chat · [1-9]\d*$/.test((await chatToggle.textContent()) ?? ''),
  'the folded toggle shows the count'
)
await page.screenshot({ path: path.join(outDir, 'focusmode-narrow.png') })
/* the opened chat can be typed into and sent from (#269 review, red 1) */
await chatToggle.click()
await page.locator('.right-col').waitFor()
const composer = page.locator('.right-col textarea')
const sendButton = page.locator('.right-col .send')
const inViewport = (locator) =>
  locator.evaluate((el) => {
    const box = el.getBoundingClientRect()
    return (
      box.width > 0 &&
      box.height > 0 &&
      box.top >= 0 &&
      box.left >= 0 &&
      box.bottom <= innerHeight &&
      box.right <= innerWidth
    )
  })
assert(await inViewport(composer), 'the opened chat’s composer is inside the viewport')
await page
  .waitForFunction(() => {
    const log = document.querySelector('.right-col .session-scroll')
    return log && log.scrollHeight - log.scrollTop - log.clientHeight <= 4
  })
  .catch(() => assert(false, 'the chat opens on its latest message'))
assert(await inViewport(page.getByText(OFFER).last()), 'the latest message is in view')
await composer.click()
await page.keyboard.type('hello')
assert((await composer.inputValue()) === 'hello', 'typing lands in the composer')
assert(await inViewport(sendButton), 'send is inside the viewport')
assert(
  await sendButton.evaluate((button) => {
    const box = button.getBoundingClientRect()
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    return button === hit || button.contains(hit)
  }),
  'nothing covers send: the point at its centre is send'
)
await page.screenshot({ path: path.join(outDir, 'focusmode-narrow-chat.png') })
await sendButton.click()
await page
  .waitForFunction(() => document.querySelector('.right-col textarea')?.value === '')
  .catch(() => assert(false, 'send takes the typed line'))
await page.locator('.right-col [role="log"]').getByText('hello', { exact: true }).waitFor()
await page.waitForSelector('.right-col .send', { timeout: 20000 })
assert((await chatToggle.textContent()) === 'close chat', 'the open toggle closes the chat')
// Escape in the open chat closes it and hands focus to the toggle (part B)
await composer.focus()
await page.keyboard.press('Escape')
await page
  .waitForFunction(() => !document.querySelector('.main-page.chat-open'))
  .catch(() => assert(false, 'Escape closes the open chat'))
assert(
  await chatToggle.evaluate((toggle) => toggle === document.activeElement),
  'Escape hands focus back to the chat toggle'
)
assert(
  (await chatToggle.getAttribute('aria-label')) === 'chat',
  'closing the chat counts what was seen in it as seen'
)
await page.setViewportSize({ width: 520, height: 360 })
await page.waitForSelector('.focus-view[data-mode="panel"][data-minimised="true"]')
assert(
  (await page.locator('.focus-day-list').count()) === 0,
  'minimised strip keeps the panel only'
)
await page.screenshot({ path: path.join(outDir, 'focusmode-minimised.png') })
/* An explicit dial is kept where the window has no room for it: MEW draws what
   auto would, the panel stays on screen, and the switch says the dial comes
   back with room (part B). */
const dialChoice = page.getByRole('button', { name: 'dial', exact: true })
const dialWaits = async () =>
  (await dialChoice.getAttribute('aria-pressed')) === 'true' &&
  (await dialChoice.getAttribute('title')) === 'dial comes back when the window has room' &&
  (await page.locator('#focus-dial-waits').textContent()) ===
    'dial comes back when the window has room'
await dialChoice.click()
await page.waitForSelector('.focus-view[data-mode="panel"][data-minimised="true"]')
assert((await storedMode()) === 'dial', 'the explicit dial is stored')
assert(await dialWaits(), 'the minimised strip says the dial waits for room')
assert(
  await page.locator('.focus-now').evaluate((panel) => {
    const box = panel.getBoundingClientRect()
    return box.top >= 0 && box.bottom <= innerHeight
  }),
  'the panel stays on screen with dial chosen at 520x360'
)
await page.screenshot({ path: path.join(outDir, 'focusmode-dial-waits-minimised.png') })
await page.setViewportSize({ width: 960, height: 1080 })
await page.waitForSelector('.focus-view[data-mode="list"]')
assert(await dialWaits(), 'half screen with dial chosen draws the list and says so')
await page.screenshot({ path: path.join(outDir, 'focusmode-dial-waits-half.png') })
await page.setViewportSize({ width: 1440, height: 900 })
await page.waitForSelector('.focus-view[data-mode="dial"]')
assert(
  (await dialChoice.getAttribute('title')) === null &&
    (await page.locator('#focus-dial-waits').count()) === 0,
  'with room the dial comes back and the note goes'
)
await page.getByRole('button', { name: 'auto', exact: true }).click()
/* the view's card belongs to the mode it opened in: a resize that changes the
   mode closes it, and the mode coming back does not bring it back */
await page.setViewportSize({ width: 960, height: 1080 })
await page.waitForSelector('.focus-view[data-mode="list"]')
await page.locator('.focus-row-hit').first().click()
await page.waitForSelector(viewCard, { state: 'visible' })
await page.setViewportSize({ width: 520, height: 360 })
await page.waitForSelector('.focus-view[data-mode="panel"][data-minimised="true"]')
assert((await page.locator(viewCard).count()) === 0, 'a resize into the strip closes the card')
await page.setViewportSize({ width: 960, height: 1080 })
await page.waitForSelector('.focus-view[data-mode="list"]')
assert(
  (await page.locator(viewCard).count()) === 0,
  'the card stays closed when the list comes back'
)

await page.setViewportSize({ width: 800, height: 600 })
await page.getByRole('button', { name: 'Week', exact: true }).click()
await page.screenshot({ path: path.join(outDir, 'focusmode-week-narrow.png') })
await page.getByRole('button', { name: 'settings', exact: true }).click()
await page.waitForSelector('.set-card', { state: 'visible' })
await page.screenshot({ path: path.join(outDir, 'focusmode-settings-narrow.png') })
await page.goto(clockUrl(base, '12:12'))
await configure(page, { hasSeenOnboarding: false })
await page.waitForSelector('.ob-scrim', { state: 'visible' })
await page.screenshot({ path: path.join(outDir, 'focusmode-onboarding-narrow.png') })

/* Task 69: the desktop window goes down to 520x360, the Focus view's minimum
   (tauri.conf.json, FOCUS_HOLDS). Each view at that size:
   - the tour's card fits the window and scrolls inside itself, so its last tap
     is in reach;
   - the Week on a stage narrower than its 730 px block (WEEK_W) still draws,
     cut on both sides, and one line at the stage's foot says Focus fits, with
     the tap that opens it; with that room it shows none;
   - Settings stacks its cards in one column and scrolls nothing sideways. */
const WEEK_ROOM_LINE = 'The Week reads best in a wider window. Focus fits this one.'
const weekRoom = page.locator('[data-week-room]')
const onScreen = (locator) =>
  locator.evaluate((element) => {
    const box = element.getBoundingClientRect()
    return box.top >= 0 && box.left >= 0 && box.bottom <= innerHeight && box.right <= innerWidth
  })
const sideways = () =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
/* two frames after a resize or a tap, past the switch's 0.18 s transition, so a
   shot shows the painted state (the first run's tour shot was a black frame) */
const painted = async () => {
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  )
  await page.waitForTimeout(250)
}
/* the boot curtain wipes away over 0.8 s after the tour paints (the second
   run's shot caught it half way, over the card's right side): it is gone first */
await page.locator('[aria-label="MEW loading"]').waitFor({ state: 'detached', timeout: 15_000 })
await page.setViewportSize({ width: 520, height: 360 })
await painted()
await page.screenshot({ path: path.join(outDir, 'minimum-onboarding.png') })
const tourCard = page.locator('.ob-card')
/* what the window shows at the card's centre, named when it is not the card */
const tourShown = () =>
  tourCard.evaluate((card) => {
    const box = card.getBoundingClientRect()
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + 40)
    const name = (el) => (el ? `${el.tagName.toLowerCase()}.${String(el.className)}` : 'nothing')
    const chain = []
    for (let el = hit; el && chain.length < 6; el = el.parentElement) chain.push(name(el))
    const style = getComputedStyle(card)
    return {
      inside: card.contains(hit),
      at: chain.join(' < '),
      card: `${[box.left, box.top, box.width, box.height].map(Math.round).join(',')} opacity ${style.opacity} ${style.visibility}`,
    }
  })
const tourAt = await tourShown()
console.log(`tour at 520x360: ${tourAt.inside ? 'the card' : tourAt.at} (card ${tourAt.card})`)
assert(tourAt.inside, `the tour card is what the window shows at 520x360: ${tourAt.at}`)
assert(await onScreen(tourCard), 'the tour card fits the window at 520x360')
const tourNext = page.locator('.ob-nav button').last()
await tourNext.scrollIntoViewIfNeeded()
await painted()
await page.screenshot({ path: path.join(outDir, 'minimum-onboarding-end.png') })
assert(await onScreen(tourNext), "the tour's next tap is in reach at 520x360")
const tourEnd = await tourShown()
assert(tourEnd.inside, `the tour card is what the window shows once scrolled: ${tourEnd.at}`)
await configure(page, { hasSeenOnboarding: true })
await page.waitForSelector('.ob-scrim', { state: 'detached' })

const weekWithRoom = async (width, height, why) => {
  await page.setViewportSize({ width, height })
  await page.waitForTimeout(300)
  assert((await weekRoom.count()) === 0, `the Week at ${width}x${height} (${why}) shows no line`)
}
await page.setViewportSize({ width: 1200, height: 740 })
await page.getByRole('button', { name: 'Week', exact: true }).click()
await page.waitForSelector('.nxb-dl')
await weekWithRoom(1200, 740, '748 px of stage beside the chat')
await weekWithRoom(800, 600, '800 px of stage, the chat folded')
/* the ruling on the look by eye: a stage of 648 to 729 px cuts the 730 px
   block, so the old minimum, 1100x740 with the chat beside it, says Focus
   fits too (it showed no line while the room was 648) */
await page.setViewportSize({ width: 1100, height: 740 })
await weekRoom
  .waitFor({ state: 'visible' })
  .catch(() => assert(false, 'the Week at 1100x740 (648 px of stage) says Focus fits'))
await page.setViewportSize({ width: 1000, height: 740 })
await weekRoom
  .waitFor({ state: 'visible' })
  .catch(() => assert(false, 'the Week at 1000x740 (548 px of stage) says Focus fits'))
await painted()
await page.screenshot({ path: path.join(outDir, 'minimum-week-1000.png') })
/* R1 (the review): the line covers no row of the Week. What is scrolled into
   view the nearest way (as a focus scrolls it) lands clear of it, and
   scrolled to the end the line is still at the stage's foot with every row
   above it. Each measure is logged before the asserts (after the 520x360
   one), so one run reads them all. */
const weekStage = page.locator('.left-stage.week-stage')
const atCentre = (locator) =>
  locator.evaluate((element) => {
    const box = element.getBoundingClientRect()
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    const name = (el) => (el ? `${el.tagName.toLowerCase()}.${String(el.className)}` : 'nothing')
    const chain = []
    for (let el = hit; el && chain.length < 4; el = el.parentElement) chain.push(name(el))
    return { shown: !!hit && (element === hit || element.contains(hit)), at: chain.join(' < ') }
  })
/* how far above the line's top a box ends (negative: under it), and whether
   the line is inside the window */
const aboveLine = (locator) =>
  locator.evaluate((element) => {
    const line = document.querySelector('[data-week-room]').getBoundingClientRect()
    const box = element.getBoundingClientRect()
    return {
      gap: Math.round(line.top - box.bottom),
      lineOnScreen: line.top >= 0 && line.bottom <= innerHeight,
    }
  })
/* a block inside the stage and clear of the line, so the click is the block's */
await page.evaluate(() => {
  const stage = document.querySelector('.left-stage').getBoundingClientRect()
  const line = document.querySelector('[data-week-room]').getBoundingClientRect()
  const pick = [...document.querySelectorAll('.nxb-blk')].find((block) => {
    const box = block.getBoundingClientRect()
    return (
      box.height > 12 &&
      box.left >= stage.left &&
      box.right <= stage.right &&
      box.top >= stage.top + 80 &&
      box.bottom <= line.top - 4
    )
  })
  pick?.setAttribute('data-proof-pick', '')
})
assert((await page.locator('[data-proof-pick]').count()) === 1, 'a block to click at 1000x740')
await page.locator('[data-proof-pick]').click()
const firstAction = page.locator('.wk-dock .ca').first()
await firstAction
  .waitFor({ state: 'visible' })
  .catch(() => assert(false, "a clicked block's details land in the dock at 1000x740"))
await firstAction.evaluate((element) => element.scrollIntoView({ block: 'nearest' }))
await painted()
await page.screenshot({ path: path.join(outDir, 'minimum-week-1000-card.png') })
const actionAt = await atCentre(firstAction)
console.log(
  `week at 1000x740, a clicked block's first action scrolled into view: ${actionAt.shown ? 'shown' : actionAt.at}`
)
await page.evaluate(() => document.querySelector('.wk-dock .cx')?.click())
await weekStage.evaluate((stage) => stage.scrollTo({ top: 0 }))
await page.setViewportSize({ width: 520, height: 360 })
await weekRoom
  .waitFor({ state: 'visible' })
  .catch(() => assert(false, 'the Week at 520x360 says Focus fits'))
assert(
  (await weekRoom.locator('span').first().textContent()) === WEEK_ROOM_LINE,
  'the line, word for word'
)
assert(await onScreen(weekRoom), 'the line is on screen at 520x360')
await painted()
await page.screenshot({ path: path.join(outDir, 'minimum-week.png') })
await weekStage.evaluate((stage) => stage.scrollTo({ top: stage.scrollHeight }))
await painted()
await page.screenshot({ path: path.join(outDir, 'minimum-week-end.png') })
const lastHour = await aboveLine(page.locator('.nxb-hl').last())
const gridEnd = await aboveLine(page.locator('[role="application"][aria-label^="week grid"]'))
const dockEnd = await aboveLine(page.locator('.wk-dock'))
/* the week block's own end: its last row is the week's summary, under the dock */
const weekEnd = await aboveLine(page.locator('.nxs1'))
console.log(
  `week at 520x360 scrolled to the end: the line on screen ${lastHour.lineOnScreen}; px above its top: the last hour's label ${lastHour.gap}, the grid ${gridEnd.gap}, the dock ${dockEnd.gap}, the week block ${weekEnd.gap}`
)
assert(
  actionAt.shown,
  `at 1000x740 a clicked block's first action, scrolled into view, is what the window shows at its centre: ${actionAt.at}`
)
assert(lastHour.lineOnScreen, "at 520x360 scrolled to the end, the line is at the stage's foot")
assert(
  lastHour.gap >= 0 && gridEnd.gap >= 0 && dockEnd.gap >= 0 && weekEnd.gap >= 0,
  `at 520x360 scrolled to the end, the week is above the line: the last hour's label ${lastHour.gap} px, the grid ${gridEnd.gap} px, the dock ${dockEnd.gap} px, the week block ${weekEnd.gap} px`
)
await weekRoom.getByRole('button', { name: 'Focus view', exact: true }).click()
await page
  .waitForSelector('.focus-view[data-mode="panel"][data-minimised="true"]')
  .catch(() => assert(false, "the line's tap opens Focus, the minimised strip"))
assert((await weekRoom.count()) === 0, 'Focus shows no line')
assert(
  (await page.getByRole('button', { name: 'Focus', exact: true }).getAttribute('aria-pressed')) ===
    'true',
  'the switch reads Focus'
)
await painted()
await page.screenshot({ path: path.join(outDir, 'minimum-focus.png') })
await page.getByRole('button', { name: 'settings', exact: true }).click()
await page.waitForSelector('.set-card', { state: 'visible' })
assert(
  await page
    .locator('.set-grid')
    .evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(' ').length === 1),
  'Settings at 520x360 stacks its cards in one column'
)
const settingsSideways = await sideways()
assert(settingsSideways <= 0, `Settings at 520x360 scrolls ${settingsSideways} px sideways`)
await painted()
await page.screenshot({ path: path.join(outDir, 'minimum-settings.png') })

await csp.assertNone('the whole focus proof')

/* A cold load measures the stage before paint, so auto in a half-screen window
   never mounts the dial only to drop it (#269 review, yellow 9). */
const cold = await browser.newPage({ viewport: { width: 960, height: 1080 } })
const coldCsp = await watchCsp(cold, base)
await cold.addInitScript(() => {
  window.__stageMounts = 0
  new MutationObserver((records) => {
    for (const record of records)
      for (const node of record.addedNodes)
        if (node.nodeType === 1 && (node.matches('.nx-stage') || node.querySelector('.nx-stage')))
          window.__stageMounts++
  }).observe(document, { childList: true, subtree: true })
})
await cold.goto(clockUrl(base, '9:40'))
await cold.waitForSelector('.focus-view[data-mode="list"]')
await cold.waitForTimeout(600)
assert(
  (await cold.evaluate(() => window.__stageMounts)) === 0,
  'a cold load at 960x1080 in auto never attaches the dial'
)
await coldCsp.assertNone('the cold half-screen load')
await cold.close()

/* A webview without constructed sheets (older macOS and Linux) gets the own-
   callout rule through one CSSOM insertRule: hover the current block's arc and
   its resting callout hides; leave and it comes back. */
const legacy = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const legacyCsp = await watchCsp(legacy, base)
await legacy.addInitScript(() => {
  delete Document.prototype.adoptedStyleSheets
})
await legacy.goto(clockUrl(base, '9:40'))
await legacy.waitForSelector('.nx-stage')
await configure(legacy, { hasSeenOnboarding: true })
await legacy.waitForSelector('.ob-scrim', { state: 'detached', timeout: 5000 }).catch(() => {})
await legacy.waitForTimeout(1400)
assert(
  !(await legacy.evaluate(() => 'adoptedStyleSheets' in document)),
  'the legacy page has no constructed sheets'
)
const deckLabel = legacy.locator('.pri-lbl', { hasText: 'Q3 deck' }).first()
const deckOpacity = () => deckLabel.evaluate((label) => getComputedStyle(label).opacity)
assert((await deckOpacity()) !== '0', 'the current block’s callout shows at rest')
const deckPoint = await arcPoint(
  legacy.locator('.nx-stage > svg path[role="button"][aria-label^="Q3 deck"]')
)
await legacy.mouse.move(deckPoint.x, deckPoint.y)
await legacy
  .waitForFunction(
    () =>
      getComputedStyle(
        [...document.querySelectorAll('.pri-lbl')].find((label) =>
          label.textContent.includes('Q3 deck')
        )
      ).opacity === '0'
  )
  .catch(() => assert(false, 'without constructed sheets the own callout still hides'))
await legacy.mouse.move(2, 2)
await legacy.waitForFunction(
  () =>
    getComputedStyle(
      [...document.querySelectorAll('.pri-lbl')].find((label) =>
        label.textContent.includes('Q3 deck')
      )
    ).opacity !== '0'
)
await legacyCsp.assertNone('the insertRule fallback')
await legacy.close()

/* PERF 5: the first paint with Motion's animation features held back. They
   load as their own chunk (assets/motionFeatures-*.js) after the first paint,
   so a slow fetch must not show: what mounts before they land renders its
   final state, and stays where it is when they arrive. Hold the chunk, shoot
   and measure, let it go, measure again (within 1 px). A headline that mounts
   after they land still plays its entrance. */
const held = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const heldCsp = await watchCsp(held, base)
const featuresChunk = /\/assets\/motionFeatures-[^/]+\.js$/
const featureFetches = []
let letFeaturesGo
const featuresHeld = new Promise((resolve) => (letFeaturesGo = resolve))
await held.route(featuresChunk, async (route) => {
  featureFetches.push(route.request().url())
  await featuresHeld
  await route.continue()
})
await held.goto(clockUrl(base, '9:40'))
await held.waitForSelector('.nx-stage')
await configure(held, { hasSeenOnboarding: true })
await held.waitForSelector('.ob-scrim', { state: 'detached', timeout: 5000 }).catch(() => {})
await useTheDay(held)
await held.waitForSelector('.focus-now-title')
await held.waitForTimeout(600)
assert(
  featureFetches.length > 0,
  "Motion's animation features load as their own chunk (motionFeatures-*.js) after the first paint"
)

/** What Motion draws at the first paint: the dial headline's words, with the
    Focus panel's name and the chat's newest rows around them. */
const motionBoxes = (target) =>
  target.evaluate(() => {
    const read = (selector, element) => {
      const rect = element.getBoundingClientRect()
      const style = getComputedStyle(element)
      return {
        what: `${selector} "${(element.textContent ?? '').trim().slice(0, 32)}"`,
        box: [rect.x, rect.y, rect.width, rect.height],
        opacity: style.opacity,
        transform: style.transform,
        filter: style.filter,
      }
    }
    const all = (selector) =>
      [...document.querySelectorAll(selector)].map((element) => read(selector, element))
    return [
      ...all('.clk-center .nx-task .staggered-text > span'),
      ...all('.focus-now-title'),
      ...all('[data-msg]').slice(-6),
    ]
  })
const heldBoxes = await motionBoxes(held)
const heldWords = heldBoxes.filter((entry) => entry.what.includes('.staggered-text'))
assert(heldWords.length > 0, 'the dial headline renders its words with the features held')
for (const word of heldWords)
  assert(
    word.opacity === '1' &&
      ['none', 'matrix(1, 0, 0, 1, 0, 0)'].includes(word.transform) &&
      ['none', 'blur(0px)'].includes(word.filter),
    `with the features held, ${word.what} renders its final state ` +
      `(opacity ${word.opacity}, transform ${word.transform}, filter ${word.filter})`
  )
await held.screenshot({ path: path.join(outDir, 'focusview-motion-held.png') })

const featuresLanded = held.waitForResponse(featuresChunk)
letFeaturesGo()
await featuresLanded
await held.waitForTimeout(1200)
const loadedBoxes = await motionBoxes(held)
assert(
  loadedBoxes.length === heldBoxes.length,
  `the same ${heldBoxes.length} elements once the features land (now ${loadedBoxes.length})`
)
heldBoxes.forEach((before, index) => {
  const after = loadedBoxes[index]
  const moved = before.box.map((value, axis) => Math.abs(value - after.box[axis]))
  assert(
    after.what === before.what && Math.max(...moved) <= 1 && after.opacity === before.opacity,
    `${before.what} stays put when the features land: ` +
      `[${before.box.map((v) => v.toFixed(1))}] opacity ${before.opacity} → ` +
      `${after.what} [${after.box.map((v) => v.toFixed(1))}] opacity ${after.opacity}`
  )
})
await held.screenshot({ path: path.join(outDir, 'focusview-motion-loaded.png') })

await held.evaluate(() => {
  window.__firstWordOpacity = null
  new MutationObserver((records, observer) => {
    for (const record of records)
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue
        const text = node.matches('.staggered-text') ? node : node.querySelector('.staggered-text')
        const word = text?.querySelector(':scope > span')
        if (!word) continue
        window.__firstWordOpacity = getComputedStyle(word).opacity
        observer.disconnect()
        return
      }
  }).observe(document.body, { childList: true, subtree: true })
})
await held.locator('.nx-day-step.prev').click()
await held.waitForFunction(() => window.__firstWordOpacity !== null)
const firstWordOpacity = await held.evaluate(() => window.__firstWordOpacity)
assert(
  Number(firstWordOpacity) < 1,
  `a headline that mounts after the features land plays its entrance (first opacity ${firstWordOpacity})`
)
await heldCsp.assertNone('the first paint with the features held, and their landing')
await held.close()
console.log(
  `motion features held: ${heldBoxes.length} elements in their final state, ` +
    `the same within 1 px once the chunk lands; a later headline starts at opacity ${firstWordOpacity}`
)

/* VIEW 5 (task 70): hover or focus an option and see the day it would make.
   The morning proposal's "use this day" chip carries the day's meals and
   breather as its preview, and its tap applies exactly that preview: the
   ghosts drawn on hover are checked against the blocks the tap lands. A
   scenario with a place tomorrow checks the other-day naming. Text a ghost
   carries is read for contrast from pixels, in carbon and white. */
const ghostPage = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const ghostCsp = await watchCsp(ghostPage, base)
const decoder = await browser.newPage()
/* the strongest contrast in a clip against its most common colour: the
   text's core pixels against the surface it sits on (WCAG 2 ratio) */
const contrastIn = async (clip) => {
  const png = await ghostPage.screenshot({ clip })
  return decoder.evaluate(async (b64) => {
    const image = new Image()
    image.src = `data:image/png;base64,${b64}`
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const context = canvas.getContext('2d')
    context.drawImage(image, 0, 0)
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data
    const channel = (value) => {
      const v = value / 255
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
    }
    const luminance = (rgb) =>
      0.2126 * channel(rgb >> 16) + 0.7152 * channel((rgb >> 8) & 255) + 0.0722 * channel(rgb & 255)
    const counts = new Map()
    for (let i = 0; i < data.length; i += 4) {
      const rgb = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2]
      counts.set(rgb, (counts.get(rgb) ?? 0) + 1)
    }
    const surface = luminance([...counts].sort((a, b) => b[1] - a[1])[0][0])
    let best = 1
    for (const rgb of counts.keys()) {
      const l = luminance(rgb)
      best = Math.max(best, (Math.max(l, surface) + 0.05) / (Math.min(l, surface) + 0.05))
    }
    return Math.round(best * 100) / 100
  }, png.toString('base64'))
}
/* the text boxes a ghost carries, inset past any outline */
const textBoxes = (selector) =>
  ghostPage.$$eval(selector, (elements) =>
    elements
      .map((element) => element.getBoundingClientRect())
      .filter(
        (rect) => rect.width > 6 && rect.height > 6 && rect.top >= 0 && rect.bottom <= innerHeight
      )
      .map((rect) => ({
        x: rect.x + 2,
        y: rect.y + 2,
        width: rect.width - 4,
        height: rect.height - 4,
      }))
  )
/* measured inside a read (readWhole below), judged after it held */
const ghostText = async (selector) => {
  const boxes = await textBoxes(selector)
  const ratios = []
  for (const box of boxes) ratios.push(await contrastIn(box))
  return { selector, boxes: boxes.length, least: ratios.length ? Math.min(...ratios) : 0 }
}
const checkGhostText = ({ selector, boxes, least }, where) => {
  assert(boxes > 0, `${where}: a ghost carries text (${selector})`)
  assert(least >= 4.5, `${where}: ghost text contrast ${least}:1 is under 4.5:1 (${selector})`)
  return least
}

await ghostPage.goto(clockUrl(base, '9:40'))
await ghostPage.waitForSelector('.nx-stage')
await configure(ghostPage, { hasSeenOnboarding: true })
await ghostPage.waitForSelector('.ob-scrim', { state: 'detached', timeout: 5000 }).catch(() => {})
const useDay = ghostPage.locator(`${PROPOSAL_CHIPS} button`, { hasText: 'use this day' }).last()
await useDay.waitFor({ timeout: 5000 })
/* the chat holds still from here: the engine's later nudges (a learn offer, a
   right-size) posted mid-hover once, the chat scrolled to them, and the chip
   moved out from under the still pointer, which took the picture away as a
   real pointer's leave does. Quiet hours over the proof's clock queue them
   (only the store reads quiet hours: what MEW posts, and when) */
await configure(ghostPage, { quietHours: { startMin: 9 * 60, endMin: 23 * 60 } })
const noGhosts = () =>
  ghostPage.waitForFunction(() => !document.querySelector('[data-ghost]'), null, { timeout: 3000 })
const away = async () => {
  await ghostPage.mouse.move(2, 2)
  await noGhosts()
}
const hoverDay = async (selector) => {
  await useDay.hover()
  await ghostPage.waitForSelector(selector, { timeout: 3000 })
}
const listAdds = () =>
  ghostPage.$$eval('.focus-row.ghost-add', (rows) =>
    rows.map((row) => ({
      title: row.querySelector('.focus-row-title').textContent,
      range: row.querySelector('.focus-row-chip').textContent,
    }))
  )
const lineAdds = '.focus-preview-item[data-ghost="add"]:not([data-ghost-day])'
const ghostCount = (selector) => ghostPage.locator(selector).count()
/* A pixel read of what a hovered chip draws. It starts once the ghosts are
   whole: drawn, their words in, and no animation running on them (each fades
   in over 0.16 s, and a re-render starts the fade again). It counts only if
   the chip stayed under the pointer and the chat did not move across it;
   otherwise the pointer follows the chip and the read starts again. CI read
   a ghost mid-fade (the band at 4.07:1), and read the Week ghosts as the chat
   moved under the still pointer: the learn offer posts on whichever 5 s tick
   first finds one, quiet hours do not hold it, and the chip slid out from
   under the pointer, which took the picture away as a real pointer's leave
   does ('a ghost carries text'; 1.01:1). The ghosts must be whole after the
   read as well as before it, or a re-render during the shot is kept. And a
   picture gone while the chip held still under the pointer is the app's:
   that fails at once, with no read again.

   Task 220: "held" is the chip's place, still under the pointer. A line MEW
   posts by itself mid-hover no longer moves the chip (the log holds its view
   while a preview shows), so a line more in the chat is no reason to read
   again; the chat's line count is printed apart, beside each read again. */
const isWhole = ([drawn, said]) => {
  const shown = [...document.querySelectorAll(drawn)]
  const text = said ? [...document.querySelectorAll(said)] : shown
  return (
    shown.length > 0 &&
    text.length > 0 &&
    (!said || text.every((element) => element.textContent.trim() !== '')) &&
    shown.every((ghost) =>
      ghost.getAnimations({ subtree: true }).every((a) => a.playState !== 'running')
    )
  )
}
const OFF = 'not under the pointer'
const chipAt = (chip) =>
  chip.evaluate(
    (element, off) =>
      element.matches(':hover') ? `${Math.round(element.getBoundingClientRect().top)}px` : off,
    OFF
  )
const chatLines = () => ghostPage.evaluate(() => document.querySelectorAll('[data-msg]').length)
/** every read again, across the proof's ghost reads */
let readsAgain = 0
const readWhole = async (chip, ghosts, words, read) => {
  for (let tries = 1; ; tries += 1) {
    await chip.hover()
    const whole = await ghostPage.waitForFunction(isWhole, [ghosts, words], { timeout: 3000 }).then(
      () => true,
      () => false
    )
    const before = await chipAt(chip)
    const linesBefore = await chatLines()
    /* a chip still under the pointer whose ghosts never come whole is the app's */
    assert(whole || before === OFF, `the hovered chip's ghosts are whole within 3 s (${ghosts})`)
    let after = before
    let wholeAfter = false
    if (whole) {
      const result = await read()
      after = await chipAt(chip)
      wholeAfter = await ghostPage.evaluate(isWhole, [ghosts, words])
      const held = before === after && after !== OFF
      if (wholeAfter && held) return result
      assert(!held || (await ghostCount(ghosts)) > 0, `a held hover lost its picture (${ghosts})`)
    }
    const lines = `${linesBefore} chat lines, then ${await chatLines()}`
    assert(
      tries < 3,
      `the chat moved under the pointer on ${tries} reads (${before}; ${after}; ${lines})`
    )
    readsAgain += 1
    console.log(
      `ghost read ${tries} did not hold, read again: ${before}; then ${after}` +
        `${wholeAfter ? '' : ', not whole'}; ${lines} (${ghosts})`
    )
    await away()
  }
}

/* dial mode (1440x900 auto): the dial, the list and the panel's line */
await ghostPage.waitForSelector('.focus-view[data-mode="dial"]')
await hoverDay('.focus-dial-ghosts path[data-ghost="add"]')
const adds = await ghostCount('.focus-dial-ghosts path[data-ghost="add"]')
const drawnRows = await listAdds()
assert(adds > 0, 'the proposal chip draws its adds on the dial')
assert(drawnRows.length === adds, `the list shows ${drawnRows.length} ghost rows for ${adds} adds`)
assert((await ghostCount(lineAdds)) === adds, 'the panel line names each add')
assert(
  (await ghostPage.locator('.nx-stage > svg [data-ghost]').count()) === 0,
  "the ghosts ride their own svg: the dial's own takes none"
)
await away()
/* keyboard focus shows the same picture, and blur clears it */
await useDay.focus()
await ghostPage.waitForSelector('.focus-dial-ghosts path[data-ghost="add"]', { timeout: 3000 })
assert(
  (await ghostCount('.focus-dial-ghosts path[data-ghost="add"]')) === adds,
  'focus on the chip draws the same adds'
)
await useDay.evaluate((chip) => chip.blur())
await noGhosts()

/* The read's own control. A picture that goes while the chip holds still
   under the pointer and the chat gains no line is the app's, and the read
   fails on it at once, with no read again. Here a leave sent to the chip
   alone takes the picture (React's onPointerLeave rides pointerout) while
   the real pointer stays on the chip, as an app fault would. The read must
   stop with that failure; a read that passes, or fails on anything else,
   fails the proof. */
const lostAt = await readWhole(useDay, '.focus-dial-ghosts [data-ghost="add"]', null, async () => {
  await useDay.evaluate((chip) =>
    chip.dispatchEvent(
      new PointerEvent('pointerout', {
        bubbles: true,
        pointerType: 'mouse',
        relatedTarget: document.body,
      })
    )
  )
  await noGhosts()
}).then(
  () => 'the read passed',
  (error) => error.message
)
assert(
  lostAt.includes('a held hover lost its picture'),
  `the read's control: a picture lost under a held hover fails the read at once (${lostAt})`
)
console.log(`the read's control failed the read as it should: ${lostAt}`)
await away()

/* Its second control, for the other half of "whole": a held read that is not
   whole after its shot, with its ghosts still drawn, is read again. A 2 s
   animation started on the ghosts inside the first read stands for a
   re-render during the shot (it changes nothing drawn: opacity 1 to 1). The
   read must go again once and then pass: two reads. */
const dialGhosts = '.focus-dial-ghosts [data-ghost="add"]'
let controlReads = 0
await readWhole(useDay, dialGhosts, null, async () => {
  controlReads += 1
  if (controlReads === 1)
    await ghostPage.evaluate((selector) => {
      for (const ghost of document.querySelectorAll(selector))
        ghost.animate([{ opacity: 1 }, { opacity: 1 }], { duration: 2000 })
    }, dialGhosts)
})
assert(
  controlReads === 2,
  `the read's second control: a read not whole after its shot is read again once, then passes (${controlReads} reads)`
)
console.log(`the read's second control read again once, then passed: ${controlReads} reads`)
await away()

/* Task 220: a line MEW posts by itself mid-hover leaves the hovered chip
   where it is, and its picture stays, so the read holds with no read again.
   The line lands inside the read, as the learn offer does on a tick. */
const linesFirst = await chatLines()
const againFirst = readsAgain
let midHoverReads = 0
await readWhole(useDay, dialGhosts, null, async () => {
  midHoverReads += 1
  if (midHoverReads > 1) return
  await ghostPage.evaluate(() => window.__mewSay?.('a line of MEW’s own, mid-hover (proof)'))
  await ghostPage.waitForFunction(
    (count) => document.querySelectorAll('[data-msg]').length > count,
    linesFirst,
    { timeout: 3000 }
  )
})
const linesThen = await chatLines()
assert(
  linesThen === linesFirst + 1,
  `the line landed mid-hover (${linesFirst} chat lines, then ${linesThen})`
)
assert(
  readsAgain === againFirst && midHoverReads === 1,
  `a line MEW posts mid-hover is read once, with no read again (${readsAgain - againFirst} again, ${midHoverReads} reads)`
)
console.log(
  `a line posted mid-hover: one read, 0 again (${linesFirst} chat lines, then ${linesThen})`
)
await away()

/* carbon and white, with the text a ghost carries read from pixels */
const contrast = {}
for (const theme of ['carbon', 'white']) {
  await configure(ghostPage, { themeMode: theme })
  const [line, rows] = await readWhole(
    useDay,
    `.focus-dial-ghosts [data-ghost="add"], .focus-row.ghost-add, ${lineAdds}`,
    `.focus-row.ghost-add .focus-row-title, ${lineAdds}`,
    async () => {
      await ghostPage.screenshot({ path: path.join(outDir, `focusview-ghosts-${theme}.png`) })
      const lineRead = await ghostText(lineAdds)
      await ghostPage.locator('.focus-row.ghost-add').first().scrollIntoViewIfNeeded()
      return [lineRead, await ghostText('.focus-row.ghost-add .focus-row-title')]
    }
  )
  contrast[`${theme} line`] = checkGhostText(line, `${theme} panel line`)
  contrast[`${theme} rows`] = checkGhostText(rows, `${theme} ghost rows`)
  await away()
}
await configure(ghostPage, { themeMode: 'carbon' })

/* list and panel modes */
await ghostPage.getByRole('button', { name: 'list', exact: true }).click()
await ghostPage.waitForSelector('.focus-view[data-mode="list"]')
await hoverDay('.focus-row.ghost-add')
assert((await listAdds()).length === adds, 'list mode shows each add as a ghost row')
assert((await ghostCount(lineAdds)) === adds, 'list mode: the panel line names each add')
await away()
await ghostPage.getByRole('button', { name: 'panel', exact: true }).click()
await ghostPage.waitForSelector('.focus-view[data-mode="panel"]')
await hoverDay(lineAdds)
assert((await ghostCount(lineAdds)) === adds, 'panel mode: the line names each add')
await readWhole(useDay, lineAdds, lineAdds, async () => {
  await ghostPage.screenshot({ path: path.join(outDir, 'focusview-ghosts-panel.png') })
})
await away()
await ghostPage.getByRole('button', { name: 'auto', exact: true }).click()
await ghostPage.waitForSelector('.focus-view[data-mode="dial"]')

/* the Week grid: the adds on today's column */
const todayColumn = `.wk-grid [data-daykey="${SHOOT_DATE}"]`
await ghostPage.getByRole('button', { name: 'Week', exact: true }).click()
await ghostPage.waitForSelector(todayColumn)
for (const theme of ['carbon', 'white']) {
  await configure(ghostPage, { themeMode: theme })
  await hoverDay(`${todayColumn} .wk-preview-ghost[data-ghost="add"]`)
  assert(
    (await ghostCount(`${todayColumn} .wk-preview-ghost[data-ghost="add"]`)) === adds,
    `${theme}: the Week grid draws each add on today's column`
  )
  const week = await readWhole(
    useDay,
    `${todayColumn} .wk-preview-ghost[data-ghost="add"]`,
    `${todayColumn} .wk-preview-ghost[data-ghost="add"] .wk-preview-title`,
    async () => {
      await ghostPage.screenshot({ path: path.join(outDir, `weekview-ghosts-${theme}.png`) })
      return ghostText('.wk-preview-ghost[data-ghost="add"] .wk-preview-title')
    }
  )
  contrast[`${theme} week`] = checkGhostText(week, `${theme} Week ghosts`)
  await away()
}
await configure(ghostPage, { themeMode: 'carbon' })
await ghostPage.getByRole('button', { name: 'Focus', exact: true }).click()
await ghostPage.waitForSelector('.focus-view[data-mode="dial"]')

/* the tap lands the blocks exactly where the ghosts were drawn */
await useDay.click()
await ghostPage.waitForFunction(
  () => [...document.querySelectorAll('.log')].some((e) => /is set: /.test(e.textContent ?? '')),
  null,
  { timeout: 5000 }
)
await noGhosts()
const liveRows = await ghostPage.$$eval('.focus-row:not(.ghost)', (rows) =>
  rows.map((row) => ({
    title: row.querySelector('.focus-row-title').textContent,
    range: row.querySelector('.focus-row-chip').textContent,
  }))
)
for (const ghost of drawnRows)
  assert(
    liveRows.some((row) => row.title === ghost.title && row.range === ghost.range),
    `the tap lands ${ghost.title} at ${ghost.range}, where its ghost was drawn`
  )

/* an option with a place tomorrow: named on the line, drawn on tomorrow's
   Week column, and nothing on today's dial */
await ghostPage.evaluate(() =>
  window.__mewSayScenarios?.([
    {
      name: 'lunch tomorrow',
      line: 'a lunch out tomorrow at noon',
      places: [
        { title: 'Lunch out', tag: 'private', dayOffset: 1, startMin: 720, durationMin: 60 },
      ],
    },
  ])
)
const card = ghostPage.locator('.scn-card', { hasText: 'lunch tomorrow' }).last()
await card.hover()
await ghostPage.waitForSelector('.focus-preview-item[data-ghost-day]', { timeout: 3000 })
assert(
  (await ghostPage.locator('.focus-preview-item[data-ghost-day]').textContent()) ===
    'tomorrow: Lunch out 12:00–13:00',
  'a ghost on another day is named on the line'
)
assert(
  (await ghostCount('.focus-dial-ghosts [data-ghost="add"]')) === 0,
  "a ghost on another day draws nothing on today's dial"
)
await ghostPage.mouse.move(2, 2)
await ghostPage.getByRole('button', { name: 'Week', exact: true }).click()
await card.hover()
const tomorrowKey = await ghostPage.$eval(
  `${todayColumn} + [data-daykey]`,
  (column) => column.dataset.daykey
)
await ghostPage.waitForSelector(
  `[data-daykey="${tomorrowKey}"] .wk-preview-ghost[data-ghost="add"]`
)
assert(
  (await ghostCount('.wk-preview-ghost[data-ghost="add"]')) === 1,
  "the Week grid draws tomorrow's ghost on tomorrow's column alone"
)
await away()

/* a time MEW picks at the tap is drawn as its window: a ranged ghost is a
   band from its earliest start to its latest end, its words naming the
   window, in the Week grid and on the dial (one shot each) */
await ghostPage.evaluate(
  (day) =>
    window.__mewSayChoices?.(
      [
        {
          label: 'paperwork this afternoon',
          reply: 'add paperwork this afternoon',
          preview: {
            v: 1,
            todayKey: day,
            ghosts: [
              {
                kind: 'add',
                title: 'Paperwork',
                tag: 'private',
                dayKey: day,
                startMin: 12 * 60,
                endMin: 13 * 60,
                range: {
                  earliestStartMin: 12 * 60,
                  latestStartMin: 17 * 60,
                  minMin: 60,
                  maxMin: 60,
                },
              },
            ],
            notes: [],
          },
        },
      ],
      'paperwork, some time this afternoon?'
    ),
  SHOOT_DATE
)
const rangedChip = ghostPage
  .locator('.chip-choices button', { hasText: 'paperwork this afternoon' })
  .last()
const band = `${todayColumn} .wk-preview-ghost[data-ghost-shape="range"]`
await rangedChip.hover()
await ghostPage.waitForSelector(band, { timeout: 3000 })
const drawnBand = await ghostPage.$eval(band, (element) => {
  const box = element.getBoundingClientRect()
  const layer = element.parentElement.getBoundingClientRect()
  return {
    top: box.top - layer.top,
    bottom: box.bottom - layer.top,
    H: layer.height,
    words: element.querySelector('.wk-preview-time')?.textContent,
  }
})
const hourY = (h) => (h / 24) * drawnBand.H
assert(
  Math.abs(drawnBand.top - (hourY(12) + 1.5)) <= 2 &&
    Math.abs(drawnBand.bottom - (hourY(18) - 2.5)) <= 2,
  `the Week draws the window as a band from 12:00 to 18:00 ` +
    `(top ${drawnBand.top}, bottom ${drawnBand.bottom} of ${drawnBand.H})`
)
assert(
  drawnBand.words === 'between 12:00 and 18:00',
  `the band names its window ("${drawnBand.words}")`
)
for (const theme of ['carbon', 'white']) {
  await configure(ghostPage, { themeMode: theme })
  const bandWords = await readWhole(rangedChip, band, `${band} .wk-preview-time`, async () => {
    await ghostPage.screenshot({
      path: path.join(outDir, `weekview-ghost-window${theme === 'white' ? '-white' : ''}.png`),
    })
    return ghostText(`${band} .wk-preview-time`)
  })
  contrast[`${theme} window band`] = checkGhostText(bandWords, `the ${theme} Week window band`)
  await away()
}
await ghostPage.getByRole('button', { name: 'Focus', exact: true }).click()
await ghostPage.waitForSelector('.focus-view[data-mode="dial"]')
await rangedChip.hover()
await ghostPage.waitForSelector('.focus-dial-ghosts path[data-ghost-shape="range"]', {
  timeout: 3000,
})
assert(
  (await ghostCount('.focus-dial-ghosts [data-ghost-label="between 12:00 and 18:00"]')) === 1,
  'the dial labels the window band with its window'
)
const readDialClear = () =>
  ghostPage.evaluate(() => {
    const box = (element) => {
      const b = element.getBoundingClientRect()
      return { left: b.left, right: b.right, top: b.top, bottom: b.bottom }
    }
    const raw = box(document.querySelector('.focus-ghost-label'))
    const label = {
      left: raw.left - 2,
      right: raw.right + 2,
      top: raw.top - 2,
      bottom: raw.bottom + 2,
    }
    const overlaps = (a, b) =>
      a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
    const pane = box(document.querySelector('.focus-view'))
    return {
      label,
      hits: [...document.querySelectorAll('.nx-stage svg .nx-num')]
        .filter((numeral) => overlaps(label, box(numeral)))
        .map((numeral) => ({ numeral: numeral.textContent.trim(), box: box(numeral) })),
      chrome: ['.nx-topbar', '#dial-hint']
        .filter((selector) => document.querySelector(selector))
        .filter((selector) => overlaps(label, box(document.querySelector(selector)))),
      inside:
        label.left >= pane.left - 0.5 &&
        label.right <= pane.right + 0.5 &&
        label.top >= pane.top - 0.5 &&
        label.bottom <= pane.bottom + 0.5,
    }
  })
for (const theme of ['carbon', 'white']) {
  await configure(ghostPage, { themeMode: theme })
  const dialRead = await readWhole(
    rangedChip,
    '.focus-dial-ghosts path[data-ghost-shape="range"]',
    '.focus-ghost-label',
    async () => {
      await ghostPage.screenshot({
        path: path.join(outDir, `focusview-ghost-window${theme === 'white' ? '-white' : ''}.png`),
      })
      return { text: await ghostText('.focus-ghost-label'), clear: await readDialClear() }
    }
  )
  contrast[`${theme} dial window band`] = checkGhostText(
    dialRead.text,
    `the ${theme} dial window band`
  )
  assert(dialRead.clear.inside, `${theme}: the dial's window label stays inside the Focus pane`)
  assert(
    dialRead.clear.hits.length === 0,
    `${theme}: the 12:00–18:00 label clears the face's numerals (${JSON.stringify(dialRead.clear)})`
  )
  await away()
}

/* the label and its 4 px stroke clear every numeral, at each quarter of the face,
   including the outer PM lane at 12 and 6 and the smallest dial scale */
for (const scale of [0.62, 0.5]) {
  await ghostPage.goto(`${clockUrl(base, '9:40')}&dial=${scale}`)
  await ghostPage.waitForSelector('.focus-view[data-mode="dial"]')
  await configure(ghostPage, {
    hasSeenOnboarding: true,
    themeMode: 'carbon',
    quietHours: { startMin: 9 * 60, endMin: 23 * 60 },
  })
  for (const { start, blockStart, tag } of [
    { start: 0, blockStart: 0, tag: 'private' },
    { start: 15, blockStart: 15, tag: 'rest' },
    { start: 6, blockStart: 6, tag: 'private' },
    { start: 9, blockStart: 12, tag: 'rest' },
  ]) {
    await ghostPage.evaluate(
      ({ day, startHour, blockHour, tag: blockTag }) =>
        window.__mewSayChoices?.(
          [
            {
              label: 'paperwork this afternoon',
              reply: 'add paperwork this afternoon',
              preview: {
                v: 1,
                todayKey: day,
                ghosts: [
                  {
                    kind: 'add',
                    title: 'Paperwork',
                    tag: blockTag,
                    dayKey: day,
                    startMin: blockHour * 60,
                    endMin: (blockHour + 1) * 60,
                    range: {
                      earliestStartMin: startHour * 60,
                      latestStartMin: (startHour + 5) * 60,
                      minMin: 60,
                      maxMin: 60,
                    },
                  },
                ],
                notes: [],
              },
            },
          ],
          'paperwork, some time this afternoon?'
        ),
      { day: SHOOT_DATE, startHour: start, blockHour: blockStart, tag }
    )
    const chip = ghostPage
      .locator('.chip-choices button', { hasText: 'paperwork this afternoon' })
      .last()
    const read = await readWhole(
      chip,
      '.focus-dial-ghosts path[data-ghost-shape="range"]',
      '.focus-ghost-label',
      readDialClear
    )
    const where = `dial ${scale}, ${start}:00 window (${tag})`
    assert(read.inside, `${where}: the dial label and its stroke stay inside the Focus pane`)
    assert(
      read.hits.length === 0,
      `${where}: the dial label clears the face's numerals (${JSON.stringify(read)})`
    )
    assert(
      read.chrome.length === 0,
      `${where}: the dial label clears the top bar and the readout (${JSON.stringify(read)})`
    )
    await away()
  }
}
await away()
await ghostCsp.assertNone('the ghost previews')
await decoder.close()
await ghostPage.close()
console.log(
  `ghost previews: ${adds} adds drawn on the dial, the list, the panel line and the Week grid, ` +
    `focus as hover; the tap landed them where drawn; contrast ` +
    Object.entries(contrast)
      .map(([where, ratio]) => `${where} ${ratio}:1`)
      .join(', ')
)
console.log(
  `focus view: ${arcCount} arcs clickable · panel name/range/time left · NOW visible · ` +
    `${keyboard.length} keyboard rows · short windows + side nav + initial scroll + text size · ` +
    `CSP ${csp.policy ? 'served, 0 violations' : 'not served (dev server)'} → ${outDir}`
)
await browser.close()
