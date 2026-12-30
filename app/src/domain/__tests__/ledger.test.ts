/* PLANNER slice 3, the budget ledger: each stated weekly budget against the
   live week — done, planned, what reaches the floor and the target, what runs
   past a cap, what each day left is asked for. Real block lengths, through
   week.rollup. Fixtures use the neutral scenario. */

import { describe, expect, it } from 'vitest'
import { budgetFor, budgetLedger, ledgerLine, spanText, standingText } from '../ledger'
import { weekKeys } from '../time'
import type { Block, PrefPayload } from '../types'

const WEEK = weekKeys(new Date(2026, 5, 9)) // Mon 2026-06-08 … Sun 06-14
const [MON, TUE, WED, THU] = WEEK
const at = (h: number) => h * 60

let n = 0
function block(title: string, dayKey: string, h: number, len: number, over: Partial<Block> = {}) {
  return {
    id: `b${n++}`,
    title,
    tag: 'private',
    dayKey,
    startMin: at(h),
    endMin: at(h) + len,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
  } satisfies Block
}

describe('PLANNER slice 3 — the budget ledger', () => {
  it('a floor: done and planned from real block lengths, the rest spread over the days left', () => {
    const blocks = [
      block('Personal time', MON, 7, 120, { status: 'done' }),
      block('Personal time — reading', TUE, 7, 60, { status: 'done' }),
      block('Personal time', WED, 17, 180),
      block('Personal time', WED, 7, 60, { status: 'rolled' }), // its time moved with it
      block('Personal time', WED, 19, 60, { optional: true }), // holds no time
      block('Work', WED, 9, 240),
    ]
    const l = ledgerLine(
      blocks,
      'personal time',
      { t: 'budget', unit: 'min', floor: 21 * 60 },
      WEEK,
      WED
    )
    expect(l).toMatchObject({
      done: 180,
      planned: 360,
      toFloor: 900,
      daysLeft: 5,
      perDayNeededMin: 180,
    })
    expect(l.line).toBe(
      'personal time: 6h planned this week, 3h done — 15h more reaches your 21h floor, about 3h a day over the five days left'
    )
  })

  it('a target reads once the floor is covered', () => {
    const blocks = [block('Personal time', MON, 7, 22 * 60)]
    const spec = { t: 'budget', unit: 'min', floor: 21 * 60, target: 25 * 60 } as const
    expect(ledgerLine(blocks, 'personal time', spec, WEEK, TUE)).toMatchObject({
      toFloor: 0,
      toTarget: 180,
      perDayNeededMin: 0,
      line: 'personal time: 22h planned this week — your 21h floor is covered; 3h more reaches your 25h target',
    })
  })

  it('a cap: within it, and past it with the way back', () => {
    const spec = { t: 'budget', unit: 'count', floor: 3, cap: 4 } as const
    const three = [MON, TUE, WED].map((d) => block('Gaming', d, 17, 45))
    expect(ledgerLine(three, 'gaming', spec, WEEK, WED).line).toBe(
      'gaming: 3 sessions planned this week — your 3 sessions floor is covered; within your cap of 4 sessions'
    )
    const five = [...three, block('Gaming', THU, 17, 45), block('Gaming', THU, 20, 45)]
    const over = ledgerLine(five, 'gaming', spec, WEEK, WED)
    expect(over).toMatchObject({ planned: 5, overCap: 1 })
    expect(over.line).toMatch(
      /1 session past your cap of 4 sessions; moving one to next week brings it back within$/
    )
  })

  it('a daily floor names today and the days after it that still want theirs', () => {
    const spec = { t: 'budget', unit: 'min', dailyFloorMin: 60 } as const
    const blocks = [block('Personal time', WED, 7, 30), block('Personal time', THU, 7, 60)]
    const l = ledgerLine(blocks, 'personal time', spec, WEEK, WED)
    /* weekdays by default: Wed wants 30 more, Thu is covered, Fri wants 60 */
    expect(l.shortDays).toEqual([
      { dayKey: WED, needMin: 30 },
      { dayKey: WEEK[4], needMin: 60 },
    ])
    expect(l.line).toBe(
      'personal time: 1h 30m planned this week — today wants 30 min more for your daily 1h, and one day after it'
    )
    const weekends = ledgerLine([], 'partner time', { ...spec, days: ['sat', 'sun'] }, WEEK, WED)
    expect(weekends.shortDays.map((d) => d.dayKey)).toEqual([WEEK[5], WEEK[6]])
    expect(weekends.line).toBe(
      'partner time: ready to plan this week — two days ahead still want their daily 1h'
    )
  })

  it('count budgets count sessions, done and planned', () => {
    const blocks = [
      block('Paperwork', TUE, 20, 45, { status: 'done' }),
      block('Paperwork', THU, 20, 45),
    ]
    const l = ledgerLine(blocks, 'paperwork', { t: 'budget', unit: 'count', floor: 3 }, WEEK, WED)
    expect(l).toMatchObject({ done: 1, planned: 2, toFloor: 1, daysLeft: 5, perDayNeededMin: 0 })
    expect(l.line).toBe(
      'paperwork: 2 sessions planned this week, 1 session done — 1 session more reaches your 3 sessions floor across the five days left'
    )
  })

  it('a week with nothing planned reads plainly, and spreads the floor over the days its budget is on', () => {
    const l = ledgerLine(
      [],
      'partner time',
      {
        t: 'budget',
        unit: 'min',
        floor: 7 * 60,
        days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
      },
      WEEK,
      MON
    )
    expect(l).toMatchObject({ done: 0, planned: 0, toFloor: 420, daysLeft: 7, perDayNeededMin: 60 })
    expect(l.line).toBe(
      'partner time: ready to plan this week — 7h more reaches your 7h floor, about 1h a day over the seven days left'
    )
    /* the last day of the week: whatever is left lands on it */
    expect(
      ledgerLine([], 'partner time', { t: 'budget', unit: 'min', floor: 120 }, WEEK, WEEK[6])
    ).toMatchObject({ daysLeft: 1, perDayNeededMin: 120 })
  })

  it('budgetLedger reads each stated budget, in the rulebook order, and nothing else', () => {
    const prefs: PrefPayload[] = [
      {
        kind: 'priority',
        match: 'fitness',
        value: 'priority 1',
        stated: 's',
        spec: { t: 'priority', rank: 1 },
      },
      {
        kind: 'budget',
        match: 'gaming',
        value: 'v',
        stated: 's',
        spec: { t: 'budget', unit: 'count', cap: 4 },
      },
      {
        kind: 'budget',
        match: 'personal time',
        value: 'v',
        stated: 's',
        spec: { t: 'budget', unit: 'min', floor: 1260 },
      },
      { kind: 'budget', match: 'old', value: 'v', stated: 's' }, // no spec: nothing to measure
    ]
    expect(budgetLedger([], prefs, WEEK, MON).map((l) => l.match)).toEqual([
      'gaming',
      'personal time',
    ])
    expect(budgetFor(prefs, 'Personal Time')?.match).toBe('personal time')
    expect(budgetFor(prefs, 'personal')?.match).toBe('personal time')
    expect(budgetFor(prefs, 'fitness')).toBeNull()
  })

  it('a match with no budget reads its week and the words that make it one', () => {
    expect(standingText([block('Reading', MON, 20, 90, { status: 'done' })], 'reading', WEEK)).toBe(
      `reading: 1h 30m planned this week, 1h 30m done. Say "at least 5h of reading a week" and I'll keep the week to it.`
    )
    expect(spanText(45)).toBe('45 min')
    expect(spanText(120)).toBe('2h')
    expect(spanText(255)).toBe('4h 15m')
  })
})

describe('task 158 — a budget named for a tag counts the blocks that carry it', () => {
  const week = [
    block('Feature build', MON, 9, 240, { tag: 'work' }),
    block('Code review', TUE, 14, 120, { tag: 'work' }),
    block('Gaming after work', MON, 18, 120),
    block('Walk after work', TUE, 18, 60),
    block('Workout', WED, 7, 60, { tag: 'health' }),
    block('Nap', WED, 13, 30, { tag: 'rest' }),
    block('Work trip packing', THU, 19, 60, { tag: 'private', tagBy: 'owner' }),
  ]
  const cap = { t: 'budget', unit: 'min', cap: 20 * 60 } as const

  it.each([
    ['work', 360],
    ['Work', 360],
    ['health', 60],
    ['rest', 30],
    /* life is the private tag (#299) */
    ['life', 240],
    ['private', 240],
  ])('a %s budget counts %i minutes, by the tag', (match, planned) => {
    expect(ledgerLine(week, match, cap, WEEK, MON).planned).toBe(planned)
  })

  it('a budget named for a title still counts the titles it names', () => {
    expect(ledgerLine(week, 'gaming', cap, WEEK, MON).planned).toBe(120)
    expect(ledgerLine(week, 'feature build', cap, WEEK, MON).planned).toBe(240)
    /* a name that is no tag is a title, also one an object already carries */
    const names = [block('constructor', THU, 9, 60, { tag: 'work' })]
    expect(ledgerLine(names, 'constructor', cap, WEEK, MON).planned).toBe(60)
  })

  it('a daily floor for a tag reads the tag on each day', () => {
    const daily = { t: 'budget', unit: 'min', dailyFloorMin: 300 } as const
    const l = ledgerLine(week, 'work', daily, WEEK, MON)
    expect(l.shortDays.slice(0, 2)).toEqual([
      { dayKey: MON, needMin: 60 },
      { dayKey: TUE, needMin: 180 },
    ])
  })

  it('with no budget, the week for a tag reads the tag', () => {
    expect(standingText(week, 'work', WEEK)).toBe(
      'work: 6h planned this week. Say "at least 5h of work a week" and I\'ll keep the week to it.'
    )
  })
})
