/* PLANNER slice 0: the option preview contract (domain/preview.ts). Every option
   MEW posts carries the ghosts its pick would leave on the week; VIEW draws them
   by day (ghostsForDay) and as the day would be (applyGhosts). Pure. Fixtures
   use the neutral scenario: paperwork, personal time, partner time. */

import { describe, expect, it } from 'vitest'
import type { Block } from '../types'
import {
  addGhost,
  applyGhosts,
  editedSpan,
  ghostBlockId,
  ghostOf,
  ghostsForDay,
  leavesWeekAsIs,
  noChangePreview,
  previewFresh,
  previewOf,
  restoreGhosts,
  scenarioPreview,
  type OptionPreview,
} from '../preview'
import { replyPreview } from '../replyPreview'
import { clearSweep } from '../week'

const TUE = new Date(2026, 5, 9, 9, 0) // Tuesday, June 9, 09:00
const TODAY = '2026-06-09'
const WED = '2026-06-10'

function block(over: Partial<Block>): Block {
  return {
    id: 'x',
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

const paperwork = block({ id: 'paper' })
const personal = block({
  id: 'personal',
  title: 'Personal time',
  startMin: 17 * 60,
  endMin: 18 * 60,
})
const partner = block({
  id: 'partner',
  title: 'Partner time',
  dayKey: WED,
  startMin: 19 * 60,
  endMin: 21 * 60,
})
const week = [paperwork, personal, partner]

/** one ghost of each kind, with the move crossing from today to Wednesday */
const mixed: OptionPreview = previewOf(TODAY, [
  addGhost('Admin sweep', 'work', { dayKey: TODAY, startMin: 10 * 60, endMin: 10 * 60 + 30 }),
  ghostOf('move', paperwork, { dayKey: WED, startMin: 9 * 60, endMin: 10 * 60 }),
  ghostOf('resize', personal, { dayKey: TODAY, startMin: 17 * 60, endMin: 18 * 60 + 30 }),
  ghostOf('remove', partner),
])

describe('the preview contract — shapes', () => {
  it('a move and a resize carry where the block stands now; a remove stands where it is', () => {
    const [add, move, resize, remove] = mixed.ghosts
    expect(add).toEqual({
      kind: 'add',
      title: 'Admin sweep',
      tag: 'work',
      dayKey: TODAY,
      startMin: 600,
      endMin: 630,
    })
    expect(move).toMatchObject({
      kind: 'move',
      blockId: 'paper',
      dayKey: WED,
      startMin: 540,
      endMin: 600,
      from: { dayKey: TODAY, startMin: 840, endMin: 900 },
    })
    expect(resize).toMatchObject({ kind: 'resize', blockId: 'personal', endMin: 18 * 60 + 30 })
    expect(remove).toEqual({
      kind: 'remove',
      blockId: 'partner',
      title: 'Partner time',
      tag: 'private',
      dayKey: WED,
      startMin: 19 * 60,
      endMin: 21 * 60,
    })
  })

  it('an option that leaves the week as it is carries no ghosts', () => {
    expect(noChangePreview(TODAY)).toEqual({ v: 1, todayKey: TODAY, ghosts: [], notes: [] })
  })
})

describe('ghostsForDay — what one day draws', () => {
  it('a move across days shows on both: arriving on the new day, leaving the old one', () => {
    const today = ghostsForDay(mixed, TODAY)
    const wed = ghostsForDay(mixed, WED)
    expect(today.map((g) => g.kind)).toEqual(['add', 'move', 'resize'])
    expect(wed.map((g) => g.kind)).toEqual(['move', 'remove'])
    /* the same ghost on both days: the view tells arriving from leaving by `from` */
    expect(today[1]).toBe(wed[0])
    expect(today[1].from?.dayKey).toBe(TODAY)
    expect(wed[0].dayKey).toBe(WED)
  })

  it('a day the option leaves alone draws nothing', () => {
    expect(ghostsForDay(mixed, '2026-06-11')).toEqual([])
    expect(ghostsForDay(noChangePreview(TODAY), TODAY)).toEqual([])
  })
})

describe('applyGhosts — the week as it would be', () => {
  it('add, move (across days), resize and remove, in one pass', () => {
    const after = applyGhosts(week, mixed)
    expect(after.map((b) => [b.id, b.dayKey, b.startMin, b.endMin])).toEqual([
      ['paper', WED, 540, 600],
      ['personal', TODAY, 17 * 60, 18 * 60 + 30],
      [ghostBlockId(0), TODAY, 600, 630],
    ])
    /* the moved block keeps everything but its place */
    expect(after[0]).toEqual({ ...paperwork, dayKey: WED, startMin: 540, endMin: 600 })
    expect(after[2]).toMatchObject({ title: 'Admin sweep', tag: 'work', status: 'open' })
  })

  it('each kind alone', () => {
    const only = (i: number) => applyGhosts(week, previewOf(TODAY, [mixed.ghosts[i]]))
    expect(only(0)).toHaveLength(4) // add
    expect(only(1).find((b) => b.id === 'paper')).toMatchObject({ dayKey: WED, startMin: 540 }) // move
    expect(only(2).find((b) => b.id === 'personal')?.endMin).toBe(18 * 60 + 30) // resize
    expect(only(3).map((b) => b.id)).toEqual(['paper', 'personal']) // remove
  })

  it('leaves the live week untouched, and an empty preview gives the same week back', () => {
    const before = JSON.stringify(week)
    applyGhosts(week, mixed)
    expect(JSON.stringify(week)).toBe(before)
    expect(applyGhosts(week, noChangePreview(TODAY))).toEqual(week)
  })
})

describe('restoreGhosts — the way back after a merge, split or batch (PLANNER 1c)', () => {
  /* a merge: paperwork grows over personal time's slot, and a calendar part
     (partner time) joins it and goes; a split's new part 2 is added */
  const linked = { ...partner, external: { calId: 'work', eventId: 'e1' } }
  const before = [paperwork, personal, linked]
  const after = [
    { ...paperwork, endMin: 16 * 60 },
    { ...personal, dayKey: WED, startMin: 9 * 60, endMin: 10 * 60 },
    block({ id: 'part2', title: 'Paperwork (part 2)', startMin: 16 * 60 + 30, endMin: 17 * 60 }),
  ]

  it('a changed block returns as it stood, a removed block comes back, an added block goes', () => {
    const ghosts = restoreGhosts(before, after)
    expect(ghosts.map((g) => [g.kind, g.blockId ?? g.restores?.id])).toEqual([
      ['resize', 'paper'],
      ['move', 'personal'],
      ['remove', 'part2'],
      ['add', 'partner'],
    ])
    /* drawn where each block lands on the way back, from where it is now */
    expect(ghosts[0]).toMatchObject({
      startMin: 14 * 60,
      endMin: 15 * 60,
      from: { dayKey: TODAY, startMin: 14 * 60, endMin: 16 * 60 },
    })
    expect(ghosts[1]).toMatchObject({ dayKey: TODAY, startMin: 17 * 60, from: { dayKey: WED } })
    expect(ghosts[3]).toMatchObject({ dayKey: WED, startMin: 19 * 60, endMin: 21 * 60 })
  })

  it('applying them gives back the exact week, every field and the calendar link', () => {
    const back = applyGhosts(after, previewOf(TODAY, restoreGhosts(before, after)))
    const byId = (bs: Block[]) => [...bs].sort((a, b) => a.id.localeCompare(b.id))
    expect(byId(back)).toEqual(byId(before))
    expect(back.find((b) => b.id === 'partner')!.external).toEqual({ calId: 'work', eventId: 'e1' })
  })

  it('an unchanged week has no way back to draw; a block changed only in a field still returns', () => {
    expect(restoreGhosts(before, before)).toEqual([])
    const retitled = [{ ...paperwork, title: 'Taxes' }, personal, linked]
    expect(restoreGhosts(before, retitled)).toMatchObject([
      { kind: 'resize', blockId: 'paper', restores: paperwork },
    ])
  })

  it('fresh while the week is as the change left it; stale once a block it returns has moved, or its id is taken', () => {
    const p = previewOf(TODAY, restoreGhosts(before, after))
    expect(previewFresh(after, p, TODAY)).toBe(true)
    const nudged = after.map((b) => (b.id === 'paper' ? { ...b, startMin: b.startMin + 15 } : b))
    expect(previewFresh(nudged, p, TODAY)).toBe(false)
    expect(previewFresh([...after, linked], p, TODAY)).toBe(false)
    expect(previewFresh(after, p, WED)).toBe(false)
  })
})

describe('scenarioPreview — a scenario is its own quote', () => {
  it('one added ghost per place, on the absolute day the pick lands it', () => {
    const p = scenarioPreview({
      todayKey: TODAY,
      places: [
        { title: 'Paperwork', tag: 'private', dayOffset: 0, startMin: 600, durationMin: 45 },
        {
          title: 'Personal time',
          tag: 'private',
          dayOffset: 2,
          startMin: 17 * 60,
          durationMin: 60,
        },
      ],
    })
    expect(p.todayKey).toBe(TODAY)
    expect(p.ghosts).toEqual([
      {
        kind: 'add',
        title: 'Paperwork',
        tag: 'private',
        dayKey: TODAY,
        startMin: 600,
        endMin: 645,
      },
      {
        kind: 'add',
        title: 'Personal time',
        tag: 'private',
        dayKey: '2026-06-11',
        startMin: 17 * 60,
        endMin: 18 * 60,
      },
    ])
  })
})

describe('replyPreview — a chip reply read the way its pick will act', () => {
  it('a move to a day and a time: one move ghost from where it stands', () => {
    const p = replyPreview(week, 'move the Paperwork to tomorrow at 9:00', TUE)
    expect(p.ghosts).toEqual([
      ghostOf('move', paperwork, { dayKey: WED, startMin: 540, endMin: 600 }),
    ])
  })

  it('a remove: the block it removes, where it stands', () => {
    const p = replyPreview(week, 'remove the Paperwork today at 14:00', TUE)
    expect(p.ghosts).toEqual([ghostOf('remove', paperwork)])
  })

  it('a resize keeps the start and moves the end', () => {
    const p = replyPreview(week, 'make Paperwork at 14:00 90 min', TUE)
    expect(p.ghosts).toEqual([
      ghostOf('resize', paperwork, { dayKey: TODAY, startMin: 840, endMin: 930 }),
    ])
  })

  it('an acknowledgment leaves the week as it is: no ghost, no touch, no mark', () => {
    for (const ack of [
      'ok, keep both as they are',
      'ok, leave them as they are',
      'ok, keep it as it is',
      'ok, keep it as planned',
      'ok, not now',
      'no thanks',
    ])
      expect(replyPreview(week, ack, TUE)).toEqual(noChangePreview(TODAY))
  })

  it('the rescue split: the head ends where the meeting starts, part 2 picks up after it', () => {
    const long = block({ id: 'paper', startMin: 14 * 60, endMin: 16 * 60 })
    const p = replyPreview([long], 'split the Paperwork around 14:30-15:00, keep 90m after', TUE)
    expect(p.ghosts).toEqual([
      ghostOf('resize', long, { dayKey: TODAY, startMin: 840, endMin: 870 }),
      addGhost('Paperwork (part 2)', 'private', { dayKey: TODAY, startMin: 900, endMin: 990 }),
    ])
  })

  it('a move that names only a day lands inside the owner hours: the ghost holds that window', () => {
    const p = replyPreview(week, 'move the Paperwork to thursday', TUE, {
      hours: { startMin: 8 * 60, endMin: 22 * 60 + 30 },
    })
    expect(p.ghosts).toHaveLength(1)
    expect(p.ghosts[0]).toMatchObject({
      kind: 'move',
      blockId: 'paper',
      dayKey: '2026-06-11',
      startMin: 840,
      endMin: 900,
      range: { earliestStartMin: 480, latestStartMin: 21 * 60 + 30, minMin: 60, maxMin: 60 },
    })
  })

  it('a relative nudge shifts the start on the same day', () => {
    const p = replyPreview(week, 'push the Paperwork later', TUE)
    expect(p.ghosts).toEqual([
      ghostOf('move', paperwork, { dayKey: TODAY, startMin: 870, endMin: 930 }),
    ])
  })

  it('a plan pinned to a clock adds exactly that block', () => {
    const p = replyPreview([], 'block 1h for paperwork tomorrow at 9', TUE)
    expect(p.ghosts).toHaveLength(1)
    expect(p.ghosts[0]).toMatchObject({ kind: 'add', dayKey: WED, startMin: 540, endMin: 600 })
  })

  it('the preview is offered on the day it is read', () => {
    expect(replyPreview(week, 'ok', TUE).todayKey).toBe(TODAY)
  })
})

describe('editedSpan — one rule for an edit and its preview', () => {
  it('a retime keeps the length; a length keeps the start; a relative length stays in bounds', () => {
    const b = { startMin: 600, endMin: 660 }
    expect(editedSpan(b, { startMin: 720 })).toEqual({ startMin: 720, endMin: 780 })
    expect(editedSpan(b, { durationMin: 90 })).toEqual({ startMin: 600, endMin: 690 })
    expect(editedSpan(b, { relDurationMin: -120 })).toEqual({ startMin: 600, endMin: 605 })
    expect(editedSpan(b, { startMin: 600, endMin: 600 })).toEqual({ startMin: 600, endMin: 615 })
  })
})

/* The slice 0 review's contract addition: `ghosts: []` alone means one thing,
   the week stays as it is. A change a ghost cannot draw is a touch; a change
   MEW works out at the pick is `unresolved`; what the reader can compute it
   draws (a clear through the broom's own rule, a range for a slot the oracle
   picks). */
describe('replyPreview — an unmarked [] means the week stays as it is', () => {
  const done = block({
    id: 'done',
    title: 'Budget notes',
    startMin: 8 * 60,
    endMin: 9 * 60,
    status: 'done',
  })
  const synced = block({
    id: 'synced',
    title: 'Design sync',
    tag: 'work',
    startMin: 11 * 60,
    endMin: 11 * 60 + 30,
    external: { calId: 'c', eventId: 'e' },
  })
  const lived = [...week, done, synced]

  it('the five replies the review found unmarked each carry a ghost, a touch or the mark', () => {
    const clear = replyPreview(lived, 'clear today', TUE)
    expect(clear.ghosts.map((g) => [g.kind, g.blockId])).toEqual([
      ['remove', 'paper'],
      ['remove', 'personal'],
    ])
    /* task 93: the keyless floor reads "mark … done" too, so its touch is the
       mark, as "done with the paperwork" draws it (it read as unresolved) */
    expect(replyPreview(lived, 'mark the paperwork done', TUE)).toMatchObject({
      ghosts: [],
      touches: [{ blockId: 'paper', label: 'marked done' }],
    })
    expect(replyPreview(lived, 'rename paperwork to taxes', TUE)).toMatchObject({
      ghosts: [],
      touches: [{ blockId: 'paper', label: 'renamed to taxes' }],
    })
    /* a copy on its own day with no time: execDuplicate's next free slot */
    const copy = replyPreview(lived, 'duplicate the paperwork', TUE)
    expect(copy.ghosts).toEqual([
      addGhost('Paperwork', 'private', {
        dayKey: TODAY,
        startMin: 9 * 60 + 15,
        endMin: 10 * 60 + 15,
      }),
    ])
    /* task 71: the keyless floor reads a stated start and length, so the
       walk draws where the words put it (it read as unresolved before) */
    expect(replyPreview(lived, 'plan a walk at 17:00 for 30 min', TUE).ghosts).toEqual([
      addGhost('walk', 'private', { dayKey: TODAY, startMin: 17 * 60, endMin: 17 * 60 + 30 }),
    ])
    for (const r of [
      'clear today',
      'mark the paperwork done',
      'rename paperwork to taxes',
      'duplicate the paperwork',
      'plan a walk at 17:00 for 30 min',
    ])
      expect(leavesWeekAsIs(replyPreview(lived, r, TUE))).toBe(false)
  })

  it('a clear removes exactly what the broom sweeps: done blocks and calendar events stay', () => {
    for (const [reply, scope] of [
      ['clear today', 'today'],
      ['clear tomorrow', 'tomorrow'],
      ['clear this week', 'week'],
      ['clear everything', 'upcoming'],
    ] as const) {
      const p = replyPreview(lived, reply, TUE)
      expect(p.ghosts.map((g) => g.blockId)).toEqual(
        clearSweep(lived, scope, TODAY).map((b) => b.id)
      )
    }
    expect(replyPreview(lived, 'clear this week', TUE).ghosts.map((g) => g.blockId)).toEqual([
      'paper',
      'personal',
      'partner',
    ])
    /* nothing open on the day: the broom offers the done ones, the week stays */
    expect(leavesWeekAsIs(replyPreview([done, synced], 'clear today', TUE))).toBe(true)
  })

  it('a completion is a touch; one already done leaves the week as it is', () => {
    expect(replyPreview(lived, 'done with the paperwork', TUE)).toMatchObject({
      ghosts: [],
      touches: [{ blockId: 'paper', label: 'marked done' }],
    })
    expect(leavesWeekAsIs(replyPreview(lived, 'done with budget notes', TUE))).toBe(true)
  })

  it('a retag sweep touches every block it reaches, keeping each span', () => {
    const p = replyPreview(week, "tag all of today's blocks as work", TUE)
    expect(p.ghosts).toEqual([])
    expect(p.touches).toEqual([
      { blockId: 'paper', label: 'tagged work' },
      { blockId: 'personal', label: 'tagged work' },
    ])
  })

  it('a plan with no clock lands inside the owner hours: a range, at the stated length', () => {
    const p = replyPreview(week, 'block 30 min for a walk tomorrow', TUE, {
      hours: { startMin: 8 * 60, endMin: 22 * 60 + 30 },
    })
    expect(p.ghosts).toEqual([
      expect.objectContaining({
        kind: 'add',
        dayKey: WED,
        range: { earliestStartMin: 480, latestStartMin: 22 * 60, minMin: 30, maxMin: 30 },
      }),
    ])
    /* no stated length: the one a standing rule or the owner's history gives */
    const usual = replyPreview(week, 'add a walk tomorrow', TUE, { lengthOf: () => 45 })
    expect(usual.ghosts[0].range).toMatchObject({ minMin: 45, maxMin: 45 })
  })

  it('a day with no free stretch long enough is settled at the pick, never drawn as room', () => {
    const fullThu = block({
      id: 'full',
      title: 'Offsite',
      dayKey: '2026-06-11',
      startMin: 0,
      endMin: 24 * 60,
    })
    const busy = [...week, fullThu]
    expect(replyPreview(busy, 'move the Paperwork to thursday', TUE)).toMatchObject({
      ghosts: [],
      unresolved: true,
    })
    expect(replyPreview(busy, 'add a walk on thursday', TUE)).toMatchObject({
      ghosts: [],
      unresolved: true,
    })
  })

  it('PLANNER slice 1: a copy on a full day still lands, through the tiers, so it settles at the pick', () => {
    const fullDay = block({ id: 'full', title: 'Offsite', startMin: 0, endMin: 24 * 60 })
    expect(replyPreview([paperwork, fullDay], 'duplicate the paperwork', TUE)).toMatchObject({
      ghosts: [],
      unresolved: true,
    })
  })

  it('a block already in the earliest open slot stays where it is', () => {
    const early = block({ id: 'early', startMin: 9 * 60 + 15, endMin: 9 * 60 + 45 })
    expect(
      leavesWeekAsIs(replyPreview([early], 'move the paperwork to the next free slot', TUE))
    ).toBe(true)
  })

  it('a kept-free window is held as Kept free', () => {
    const p = replyPreview(week, 'keep thursday afternoon free', TUE)
    expect(p.ghosts).toEqual([
      expect.objectContaining({
        kind: 'add',
        title: 'Kept free',
        tag: 'rest',
        dayKey: '2026-06-11',
      }),
    ])
  })

  it('a change that lands on a live series with no scope word: MEW asks how far first, so it is worked out at the pick', () => {
    const series = [
      block({
        id: 's1',
        title: 'Personal time',
        recurringBlockId: 'r',
        startMin: 7 * 60,
        endMin: 9 * 60,
      }),
      block({
        id: 's2',
        title: 'Personal time',
        recurringBlockId: 'r',
        dayKey: WED,
        startMin: 7 * 60,
        endMin: 9 * 60,
      }),
    ]
    for (const r of [
      'rename personal time to quiet hour',
      'remove personal time today',
      'split personal time around 7:30-8:00',
    ])
      expect(replyPreview(series, r, TUE)).toMatchObject({ ghosts: [], unresolved: true })
    /* with the scope word, the reach is known and drawn */
    expect(
      replyPreview(series, 'rename personal time to quiet hour for the whole series', TUE).touches
    ).toEqual([
      { blockId: 's1', label: 'renamed to quiet hour' },
      { blockId: 's2', label: 'renamed to quiet hour' },
    ])
  })

  it('the replies that leave the week as it is stay unmarked', () => {
    for (const r of [
      'show me today',
      'what is free tomorrow?',
      'remind me to call the bank',
      'remember I like mornings for paperwork',
      'plan my week',
    ])
      expect(replyPreview(week, r, TUE)).toEqual(noChangePreview(TODAY))
  })
})
