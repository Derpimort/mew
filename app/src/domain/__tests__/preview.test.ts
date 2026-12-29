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
  noChangePreview,
  previewOf,
  replyPreview,
  scenarioPreview,
  type OptionPreview,
} from '../preview'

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

  it('an acknowledgment changes nothing', () => {
    expect(replyPreview(week, 'ok, keep both as they are', TUE).ghosts).toEqual([])
    expect(replyPreview(week, 'ok, leave them as they are', TUE).ghosts).toEqual([])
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
