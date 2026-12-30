/* Task 105: a block moved to make room lands only where its own rules hold,
   and an anchor is never moved to clear anything. One table over every rule
   kind (meal, flex, anchor, float, stays put, work stop, hours): each row
   places a new block over an own block and reads what the mover does with it.
   The rows from the two browser reports come first. */

import { describe, expect, it } from 'vitest'
import { driftCollisions, ownStarts } from '../scheduler'
import type { Block, PlannableHours, PrefPayload, PrefSpec } from '../types'

const D = '2026-06-09' // Tuesday
const NEXT = '2026-06-10'
const NOW = 8 * 60
const h = (hh: number, mm = 0) => hh * 60 + mm

let n = 0
function mk(over: Partial<Block> & Pick<Block, 'title' | 'startMin' | 'endMin'>): Block {
  return {
    id: `b${++n}`,
    tag: 'work',
    dayKey: D,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
  } as Block
}

const rule = (match: string, spec: PrefSpec): PrefPayload => ({
  kind: spec.t === 'priority' ? 'priority' : (spec.t as PrefPayload['kind']),
  match,
  value: match,
  stated: match,
  spec,
})
const staysPut = (match: string): PrefPayload => ({
  kind: 'flexibility',
  match,
  value: 'stays where it is',
  stated: `${match} stays where it is`,
})
const WORK_STOP = rule('work stop', { t: 'anchor', atMin: h(18), toleranceMin: 0 })

interface Row {
  kind: string
  name: string
  own: Block
  placed: Block
  /** what else the day holds */
  around?: Block[]
  prefs?: PrefPayload[]
  hours?: PlannableHours
  /** where the own block lands, or how it stays */
  expect: { to: { dayKey: string; startMin: number } } | { stays: 'stuck' | 'held' | 'fixed' }
}

const rows: Row[] = [
  {
    kind: 'meal',
    name: '#287 10c: "block 10am to 2 for paperwork" keeps lunch out of 09:00 (it stays, the overlap named)',
    own: mk({ title: 'Lunch, away from screen', tag: 'private', startMin: h(13), endMin: h(13, 45) }),
    placed: mk({ title: 'paperwork', startMin: h(10), endMin: h(14) }),
    expect: { stays: 'stuck' },
  },
  {
    kind: 'meal',
    name: 'a lunch with room in its window moves inside it',
    own: mk({ title: 'Lunch', tag: 'private', startMin: h(12), endMin: h(12, 45) }),
    placed: mk({ title: 'STG push', startMin: h(12), endMin: h(13) }),
    expect: { to: { dayKey: D, startMin: h(13) } },
  },
  {
    kind: 'work stop',
    name: '#287 7a: the held deep work is never sent past the work stop',
    own: mk({ title: 'Q3 deck — deep work', startMin: h(9), endMin: h(11, 30), protected: true }),
    placed: mk({ title: 'paperwork', startMin: h(9), endMin: h(10) }),
    around: [mk({ title: 'Spec review', startMin: h(11, 30), endMin: h(18) })],
    prefs: [WORK_STOP],
    expect: { to: { dayKey: NEXT, startMin: h(9) } },
  },
  {
    kind: 'work stop',
    name: 'with no room before the stop on either day, the deep work stays',
    own: mk({ title: 'Q3 deck — deep work', startMin: h(9), endMin: h(11, 30), protected: true }),
    placed: mk({ title: 'paperwork', startMin: h(9), endMin: h(10) }),
    around: [
      mk({ title: 'Spec review', startMin: h(11, 30), endMin: h(18) }),
      mk({ title: 'Planning day', dayKey: NEXT, startMin: h(8), endMin: h(18) }),
    ],
    prefs: [WORK_STOP],
    expect: { stays: 'stuck' },
  },
  {
    kind: 'anchor',
    name: 'the scenario walk: fitness with a usual time is never moved to clear anything',
    own: mk({ title: 'fitness', tag: 'health', startMin: h(17, 45), endMin: h(18, 45) }),
    placed: mk({ title: 'review', startMin: h(17, 30), endMin: h(18, 30) }),
    prefs: [rule('fitness', { t: 'anchor', atMin: h(17, 45), toleranceMin: 15 })],
    expect: { stays: 'held' },
  },
  {
    kind: 'flex',
    name: 'a flex piece moves inside its start window',
    own: mk({ title: 'reading', tag: 'private', startMin: h(19), endMin: h(19, 30) }),
    placed: mk({ title: 'call', startMin: h(19), endMin: h(19, 30) }),
    prefs: [
      rule('reading', {
        t: 'flex',
        minMin: 30,
        maxMin: 60,
        earliestStartMin: h(19),
        latestStartMin: h(21),
      }),
    ],
    expect: { to: { dayKey: D, startMin: h(19, 30) } },
  },
  {
    kind: 'flex',
    name: 'with no room left in its window today, a flex piece keeps to its window the next day',
    own: mk({ title: 'reading', tag: 'private', startMin: h(19), endMin: h(20) }),
    placed: mk({ title: 'call', startMin: h(19), endMin: h(21, 30) }),
    prefs: [
      rule('reading', {
        t: 'flex',
        minMin: 30,
        maxMin: 60,
        earliestStartMin: h(19),
        latestStartMin: h(21),
      }),
    ],
    expect: { to: { dayKey: NEXT, startMin: h(19) } },
  },
  {
    kind: 'float',
    name: 'a float use moves inside the float time',
    own: mk({ title: 'gaming', tag: 'private', startMin: h(19), endMin: h(19, 30) }),
    placed: mk({ title: 'call', startMin: h(19), endMin: h(20, 30) }),
    prefs: [
      rule('evening float', {
        t: 'float',
        startMin: h(19),
        endMin: h(21),
        uses: ['reading', 'gaming'],
      }),
    ],
    expect: { to: { dayKey: D, startMin: h(20, 30) } },
  },
  {
    kind: 'float',
    name: 'a float use with no room left in the float time, that day or the next, stays',
    own: mk({ title: 'gaming', tag: 'private', startMin: h(19), endMin: h(20) }),
    placed: mk({ title: 'call', startMin: h(19), endMin: h(20, 30) }),
    around: [mk({ title: 'dinner out', tag: 'private', dayKey: NEXT, startMin: h(18), endMin: h(22) })],
    prefs: [
      rule('evening float', {
        t: 'float',
        startMin: h(19),
        endMin: h(21),
        uses: ['reading', 'gaming'],
      }),
    ],
    expect: { stays: 'stuck' },
  },
  {
    kind: 'stays put',
    name: 'a block the owner said stays put is never moved',
    own: mk({ title: 'piano', tag: 'private', startMin: h(17), endMin: h(18) }),
    placed: mk({ title: 'review', startMin: h(17), endMin: h(17, 30) }),
    prefs: [staysPut('piano')],
    expect: { stays: 'fixed' },
  },
  {
    kind: 'hours',
    name: 'a moved block stays inside the owner’s hours (the next day when today has none left)',
    own: mk({ title: 'errand', tag: 'private', startMin: h(16), endMin: h(17) }),
    placed: mk({ title: 'review', startMin: h(16), endMin: h(17, 30) }),
    hours: { startMin: h(8), endMin: h(18) },
    expect: { to: { dayKey: NEXT, startMin: h(9) } },
  },
  {
    kind: 'hours',
    name: 'with the default hours the same errand takes the gap after the new block',
    own: mk({ title: 'errand', tag: 'private', startMin: h(16), endMin: h(17) }),
    placed: mk({ title: 'review', startMin: h(16), endMin: h(17, 30) }),
    expect: { to: { dayKey: D, startMin: h(17, 30) } },
  },
]

describe('task 105 — the mover keeps each block to its own rules', () => {
  it.each(rows)('$kind: $name', (row) => {
    const blocks = [row.own, ...(row.around ?? []), row.placed]
    const r = driftCollisions(blocks, row.placed, D, NOW, row.prefs ?? [], false, row.hours)
    const drift = r.drifts.find((d) => d.block.id === row.own.id)
    if ('to' in row.expect) {
      expect(drift, 'it moves').toBeDefined()
      expect({ dayKey: drift!.toDayKey, startMin: drift!.toStartMin }).toEqual(row.expect.to)
      const starts = ownStarts(row.own, row.prefs ?? [], row.hours)
      expect(starts).not.toBe('held')
      return
    }
    expect(drift, 'it stays').toBeUndefined()
    const where = { stuck: r.stuck, held: r.held ?? [], fixed: r.fixed }[row.expect.stays]
    expect(where.map((b) => b.id)).toContain(row.own.id)
  })

  it('ownStarts: the ranges each rule leaves', () => {
    const lunch = mk({ title: 'Lunch', tag: 'private', startMin: h(13), endMin: h(13, 45) })
    expect(ownStarts(lunch)).toEqual([{ from: h(12), to: h(13, 15) }])
    const deck = mk({ title: 'Q3 deck — deep work', startMin: h(9), endMin: h(11, 30) })
    expect(ownStarts(deck, [WORK_STOP])).toEqual([{ from: h(8), to: h(15, 30) }])
    const fitness = mk({ title: 'fitness', tag: 'health', startMin: h(6), endMin: h(7) })
    expect(
      ownStarts(fitness, [rule('fitness', { t: 'anchor', atMin: h(6), toleranceMin: 15 })])
    ).toBe('held')
    expect(ownStarts(fitness, [], { startMin: h(8), endMin: h(9) })).toEqual([
      { from: h(8), to: h(8) },
    ])
  })
})
