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
    expect(r.line).toBe(
      'has room at your minimums, filling your hours exactly; at your maximums it runs 2 hours over'
    )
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
      'has room at your minimums, filling your hours exactly; at your maximums it runs 45 min over'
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

  /* task 101 item 6 (task 90 item 6): a plan, not a computation: the time
     is said to the quarter hour, "about" when it was rounded */
  it('reads every case as a plan in the positive voice, each starting with its verb', () => {
    expect(fitLine(990, 600, 800, true)).toBe(
      'has room for your maximums: about 3h 15m free around your blocks'
    )
    expect(fitLine(990, 600, 990, true)).toBe(
      'has room for your maximums, filling your hours exactly'
    )
    expect(fitLine(990, 960, 1035, true)).toBe(
      'has room at your minimums, with 30 min free; at your maximums it runs 45 min over'
    )
    expect(fitLine(990, 1020, 1110, true)).toBe(
      'runs 30 min over at your minimums and 2 hours over at your maximums; trimming the lowest priority first makes room'
    )
    expect(fitLine(600, 420, 420, false)).toBe('has room: 3 hours free around your blocks')
    expect(fitLine(600, 660, 660, false)).toBe('runs 1 hour past your hours')
    /* the walk's "7h 59m to spare" */
    expect(fitLine(990, 511, 511, false)).toBe('has room: about 8 hours free around your blocks')
    expect(fitLine(990, 984, 984, false)).toBe('has room: a few minutes free around your blocks')
  })
})

/* task 101 item 4: the walk's Friday read "fits at your maximums with 2h 45m
   to spare" with 165 min past 22:00 and 2 h two blocks shared. The check
   counts the time outside the owner's hours and the time two blocks share,
   and says them first. */
describe('task 101 — the fit check tells the truth about a bent day', () => {
  const FRI = '2026-06-12'
  const on = (title: string, s: number, e: number) => block(title, s, e, { dayKey: FRI })

  it("time past the hours' end and time two blocks share are counted and said", () => {
    const day = [
      on('report', at(13, 30), at(15, 30)),
      on('paperwork', at(20, 30), at(23, 30)),
      on('budget review', at(21, 15), at(23, 15)),
    ]
    const r = fitCheck(day, FRI, [], HOURS)
    expect(r).toMatchObject({ pastEndMin: 90, beforeStartMin: 0, sharedMin: 120 })
    expect(r.shares).toEqual([{ a: 'paperwork', b: 'budget review', min: 120 }])
    /* inside the hours the blocks hold 3h 30m; counted in too, the 1h 30m
       past 22:00 and the 2 hours shared leave 9h 30m of 16h 30m free */
    expect(r.minDemandMin).toBe(210 + 90 + 120)
    expect(r.line).toBe(
      'runs 1h 30m past 22:00, and paperwork and budget review share 2 hours; counting those inside your hours, it has room: 9h 30m free around your blocks'
    )
  })

  it("the walk's Friday: a bent day with rules is never read as fitting", () => {
    const day = [
      on('meetings', at(9), at(12)),
      on('report', at(13, 30), at(15, 30)),
      on('client follow-ups', at(17, 30), at(19, 30)),
      on('paperwork', at(20, 30), at(23, 30)),
      on('budget review', at(21, 15), at(23, 15)),
    ]
    const r = fitCheck(day, FRI, RULES, HOURS)
    expect(r.sharedMin).toBe(120)
    expect(r.line).toMatch(
      /^runs 1h 30m past 22:00, and paperwork and budget review share 2 hours; counting those inside your hours, it /
    )
    expect(r.line).not.toMatch(/^fits|^has room/)
  })

  it("the walk's Friday after the drag, block for block: 165 block-minutes past 22:00 and 120 shared, counted and said", () => {
    const day = [
      on('Personal time', at(6, 45), at(8, 15)),
      on('team sync', at(9), at(12)),
      on('fitness', at(12, 5), at(13, 5)),
      on('Breather', at(13, 15), at(13, 30)),
      on('report', at(13, 30), at(15, 30)),
      on('Lunch', at(15, 30), at(16, 30)),
      on('Gaming', at(16, 45), at(17, 30)),
      on('Dinner', at(18, 30), at(19, 30)),
      on('partner time', at(19, 30), at(20, 30)),
      on('paperwork', at(20, 30), at(23, 30)),
      on('budget review', at(21, 15), at(23, 15)),
    ]
    const r = fitCheck(day, FRI, [], HOURS)
    /* paperwork's 90 and budget review's 75 past 22:00 are 165 block-minutes:
       on the clock the day runs to 23:30, 90 past, and the other 75 are inside
       the 120 the two share. Both are counted in what the day is asked to hold */
    expect(r).toMatchObject({ pastEndMin: 90, sharedMin: 120 })
    expect(r.minDemandMin - r.heldMin).toBe(165 + 45)
    expect(r.line).toMatch(
      /^runs 1h 30m past 22:00, and paperwork and budget review share 2 hours; counting those inside your hours, it /
    )
  })

  it('time before the hours start is said too, and a day with no bend reads as before', () => {
    const r = fitCheck([on('early call', at(5), at(6))], FRI, [], HOURS)
    expect(r.beforeStartMin).toBe(30)
    expect(r.line).toBe(
      'starts 30 min before 5:30; counting that inside your hours, it has room: 15h 30m free around your blocks'
    )
    const plain = fitCheck([on('report', at(13), at(15))], FRI, [], HOURS)
    expect(plain).toMatchObject({ pastEndMin: 0, beforeStartMin: 0, sharedMin: 0, shares: [] })
    expect(plain.line).toBe('has room: 14h 30m free around your blocks')
  })

  it('today read with the clock counts what is still ahead: a past overlap is not said', () => {
    const today = [
      block('standup', at(9), at(10)),
      block('review', at(9, 30), at(10, 30)),
      block('late call', at(21, 30), at(22, 30)),
    ]
    const r = fitCheck(today, TUE, [], HOURS, at(14))
    expect(r).toMatchObject({ sharedMin: 0, pastEndMin: 30, beforeStartMin: 0 })
    expect(r.line).toMatch(/^runs 30 min past 22:00; counting that inside your hours, it has room/)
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

  /* task 101 item 5: the week is asked about as a week */
  it('"does my week fit?" and its kin read as a fit check of the week', () => {
    for (const ask of [
      'does my week fit?',
      'will this week fit',
      'does the week hold it all?',
      'is my week too full?',
      'fit check for the week',
      'fit check this week',
    ])
      expect(parseCommand(ask, NOW), ask).toEqual({
        kind: 'fit',
        fit: { dayOffset: 0, week: true },
      })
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
