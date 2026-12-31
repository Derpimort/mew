/* Task 105: a block moved to make room lands only where its own rules hold,
   and an anchor is never moved to clear anything. One table over every rule
   kind (meal, flex, anchor, float, stays put, work stop, hours): each row
   places a new block over an own block and reads what the mover does with it.
   The rows from the two browser reports come first. */

import { describe, expect, it } from 'vitest'
import { driftCollisions, ownStarts, ruleBentBy, usualStartOf, wayBack } from '../mover'
import { restoreGhosts } from '../preview'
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
    own: mk({
      title: 'Lunch, away from screen',
      tag: 'private',
      startMin: h(13),
      endMin: h(13, 45),
    }),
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
    around: [
      mk({ title: 'Spec review', startMin: h(11, 30), endMin: h(18) }),
      mk({ title: 'Early offsite', dayKey: NEXT, startMin: h(8), endMin: h(9) }),
    ],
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
    around: [
      mk({ title: 'dinner out', tag: 'private', dayKey: NEXT, startMin: h(18), endMin: h(22) }),
    ],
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
    name: 'hours from 08:00, tomorrow free only 08:00-09:00: it moves to 08:00',
    own: mk({ title: 'errand', tag: 'private', startMin: h(16), endMin: h(17) }),
    placed: mk({ title: 'review', startMin: h(16), endMin: h(17, 30) }),
    around: [mk({ title: 'Offsite', dayKey: NEXT, startMin: h(9), endMin: h(18) })],
    hours: { startMin: h(8), endMin: h(18) },
    expect: { to: { dayKey: NEXT, startMin: h(8) } },
  },
  {
    kind: 'hours',
    name: 'hours from 07:00, tomorrow free only 07:00-08:00: it moves to 07:00',
    own: mk({ title: 'errand', tag: 'private', startMin: h(16), endMin: h(17) }),
    placed: mk({ title: 'review', startMin: h(16), endMin: h(17, 30) }),
    around: [mk({ title: 'Offsite', dayKey: NEXT, startMin: h(8), endMin: h(18) })],
    hours: { startMin: h(7), endMin: h(18) },
    expect: { to: { dayKey: NEXT, startMin: h(7) } },
  },
  {
    kind: 'hours',
    name: 'hours from 10:00 with tomorrow free from 09:00: the mover and chip agree at 10:00',
    own: mk({ title: 'errand', tag: 'private', startMin: h(16), endMin: h(17) }),
    placed: mk({ title: 'review', startMin: h(16), endMin: h(17, 30) }),
    around: [mk({ title: 'Offsite', dayKey: NEXT, startMin: h(11), endMin: h(18) })],
    hours: { startMin: h(10), endMin: h(18) },
    expect: { to: { dayKey: NEXT, startMin: h(10) } },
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

  /* the drag's question (rule 5): which of the block's own rules a drop at
     `start` takes it away from, in the words the ask opens with; null when
     the drop keeps to them */
  it.each([
    {
      rule: 'anchor, beyond its tolerance',
      title: 'fitness',
      prefs: [rule('fitness', { t: 'anchor', atMin: h(6), toleranceMin: 15 })],
      start: h(12, 5),
      says: 'fitness is usually 6:00',
    },
    {
      rule: 'anchor, inside its tolerance',
      title: 'fitness',
      prefs: [rule('fitness', { t: 'anchor', atMin: h(6), toleranceMin: 15 })],
      start: h(6, 10),
      says: null,
    },
    {
      rule: 'a stated usual time',
      title: 'fitness',
      prefs: [
        { kind: 'time-default', match: 'fitness', value: '05:45', stated: 'fitness is at 5:45' },
      ],
      start: h(12, 5),
      says: 'fitness is usually 5:45',
    },
    {
      rule: 'stays where it is',
      title: 'reading',
      prefs: [staysPut('reading')],
      start: h(20),
      says: 'reading stays where it is, as you said',
    },
    {
      rule: 'a flex start window',
      title: 'reading',
      prefs: [
        rule('reading', {
          t: 'flex',
          minMin: 30,
          maxMin: 60,
          earliestStartMin: h(19),
          latestStartMin: h(21),
        }),
      ],
      start: h(22),
      says: 'reading usually starts between 19:00 and 21:00',
    },
    {
      rule: 'a float time',
      title: 'gaming',
      prefs: [
        rule('evening float', { t: 'float', startMin: h(19), endMin: h(21), uses: ['gaming'] }),
      ],
      start: h(20, 45),
      says: 'gaming usually sits in 19:00–21:00',
    },
    {
      rule: 'the work stop',
      title: 'Q3 deck — deep work',
      prefs: [WORK_STOP],
      start: h(17, 30),
      says: 'work stops at 18:00',
    },
    {
      rule: 'a meal keeps to its window by the mover, so the drag asks nothing',
      title: 'Lunch',
      prefs: [],
      start: h(16),
      says: null,
    },
  ] as { rule: string; title: string; prefs: PrefPayload[]; start: number; says: string | null }[])(
    'ruleBentBy: $rule',
    ({ title, prefs, start, says }) => {
      const b = mk({
        title,
        tag: title === 'Lunch' ? 'private' : 'work',
        startMin: h(9),
        endMin: h(10),
      })
      expect(ruleBentBy(b, start, prefs)).toBe(says)
    }
  )

  /* task 105 round 1 (a taught usual time): "journal is always at 20:30" is a
     time-default, no weight, so the mover MAY move it; but the drag's reader
     says it has a usual time, the receipt names the bend, and a block with no
     rule takes the one room before it */
  const JOURNAL: PrefPayload = {
    kind: 'time-default',
    match: 'journal',
    value: '20:30',
    stated: 'journal is always at 20:30',
  }

  it('a usual time the mover bends is named with the usual start it leaves', () => {
    const journal = mk({ title: 'journal', tag: 'private', startMin: h(20, 30), endMin: h(21) })
    const email = mk({ title: 'email', startMin: h(20, 30), endMin: h(21) })
    expect(usualStartOf(journal, [JOURNAL])).toBe(h(20, 30))
    const r = driftCollisions([journal, email], email, D, NOW, [JOURNAL])
    expect(r.drifts).toMatchObject([
      {
        block: { id: journal.id },
        toStartMin: h(21),
        bent: 'journal is usually 20:30',
        offUsual: h(20, 30),
      },
    ])
    /* a block with no rule moves with nothing to name */
    const reading = mk({ title: 'reading', tag: 'private', startMin: h(20, 30), endMin: h(21) })
    const r2 = driftCollisions([reading, email], email, D, NOW, [JOURNAL])
    expect(r2.drifts[0]).not.toHaveProperty('bent')
    expect(r2.drifts[0]).not.toHaveProperty('offUsual')
  })

  it('where one room would clear either, the block with no rule takes it and the usual time stays', () => {
    /* journal (usual 20:00) starts first, so start order alone moved it into
       the one free half hour, 21:30; reading has no rule, so it moves there
       and journal keeps 20:00, sharing that time */
    const journal = mk({ title: 'journal', tag: 'private', startMin: h(20), endMin: h(20, 30) })
    const reading = mk({ title: 'reading', tag: 'private', startMin: h(20, 30), endMin: h(21) })
    const admin = mk({ title: 'admin', startMin: h(20), endMin: h(21) })
    const wall = mk({ title: 'Offsite', startMin: h(21), endMin: h(21, 30), protected: true })
    const late = mk({ title: 'Late call', startMin: h(22), endMin: h(22, 30), protected: true })
    const next = mk({
      title: 'Offsite',
      dayKey: NEXT,
      startMin: h(8),
      endMin: h(22, 30),
      protected: true,
    })
    const usual = { ...JOURNAL, value: '20:00', stated: 'journal is always at 20:00' }
    const r = driftCollisions([journal, reading, wall, late, next, admin], admin, D, NOW, [usual])
    expect(r.drifts.map((d) => [d.block.id, d.toStartMin])).toEqual([[reading.id, h(21, 30)]])
    expect(r.stuck.map((b) => b.id)).toEqual([journal.id])
  })
})

describe('task 170 — wayBack reads each field three ways', () => {
  /* a calendar event the change took as MEW's own copy and cut to 14:00–15:00 */
  const was = mk({
    id: 'plan',
    title: 'Planning session',
    startMin: h(14),
    endMin: h(16),
    external: { calId: 'work', eventId: 'plan-ev' },
  })
  const { external: _link, ...copy } = was
  const left: Block = { ...copy, endMin: h(15) }
  const ghosts = restoreGhosts([was], [left])

  it('a copy untouched since is linked again, with nothing named', () => {
    const { back, since } = wayBack([left], ghosts)
    expect(back.get('plan')).toEqual(was)
    expect(since).toBe('')
  })

  it("a copy made tentative since stays MEW's own: the next sync writes the event's tentative mark over a linked block", () => {
    const { back, since } = wayBack([{ ...left, optional: true }], ghosts)
    expect(back.get('plan')).toEqual({ ...copy, optional: true })
    expect(since).toBe(
      " Your changes since stay: its tentative mark. Planning session stays MEW's own copy with your edits, and your calendar keeps the original."
    )
  })

  it("SEC 5b: a copy it holds as MEW's own keeps where its words came from, as the copy does now", () => {
    /* the copy as the change took it (outsideText.ts ownCopy): its title still the invite's */
    const taken: Block = { ...left, takenFrom: 'work' }
    const marked = restoreGhosts([was], [taken])
    const { back } = wayBack([{ ...taken, optional: true }], marked)
    expect(back.get('plan')).toEqual({ ...copy, optional: true, takenFrom: 'work' })
    /* renamed in new words since, the copy is the owner's alone */
    const renamed = { ...taken, title: 'Roadmap session', takenFrom: undefined }
    const { back: theirs } = wayBack([renamed], marked)
    expect(back.get('plan')?.external).toBeUndefined()
    expect(theirs.get('plan')).toMatchObject({ title: 'Roadmap session' })
    expect(theirs.get('plan')?.takenFrom).toBeUndefined()
    expect(theirs.get('plan')?.external).toBeUndefined()
  })

  it('a copy linked again since keeps its link: the pick holds back only a link it would make', () => {
    const live = { ...left, title: 'Roadmap session', external: was.external }
    const { back, since } = wayBack([live], ghosts)
    expect(back.get('plan')).toEqual({ ...was, title: 'Roadmap session' })
    expect(since).toBe(' Your changes since stay: its new name.')
  })

  it('a ghost with no `left` (a drift, or an offer an older session left) puts back the slot and link and keeps every other field', () => {
    const drift = ghosts.map(({ left: _l, ...g }) => g)
    const live = { ...left, protected: true }
    const { back, since } = wayBack([live], drift)
    expect(back.get('plan')).toEqual({ ...was, protected: true })
    expect(since).toBe(' Your changes since stay: its protection.')
  })

  /* task 245: a shape's mark stays on the day the shape laid it, so a move to
     another day leaves it behind, and the way back brings it home with the slot */
  it('a shape’s piece moved to another day comes back with its mark, with or without `left`, and names no edit', () => {
    const piece = mk({
      id: 'piece',
      title: 'Paperwork',
      startMin: h(9),
      endMin: h(10),
      setBy: 'shape',
    })
    const { setBy: _mark, ...unmarked } = piece
    const moved: Block = { ...unmarked, dayKey: NEXT, startMin: h(11), endMin: h(12) }
    const ghosts245 = restoreGhosts([piece], [moved])
    const drift = ghosts245.map(({ left: _l, ...g }) => g)
    for (const [why, gs] of [
      ['with `left`', ghosts245],
      ['a drift, no `left`', drift],
    ] as const) {
      const { back, since } = wayBack([moved], gs)
      expect(back.get('piece'), why).toEqual(piece)
      expect(since, why).toBe('')
    }
  })
})
