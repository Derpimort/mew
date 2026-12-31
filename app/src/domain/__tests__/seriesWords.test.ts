/* Task 132: a series' words and its clash, pure. The store rows live in
   state/__tests__/series-132.test.ts. Neutral fixtures. */

import { describe, expect, it } from 'vitest'
import {
  breatherNotes,
  clashLabel,
  clashLine,
  clashMoved,
  endFillLine,
  followingLine,
  removedNames,
  seriesClash,
  seriesMove,
  seriesOffer,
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
      'Gym, the whole series: 53 blocks through Jun 14, 2027, Gym (Friday 17:00)'
    )
    // the year only when the last one is in another year (task 138)
    expect(removedNames(weeklyGym('2026-06-15', 4), TODAY)).toBe(
      'Gym, the whole series: 4 blocks through Jul 6'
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
      /^Stretch shares 18:00–19:00 with Client call, Dentist and Piano on 3 days, Wednesday Jun 10, Thursday Jun 11 and Friday Jun 12\./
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
      { id: 's-0', dayKey: '2026-06-10', startMin: 17 * 60, endMin: 17 * 60 + 60 },
      { id: 's-1', dayKey: '2026-06-11', startMin: 19 * 60, endMin: 19 * 60 + 60 },
    ])
    expect(clashLine(c)).toMatch(/The nearest free time on each of them is one tap away\.$/)
    expect(clashLabel(c)).toBe('nearest free time')
    // each day's own time, as it lands (task 142)
    expect(clashMoved(c)).toBe(
      'Moved — Stretch to 17:00–18:00 on Wednesday Jun 10, and to 19:00–20:00 on Thursday Jun 11.'
    )
  })

  it("the search stays inside the owner's day, widened to the series' own span", () => {
    // a day held from 8:00 to 22:30 around the 18:00 hour leaves nothing free
    const wall = block({ id: 'w', title: 'Client call', startMin: 8 * 60, endMin: 22 * 60 + 30 })
    const c = seriesClash([wall, ...daily('s', TODAY, 1)], 's', [], HOURS)!
    expect(c.moves).toEqual([])
    expect(clashLine(c)).toBe(
      'Stretch shares 18:00–19:00 with Client call on 1 day, Tuesday Jun 9. That day is full around it, so it stays as it is.'
    )
  })

  /* reviewer-gate's case on 4a205c3 (PR comment 8216224674, item 2) */
  it('one day full around it: the line and the receipt name the day that moves and the day that keeps its time', () => {
    // Monday Jan 4: gym at 18:00 and the day held around it; Thursday Jan 7: piano at 18:00, 19:00 free
    const monday = [
      block({ id: 'g', title: 'Gym', dayKey: '2027-01-04', recurringBlockId: 'g' }),
      block({
        id: 'm1',
        title: 'Client call',
        dayKey: '2027-01-04',
        startMin: 8 * 60,
        endMin: 18 * 60,
      }),
      block({
        id: 'm2',
        title: 'Client call',
        dayKey: '2027-01-04',
        startMin: 19 * 60,
        endMin: 22 * 60 + 30,
      }),
    ]
    const piano = block({ id: 'p', title: 'Piano', dayKey: '2027-01-07', recurringBlockId: 'p' })
    const c = seriesClash([...monday, piano, ...daily('s', '2027-01-04', 4)], 's', [], HOURS)!
    expect(c.days).toEqual(['2027-01-04', '2027-01-07'])
    /* the start is searched over the days with room, so Thursday has its own */
    expect(c.at).toBe(19 * 60)
    expect(c.moves).toEqual([
      { id: 's-3', dayKey: '2027-01-07', startMin: 19 * 60, endMin: 19 * 60 + 60 },
    ])
    expect(c.stays).toEqual([{ dayKey: '2027-01-04', holders: ['Gym'] }])
    expect(clashLine(c)).toBe(
      'Stretch shares 18:00–19:00 with Gym and Piano on 2 days, Monday Jan 4 and Thursday Jan 7. 19:00–20:00 is free on Thursday Jan 7, one tap away; Monday Jan 4 is full around it, so that one keeps 18:00.'
    )
    expect(clashLabel(c)).toBe('Thursday at 19:00')
    expect(clashMoved(c)).toBe(
      'Moved — Stretch to 19:00–20:00 on Thursday Jan 7; Monday Jan 4 is full around it and still shares 18:00–19:00 with Gym; the rest of the series keeps 18:00.'
    )
  })

  /* reviewer-gate's nit on 4065eca: one full day leaves the others their shared time */
  it('one full Monday among five: the other four keep one start, 19:00, and the chip names it', () => {
    const gym = weeklyGym('2026-06-15', 5)
    const wall = [
      block({
        id: 'w1',
        title: 'Client call',
        dayKey: '2026-06-29',
        startMin: 8 * 60,
        endMin: 18 * 60,
      }),
      block({
        id: 'w2',
        title: 'Client call',
        dayKey: '2026-06-29',
        startMin: 19 * 60,
        endMin: 22 * 60 + 30,
      }),
    ]
    const c = seriesClash([...gym, ...wall, ...daily('s', '2026-06-15', 35)], 's', [], HOURS)!
    expect(c.at).toBe(19 * 60)
    expect(c.moves.map((m) => m.dayKey)).toEqual([
      '2026-06-15',
      '2026-06-22',
      '2026-07-06',
      '2026-07-13',
    ])
    expect(clashLine(c)).toMatch(
      /\. 19:00–20:00 is free on 4 of them, one tap away; Monday Jun 29 is full around it, so that one keeps 18:00\.$/
    )
    expect(clashLabel(c)).toBe('Mondays at 19:00')
    expect(clashMoved(c)).toBe(
      'Moved — Stretch to 19:00–20:00 on 4 of those days; Monday Jun 29 is full around it and still shares 18:00–19:00 with Gym; the rest of the series keeps 18:00.'
    )
  })

  it('a span that crosses a year says the years (item 4)', () => {
    const gym = weeklyGym('2026-12-14', 4)
    const c = seriesClash([...gym, ...daily('s', '2026-12-14', 28)], 's', [], HOURS)!
    expect(clashLine(c)).toMatch(
      /^Stretch shares 18:00–19:00 with Gym on 4 days, the Mondays from Dec 14, 2026 to Jan 4, 2027\. /
    )
  })
})

/* task 142 (reviewer-gate's F3 and F4 on #308): the words name the time each
   day really gets, nothing moves to a time already gone, and a receipt that
   runs into another year says the year */
describe('the time each day really gets (F3)', () => {
  /* Repro A: three Monday gyms at 19:00, the middle one dragged to 19:30, and a
     team call at 19:00 every Monday */
  const reproA = () => {
    const gym = weeklyGym('2027-01-04', 3, { startMin: 19 * 60, endMin: 20 * 60 })
    gym[1] = { ...gym[1], startMin: 19 * 60 + 30, endMin: 20 * 60 + 30 }
    const call = ['2027-01-04', '2027-01-11', '2027-01-18'].map((dayKey, i) =>
      block({
        id: `c-${i}`,
        title: 'Team call',
        tag: 'work',
        dayKey,
        startMin: 19 * 60,
        endMin: 20 * 60,
        recurringBlockId: 'c',
      })
    )
    return [...gym, ...call]
  }
  const early = { todayKey: '2027-01-01', nowMin: 9 * 60 }

  /* reviewer-gate on #320: the line before the tap names no single span when
     a day was dragged before the offer */
  it('a Monday dragged before the offer: the line says "shares time", since the days hold different spans', () => {
    const o = seriesOffer(reproA(), 'g', [], HOURS, early.todayKey, 'series-clash-g', early.nowMin)!
    expect(o.body).toBe(
      'Gym shares time with Team call on 3 days, Monday Jan 4, Monday Jan 11 and Monday Jan 18. The nearest free time on each of them is one tap away.'
    )
    expect(o.choices.map((c) => c.label)).toEqual(['nearest free time', 'keep them'])
    /* one span on every day still reads it */
    const even = reproA().map((b) =>
      b.id === 'g-1' ? { ...b, startMin: 19 * 60, endMin: 20 * 60 } : b
    )
    expect(clashLine(seriesClash(even, 'g', [], HOURS, early)!)).toMatch(
      /^Gym shares 19:00–20:00 with Team call on 3 days/
    )
  })

  /* reviewer-gate on #320's round: a day resized before the offer keeps its
     own length, and the line, the preview, the receipt and the blocks agree */
  it('a Monday resized to 19:00-20:30: every word and the preview say the span each day gets', () => {
    const resized = () =>
      reproA().map((b) => (b.id === 'g-1' ? { ...b, startMin: 19 * 60, endMin: 20 * 60 + 30 } : b))
    const c = seriesClash(resized(), 'g', [], HOURS, early)!
    expect(c.moves.map((m) => [m.id, m.startMin, m.endMin])).toEqual([
      ['g-0', 20 * 60, 21 * 60],
      ['g-1', 20 * 60, 21 * 60 + 30],
      ['g-2', 20 * 60, 21 * 60],
    ])
    expect(c.at).toBeNull()
    const o = seriesOffer(
      resized(),
      'g',
      [],
      HOURS,
      early.todayKey,
      'series-clash-g',
      early.nowMin
    )!
    expect(o.body).toBe(
      'Gym shares time with Team call on 3 days, Monday Jan 4, Monday Jan 11 and Monday Jan 18. The nearest free time on each of them is one tap away.'
    )
    expect(o.choices[0].label).toBe('nearest free time')
    expect(o.choices[0].preview!.ghosts.map((g) => [g.blockId, g.startMin, g.endMin])).toEqual([
      ['g-0', 20 * 60, 21 * 60],
      ['g-1', 20 * 60, 21 * 60 + 30],
      ['g-2', 20 * 60, 21 * 60],
    ])
    const m = seriesMove(resized(), 'g', [], HOURS, early)
    expect(m.line).toBe(
      'Moved — Gym to 20:00–21:00 on Monday Jan 4 and Monday Jan 18, and to 20:00–21:30 on Monday Jan 11.'
    )
    expect(
      m.blocks!.filter((b) => b.recurringBlockId === 'g').map((b) => [b.startMin, b.endMin])
    ).toEqual([
      [20 * 60, 21 * 60],
      [20 * 60, 21 * 60 + 30],
      [20 * 60, 21 * 60],
    ])
  })

  it('a dragged Monday keeps its own half hour: the line names no shared time, the receipt names each', () => {
    const c = seriesClash(reproA(), 'g', [], HOURS, early)!
    expect(c.moves).toEqual([
      { id: 'g-0', dayKey: '2027-01-04', startMin: 20 * 60, endMin: 20 * 60 + 60 },
      { id: 'g-1', dayKey: '2027-01-11', startMin: 20 * 60 + 30, endMin: 20 * 60 + 30 + 60 },
      { id: 'g-2', dayKey: '2027-01-18', startMin: 20 * 60, endMin: 20 * 60 + 60 },
    ])
    expect(c.at).toBeNull()
    expect(clashLine(c)).toMatch(/The nearest free time on each of them is one tap away\.$/)
    expect(clashLabel(c)).toBe('nearest free time')
    const m = seriesMove(reproA(), 'g', [], HOURS, early)
    expect(m.line).toBe(
      'Moved — Gym to 20:00–21:00 on Monday Jan 4 and Monday Jan 18, and to 20:30–21:30 on Monday Jan 11.'
    )
    // the receipt says what the blocks got
    expect(
      m.blocks!.filter((b) => b.recurringBlockId === 'g').map((b) => [b.startMin, b.endMin])
    ).toEqual([
      [20 * 60, 21 * 60],
      [20 * 60 + 30, 21 * 60 + 30],
      [20 * 60, 21 * 60],
    ])
  })

  /* ui-tester-drag on #320 (A2): with the FIRST clashing Monday dragged, the
     rest of the series keeps the series' own time, which the receipt names */
  it("the first Monday dragged to 19:30: the receipt says the rest keeps the series' own 19:00", () => {
    const withCall = (gym: Block[]) => [
      ...gym,
      ...['2027-01-04', '2027-01-11', '2027-01-18'].map((dayKey, i) =>
        block({
          id: `c-${i}`,
          title: 'Team call',
          tag: 'work',
          dayKey,
          startMin: 19 * 60,
          endMin: 20 * 60,
          recurringBlockId: 'c',
        })
      ),
    ]
    const gym = weeklyGym('2027-01-04', 4, { startMin: 19 * 60, endMin: 20 * 60 })
    gym[0] = { ...gym[0], startMin: 19 * 60 + 30, endMin: 20 * 60 + 30 }
    const m = seriesMove(withCall(gym), 'g', [], HOURS, early)
    expect(m.line).toBe(
      'Moved — Gym to 20:30–21:30 on Monday Jan 4, and to 20:00–21:00 on Monday Jan 11 and Monday Jan 18; the rest of the series keeps 19:00.'
    )
    expect(m.blocks!.find((b) => b.id === 'g-3')).toMatchObject({ startMin: 19 * 60 })
    /* the rest holding two starts names none */
    const five = weeklyGym('2027-01-04', 5, { startMin: 19 * 60, endMin: 20 * 60 })
    five[4] = { ...five[4], startMin: 18 * 60, endMin: 19 * 60 }
    expect(seriesMove(withCall(five), 'g', [], HOURS, early).line).toMatch(
      /; the rest of the series stays as it is\.$/
    )
  })

  it('one shared time still reads once, on the chip and in the receipt', () => {
    const gym = weeklyGym('2027-01-04', 3, { startMin: 19 * 60, endMin: 20 * 60 })
    const call = gym.map((g, i) => ({
      ...g,
      id: `c-${i}`,
      title: 'Team call',
      recurringBlockId: 'c',
    }))
    const c = seriesClash([...gym, ...call], 'g', [], HOURS, early)!
    expect(c.at).toBe(20 * 60)
    expect(clashLabel(c)).toBe('Mondays at 20:00')
    expect(clashMoved(c)).toBe('Moved — Gym to 20:00–21:00 on those 3 days.')
  })

  /* Repro B: gym 21:00–22:00 over a reading series 21:00–22:30, the day ending
     at 22:30; the only free hour is 20:00 */
  const reproB = () => [
    ...daily('g', TODAY, 2, { title: 'Gym', startMin: 21 * 60, endMin: 22 * 60 }),
    ...daily('r', TODAY, 2, { title: 'Reading', startMin: 21 * 60, endMin: 22 * 60 + 30 }),
  ]

  it("at 20:30, today's gym keeps 21:00 and only tomorrow's moves to 20:00", () => {
    const now = { todayKey: TODAY, nowMin: 20 * 60 + 30 }
    const c = seriesClash(reproB(), 'g', [], HOURS, now)!
    expect(c.moves).toEqual([
      { id: 'g-1', dayKey: '2026-06-10', startMin: 20 * 60, endMin: 20 * 60 + 60 },
    ])
    expect(c.stays).toEqual([{ dayKey: TODAY, holders: ['Reading'], passed: true }])
    const m = seriesMove(reproB(), 'g', [], HOURS, now)
    expect(m.blocks!.find((b) => b.id === 'g-0')).toMatchObject({ startMin: 21 * 60 })
    expect(m.blocks!.find((b) => b.id === 'g-1')).toMatchObject({ startMin: 20 * 60 })
    // nothing lands before now
    expect(m.blocks!.every((b) => b.dayKey > TODAY || b.startMin >= now.nowMin)).toBe(true)
  })

  /* ui-tester-drag on #320 (W): today has room, but its free hour has gone
     by; the words say that, and a day with no room at all is full around it */
  it("at 20:30, the words say today's free time has passed; a day with no room is full around it", () => {
    const now = { todayKey: TODAY, nowMin: 20 * 60 + 30 }
    const c = seriesClash(reproB(), 'g', [], HOURS, now)!
    expect(clashLine(c)).toMatch(
      /20:00–21:00 is free on Wednesday Jun 10, one tap away; Tuesday Jun 9's free time has passed, so that one keeps 21:00\.$/
    )
    expect(clashMoved(c)).toBe(
      "Moved — Gym to 20:00–21:00 on Wednesday Jun 10; Tuesday Jun 9's free time has passed, so it still shares 21:00–22:00 with Reading."
    )
    /* today held from the day's start to its end: no room, then or now */
    const full = reproB().map((b) => (b.id === 'r-0' ? { ...b, startMin: HOURS.startMin } : b))
    const f = seriesClash(full, 'g', [], HOURS, now)!
    expect(f.stays).toEqual([{ dayKey: TODAY, holders: ['Reading'] }])
    expect(clashMoved(f)).toBe(
      'Moved — Gym to 20:00–21:00 on Wednesday Jun 10; Tuesday Jun 9 is full around it and still shares 21:00–22:00 with Reading.'
    )
  })

  /* reviewer-gate on round 3: the tap when no day has room says why, too */
  it('tapped when no day has room: the line says why each keeps its time, and nothing moves', () => {
    const now = { todayKey: TODAY, nowMin: 20 * 60 + 30 }
    const today = [
      ...daily('g', TODAY, 1, { title: 'Gym', startMin: 21 * 60, endMin: 22 * 60 }),
      ...daily('r', TODAY, 1, { title: 'Reading', startMin: 21 * 60, endMin: 22 * 60 + 30 }),
    ]
    const m = seriesMove(today, 'g', [], HOURS, now)
    expect(m.blocks).toBeNull()
    expect(m.line).toBe(
      "Tuesday Jun 9's free time has passed, so Gym stays where it is and still shares 21:00–22:00 with Reading."
    )
    const full = today.map((b) => (b.id === 'r-0' ? { ...b, startMin: HOURS.startMin } : b))
    expect(seriesMove(full, 'g', [], HOURS, now).line).toBe(
      'Tuesday Jun 9 is full around it, so Gym stays where it is and still shares 21:00–22:00 with Reading.'
    )
    /* with the clash gone, the days are clear */
    expect(seriesMove(today.slice(0, 1), 'g', [], HOURS, now).line).toBe(
      'Those days are clear now, so everything stays as it is.'
    )
  })

  it('at 19:00, both days move to 20:00, today included', () => {
    const c = seriesClash(reproB(), 'g', [], HOURS, { todayKey: TODAY, nowMin: 19 * 60 })!
    expect(c.moves.map((x) => [x.dayKey, x.startMin])).toEqual([
      [TODAY, 20 * 60],
      ['2026-06-10', 20 * 60],
    ])
  })

  it("a gym already under way is left where it is; only tomorrow's is in the line", () => {
    const now = { todayKey: TODAY, nowMin: 21 * 60 + 15 }
    const c = seriesClash(reproB(), 'g', [], HOURS, now)!
    expect(c.days).toEqual(['2026-06-10'])
    expect(c.moves).toEqual([
      { id: 'g-1', dayKey: '2026-06-10', startMin: 20 * 60, endMin: 20 * 60 + 60 },
    ])
    // a day gone by is left out too
    expect(
      seriesClash(reproB(), 'g', [], HOURS, { todayKey: '2026-06-11', nowMin: 9 * 60 })
    ).toBeNull()
  })
})

describe('a receipt across a year end says the year (F4)', () => {
  const NYE = '2026-12-30'
  const gym = () => weeklyGym('2027-01-04', 52) // Monday Jan 4 to Monday Dec 27, 2027
  it('the whole series and the from-on removal', () => {
    expect(removedNames(gym(), NYE)).toBe('Gym, the whole series: 52 blocks through Dec 27, 2027')
    const g = gym()
    expect(followingLine(g[0], g, NYE)).toBe(
      'Removed — Gym from Monday on: 52 blocks through Dec 27, 2027; the earlier ones stay.'
    )
  })
})

describe("the first fill's tap (task 186)", () => {
  it('names "undo that" only while undo would act', () => {
    const one = weeklyGym(TODAY, 3)
    const two = [...one, ...daily('s', TODAY, 2)]
    expect(endFillLine(one, true)).toBe(
      'Ended where it was: three blocks came off, and "undo that" brings them back.'
    )
    expect(endFillLine(two, true)).toBe(
      'Ended where they were: five blocks came off, and "undo that" brings them back.'
    )
    expect(endFillLine(one.slice(0, 1), true)).toBe(
      'Ended where it was: one block came off, and "undo that" brings it back.'
    )
    expect(endFillLine(one, false)).toBe('Ended where it was: three blocks came off.')
    expect(endFillLine(two, false)).toBe('Ended where they were: five blocks came off.')
    expect(endFillLine([], false)).toBe(
      'Those blocks are off your week already, so it stays as it is.'
    )
  })
})
