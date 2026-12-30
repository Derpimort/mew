/* PLANNER slice 1: placementsFor (domain/placement.ts). An ask always gets the
   best place still ahead, with what it costs as PlacementNote data, and a
   different kind of answer as its alternative. Pure. Fixtures use the neutral
   scenario: paperwork, personal time, partner time. */

import { describe, expect, it } from 'vitest'
import type { Block } from '../types'
import {
  dayLabel,
  heldOverlapNotes,
  notesText,
  pastHoursNote,
  placementLabel,
  placementsFor,
  placementTiers,
  type PlanCtx,
} from '../placement'
import { scoreSlots, type SlotQuery } from '../scheduler'
import { addDaysKey } from '../time'

const TODAY = '2026-06-09' // a Tuesday
const WED = '2026-06-10'
const HOURS = { startMin: 9 * 60, endMin: 22 * 60 + 30 }
const ctx = (nowMin: number, over: Partial<PlanCtx> = {}): PlanCtx => ({
  todayKey: TODAY,
  nowMin,
  hours: HOURS,
  ...over,
})
const hour = (title = 'Paperwork', tag: SlotQuery['tag'] = 'work'): SlotQuery => ({
  title,
  tag,
  durationMin: 60,
})

function block(over: Partial<Block>): Block {
  return {
    id: over.id ?? 'x',
    title: 'Paperwork',
    tag: 'private',
    dayKey: TODAY,
    startMin: 14 * 60,
    endMin: 15 * 60,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
  }
}
/** "call" makes it fixed-time by its name */
const call = (dayKey = TODAY, startMin = 23 * 60 + 15, endMin = 24 * 60) =>
  block({ id: `call-${dayKey}`, title: 'Home call', dayKey, startMin, endMin })
const spanOf = (p: { dayKey: string; startMin: number; endMin: number } | null) =>
  p && [p.dayKey, p.startMin, p.endMin]

describe('placementsFor — the tiers, best first', () => {
  it('fits: a clean fit is the scoring oracle unchanged, with no notes', () => {
    const blocks = [block({ id: 'p', startMin: 9 * 60, endMin: 10 * 60 })]
    const { best } = placementsFor(blocks, hour(), { dayKey: TODAY }, ctx(8 * 60))
    const oracle = scoreSlots(blocks, hour(), TODAY, 8 * 60, [], undefined, 7, undefined, 0, HOURS)
    expect(best).toMatchObject({ tier: 'fits', notes: [] })
    expect(spanOf(best)).toEqual(spanOf(oracle.find((c) => c.dayKey === TODAY)!))
  })

  it('past-hours: 21:50 before a fixed 23:15 call lands 22:00–23:00, and tomorrow 9:00 is the alternative', () => {
    const { best, alternative } = placementsFor(
      [call()],
      hour('prod release'),
      { dayKey: TODAY, fromMin: 18 * 60 + 30, dayBound: true },
      ctx(21 * 60 + 50)
    )
    expect(best).toMatchObject({
      tier: 'past-hours',
      dayKey: TODAY,
      startMin: 22 * 60,
      endMin: 23 * 60,
      notes: [{ kind: 'past-hours', text: 'runs 30 min past your usual 22:30', minutes: 30 }],
    })
    expect(alternative).toMatchObject({
      tier: 'other-day',
      dayKey: WED,
      startMin: 9 * 60,
      notes: [{ kind: 'other-day', text: 'the nearest day with room' }],
    })
  })

  it('a start at or past the usual end reads "past your usual", with the minutes it runs over', () => {
    /* task 101: the late slot is the offer; the nearest day with room is the act */
    const { best, alternative } = placementsFor([], hour(), { dayKey: TODAY }, ctx(22 * 60 + 40))
    expect(best).toMatchObject({ tier: 'other-day', dayKey: WED })
    expect(spanOf(alternative)).toEqual([TODAY, 23 * 60, 24 * 60])
    expect(alternative!.notes).toEqual([
      { kind: 'past-hours', text: 'past your usual 22:30', minutes: 90 },
    ])
  })

  it('nothing lands before now: a day already gone asks from today, and today from the clock', () => {
    const tiers = placementTiers(
      [block({ id: 'p', startMin: 9 * 60, endMin: 12 * 60 })],
      hour(),
      { dayKey: addDaysKey(TODAY, -1) },
      ctx(15 * 60)
    )
    const all = tiers.flat()
    expect(all.length).toBeGreaterThan(0)
    for (const p of all) {
      expect(p.dayKey >= TODAY).toBe(true)
      if (p.dayKey === TODAY) expect(p.startMin).toBeGreaterThanOrEqual(15 * 60)
    }
  })

  it('a part-of-day ask keeps its part of the day on another day; the earliest free time is its alternative', () => {
    /* tonight is held by a fixed meeting from 18:30 to midnight */
    const blocks = [
      block({ id: 'm', title: 'Board meeting', startMin: 18 * 60 + 30, endMin: 24 * 60 }),
    ]
    const bound = placementsFor(
      blocks,
      { ...hour(), window: 'evening', windowFirm: true },
      { dayKey: TODAY, fromMin: 18 * 60 + 30, dayBound: true, partOfDay: 'evening' },
      ctx(14 * 60)
    )
    /* tomorrow evening, saying why */
    expect(bound.best).toMatchObject({ tier: 'other-day', dayKey: WED })
    expect(bound.best!.startMin).toBeGreaterThanOrEqual(18 * 60 + 30)
    expect(bound.best!.notes.map((n) => n.text)).toEqual([
      'tonight is held, so this is the nearest evening with room',
    ])
    /* and the earliest free time, on tomorrow's own terms, one tap away */
    expect(bound.alternative).toMatchObject({ tier: 'other-day', dayKey: WED, earliest: true })
    expect(bound.alternative!.startMin).toBeLessThan(18 * 60 + 30)
    /* a floor the owner stated travels with the ask to the other day */
    const floored = placementsFor(
      blocks,
      hour(),
      { dayKey: TODAY, fromMin: 18 * 60 + 30 },
      ctx(14 * 60)
    )
    expect(floored.best).toMatchObject({ tier: 'other-day', dayKey: WED })
    expect(floored.best!.startMin).toBeGreaterThanOrEqual(18 * 60 + 30)
  })

  it('a stated ceiling holds in every tier', () => {
    const blocks = [
      block({ id: 'pm', title: 'Deck', tag: 'work', startMin: 12 * 60, endMin: 17 * 60 }),
    ]
    const tiers = placementTiers(blocks, hour(), { dayKey: TODAY, untilMin: 17 * 60 }, ctx(12 * 60))
    const all = tiers.flat()
    expect(all.map((p) => p.tier)).toEqual(['other-day', 'shares'])
    for (const p of all) expect(p.endMin).toBeLessThanOrEqual(17 * 60)
  })

  it('a same-day deadline keeps the ask on its day: no other-day tier', () => {
    const q = { ...hour(), due: 23 * 60 + 15 }
    const tiers = placementTiers([call()], q, { dayKey: TODAY }, ctx(21 * 60 + 50))
    expect(tiers[2]).toEqual([])
    expect(spanOf(tiers[1][0])).toEqual([TODAY, 22 * 60, 23 * 60])
  })
})

describe('placementsFor — sharing time, only with own flexible work', () => {
  /* every hour of today's plannable day is held; nothing past it either */
  const day = [
    block({ id: 'mtg', title: 'Planning meeting', startMin: 9 * 60, endMin: 11 * 60 }),
    block({
      id: 'cal',
      title: 'Team review',
      external: { calId: 'work', eventId: 'e1' },
      startMin: 11 * 60,
      endMin: 12 * 60,
    }),
    block({
      id: 'rest',
      title: 'Personal time',
      tag: 'rest',
      protected: true,
      startMin: 12 * 60,
      endMin: 13 * 60,
    }),
    block({ id: 'paper', title: 'Paperwork', startMin: 13 * 60, endMin: 24 * 60 }),
  ]

  it('shares the fewest minutes with own work, and names them as overlaps notes', () => {
    const shares = placementTiers(day, hour(), { dayKey: TODAY }, ctx(8 * 60))[3]
    expect(shares).toHaveLength(1)
    const [p] = shares
    expect(spanOf(p)).toEqual([TODAY, 13 * 60, 14 * 60])
    expect(p.notes).toEqual([
      {
        kind: 'overlaps',
        text: 'shares 13:00–14:00 with Paperwork',
        blockId: 'paper',
        minutes: 60,
      },
    ])
  })

  it('fixed-time, calendar and protected rest stay whole', () => {
    const [p] = placementTiers(day, hour(), { dayKey: TODAY }, ctx(8 * 60))[3]
    for (const id of ['mtg', 'cal', 'rest']) {
      const b = day.find((x) => x.id === id)!
      expect(p.startMin < b.endMin && p.endMin > b.startMin, id).toBe(false)
    }
  })

  it('a block the ask keeps whole (a copy’s own original) is never shared', () => {
    expect(
      placementTiers(day, hour(), { dayKey: TODAY, keepIds: ['paper'] }, ctx(8 * 60))[3]
    ).toEqual([])
  })

  it('a day held only by fixed and calendar blocks has nothing to share', () => {
    const fixed = day.filter((b) => b.id !== 'paper')
    fixed.push(block({ id: 'late', title: 'Late call', startMin: 13 * 60, endMin: 24 * 60 }))
    expect(placementTiers(fixed, hour(), { dayKey: TODAY }, ctx(8 * 60))[3]).toEqual([])
  })
})

describe('placementsFor — best is null only when nothing ahead has room', () => {
  it('eight days of fixed calls, midnight to midnight: no best, no alternative', () => {
    const full = Array.from({ length: 9 }, (_, i) => call(addDaysKey(TODAY, i), 0, 24 * 60))
    expect(placementsFor(full, hour(), { dayKey: TODAY }, ctx(9 * 60))).toEqual({
      best: null,
      alternative: null,
    })
  })

  it('one open hour a week out is still found', () => {
    const full = Array.from({ length: 9 }, (_, i) => call(addDaysKey(TODAY, i), 0, 24 * 60))
    const far = addDaysKey(TODAY, 6)
    full[6] = call(far, 10 * 60, 24 * 60)
    const { best } = placementsFor(full, hour(), { dayKey: TODAY }, ctx(9 * 60))
    expect(best).toMatchObject({ tier: 'other-day', dayKey: far, startMin: 9 * 60 })
  })
})

describe('the words a placement reads in', () => {
  it('labels: today, tomorrow, a weekday; an end at the day close reads midnight', () => {
    expect(dayLabel(TODAY, TODAY)).toBe('today')
    expect(dayLabel(WED, TODAY)).toBe('tomorrow')
    expect(dayLabel(addDaysKey(TODAY, 3), TODAY)).toBe('Friday')
    expect(placementLabel({ dayKey: TODAY, startMin: 22 * 60, endMin: 24 * 60 }, TODAY)).toBe(
      'today 22:00–midnight'
    )
    expect(placementLabel({ dayKey: WED, startMin: 9 * 60, endMin: 10 * 60 }, TODAY)).toBe(
      'tomorrow 9:00–10:00'
    )
  })

  it('notes join into one clause; the past-hours note counts the minutes over', () => {
    const a = pastHoursNote(23 * 60, 22 * 60, HOURS)
    expect(a).toEqual({
      kind: 'past-hours',
      text: 'runs 30 min past your usual 22:30',
      minutes: 30,
    })
    expect(notesText([a, { kind: 'other-day', text: 'the nearest day with room' }])).toBe(
      'runs 30 min past your usual 22:30; the nearest day with room'
    )
    expect(notesText([])).toBe('')
  })
})

describe('heldOverlapNotes — what a named time shares with time that stays put', () => {
  const blocks = [
    block({ id: 'call', title: 'Client call', startMin: 14 * 60, endMin: 15 * 60 }),
    block({
      id: 'rev',
      title: 'Team review',
      external: { calId: 'work', eventId: 'r1' },
      startMin: 15 * 60,
      endMin: 16 * 60,
    }),
    block({
      id: 'walk',
      title: 'Evening walk',
      tag: 'rest',
      protected: true,
      startMin: 16 * 60,
      endMin: 17 * 60,
    }),
    block({
      id: 'deck',
      title: 'Deck',
      tag: 'work',
      protected: true,
      startMin: 17 * 60,
      endMin: 18 * 60,
    }),
    block({ id: 'paper', title: 'Paperwork', startMin: 18 * 60, endMin: 19 * 60 }),
  ]

  it('names fixed, calendar and protected rest; own work, protected or not, is left to drift', () => {
    const notes = heldOverlapNotes(blocks, TODAY, 14 * 60 + 30, 19 * 60, undefined)
    expect(notes.map((n) => [n.blockId, n.text, n.minutes])).toEqual([
      ['call', 'shares 14:30–15:00 with Client call, a fixed time', 30],
      ['rev', 'shares 15:00–16:00 with Team review, from your calendar', 60],
      ['walk', 'shares 16:00–17:00 with Evening walk, your protected rest', 60],
    ])
  })

  it('a drag also names the owner’s protected blocks it lands on', () => {
    const notes = heldOverlapNotes(blocks, TODAY, 17 * 60, 19 * 60, undefined, [], true)
    expect(notes.map((n) => [n.blockId, n.text])).toEqual([
      ['deck', 'shares 17:00–18:00 with Deck, a protected block'],
    ])
  })

  it('the moving block itself is never its own overlap', () => {
    expect(heldOverlapNotes(blocks, TODAY, 14 * 60, 15 * 60, 'call')).toEqual([])
  })
})
