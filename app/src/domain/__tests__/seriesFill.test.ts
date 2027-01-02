/* Task 81: the fill pass on its own. Every live series reaches 52 weeks ahead
   of today; a day at or before its mark is never filled again; a second pass
   makes nothing; ids are the series and the day. */

import { describe, expect, it } from 'vitest'
import { fillSeries, occurrenceId, SERIES_AHEAD_WEEKS, type SeriesFill } from '../seriesFill'
import { addDaysKey } from '../time'
import type { Rrule } from '../recurrence'
import type { Block } from '../types'

const MON = '2026-06-08'
const keyIn = (weeks: number) => addDaysKey(MON, weeks * 7)
const WEEKLY: Rrule = { freq: 'WEEKLY', interval: 1, byday: ['MO'] }

const occurrence = (weeks: number, over: Partial<Block> = {}): Block => ({
  id: `g${weeks}`,
  title: 'Gym',
  tag: 'private',
  dayKey: keyIn(weeks),
  startMin: 7 * 60,
  endMin: 8 * 60,
  protected: true,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
  recurringBlockId: 's',
  rrule: WEEKLY,
  ...over,
})
/* a series made `ago` weeks back, filled the way its making fills it */
const made = (ago: number) => Array.from({ length: 53 }, (_, n) => occurrence(n - ago))
const mark = (ago: number): Record<string, SeriesFill> => ({
  s: { from: keyIn(-ago), through: keyIn(52 - ago) },
})

describe('fillSeries', () => {
  it('fills a series made 20 weeks ago through 52 weeks from today', () => {
    const out = fillSeries(made(20), mark(20), MON)
    expect(out.added.map((b) => b.dayKey)).toEqual(
      Array.from({ length: 20 }, (_, n) => keyIn(33 + n))
    )
    expect(out.fill.s).toEqual({ from: keyIn(-20), through: keyIn(SERIES_AHEAD_WEEKS) })
    expect(out.changed).toBe(true)
    /* each made as the newest one is: its time, title and rule */
    expect(out.added[0]).toMatchObject({
      id: occurrenceId('s', keyIn(33)),
      title: 'Gym',
      startMin: 7 * 60,
      endMin: 8 * 60,
      status: 'open',
      recurringBlockId: 's',
      rrule: WEEKLY,
    })
  })

  it('extending twice adds nothing the second time', () => {
    const once = fillSeries(made(20), mark(20), MON)
    const twice = fillSeries(once.blocks, once.fill, MON)
    expect(twice.added).toEqual([])
    expect(twice.changed).toBe(false)
    expect(twice.blocks).toBe(once.blocks)
  })

  it('a day at or before the mark is never filled again: deleted and moved occurrences stay', () => {
    const blocks = made(0)
      .filter((b) => b.dayKey !== keyIn(52) && b.dayKey !== keyIn(30)) // deleted
      .map((b) => (b.dayKey === keyIn(31) ? { ...b, dayKey: addDaysKey(keyIn(31), 2) } : b)) // moved
    const out = fillSeries(blocks, mark(0), addDaysKey(MON, 7))
    expect(out.added.map((b) => b.dayKey)).toEqual([keyIn(53)])
  })

  it('a pass that lost its mark makes the same block, never a second one', () => {
    const once = fillSeries(made(20), mark(20), MON)
    /* the mark is gone (an older backup restored): the blocks remain */
    const again = fillSeries(once.blocks, undefined, MON)
    expect(again.added).toEqual([])
    /* a pass that runs again over days whose blocks are gone (the mark was
       not written) makes them with the same ids, and keeps the ones still there */
    const lost = once.blocks.filter((b) => b.dayKey <= keyIn(40))
    const back = fillSeries(lost, mark(20), MON)
    expect(back.added.map((b) => b.id)).toEqual(
      once.added.filter((b) => b.dayKey > keyIn(40)).map((b) => b.id)
    )
    expect(new Set(back.blocks.map((b) => b.id)).size).toBe(back.blocks.length)
  })

  it('the newest occurrence speaks for the series: a whole-series retime and a split head', () => {
    const retimed = made(20).map((b) =>
      b.dayKey >= MON ? { ...b, startMin: 18 * 60, endMin: 19 * 60 } : b
    )
    expect(fillSeries(retimed, mark(20), MON).added[0]).toMatchObject({ startMin: 18 * 60 })
    /* a split's head ends the day before the split: nothing past it */
    const head = made(20)
      .filter((b) => b.dayKey < keyIn(10))
      .map((b) => ({ ...b, rrule: { ...WEEKLY, until: addDaysKey(keyIn(10), -1) } }))
    expect(fillSeries(head, mark(20), MON).added).toEqual([])
  })

  it('a rolled original never speaks for the series', () => {
    /* the head of a split: its last occurrence rolled (kept with its old rule) */
    const head = made(20)
      .filter((b) => b.dayKey <= keyIn(5))
      .map((b) =>
        b.dayKey === keyIn(5)
          ? { ...b, status: 'rolled' as const }
          : { ...b, rrule: { ...WEEKLY, until: keyIn(4) } }
      )
    expect(fillSeries(head, mark(20), MON).added).toEqual([])
    /* "this and following" from the next one, with every earlier one rolled:
       the rolled originals are all that is left, and the series stays so */
    const rolled = made(20)
      .filter((b) => b.dayKey < MON)
      .map((b) => ({ ...b, status: 'rolled' as const }))
    const out = fillSeries(rolled, mark(20), addDaysKey(MON, 7))
    expect(out.added).toEqual([])
    expect(out.fill.s).toEqual(mark(20).s)
  })

  it('a series with no mark is filled from its last block while it has a day ahead', () => {
    const out = fillSeries(made(20), undefined, MON)
    expect(out.added).toHaveLength(20)
    /* counted from its newest occurrence, the one furthest ahead */
    expect(out.fill.s).toEqual({ from: keyIn(32), through: keyIn(52) })
  })

  it('a series with no mark keeps its weekday when its first block was moved', () => {
    /* a weekly rule naming no weekday fires on its anchor's: the first
       Monday was moved to the Wednesday after */
    const rule: Rrule = { freq: 'WEEKLY', interval: 1 }
    const blocks = made(20).map((b, n) =>
      n === 0 ? { ...b, rrule: rule, dayKey: addDaysKey(b.dayKey, 2) } : { ...b, rrule: rule }
    )
    const out = fillSeries(blocks, undefined, MON)
    expect(out.added.map((b) => b.dayKey)).toEqual(
      Array.from({ length: 20 }, (_, n) => keyIn(33 + n))
    )
  })

  it('a series with no mark and a COUNT counts from its first block', () => {
    /* 60 Mondays from 20 weeks ago: 53 made, the last 7 to come */
    const counted = { ...WEEKLY, count: 60 }
    const out = fillSeries(
      made(20).map((b) => ({ ...b, rrule: counted })),
      undefined,
      MON
    )
    expect(out.fill.s.from).toBe(keyIn(-20))
    expect(out.added.map((b) => b.dayKey)).toEqual(
      Array.from({ length: 7 }, (_, n) => keyIn(33 + n))
    )
  })

  it('a series with no mark and nothing open ahead stays as it is', () => {
    const left = [occurrence(-3, { status: 'done' }), occurrence(-1, { status: 'done' })]
    const out = fillSeries(left, undefined, MON)
    expect(out.added).toEqual([])
    expect(out.fill).toEqual({})
  })

  it('a series with a mark goes on even when MEW was closed past its last day', () => {
    const out = fillSeries(made(60), mark(60), MON)
    expect(out.added[0].dayKey).toBe(MON)
    expect(out.added.at(-1)!.dayKey).toBe(keyIn(52))
  })

  it('a series with a mark and nothing open from today on is over: a clear of everything ahead stays clear', () => {
    /* everything from today on cleared; the done ones before it stay */
    const left = made(20)
      .filter((b) => b.dayKey < MON)
      .map((b) => ({ ...b, status: 'done' as const }))
    for (const day of [MON, addDaysKey(MON, 7), addDaysKey(MON, 21)]) {
      const out = fillSeries(left, mark(20), day)
      expect(out.added).toEqual([])
      expect(out.fill.s).toEqual(mark(20).s)
    }
  })

  it('a clear of today alone leaves the series going', () => {
    const rest = made(20).filter((b) => b.dayKey !== MON)
    expect(fillSeries(rest, mark(20), MON).added).toHaveLength(20)
  })

  it('a mark for a series with no block left drops out', () => {
    const out = fillSeries([], mark(0), MON)
    expect(out.fill).toEqual({})
    expect(out.changed).toBe(true)
  })
})

/* Task 186: the upgrade path's sweep. An older MEW made a series through 52
   weeks from its first day, so with no mark that window is the owner's as it
   stands: what they removed in it stays removed, and the fill goes on after. */
describe('fillSeries: a series an older MEW made (task 186)', () => {
  it('its last two occurrences, removed one at a time, stay removed; the fill goes on after them', () => {
    const trimmed = made(10).filter((b) => b.dayKey < keyIn(41))
    const out = fillSeries(trimmed, undefined, MON)
    expect(out.added.map((b) => b.dayKey)).toEqual(
      Array.from({ length: 10 }, (_, n) => keyIn(43 + n))
    )
    expect(out.fill.s.through).toBe(keyIn(52))
  })

  it('a removed occurrence in the middle of its window stays removed too', () => {
    const holed = made(10).filter((b) => b.dayKey !== keyIn(30) && b.dayKey !== keyIn(42))
    const days = fillSeries(holed, undefined, MON).added.map((b) => b.dayKey)
    expect(days).not.toContain(keyIn(30))
    expect(days).not.toContain(keyIn(42))
    expect(days[0]).toBe(keyIn(43))
  })

  it("a split's tail is read from the series it was split from: filled from the end of that window, with no gap", () => {
    /* made 20 weeks ago, split 10 weeks ago ("this and following") */
    const head = made(20)
      .filter((b) => b.dayKey < keyIn(-10))
      .map((b) => ({ ...b, rrule: { ...WEEKLY, until: addDaysKey(keyIn(-10), -1) } }))
    const tail = made(20)
      .filter((b) => b.dayKey >= keyIn(-10))
      .map((b) => ({
        ...b,
        id: `t${b.id}`,
        recurringBlockId: 't',
        startMin: 18 * 60,
        endMin: 19 * 60,
      }))
    const out = fillSeries([...head, ...tail], undefined, MON)
    expect(out.added.map((b) => b.dayKey)).toEqual(
      Array.from({ length: 20 }, (_, n) => keyIn(33 + n))
    )
    expect(out.added.every((b) => b.recurringBlockId === 't')).toBe(true)
  })

  it('what it makes for a series with no mark is fresh; what it makes for a marked one is not', () => {
    const old = fillSeries(made(10), undefined, MON)
    expect(old.fresh).toEqual(old.added)
    expect(old.fresh).toHaveLength(10)
    const marked = fillSeries(made(10), mark(10), MON)
    expect(marked.added).toHaveLength(10)
    expect(marked.fresh).toEqual([])
  })

  /* review M1: a split made here gives its tail a new id and no mark */
  it("a split's tail is fresh only when no series has a mark: one made here is not", () => {
    const head = made(20)
      .filter((b) => b.dayKey < keyIn(-1))
      .map((b) => ({ ...b, rrule: { ...WEEKLY, until: addDaysKey(keyIn(-1), -1) } }))
    const tail = made(20)
      .filter((b) => b.dayKey >= keyIn(-1))
      .map((b) => ({ ...b, id: `t${b.id}`, recurringBlockId: 't' }))
    const here = fillSeries([...head, ...tail], mark(20), MON)
    expect(here.added.map((b) => b.dayKey)).toEqual(
      Array.from({ length: 20 }, (_, n) => keyIn(33 + n))
    )
    expect(here.fresh).toEqual([])
    const older = fillSeries([...head, ...tail], undefined, MON)
    expect(older.fresh).toEqual(older.added)
    expect(older.fresh).toHaveLength(20)
  })

  it('a series made today with no mark already reaches 52 weeks ahead: nothing is added', () => {
    const out = fillSeries(made(0), undefined, MON)
    expect(out.added).toEqual([])
    expect(out.fresh).toEqual([])
  })
})
