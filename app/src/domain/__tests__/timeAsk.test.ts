/* Task 73: the habit start, as the day planner's chunk reads it (moved out
   of taskDurations for the bundle rule, board 4486; the rows below are the
   ones insights.test.ts carried for it). */

import { describe, expect, it } from 'vitest'
import { habitFree, statedTimeTurns, usualStart } from '../timeAsk'
import { addDaysKey, dayKey } from '../time'
import type { Block, MemoryEvent, PrefPayload } from '../types'

const TODAY = new Date(2026, 5, 10) // Wednesday
const todayKey = dayKey(TODAY)
const NOW = TODAY.getTime()
const took = (daysAgo: number, title: string, startMin: number, plannedMin = 60): MemoryEvent => {
  const day = addDaysKey(todayKey, -daysAgo)
  const d = new Date(day + 'T00:00:00')
  d.setMinutes(startMin + 40)
  return {
    id: `t${daysAgo}-${title}-${startMin}`,
    ts: d.getTime(),
    kind: 'completed',
    dayKey: day,
    title,
    startMin,
    plannedMin,
  }
}

describe('the usual start (task 73)', () => {
  it('three finished sessions that began at 9:00 make 9:00 the usual start', () => {
    const events = [
      took(2, 'Interview prep', 540),
      took(5, 'Interview prep', 540),
      took(9, 'Interview prep — round 2', 540),
    ]
    expect(usualStart(events, 'interview prep', NOW)).toBe(540)
  })

  it('starts within an hour give their median, on a 5-minute grid', () => {
    const events = [took(2, 'Prep', 540), took(5, 'Prep', 562), took(9, 'Prep', 600)]
    expect(usualStart(events, 'prep', NOW)).toBe(560)
  })

  it('starts spread over more than an hour name no usual start', () => {
    const events = [took(2, 'Prep', 540), took(5, 'Prep', 780), took(9, 'Prep', 1080)]
    expect(usualStart(events, 'prep', NOW)).toBeUndefined()
  })

  it('two sessions are an anecdote, and the 8-week window holds', () => {
    expect(usualStart([took(2, 'Prep', 540), took(5, 'Prep', 540)], 'prep', NOW)).toBeUndefined()
    const aged = [took(2, 'Prep', 540), took(5, 'Prep', 540), took(60, 'Prep', 540)]
    expect(usualStart(aged, 'prep', NOW)).toBeUndefined()
  })
})

describe('whether the usual start holds a plan (task 73)', () => {
  const at = (over: Partial<Parameters<typeof habitFree>[1]> = {}) => ({
    title: 'prep',
    dayKey: addDaysKey(todayKey, 1),
    todayKey,
    nowMin: 600,
    durationMin: 60,
    occupied: [] as Block[],
    prefs: [] as PrefPayload[],
    ...over,
  })
  const held: Block = {
    id: 'b',
    title: 'Team sync',
    tag: 'work',
    dayKey: addDaysKey(todayKey, 1),
    startMin: 570,
    endMin: 630,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
  }

  it('a free span tomorrow holds it', () => {
    expect(habitFree(540, at())).toBe(true)
  })

  it('a span already held, an hour gone by today, or a rule that says when it goes, each leave it', () => {
    expect(habitFree(540, at({ occupied: [held] }))).toBe(false)
    expect(habitFree(540, at({ dayKey: todayKey }))).toBe(false)
    const rule: PrefPayload = {
      kind: 'time-default',
      match: 'prep',
      value: 'starts 14:00',
      stated: '',
    }
    expect(habitFree(540, at({ prefs: [rule] }))).toBe(false)
    /* a length or a rank says nothing of when */
    const len: PrefPayload = { kind: 'duration-default', match: 'prep', value: '45m', stated: '' }
    expect(habitFree(540, at({ prefs: [len] }))).toBe(true)
  })
})

describe("a stated time's turns and their one tap (task 73, ruling 3988)", () => {
  const TOMORROW = addDaysKey(todayKey, 1)
  const placed = (dayKey: string, startMin: number): Block => ({
    id: 'p',
    title: 'gym',
    tag: 'private',
    dayKey,
    startMin,
    endMin: startMin + 60,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
  })
  const at = (landKey: string, over: Partial<Parameters<typeof statedTimeTurns>[1]> = {}) => ({
    landKey,
    todayKey,
    nowMin: 600,
    asked: true,
    taken: false,
    ...over,
  })
  const span = (t: ReturnType<typeof statedTimeTurns>) =>
    t.alternative && [t.alternative.dayKey, t.alternative.startMin, t.alternative.endMin]

  it('a time gone by today is named, and the same span tomorrow is the tap', () => {
    const t = statedTimeTurns(placed(todayKey, 540), at(todayKey))
    expect(t.notes.map((n) => n.text)).toEqual(['9:00 has already passed today'])
    expect(span(t)).toEqual([TOMORROW, 540, 600])
    /* a placement with its own alternative keeps it, and MEW's own pass says nothing */
    expect(statedTimeTurns(placed(todayKey, 540), at(todayKey, { taken: true }))).toEqual({
      notes: [],
      alternative: null,
    })
    expect(statedTimeTurns(placed(todayKey, 540), at(todayKey, { asked: false })).notes).toEqual([])
  })

  it('"next friday" on a Friday offers today\'s same time while it is ahead', () => {
    const week = addDaysKey(todayKey, 7)
    expect(span(statedTimeTurns(placed(week, 900), at(week, { aWeekOn: true })))).toEqual([
      todayKey,
      900,
      960,
    ])
    expect(statedTimeTurns(placed(week, 540), at(week, { aWeekOn: true })).alternative).toBeNull()
  })

  it('a bare "at 7" read as 19:00 says so, with the morning one tap away while it is ahead', () => {
    const t = statedTimeTurns(placed(TOMORROW, 1140), at(TOMORROW, { halfDay: true }))
    expect(t.notes.map((n) => n.text)).toEqual(['"at 7" reads as 19:00'])
    expect(span(t)).toEqual([TOMORROW, 420, 480])
    const half = statedTimeTurns(placed(todayKey, 1170), at(todayKey, { halfDay: true }))
    expect(half.notes.map((n) => n.text)).toEqual(['"at 7:30" reads as 19:30'])
    /* 7:30 today has gone by at 10:00: the note stays, the tap goes */
    expect(half.alternative).toBeNull()
  })
})
