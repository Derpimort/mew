/* PLANNER (task 102, review m3): each piece of a weekly amount is 30 min to
   2 h. The engine cuts an amount so no piece is left under 30 min; a
   remainder under 30 min that the week leaves anyway grows a piece the ask
   already placed, and with none to grow, the short line names it. Pure:
   weekPlan from Saturday morning to Sunday, with no day rules (the day
   planner answers null), so every piece is the ask's own. */

import { describe, expect, it } from 'vitest'
import type { DayCtx } from '../dayProposal'
import { weekPlan, type WeekPiece } from '../weekProposal'
import { HOURS, SAT, at, block, rule } from './referenceDay'

const ctx: DayCtx = { todayKey: SAT, nowMin: 0, hours: HOURS, meals: null }
const tools = { proposeDay: () => null, tagOf: () => 'private' as const }
/** the reading pieces' lengths, by day and start */
const lens = (ps: WeekPiece[]) =>
  ps.filter((p) => /^reading$/i.test(p.title)).map((p) => p.endMin - p.startMin)
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0)

describe('task 102 (m3) — a weekly amount in pieces of 30 min to 2 h', () => {
  it('an amount is cut so no piece is under 30 min', () => {
    const plan = weekPlan([], [], ctx, { items: [{ title: 'reading', minutes: 130 }] }, tools)
    expect(sum(lens(plan.all))).toBe(130)
    expect(lens(plan.all).filter((m) => m < 30 || m > 120)).toEqual([])
  })

  it('a remainder under 30 min grows a piece already placed', () => {
    /* the daily floor places 30 min on each day, and the week asks 70 */
    const reading = rule('budget', 'reading', {
      t: 'budget',
      unit: 'min',
      floor: 70,
      dailyFloorMin: 30,
      days: ['sat', 'sun'],
    })
    const plan = weekPlan([], [reading], ctx, { items: [] }, tools)
    expect(sum(lens(plan.all))).toBe(70)
    expect(lens(plan.all).filter((m) => m < 30)).toEqual([])
    expect(plan.short).toEqual([])
  })

  it('a remainder under 30 min with no piece to grow is named, and left unplaced', () => {
    const held = block('Reading', at(9), at(9, 50), { dayKey: SAT, tag: 'private' })
    const plan = weekPlan([held], [], ctx, { items: [{ title: 'reading', minutes: 60 }] }, tools)
    expect(lens(plan.all)).toEqual([])
    expect(plan.short).toEqual([
      'Reading comes to 50 min of the 1h you asked: the 10 min left is shorter than a block worth placing.',
    ])
  })
})
