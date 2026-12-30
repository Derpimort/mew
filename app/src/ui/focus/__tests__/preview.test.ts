/* VIEW 5: hover or focus on an option shows the day it would make, before the
   tap. The option publishes its preview through the handlers its element
   wears (optionPreview.ts); the dial's ghost layer, the day list's rows and the
   panel's line read it. Rendered to static markup, as the other focus suites
   are. */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { useMew } from '../../../state/store'
import type { Block } from '../../../domain/types'
import {
  addGhost,
  ghostOf,
  noChangePreview,
  previewOf,
  type OptionPreview,
} from '../../../domain/preview'
import { clockDeg } from '../../components/dialGeometry'
import { radiiFor, visibleOrbit } from '../../components/orbitGeometry'
import { DialGhostLayer, PreviewItems } from '../ghostLayers'
import { WeekGhostLayer } from '../WeekGhosts'
import { DayRow } from '../DayRow'
import { dialGhosts, previewItems, previewRows, weekGhostsForDay } from '../ghostModel'
import { drawnPreview } from '../drawnPreview'
import { clearOptionPreview, getShownPreview, optionPreviewHandlers } from '../optionPreview'

const DAY = '2026-09-16'
const TOMORROW = '2026-09-17'
const NOW = new Date(2026, 8, 16, 8, 0).getTime()
const block = (over: Partial<Block>): Block => ({
  id: 'b1',
  title: 'Deck review',
  tag: 'work',
  dayKey: DAY,
  startMin: 9 * 60,
  endMin: 11 * 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
  ...over,
})
const DECK = block({})
const GYM = block({ id: 'b2', title: 'Gym', tag: 'private', startMin: 18 * 60, endMin: 19 * 60 })
const BLOCKS = [DECK, GYM]

const lunch = addGhost('Lunch', 'private', { dayKey: DAY, startMin: 12 * 60, endMin: 13 * 60 })
const walk = addGhost('Walk', 'private', { dayKey: DAY, startMin: 17 * 60, endMin: 17 * 60 + 30 })
const lunchTomorrow = addGhost('Lunch', 'private', {
  dayKey: TOMORROW,
  startMin: 12 * 60,
  endMin: 13 * 60,
})

/** The option's element, as a chip wears it: hover or focus publishes. */
const chip = (preview: OptionPreview) => optionPreviewHandlers('o1:c1', preview)
const mouse = { pointerType: 'mouse' }

/* what the wrappers read from the store, read here from its live state (the
   server snapshot of a zustand store is its initial state) */
const blocks = () => useMew.getState().blocks
const drawn = () => drawnPreview(getShownPreview(), blocks(), DAY)
function dial() {
  const preview = drawn()
  const radii = radiiFor(visibleOrbit(blocks(), DAY, 8), null, 8)
  const ghosts = preview ? dialGhosts(blocks(), preview, DAY, radii, null) : []
  return renderToStaticMarkup(createElement(DialGhostLayer, { ghosts }))
}
function line() {
  const preview = drawn()
  const items = preview ? previewItems(blocks(), preview, DAY, DAY) : []
  return renderToStaticMarkup(createElement(PreviewItems, { items }))
}
const count = (html: string, pattern: RegExp) => html.match(pattern)?.length ?? 0

beforeEach(() => useMew.setState({ blocks: BLOCKS, nowMs: NOW }))
afterEach(() => clearOptionPreview())

describe('VIEW 5: ghost previews', () => {
  it('hover a chip, the overlay holds one ghost per add on the day in view', () => {
    const preview = previewOf(DAY, [lunch, walk, lunchTomorrow])
    chip(preview).onPointerEnter!(mouse)

    expect(count(dial(), /<path[^>]*data-ghost="add"/g)).toBe(2)
    const rows = previewRows(BLOCKS, preview, DAY, 8 * 60, true)
    expect(rows.filter((row) => row.ghost?.kind === 'add').map((row) => row.title)).toEqual([
      'Lunch',
      'Walk',
    ])
    /* the line names each add on the day in view, with its span */
    const html = line()
    expect(count(html, /data-ghost="add">/g)).toBe(2)
    expect(html).toContain('>Lunch 12:00–13:00<')
    expect(html).toContain('>Walk 17:00–17:30<')
  })

  it('leaving clears them', () => {
    const handlers = chip(previewOf(DAY, [lunch, walk]))
    handlers.onPointerEnter!(mouse)
    expect(count(dial(), /data-ghost="add"/g)).toBe(2)
    handlers.onPointerLeave!()
    expect(dial()).toBe('')
    expect(line()).not.toContain('focus-preview')

    /* focus shows the same picture, and blur clears it */
    handlers.onFocus!()
    expect(count(dial(), /data-ghost="add"/g)).toBe(2)
    handlers.onBlur!()
    expect(dial()).toBe('')
  })

  it('an option with ghosts: [] draws nothing', () => {
    const preview = noChangePreview(DAY)
    chip(preview).onPointerEnter!(mouse)
    expect(dial()).toBe('')
    expect(line()).not.toContain('focus-preview')
    expect(previewRows(BLOCKS, preview, DAY, 8 * 60, true).some((row) => row.ghost)).toBe(false)
  })

  it('touches highlight the named blocks with their label', () => {
    const preview = previewOf(DAY, [], [], {
      touches: [{ blockId: DECK.id, label: 'marked done' }],
    })
    chip(preview).onFocus!()
    const html = dial()
    expect(count(html, /<path[^>]*data-ghost="touch"/g)).toBe(1)
    expect(html).toContain('>Deck review: marked done</text>')
    const rows = previewRows(BLOCKS, preview, DAY, 8 * 60, true)
    expect(rows.find((row) => row.id === DECK.id)?.ghost).toEqual({ touch: 'marked done' })
    expect(rows.find((row) => row.id === GYM.id)?.ghost).toBeUndefined()
    expect(line()).toContain('>Deck review: marked done<')
  })

  it('unresolved shows the notes line', () => {
    const preview = previewOf(
      DAY,
      [],
      [{ kind: 'window', text: 'MEW asks which evening suits first' }],
      { unresolved: true }
    )
    chip(preview).onPointerEnter!(mouse)
    expect(dial()).toBe('')
    expect(line()).toContain('data-ghost="notes">MEW asks which evening suits first<')
  })

  it("a ghost on another day is named, not drawn on today's dial", () => {
    chip(previewOf(DAY, [lunchTomorrow])).onPointerEnter!(mouse)
    expect(dial()).toBe('')
    const html = line()
    expect(html).toContain('data-ghost-day="tomorrow">tomorrow: Lunch 12:00–13:00<')
    expect(count(html, /data-ghost="add">/g)).toBe(0)
  })

  it('a move draws where the block lands and, faintly, the span it leaves; a remove where it stands', () => {
    const preview = previewOf(DAY, [
      ghostOf('move', DECK, { dayKey: DAY, startMin: 14 * 60, endMin: 16 * 60 }),
      ghostOf('remove', GYM),
    ])
    chip(preview).onPointerEnter!(mouse)
    const html = dial()
    expect(count(html, /data-ghost="move"/g)).toBe(1)
    expect(count(html, /data-ghost="from"/g)).toBe(1)
    expect(count(html, /data-ghost="remove"/g)).toBe(1)
    const rows = previewRows(BLOCKS, preview, DAY, 8 * 60, true)
    expect(rows.map((row) => [row.title, row.range, row.ghost?.kind])).toEqual([
      ['Deck review', '14:00 – 16:00', 'move'],
      ['Gym', '18:00 – 19:00', 'remove'],
    ])
  })

  it('a preview the week has moved on from draws nothing: the pick would read it again', () => {
    const preview = previewOf(DAY, [
      ghostOf('move', DECK, { dayKey: DAY, startMin: 14 * 60, endMin: 16 * 60 }),
    ])
    chip(preview).onPointerEnter!(mouse)
    expect(count(dial(), /data-ghost="move"/g)).toBe(1)
    useMew.setState({ blocks: [{ ...DECK, startMin: 10 * 60, endMin: 12 * 60 }, GYM] })
    expect(dial()).toBe('')
    expect(line()).not.toContain('focus-preview')
  })

  it('a row the option adds holds no tab stop and opens nothing; a touched row wears its label', () => {
    const preview = previewOf(DAY, [lunch], [], {
      touches: [{ blockId: DECK.id, label: 'marked done' }],
    })
    const rows = previewRows(BLOCKS, preview, DAY, 8 * 60, true)
    const html = (id: string) =>
      renderToStaticMarkup(
        createElement(DayRow, {
          row: rows.find((row) => row.id === id)!,
          index: 0,
          tabIndex: 0,
          onFocus: () => {},
          onOpen: () => {},
          onPromote: () => {},
          rowRef: () => {},
        })
      )
    const added = html('ghost-1')
    expect(added).toMatch(
      /class="focus-row upcoming ghost ghost-add"[^>]*data-ghost="add" aria-hidden="true"/
    )
    expect(added).toMatch(/<button type="button" class="focus-row-hit" tabindex="-1" disabled=""/)
    const touched = html(DECK.id)
    expect(touched).toContain('touched')
    expect(touched).toContain('<span class="focus-row-touch">marked done</span>')
    expect(touched).not.toContain('aria-hidden')
  })

  it('the Week grid draws each ghost on its own day, and a move marks the span it leaves', () => {
    const preview = previewOf(DAY, [
      lunchTomorrow,
      ghostOf('move', DECK, { dayKey: TOMORROW, startMin: 14 * 60, endMin: 16 * 60 }),
    ])
    chip(preview).onPointerEnter!(mouse)
    const week = (key: string) => {
      const drawnNow = drawn()
      const ghosts = drawnNow ? weekGhostsForDay(drawnNow, key) : []
      return renderToStaticMarkup(createElement(WeekGhostLayer, { ghosts, H: 560 }))
    }
    const today = week(DAY)
    expect(count(today, /data-ghost="from"/g)).toBe(1)
    expect(count(today, /data-ghost="add"/g)).toBe(0)
    const tomorrow = week(TOMORROW)
    expect(count(tomorrow, /data-ghost="add"/g)).toBe(1)
    expect(count(tomorrow, /data-ghost="move"/g)).toBe(1)
    /* placed as the grid places a block: 12:00 is half way down 560 px */
    expect(tomorrow).toContain('top:281.5px')
    /* an hour is a thin box, its title alone, as a block of that size is */
    expect(tomorrow).toContain('thin" data-ghost="add"')
    expect(tomorrow).toContain(
      '>Deck review</span><span class="wk-preview-time">14:00–16:00</span>'
    )
    expect(week('2026-09-18')).toBe('')
    chip(preview).onPointerLeave!()
    expect(week(TOMORROW)).toBe('')
  })

  /* a time MEW picks at the tap: the views draw the window it picks from */
  const rangedMove = (earliestStartMin: number, latestStartMin: number) => ({
    ...ghostOf('move', DECK, { dayKey: DAY, startMin: 14 * 60, endMin: 16 * 60 }),
    range: { earliestStartMin, latestStartMin, minMin: 120, maxMin: 120 },
  })

  it('a ranged move is drawn as its window: a band on the dial from the earliest start to the latest end, labelled with the window', () => {
    const preview = previewOf(DAY, [rangedMove(12 * 60, 16 * 60)])
    chip(preview).onPointerEnter!(mouse)
    const radii = radiiFor(visibleOrbit(blocks(), DAY, 8), null, 8)
    const [band] = dialGhosts(blocks(), drawn()!, DAY, radii, null).filter(
      (ghost) => ghost.kind === 'move'
    )
    expect([band.shape, band.d0, band.d1]).toEqual(['range', clockDeg(12), clockDeg(18)])
    expect(dial()).toContain('data-ghost-label="between 12:00 and 18:00"')
    const rows = previewRows(BLOCKS, preview, DAY, 8 * 60, true)
    expect(rows.find((row) => row.ghost?.kind === 'move')?.range).toBe('12:00 – 18:00')
    expect(line()).toContain('Deck review moves to a time between 12:00 and 18:00')
  })

  it('a window of twelve hours or more is the whole ring on the 12-hour dial, and the Week draws it as a band, labelled', () => {
    const preview = previewOf(DAY, [rangedMove(6 * 60, 20 * 60 + 30)])
    chip(preview).onPointerEnter!(mouse)
    const radii = radiiFor(visibleOrbit(blocks(), DAY, 8), null, 8)
    const [band] = dialGhosts(blocks(), drawn()!, DAY, radii, null).filter(
      (ghost) => ghost.kind === 'move'
    )
    expect([band.d0, band.d1]).toEqual([clockDeg(6), clockDeg(6) + 359])
    expect(band.label).toBe('between 6:00 and 22:30')
    const ghosts = weekGhostsForDay(drawn()!, DAY)
    const week = ghosts.find((ghost) => ghost.kind === 'move')!
    expect([week.shape, week.startMin, week.endMin]).toEqual(['range', 6 * 60, 22 * 60 + 30])
    const html = renderToStaticMarkup(createElement(WeekGhostLayer, { ghosts, H: 560 }))
    /* 6:00 is a quarter of the way down 560 px, and 22:30 ends the band */
    expect(html).toContain('top:141.5px;height:381px')
    expect(html).toContain(
      '>Deck review</span><span class="wk-preview-time">between 6:00 and 22:30</span>'
    )
  })

  /* The ruling on #343's cut label: a window's words read whole at every
     size MEW supports. Where the column cannot hold them on one line, the
     band shows the same window as its two times with a dash, which wraps
     after the dash before it would ever be cut. The Week's column is 173.5 px
     at full width (the 730 px block), so the words show there. */
  it('a window reads whole in a narrow column: the band carries its two times beside its words, and a column too narrow for the words shows the times', () => {
    const preview = previewOf(DAY, [rangedMove(12 * 60, 16 * 60)])
    chip(preview).onPointerEnter!(mouse)
    const ghosts = weekGhostsForDay(drawn()!, DAY)
    const html = renderToStaticMarkup(createElement(WeekGhostLayer, { ghosts, H: 560 }))
    expect(html).toContain(
      '<span class="wk-preview-time">between 12:00 and 18:00</span><span class="wk-preview-time wk-preview-short">12:00–18:00</span>'
    )
    const css = readFileSync(path.resolve(__dirname, '../ghostWeek.css'), 'utf8')
    expect(css).toMatch(/\.wk-preview-ghosts\s*\{[^}]*container:\s*wk-ghosts\s*\/\s*inline-size/)
    expect(css).toMatch(/@container wk-ghosts \(width < 172px\)/)
  })
})
