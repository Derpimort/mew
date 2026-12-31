/* PLANNER (task 102, review m1 of the budgets tap): a budget's daily share
   keeps the owner's order ("partner time after dinner") when a stretch
   after dinner holds it. When none does, it takes the room nearest to that
   order, and the day plan says so, as the float's and the meals' bends say
   themselves. Pure: proposeDay on an empty Tuesday, meals off. */

import { describe, expect, it } from 'vitest'
import type { PrefPayload } from '../types'
import { proposeDay, type DayCtx } from '../dayProposal'
import { HOURS, TUE, at, rule } from './referenceDay'

const ctx: DayCtx = { todayKey: '2026-06-08', nowMin: 0, hours: HOURS, meals: null }
const dinner = rule('anchor', 'dinner', {
  t: 'anchor',
  atMin: at(18, 45),
  durationMin: 45,
  toleranceMin: 0,
})
const float = (startMin: number) =>
  rule('float', 'evening float', {
    t: 'float',
    startMin,
    endMin: startMin + 60,
    uses: ['personal time', 'partner time'],
  })
const partner = rule('budget', 'partner time', {
  t: 'budget',
  unit: 'min',
  floor: 7 * 60,
  dailyFloorMin: 60,
  days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
})
const afterDinner: PrefPayload = {
  kind: 'ordering',
  match: 'partner time',
  value: 'after dinner',
  stated: 'partner time comes after dinner',
  source: 'stated',
}
const shareOf = (rules: PrefPayload[]) => {
  const p = proposeDay([], TUE, rules, ctx)!.recommended
  const share = p.pieces.filter((x) => x.from === 'budget')
  return { span: share.map((x) => [x.title, x.startMin, x.endMin]), notes: p.preview.notes }
}

describe('task 102 — a daily share and the order it keeps', () => {
  it('GUARD: with an hour free after dinner, the share takes it and says nothing', () => {
    /* dinner 18:45–19:30, the float 20:30–21:30: 19:30–20:30 is free */
    const { span, notes } = shareOf([dinner, float(at(20, 30)), partner, afterDinner])
    expect(span).toEqual([['Partner time', at(19, 30), at(20, 30)]])
    expect(notes.filter((n) => /partner time/i.test(n.text))).toEqual([])
  })

  it('with the hour after dinner split by the float, the share takes the nearest room and says so', () => {
    /* dinner 18:45–19:30, the float 20:15–21:15: after dinner the stretches
       are 45 min each, so the nearest hour is the one before dinner */
    const { span, notes } = shareOf([dinner, float(at(20, 15)), partner, afterDinner])
    expect(span).toEqual([['Partner time', at(17, 45), at(18, 45)]])
    expect(notes).toContainEqual({
      kind: 'window',
      text: 'partner time holds 17:45–18:45, as near after dinner as the day allows; the longest stretch after dinner is 45 min',
    })
  })
})
