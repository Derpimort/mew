/* Task 101: the order of choices for an over-full day's ask, pure (askOrder):
   an offered slot is real — still ahead, clear of the owner's anchors, and
   clear of what the same reply placed or offered. */

import { describe, expect, it } from 'vitest'
import { bendNotes, isReal, orderAsk } from '../askOrder'
import type { PlanCtx } from '../placement'
import type { PrefPayload } from '../types'
import { at, block, HOURS, rule } from './referenceDay'

const TUE = '2026-06-09'
const WED = '2026-06-10'
const THU = '2026-06-11'
const said = (kind: PrefPayload['kind'], match: string, value: string): PrefPayload => ({
  kind,
  match,
  value,
  stated: `${match} ${value}`,
})
/* fitness at 5:45 for an hour, taught the keyless way: an anchor to the planner */
const PREFS: PrefPayload[] = [
  rule('priority', 'fitness', { t: 'priority', rank: 1 }),
  said('time-default', 'fitness', 'starts 05:45'),
  said('duration-default', 'fitness', '60m'),
]
const ctx = (nowMin = at(9)): PlanCtx => ({ todayKey: TUE, nowMin, hours: HOURS, prefs: PREFS })
/* today held to the end of the hours; tomorrow free only before 8:30 */
const WEEK = [
  block('Workshop', at(9), at(22), { dayKey: TUE }),
  block('Workshop', at(8, 30), at(22), { dayKey: WED }),
]
const ask = { title: 'partner time', tag: 'private' as const, durationMin: 180 }
const overFitness = (p: { dayKey: string; startMin: number; endMin: number } | null) =>
  !!p && p.startMin < at(6, 45) && p.endMin > at(5, 45)

describe('task 101 — an offered slot is real', () => {
  it("tomorrow's only free 3 h sits on fitness's anchor: neither the act nor the offer takes it", () => {
    const o = orderAsk(WEEK, ask, { dayKey: TUE }, ctx())
    expect(o.best).toMatchObject({ dayKey: THU, tier: 'other-day' })
    expect(overFitness(o.best)).toBe(false)
    expect(o.alternative).not.toBeNull()
    expect(o.alternative!.dayKey === WED && overFitness(o.alternative)).toBe(false)
  })

  it('an offer the same reply already made is never offered twice', () => {
    const first = orderAsk(WEEK, ask, { dayKey: TUE }, ctx())
    const next = orderAsk(WEEK, ask, { dayKey: TUE }, ctx(), [first.alternative!])
    expect(next.alternative).not.toMatchObject({
      dayKey: first.alternative!.dayKey,
      startMin: first.alternative!.startMin,
    })
  })

  it('a slot already gone, over an anchor, or over what the reply took is not real', () => {
    /* today before the clock (9:00) has gone by */
    expect(isReal({ dayKey: TUE, startMin: at(7), endMin: at(8, 30) }, ask, ctx())).toBe(false)
    expect(isReal({ dayKey: TUE, startMin: at(7), endMin: at(8, 30) }, ask, ctx(at(6)))).toBe(true)
    expect(isReal({ dayKey: WED, startMin: at(5, 30), endMin: at(8, 30) }, ask, ctx())).toBe(false)
    expect(isReal({ dayKey: WED, startMin: at(6, 45), endMin: at(8, 30) }, ask, ctx())).toBe(true)
    expect(
      isReal({ dayKey: WED, startMin: at(6, 45), endMin: at(8, 30) }, ask, ctx(), [
        { dayKey: WED, startMin: at(8), endMin: at(9) },
      ])
    ).toBe(false)
    /* fitness itself may sit on its own anchor */
    expect(
      isReal({ dayKey: WED, startMin: at(5, 45), endMin: at(6, 45) }, { title: 'fitness' }, ctx())
    ).toBe(true)
  })
})

describe('task 101 — work keeps to the stop at each step', () => {
  /* the owner's hours run to 22:00 and work stops at 16:45 */
  const STOP = [rule('anchor', 'work stop', { t: 'anchor', atMin: at(16, 45), toleranceMin: 0 })]
  const workCtx = (): PlanCtx => ({ todayKey: TUE, nowMin: at(9), hours: HOURS, prefs: STOP })
  const report = { title: 'Report draft', tag: 'work' as const, durationMin: 60 }
  const today = block('Workshop', at(9), at(16, 45), { dayKey: TUE })

  it('today free only past the stop: the act is the nearest day, before its stop', () => {
    const o = orderAsk([today], report, { dayKey: TUE }, workCtx())
    expect(o.best).toMatchObject({ dayKey: WED, tier: 'other-day' })
    expect(o.best!.endMin).toBeLessThanOrEqual(at(16, 45))
  })

  it('the nearest other day free only past the stop is passed over for one with room before it', () => {
    const wed = block('Workshop', at(5, 30), at(16, 45), { dayKey: WED })
    const o = orderAsk([today, wed], report, { dayKey: TUE }, workCtx())
    expect(o.best).toMatchObject({ dayKey: THU, tier: 'other-day' })
    expect(o.best!.endMin).toBeLessThanOrEqual(at(16, 45))
  })
})

describe('task 101 — each bend is said once', () => {
  it('a landing before the day starts says so, and a landing that says it already is not told again', () => {
    const early = { startMin: at(5), endMin: at(6) }
    const notes = bendNotes(early, HOURS, null, [])
    expect(notes).toEqual([
      { kind: 'past-hours', text: 'starts 30 min before your usual 5:30', minutes: 30 },
    ])
    expect(bendNotes(early, HOURS, null, notes)).toEqual([])
  })
})

/* round 2, B1: the store deletes a rested piece, so a piece already under way
   never rests whole; its lived part stays the owner's */
describe('task 101 — a piece already under way keeps what was lived', () => {
  const gaming = rule('flex', 'gaming', {
    t: 'flex',
    minMin: 60,
    maxMin: 120,
    earliestStartMin: at(19),
    latestStartMin: at(21),
    skippable: true,
  })
  /* today at 20:30: the day full to 20:00, then Gaming 20:00–22:00 */
  const day = [
    block('Workshop', at(5, 30), at(20), { dayKey: TUE }),
    block('Gaming', at(20), at(22), { dayKey: TUE, tag: 'private' }),
  ]
  const reading = { title: 'reading', tag: 'private' as const, durationMin: 60 }

  it('"reading 1h today" at 20:30 rests no started piece, and lands clear of it', () => {
    const o = orderAsk(
      day,
      reading,
      { dayKey: TUE },
      { ...ctx(at(20, 30)), prefs: [...PREFS, gaming] }
    )
    expect(o.yields.map((b) => b.title)).toEqual([])
    for (const p of [o.best, o.alternative])
      expect(!!p && p.dayKey === TUE && p.startMin < at(22) && p.endMin > at(20)).toBe(false)
  })

  it('the same piece not yet started still yields', () => {
    const o = orderAsk(
      day,
      reading,
      { dayKey: TUE },
      { ...ctx(at(19, 30)), prefs: [...PREFS, gaming] }
    )
    expect(o.yields.map((b) => b.title)).toEqual(['Gaming'])
  })
})

/* round 2, yellow: an offer reads the standing times that stand on its day */
describe('task 101 — an offer reads the standing times of its own day', () => {
  const STANDUP: PrefPayload[] = [
    rule('priority', 'standup', { t: 'priority', rank: 2, tag: 'work' }),
    said('time-default', 'standup', 'starts 09:30'),
    said('duration-default', 'standup', '30m'),
  ]
  const sat = { dayKey: '2026-06-13', startMin: at(9), endMin: at(10) }

  it('a work standing time holds its slot on a weekday, and leaves Saturday free', () => {
    const c = { ...ctx(), prefs: STANDUP }
    expect(isReal({ ...sat, dayKey: THU }, { title: 'reading' }, c)).toBe(false)
    expect(isReal(sat, { title: 'reading' }, c)).toBe(true)
  })
})
