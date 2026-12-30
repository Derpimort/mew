/* Task 106 (PLANNER), the pure side: which placed blocks a rule leaves
   outside it, and where the one tap puts each (domain/ruleFit.ts); and the
   Settings meal row's reading of a taught meal rule (domain/mealRule.ts).
   The store's side (the receipt's offer, the tap, one undo, "plan thursday",
   the edit read back in chat) is in state/__tests__/rule-fit-106.test.ts.
   Neutral fixtures, on Wednesday 2026-12-30 at 09:40. */

import { describe, expect, it } from 'vitest'
import { taughtMeal, taughtMealNext, taughtMealText } from '../mealRule'
import { ruleFitMove, ruleFitOffer, ruleMisfits } from '../ruleFit'
import type { Block, PrefPayload, PrefSpec } from '../types'

const TODAY = '2026-12-30' // Wednesday
const THU = '2026-12-31'
const FRI = '2027-01-01'
const SAT = '2027-01-02'
const AT = { todayKey: TODAY, nowMin: 9 * 60 + 40 }
const h = (n: number) => n * 60

const block = (
  id: string,
  title: string,
  dayKey: string,
  startMin: number,
  endMin: number,
  extra: Partial<Block> = {}
): Block => ({
  id,
  title,
  tag: 'private',
  dayKey,
  startMin,
  endMin,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
  ...extra,
})
const pref = (kind: PrefPayload['kind'], match: string, spec: PrefSpec): PrefPayload => ({
  kind,
  match,
  value: match,
  stated: match,
  spec,
  source: 'stated',
})
/** a walk at 7:30, give or take 10 minutes (an hour at the weekend) */
const WALK = pref('anchor', 'walk', {
  t: 'anchor',
  atMin: h(7.5),
  toleranceMin: 10,
  weekendToleranceMin: 60,
  durationMin: 30,
})
/** lunch for 30 minutes, starting between 12:00 and 13:00 */
const LUNCH = pref('flex', 'lunch', {
  t: 'flex',
  minMin: 30,
  maxMin: 30,
  earliestStartMin: h(12),
  latestStartMin: h(13),
})
const spans = (bs: Block[] | null) =>
  (bs ?? []).map((b) => `${b.id} ${b.dayKey} ${b.startMin}-${b.endMin}`).sort()

describe('task 106: the blocks a rule leaves outside it', () => {
  it('an anchor: a walk off its time moves to it, its length kept; one inside its tolerance stays', () => {
    const blocks = [
      block('thu', 'Walk', THU, h(7.5) + 5, h(8) + 5), // inside 7:30 ± 10
      block('fri', 'Walk', FRI, h(8.25), h(8.75)), // 8:15, outside
    ]
    const out = ruleMisfits(blocks, [WALK], AT)
    expect(out.map((m) => [m.block.id, m.to])).toEqual([
      ['fri', { startMin: h(7.5), endMin: h(8) }],
    ])
    const offer = ruleFitOffer(blocks, [WALK], AT, 'rule-fit-|')
    expect(offer?.body).toBe('1 walk this week sits outside that.')
    expect(offer?.choices.map((c) => c.label)).toEqual(['fit it to the rule', 'leave it'])
    expect(offer?.choices[0].preview?.ghosts).toEqual([
      expect.objectContaining({ kind: 'move', dayKey: FRI, startMin: h(7.5), endMin: h(8) }),
    ])
  })

  it("an anchor's weekend tolerance holds on the weekend", () => {
    const blocks = [block('sat', 'Walk', SAT, h(8.25), h(8.75))] // 8:15, inside 7:30 ± 60
    expect(ruleMisfits(blocks, [WALK], AT)).toEqual([])
    expect(ruleFitOffer(blocks, [WALK], AT, 'rule-fit-|')).toBeNull()
  })

  it('the work stop names no block, and stays out of the count', () => {
    const stop = pref('anchor', 'work stop', { t: 'anchor', atMin: h(17), toleranceMin: 0 })
    const blocks = [block('late', 'Work stop', THU, h(18), h(18.5))]
    expect(ruleMisfits(blocks, [stop], AT)).toEqual([])
    expect(ruleFitOffer(blocks, [stop], AT, 'rule-fit-|')).toBeNull()
  })

  it("the owner's meetings and calendar events, background holds, all-day labels, finished blocks and today's past stay out", () => {
    const blocks = [
      block('cal', 'Lunch', THU, h(14), h(15), { external: { calId: 'c', eventId: 'e' } }),
      block('bg', 'Lunch', FRI, h(14), h(15), { attention: 'background' }),
      block('allday', 'Lunch', SAT, 0, h(24), { allDay: true }),
      block('done', 'Lunch', TODAY, h(14), h(15), { status: 'done' }),
      block('past', 'Lunch', '2026-12-29', h(14), h(15)),
      block('early', 'Lunch', TODAY, h(9), h(9.5)), // started before 09:40
    ]
    expect(ruleMisfits(blocks, [LUNCH], AT)).toEqual([])
  })

  it('a day with no room inside the rule: the block stays, and the line names it', () => {
    const blocks = [
      block('meet', 'Design review', THU, h(11.5), h(14), {
        external: { calId: 'c', eventId: 'm' },
      }),
      block('lunch-thu', 'Lunch', THU, h(15), h(16)),
      block('lunch-fri', 'Lunch', FRI, h(15), h(16)),
    ]
    const out = ruleMisfits(blocks, [LUNCH], AT)
    expect(out.map((m) => [m.block.id, m.to])).toEqual([
      ['lunch-thu', null],
      ['lunch-fri', { startMin: h(13), endMin: h(13.5) }],
    ])
    const offer = ruleFitOffer(blocks, [LUNCH], AT, 'rule-fit-|')
    expect(offer?.body).toBe('2 lunches this week sit outside that.')
    expect(offer?.choices[0].preview?.ghosts).toHaveLength(1)
    const m = ruleFitMove(blocks, [LUNCH], AT)
    expect(spans(m.blocks)).toEqual(
      spans([...blocks.slice(0, 2), { ...blocks[2], startMin: h(13), endMin: h(13.5) }])
    )
    expect(m.line).toBe(
      "Moved — lunch inside your rule: Friday 13:00–13:30. Tomorrow's lunch stays at 15:00–16:00, since its day is full inside the rule."
    )
  })
})

describe("task 106: Settings' meal row reads what was taught", () => {
  const DINNER = pref('anchor', 'dinner', {
    t: 'anchor',
    atMin: h(19),
    toleranceMin: 15,
    durationMin: 60,
  })

  it('the newest flex rule, or an anchor with a length, whose name is the meal', () => {
    expect(taughtMeal([LUNCH, DINNER], 'lunch')).toEqual(LUNCH)
    expect(taughtMeal([LUNCH, DINNER], 'dinner')).toEqual(DINNER)
    const noLength = pref('anchor', 'dinner', { t: 'anchor', atMin: h(19), toleranceMin: 15 })
    expect(taughtMeal([noLength], 'dinner')).toBeNull()
    expect(taughtMeal([WALK], 'lunch')).toBeNull()
    expect(taughtMealText(taughtMeal([LUNCH], 'lunch')!)).toEqual({
      starts: 'starts 12:00 – 13:00',
      length: '30 min',
    })
    expect(taughtMealText(taughtMeal([DINNER], 'dinner')!)).toEqual({
      starts: 'at 19:00',
      length: '60 min',
    })
  })

  it("a tap on the row writes the same rule again: its kind and name, the window's width kept, the rule's own words", () => {
    const t = taughtMeal([LUNCH], 'lunch')!
    const later = taughtMealNext(t, 'lunch', 'starts')
    expect(later).toEqual({
      kind: 'flex',
      match: 'lunch',
      value: '30 min, starting between 12:30 and 13:30',
      stated: 'lunch 30 min, starting between 12:30 and 13:30',
      spec: { ...LUNCH.spec, earliestStartMin: h(12.5), latestStartMin: h(13.5) },
      source: 'stated',
    })
    const longer = taughtMealNext(t, 'lunch', 'length')
    expect(longer.spec).toEqual({ ...LUNCH.spec, minMin: 45, maxMin: 45 })
    expect(longer.value).toBe('45 min, starting between 12:00 and 13:00')
    const d = taughtMealNext(taughtMeal([DINNER], 'dinner')!, 'dinner', 'starts')
    expect(d.spec).toEqual({ ...DINNER.spec, atMin: h(18) })
    expect(d.value).toBe('at 18:00 for 1h, give or take 15 min')
  })
})
