/* Task 132: a series' words and its clash, pure. The store rows live in
   state/__tests__/series-132.test.ts. Neutral fixtures. */

import { describe, expect, it } from 'vitest'
import {
  breatherNotes,
  clashLabel,
  clashLine,
  clashMoved,
  removedNames,
  seriesClash,
} from '../seriesWords'
import type { Block, PrefPayload } from '../types'

const TODAY = '2026-06-09' // a Tuesday
const HOURS = { startMin: 8 * 60, endMin: 22 * 60 + 30 }

function block(over: Partial<Block>): Block {
  return {
    id: Math.random().toString(36).slice(2),
    title: 'Stretch',
    tag: 'health',
    dayKey: TODAY,
    startMin: 18 * 60,
    endMin: 19 * 60,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
  }
}
/** one block a day from `from`, `n` days, all in series `sid` */
function daily(sid: string, from: string, n: number, over: Partial<Block> = {}): Block[] {
  const d0 = new Date(`${from}T12:00:00`)
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(d0)
    d.setDate(d0.getDate() + i)
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    return block({ id: `${sid}-${i}`, dayKey: key, recurringBlockId: sid, ...over })
  })
}
const weeklyGym = (from: string, n: number, over: Partial<Block> = {}) =>
  Array.from({ length: n }, (_, i) => {
    const d = new Date(`${from}T12:00:00`)
    d.setDate(d.getDate() + 7 * i)
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    return block({ id: `g-${i}`, title: 'Gym', dayKey: key, recurringBlockId: 'g', ...over })
  })

describe('removedNames', () => {
  it('a series reads once with how many and through when; a one-off by its day and time', () => {
    const series = weeklyGym('2026-06-15', 53)
    const oneOff = block({ id: 'o', title: 'Gym — legs', dayKey: '2026-06-12', startMin: 17 * 60 })
    expect(removedNames([...series, oneOff], TODAY)).toBe(
      'Gym, the whole series: 53 blocks through Jun 14, Gym (Friday 17:00)'
    )
    expect(removedNames([block({ id: 't' })], TODAY)).toBe('Stretch (today 18:00)')
    // one occurrence of a series is one block, by its day
    expect(removedNames([series[0]], TODAY)).toBe('Gym (Monday 18:00)')
  })
})

describe('breatherNotes', () => {
  it('one clause for the breathers, one for the offers, whatever the count', () => {
    expect(
      breatherNotes(['2026-06-09', '2026-06-10', '2026-06-11', '2026-06-12'], [], TODAY)
    ).toEqual(['tucked a short breather into today, Wednesday and 2 more'])
    expect(breatherNotes([], ['2026-06-10'], TODAY)).toEqual([
      'Wednesday runs unbroken — want me to make room for a short breather?',
    ])
    expect(breatherNotes(['2026-06-10'], ['2026-06-11', '2026-06-12'], TODAY)).toEqual([
      'tucked a short breather into Wednesday',
      'Thursday and Friday run unbroken — want me to make room for a short breather?',
    ])
    expect(breatherNotes([], [], TODAY)).toEqual([])
  })
})

describe('seriesClash', () => {
  it('another series on the same hour: the days, the holder, one start free on all of them', () => {
    const gym = weeklyGym('2026-06-15', 4)
    const stretch = daily('s', '2026-06-10', 28)
    const c = seriesClash([...gym, ...stretch], 's', [], HOURS)!
    expect(c.days).toEqual(['2026-06-15', '2026-06-22', '2026-06-29', '2026-07-06'])
    expect(c.holders).toEqual(['Gym'])
    expect(c.of).toBe(28)
    // 19:00 and 17:00 are as near; the later side first
    expect(c.at).toBe(19 * 60)
    expect(c.moves.map((m) => m.startMin)).toEqual([19 * 60, 19 * 60, 19 * 60, 19 * 60])
    expect(clashLine(c)).toBe(
      'Stretch shares 18:00–19:00 with Gym on 4 days, the Mondays from Jun 15 to Jul 6. 19:00–20:00 is free on each of them, one tap away.'
    )
    expect(clashLabel(c)).toBe('Mondays at 19:00')
    expect(clashMoved(c)).toBe(
      'Moved — Stretch to 19:00–20:00 on those 4 days; the rest of the series keeps 18:00.'
    )
  })

  it('the nearer side wins: a holder that ends at 18:30 sends it to 18:30, before 17:00', () => {
    const gym = weeklyGym('2026-06-15', 2, { startMin: 17 * 60 + 30, endMin: 18 * 60 + 30 })
    const c = seriesClash([...gym, ...daily('s', '2026-06-15', 8)], 's', [], HOURS)!
    expect(c.at).toBe(18 * 60 + 30)
  })

  it('a block of its own series, a flexible one-off and a background hold are left out', () => {
    const flexible = block({ id: 'read', title: 'Reading', dayKey: '2026-06-11' })
    const bg = block({ id: 'bg', title: 'Laundry', dayKey: '2026-06-12', attention: 'background' })
    expect(seriesClash([flexible, bg, ...daily('s', '2026-06-10', 5)], 's', [], HOURS)).toBeNull()
  })

  it('a fixed time, a calendar event and a block the owner said stays put each count', () => {
    const call = block({ id: 'call', title: 'Client call', dayKey: '2026-06-10' })
    const cal = block({
      id: 'cal',
      title: 'Dentist',
      dayKey: '2026-06-11',
      external: { calId: 'c', eventId: 'e' },
    })
    const piano = block({ id: 'piano', title: 'Piano', dayKey: '2026-06-12' })
    const stays: PrefPayload = {
      kind: 'flexibility',
      match: 'piano',
      value: 'stays where it is',
      stated: 'piano stays put',
    }
    const c = seriesClash([call, cal, piano, ...daily('s', '2026-06-10', 5)], 's', [stays], HOURS)!
    expect(c.holders).toEqual(['Client call', 'Dentist', 'Piano'])
    expect(clashLine(c)).toMatch(
      /^Stretch shares 18:00–19:00 with Client call, Dentist and Piano on 3 days, the Wednesdays, Thursdays and Fridays from Jun 10 to Jun 12\./
    )
  })

  it('the days differ: each goes to its own nearest free time, and the line says so', () => {
    // Wednesday is held from 18:00 to the day's end, Thursday from 8:00 to 19:00
    const wed = [
      block({
        id: 'a',
        title: 'Client call',
        dayKey: '2026-06-10',
        startMin: 18 * 60,
        endMin: 19 * 60,
      }),
      block({
        id: 'a2',
        title: 'Client call',
        dayKey: '2026-06-10',
        startMin: 19 * 60,
        endMin: 22 * 60 + 30,
      }),
    ]
    const thu = [
      block({
        id: 'b',
        title: 'Client call',
        dayKey: '2026-06-11',
        startMin: 18 * 60,
        endMin: 19 * 60,
      }),
      block({
        id: 'b2',
        title: 'Client call',
        dayKey: '2026-06-11',
        startMin: 8 * 60,
        endMin: 18 * 60,
      }),
    ]
    const c = seriesClash([...wed, ...thu, ...daily('s', '2026-06-10', 2)], 's', [], HOURS)!
    expect(c.at).toBeNull()
    expect(c.moves).toEqual([
      { id: 's-0', startMin: 17 * 60 },
      { id: 's-1', startMin: 19 * 60 },
    ])
    expect(clashLine(c)).toMatch(/The nearest free time on each of them is one tap away\.$/)
    expect(clashLabel(c)).toBe('nearest free time')
    expect(clashMoved(c)).toBe('Moved — Stretch to the nearest free time on those 2 days.')
  })

  it("the search stays inside the owner's day, widened to the series' own span", () => {
    // a day held from 8:00 to 22:30 around the 18:00 hour leaves nothing free
    const wall = block({ id: 'w', title: 'Client call', startMin: 8 * 60, endMin: 22 * 60 + 30 })
    const c = seriesClash([wall, ...daily('s', TODAY, 1)], 's', [], HOURS)!
    expect(c.moves).toEqual([])
    expect(clashLine(c)).toBe(
      'Stretch shares 18:00–19:00 with Client call on 1 day, Tuesday Jun 9. Each of those days is full around it, so it stays as it is.'
    )
  })
})
