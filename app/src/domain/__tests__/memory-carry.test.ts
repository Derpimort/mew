import { describe, expect, it } from 'vitest'
import { aggregates } from '../memory'
import type { MemoryEvent } from '../types'
import { addDaysKey, fromDayKey, isoWeek, weekKey } from '../time'

let n = 0
/** `rolled` and `completed` events spread over a Mon–Sun week (Mon, Wed, Sun). */
function week(monday: string, rolled: number, completed: number): MemoryEvent[] {
  const days = [0, 2, 6].map((offset) => addDaysKey(monday, offset))
  const kinds = [
    ...Array<'rolled'>(rolled).fill('rolled'),
    ...Array<'completed'>(completed).fill('completed'),
  ]
  return kinds.map((kind, index) => ({
    id: `e${n++}`,
    ts: 0,
    kind,
    dayKey: days[index % days.length],
  }))
}

/** The same history relative to any day: five weeks back to this week. */
function history(today: string): MemoryEvent[] {
  const monday = weekKey(fromDayKey(today))
  const back = (weeks: number) => addDaysKey(monday, -7 * weeks)
  return [
    ...week(back(5), 4, 0), // outside the window: never counted
    ...week(back(4), 1, 3), // 0.25
    ...week(back(3), 1, 1), // 0.5
    ...week(back(2), 0, 2), // 0
    ...week(back(1), 3, 1), // 0.75
    ...week(monday, 5, 0), // this week: not counted yet
  ]
}

const MID_YEAR = '2026-06-10' // a Wednesday, far from any year turn

describe('carry-over by week', () => {
  it('carry-over reads the four weeks before this one across a year turn', () => {
    const steady = aggregates(history(MID_YEAR), fromDayKey(MID_YEAR))
    expect(steady.carryRatioByWeek).toEqual([0.25, 0.5, 0, 0.75])
    expect(steady.carryRatio).toBe(0.75)

    // Mon 2027-01-04 opens ISO week 1; the four weeks before are 2026's weeks
    // 50–53 (2026 has 53 ISO weeks; week 53 runs Mon 12-28 to Sun 2027-01-03)
    const turn = '2027-01-04'
    expect(isoWeek(fromDayKey(addDaysKey(turn, -1)))).toBe(53)
    const atTurn = aggregates(history(turn), fromDayKey(turn))
    expect(atTurn.carryRatioByWeek).toEqual(steady.carryRatioByWeek)
    expect(atTurn.carryRatio).toBe(steady.carryRatio)

    // Wed 2027-01-20 (week 3): the window spans 2026 weeks 52–53 and 2027 weeks 1–2
    const after = '2027-01-20'
    const afterTurn = aggregates(history(after), fromDayKey(after))
    expect(afterTurn.carryRatioByWeek).toEqual(steady.carryRatioByWeek)
    expect(afterTurn.carryRatio).toBe(steady.carryRatio)
  })

  it('a week of last year and the same-numbered week of this year stay apart', () => {
    // 13 months of history: every week of 2026 carries heavily, every week of 2027 lightly
    const today = '2027-03-17' // Wednesday of ISO week 11
    const events: MemoryEvent[] = []
    for (let monday = '2026-02-09'; monday < weekKey(fromDayKey(today));) {
      events.push(...(monday < '2026-12-28' ? week(monday, 3, 1) : week(monday, 1, 3)))
      monday = addDaysKey(monday, 7)
    }
    const result = aggregates(events, fromDayKey(today))
    // weeks 7–10 of 2027 alone; 2026's weeks 7–10 (0.75 each) must not fold in
    expect(result.carryRatioByWeek).toEqual([0.25, 0.25, 0.25, 0.25])
    expect(result.carryRatio).toBe(0.25)
  })
})
