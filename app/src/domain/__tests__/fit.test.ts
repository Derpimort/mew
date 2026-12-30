/* PLANNER slice 3, the fit check: a day measured against what the owner asked
   of it, at every flexible piece's shortest and at its longest. The neutral
   reference fixture (./referenceDay.ts) is a standard weekday from the
   reference scenario: anchors with tolerance, flexible pieces with ranges, a
   float and daily floors, against hours of 05:30–22:00. */

import { describe, expect, it } from 'vitest'
import { fitCheck, fitLine } from '../fit'
import { parseCommand } from '../parse'
import { DAY, HOURS, RULES, SAT, TUE, at, block, rule } from './referenceDay'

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

  it('today at 14:00 measures the rest of the day: closed windows are past, open ones still ask', () => {
    const r = fitCheck(DAY, TUE, RULES, HOURS, at(14))
    /* wake and workout are past their tolerance, morning personal time,
       breakfast and lunch past their latest start */
    expect(r.passed).toEqual(['wake', 'workout', 'morning personal time', 'breakfast', 'lunch'])
    expect(r.parts.map((p) => [p.match, p.minMin, p.maxMin])).toEqual([
      ['dinner', 45, 45],
      ['screens off', 45, 45],
      ['gaming', 0, 45],
      ['evening float', 45, 45],
      ['partner time', 60, 60],
    ])
    /* 14:00–22:00 is 8h; the work and personal-time blocks hold 4h 45m of it */
    expect(r).toMatchObject({
      fromMin: at(14),
      availableMin: 480,
      heldMin: 285,
      minDemandMin: 480,
      maxDemandMin: 525,
    })
    expect(r.line).toBe(
      'fits at your minimums with zero slack; at your maximums it runs 45 min over'
    )
  })

  it('after the hours end, every rule has passed, daily floors too, and the line says the hours ended (#257 review)', () => {
    const r = fitCheck(DAY, TUE, RULES, HOURS, at(23))
    expect(r.ended).toBe(true)
    expect(r.parts).toEqual([])
    expect(r.passed).toEqual([
      'wake',
      'workout',
      'morning personal time',
      'breakfast',
      'lunch',
      'gaming',
      'dinner',
      'evening float',
      'screens off',
      'partner time',
    ])
    expect(r).toMatchObject({ fromMin: HOURS.endMin, availableMin: 0, heldMin: 0 })
    expect(r.line).toBe('ended at 22:00, the end of your hours')
    /* at 21:59 the day is still open: partner time's floor still asks */
    const late = fitCheck(DAY, TUE, RULES, HOURS, at(21, 59))
    expect(late.ended).toBe(false)
    expect(late.parts.map((p) => p.match)).toContain('partner time')
  })

  it('without the clock, and before the hours start, the whole day is measured', () => {
    const whole = fitCheck(DAY, TUE, RULES, HOURS)
    expect(whole.fromMin).toBe(HOURS.startMin)
    expect(whole.passed).toEqual([])
    expect(fitCheck(DAY, TUE, RULES, HOURS, at(5))).toEqual(whole)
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

describe('PLANNER slice 3 — the keyless grammar', () => {
  const NOW = new Date(2026, 5, 9, 9, 0) // Tuesday
  it('"does today fit?" and its kin read as a fit check of that day', () => {
    for (const [ask, dayOffset] of [
      ['does today fit?', 0],
      ['will tomorrow fit', 1],
      ['does thursday fit it all?', 2],
      ['can my day hold everything?', 0],
      ['is tomorrow too full?', 1],
      ['fit check', 0],
      ['fit check for friday', 3],
    ] as const)
      expect(parseCommand(ask, NOW), ask).toEqual({ kind: 'fit', fit: { dayOffset } })
  })

  it('"how is X this week?" reads that budget; "how are my budgets?" reads each', () => {
    expect(parseCommand('how is personal time this week?', NOW)).toEqual({
      kind: 'budgets',
      budgets: { about: 'personal time' },
    })
    expect(parseCommand("how's my paperwork going this week", NOW).budgets).toEqual({
      about: 'paperwork',
    })
    expect(parseCommand('how am I doing on partner time?', NOW).budgets).toEqual({
      about: 'partner time',
    })
    expect(parseCommand('how are my budgets?', NOW)).toEqual({ kind: 'budgets', budgets: {} })
  })

  it('what already meant something keeps its meaning', () => {
    for (const ask of [
      "how's my week looking?",
      'how is it going this week',
      'how is my week this week',
      'does the call fit at 3pm?',
      'block lunch today',
    ])
      expect(['fit', 'budgets'], ask).not.toContain(parseCommand(ask, NOW).kind)
  })
})
