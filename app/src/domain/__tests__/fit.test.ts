/* PLANNER slice 3, the fit check: a day measured against what the owner asked
   of it, at every flexible piece's shortest and at its longest. The neutral
   reference fixture is a standard weekday from the reference scenario:
   anchors with tolerance, flexible pieces with ranges, a float and daily
   floors, against hours of 05:30–22:00. */

import { describe, expect, it } from 'vitest'
import { fitCheck, fitLine } from '../fit'
import type { Block, PlannableHours, PrefPayload, PrefSpec } from '../types'

const TUE = '2026-06-09'
const SAT = '2026-06-13'
const HOURS: PlannableHours = { startMin: 5 * 60 + 30, endMin: 22 * 60 }
const at = (h: number, m = 0) => h * 60 + m

let n = 0
function block(title: string, startMin: number, endMin: number, over: Partial<Block> = {}): Block {
  return {
    id: `b${n++}`,
    title,
    tag: 'work',
    dayKey: TUE,
    startMin,
    endMin,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
  }
}
const rule = (kind: PrefPayload['kind'], match: string, spec: PrefSpec): PrefPayload => ({
  kind,
  match,
  value: match,
  stated: match,
  spec,
  source: 'stated',
})

/* the day's blocks: work either side of lunch, and the afternoon's personal time */
const DAY: Block[] = [
  block('Work', at(8, 20), at(11)),
  block('Work', at(11, 45), at(16, 45)),
  block('Personal time', at(16, 45), at(18, 45), { tag: 'private' }),
]
/* the reference scenario's rules, neutral */
const RULES: PrefPayload[] = [
  rule('priority', 'fitness', { t: 'priority', rank: 1 }),
  rule('priority', 'paperwork', { t: 'priority', rank: 2 }),
  rule('anchor', 'wake', { t: 'anchor', atMin: at(5, 30), durationMin: 15, toleranceMin: 30 }),
  rule('anchor', 'workout', { t: 'anchor', atMin: at(5, 45), durationMin: 60, toleranceMin: 15 }),
  rule('anchor', 'work start', { t: 'anchor', atMin: at(8, 20), toleranceMin: 0 }),
  rule('anchor', 'dinner', { t: 'anchor', atMin: at(18, 45), durationMin: 45, toleranceMin: 15 }),
  rule('anchor', 'screens off', {
    t: 'anchor',
    atMin: at(21, 15),
    durationMin: 45,
    toleranceMin: 15,
  }),
  rule('anchor', 'bedtime', { t: 'anchor', atMin: at(22), toleranceMin: 30 }),
  rule('flex', 'morning personal time', {
    t: 'flex',
    minMin: 75,
    maxMin: 125,
    earliestStartMin: at(6, 45),
    latestStartMin: at(7),
  }),
  rule('flex', 'breakfast', {
    t: 'flex',
    minMin: 20,
    maxMin: 30,
    earliestStartMin: at(7),
    latestStartMin: at(8),
  }),
  rule('flex', 'lunch', {
    t: 'flex',
    minMin: 45,
    maxMin: 60,
    earliestStartMin: at(11),
    latestStartMin: at(13, 30),
  }),
  rule('flex', 'gaming', {
    t: 'flex',
    minMin: 45,
    maxMin: 45,
    earliestStartMin: at(16, 45),
    latestStartMin: at(18),
    skippable: true,
  }),
  rule('float', 'evening float', {
    t: 'float',
    startMin: at(20, 30),
    endMin: at(21, 15),
    uses: ['paperwork', 'light personal tasks', 'gaming', 'partner time'],
  }),
  rule('budget', 'personal time', {
    t: 'budget',
    unit: 'min',
    floor: 21 * 60,
    target: 25 * 60,
    dailyFloorMin: 60,
  }),
  rule('budget', 'partner time', { t: 'budget', unit: 'min', floor: 7 * 60, dailyFloorMin: 60 }),
  rule('budget', 'gaming', { t: 'budget', unit: 'count', floor: 3, cap: 4 }),
  rule('if-then', 'open midday', {
    t: 'if-then',
    when: 'a full 12:00–13:30',
    then: 'lunch at 11:00',
  }),
]

describe('PLANNER slice 3 — does the day fit?', () => {
  it('the neutral reference fixture fits at its minimums with zero slack and runs 2h over at its maximums', () => {
    const r = fitCheck(DAY, TUE, RULES, HOURS)
    expect(r.line).toBe('fits at your minimums with zero slack; at your maximums it runs 2h over')
    expect(r).toMatchObject({
      availableMin: 990,
      heldMin: 580,
      minDemandMin: 990,
      maxDemandMin: 1110,
      slackAtMinMin: 0,
      overAtMaxMin: 120,
    })
    /* what adds to the day beyond its blocks: anchors with a length, flex
       pieces, the float, and partner time's daily floor; personal time's floor
       is already held by the afternoon block, and wake-up words without a
       length add nothing */
    expect(r.parts.map((p) => [p.match, p.minMin, p.maxMin])).toEqual([
      ['wake', 15, 15],
      ['workout', 60, 60],
      ['dinner', 45, 45],
      ['screens off', 45, 45],
      ['morning personal time', 75, 125],
      ['breakfast', 20, 30],
      ['lunch', 45, 60],
      ['gaming', 0, 45],
      ['evening float', 45, 45],
      ['partner time', 60, 60],
    ])
  })

  it('a rule already on the day counts once, as the block', () => {
    const withLunch = [...DAY, block('Lunch', at(11), at(11, 45), { tag: 'health' })]
    const r = fitCheck(withLunch, TUE, RULES, HOURS)
    expect(r.parts.some((p) => p.match === 'lunch')).toBe(false)
    expect(r.heldMin).toBe(580 + 45)
    expect(r.minDemandMin).toBe(990) // the 45-min lunch block stands in for lunch's minimum
    expect(r.maxDemandMin).toBe(1110 - 15)
  })

  it('held time is a union inside the hours; optional, background, all-day and rolled blocks hold none', () => {
    const blocks = [
      block('Call', at(9), at(10)),
      block('Review', at(9, 30), at(10, 30)), // overlaps the call: 30 min more, not 60
      block('Early', at(5), at(6)), // half before the hours
      block('Maybe', at(12), at(13), { optional: true }),
      block('Restore', at(13), at(15), { attention: 'background' }),
      block('Holiday', 0, 0, { allDay: true }),
      block('Moved', at(15), at(16), { status: 'rolled' }),
    ]
    expect(fitCheck(blocks, TUE, [], HOURS).heldMin).toBe(90 + 30)
  })

  it('a daily floor counts on its days, less what its own flex pieces cover', () => {
    const floor = rule('budget', 'personal time', {
      t: 'budget',
      unit: 'min',
      dailyFloorMin: 60,
    })
    const morning = rule('flex', 'morning personal time', {
      t: 'flex',
      minMin: 30,
      maxMin: 60,
      earliestStartMin: at(6, 45),
      latestStartMin: at(7, 30),
    })
    const r = fitCheck([], TUE, [floor, morning], HOURS)
    expect(r.parts.map((p) => [p.match, p.minMin, p.maxMin])).toEqual([
      ['morning personal time', 30, 60],
      ['personal time', 30, 0],
    ])
    /* weekdays by default: Saturday asks nothing of the floor */
    expect(fitCheck([], SAT, [floor], HOURS).parts).toEqual([])
    const weekends = rule('budget', 'partner time', {
      t: 'budget',
      unit: 'min',
      dailyFloorMin: 120,
      days: ['sat', 'sun'],
    })
    expect(fitCheck([], SAT, [weekends], HOURS).parts).toEqual([
      { kind: 'budget', match: 'partner time', minMin: 120, maxMin: 120 },
    ])
  })

  it('reads every case in the positive voice, each starting with its verb', () => {
    expect(fitLine(990, 600, 800, true)).toBe('fits at your maximums with 3h 10m to spare')
    expect(fitLine(990, 600, 990, true)).toBe('fits at your maximums with zero slack')
    expect(fitLine(990, 960, 1035, true)).toBe(
      'fits at your minimums with 30 min of slack; at your maximums it runs 45 min over'
    )
    expect(fitLine(990, 1020, 1110, true)).toBe(
      'runs 30 min over at your minimums and 2h over at your maximums; trimming the lowest priority first makes room'
    )
    expect(fitLine(600, 420, 420, false)).toBe('fits with 3h to spare')
    expect(fitLine(600, 660, 660, false)).toBe('runs 1h past your hours')
  })
})
