/* PLANNER slice 6: proposeDay (domain/dayProposal.ts). The owner's standing
   shapes resolve around the day's meetings, the meal scaffold fills in over
   the day as it would be, and a day over its maximums names what it would
   shorten. Pure: nothing here changes the week. Fixtures use the neutral
   scenario: paperwork, personal time, partner time. */

import { describe, expect, it } from 'vitest'
import type { Block, PrefPayload, PrefSpec } from '../types'
import { DEFAULT_SUSTENANCE_MEALS } from '../types'
import { otherShapes, piecesLine, proposeDay, type DayCtx } from '../dayProposal'
import { scaffoldDay } from '../sustenance'
import { priorityPref } from '../planPrefs'
import { move, roll } from '../week'

const TUE = '2026-06-09' // a Tuesday
const SAT = '2026-06-13'
const HOURS = { startMin: 9 * 60, endMin: 22 * 60 + 30 }
const ctx = (over: Partial<DayCtx> = {}): DayCtx => ({
  todayKey: TUE,
  nowMin: 8 * 60,
  hours: HOURS,
  meals: DEFAULT_SUSTENANCE_MEALS,
  ...over,
})
const rule = (kind: PrefPayload['kind'], match: string, spec: PrefSpec): PrefPayload => ({
  kind,
  match,
  value: match,
  stated: match,
  spec,
})
const lunchShape = rule('flex', 'lunch', {
  t: 'flex',
  minMin: 45,
  maxMin: 60,
  earliestStartMin: 11 * 60,
  latestStartMin: 13 * 60 + 30,
})
function block(over: Partial<Block>): Block {
  return {
    id: over.id ?? 'x',
    title: 'Paperwork',
    tag: 'work',
    dayKey: TUE,
    startMin: 9 * 60,
    endMin: 10 * 60,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
  }
}
const meeting = (startMin: number, endMin: number, dayKey = TUE) =>
  block({
    id: `m-${startMin}`,
    title: 'Team meeting',
    dayKey,
    startMin,
    endMin,
    external: { calId: 'cal', eventId: `e-${startMin}` },
  })
const spans = (pieces: { title: string; startMin: number; endMin: number }[]) =>
  pieces.map((x) => [x.title, x.startMin, x.endMin])

describe('proposeDay — the day against its calendar', () => {
  it('meeting 12:00-13:30 puts lunch at 11:00', () => {
    const p = proposeDay([meeting(12 * 60, 13 * 60 + 30)], TUE, [lunchShape], ctx())!
    const lunch = p.recommended.pieces.filter((x) => /lunch/i.test(x.title))
    expect(spans(lunch)).toEqual([['Lunch', 11 * 60, 12 * 60]])
    /* the owner's lunch shape stands in for the scaffold's lunch, and dinner still comes */
    expect(p.recommended.pieces.map((x) => x.title)).toContain('Dinner')
    const ghost = p.recommended.preview.ghosts.find((g) => g.title === 'Lunch')!
    expect(ghost).toMatchObject({ kind: 'add', dayKey: TUE, startMin: 11 * 60, endMin: 12 * 60 })
    expect(ghost.range).toEqual({
      earliestStartMin: 11 * 60,
      latestStartMin: 13 * 60 + 30,
      minMin: 45,
      maxMin: 60,
    })
  })

  it('a float is offered where the day has room, and says when it moved', () => {
    const float = rule('float', 'evening', {
      t: 'float',
      startMin: 19 * 60,
      endMin: 21 * 60,
      uses: ['personal time', 'partner time'],
    })
    const free = proposeDay([], TUE, [float], ctx({ meals: null }))!
    expect(spans(free.recommended.pieces)).toEqual([
      ['Personal time or partner time', 19 * 60, 21 * 60],
    ])
    expect(free.recommended.preview.ghosts[0].float).toEqual({
      uses: ['personal time', 'partner time'],
    })
    expect(free.recommended.preview.notes).toEqual([])
    /* 19:00-20:00 is held: the nearest room of two hours inside the hours */
    const held = proposeDay([meeting(19 * 60, 20 * 60)], TUE, [float], ctx({ meals: null }))!
    expect(spans(held.recommended.pieces)).toEqual([
      ['Personal time or partner time', 20 * 60, 22 * 60],
    ])
    expect(held.recommended.preview.notes).toEqual([
      {
        kind: 'window',
        text: 'Personal time or partner time holds 20:00–22:00, the nearest room to your 19:00',
      },
    ])
    /* a use the owner set for the day names the block */
    const sat = proposeDay(
      [],
      SAT,
      [
        rule('float', 'evening', {
          ...(float.spec as object),
          useByDay: { sat: 'partner time' },
        } as PrefSpec),
      ],
      ctx({ meals: null })
    )!
    expect(spans(sat.recommended.pieces)).toEqual([['Partner time', 19 * 60, 21 * 60]])
    expect(sat.recommended.preview.ghosts[0].float).toBeUndefined()
  })

  it('a day over its maximum names what it would shorten, the lowest priority first', () => {
    const hours = { startMin: 9 * 60, endMin: 18 * 60 }
    const prefs = [
      priorityPref('paperwork', 1, 'paperwork first'),
      rule('flex', 'paperwork', {
        t: 'flex',
        minMin: 60,
        maxMin: 90,
        earliestStartMin: 15 * 60,
        latestStartMin: 15 * 60,
      }),
      rule('flex', 'personal time', {
        t: 'flex',
        minMin: 30,
        maxMin: 120,
        earliestStartMin: 16 * 60 + 30,
        latestStartMin: 16 * 60 + 30,
      }),
    ]
    /* 9:00-15:00 held: 180 min left, asked for 90 + 120 at the most → 30 over */
    const p = proposeDay([meeting(9 * 60, 15 * 60)], TUE, prefs, ctx({ hours, meals: null }))!
    expect(p.fit.overAtMaxMin).toBe(30)
    expect(p.recommended.preview.notes).toEqual([
      {
        kind: 'length',
        text: 'personal time runs 1h 30m instead of 2h so the day fits',
        minutes: 30,
      },
    ])
    expect(spans(p.recommended.pieces)).toEqual([
      ['Paperwork', 15 * 60, 16 * 60 + 30],
      ['Personal time', 16 * 60 + 30, 18 * 60],
    ])
  })

  it('with no planner prefs, the proposal is the meal scaffold the morning used to place', () => {
    const day = [block({ id: 'pw', startMin: 9 * 60, endMin: 11 * 60 })]
    const p = proposeDay(day, TUE, [], ctx())!
    const scaffold = scaffoldDay(day, TUE, {
      prefs: [],
      meals: DEFAULT_SUSTENANCE_MEALS,
      nowMin: 8 * 60,
    })
    expect(spans(p.recommended.pieces)).toEqual(
      scaffold
        .map((m) => [m.title, m.startMin, m.startMin + m.durationMin])
        .sort((a, b) => (a[1] as number) - (b[1] as number))
    )
    expect(p.alternates).toEqual([])
    expect(p.recommended.preview.fit?.line).toBe(p.fit.line)
    expect(piecesLine(p.recommended.pieces)).toBe(
      'breather 11:00–11:15 · lunch 12:00–12:45 · dinner 18:30–19:30'
    )
  })

  it('offers its minimums and the meals alone as the other days', () => {
    const shape = rule('flex', 'personal time', {
      t: 'flex',
      minMin: 30,
      maxMin: 90,
      earliestStartMin: 20 * 60,
      latestStartMin: 21 * 60,
    })
    const p = proposeDay([], TUE, [shape], ctx())!
    expect(p.alternates.map((a) => a.label)).toEqual(['at your minimums', 'meals only'])
    const at = (o: { pieces: { title: string; startMin: number; endMin: number }[] }) =>
      o.pieces.find((x) => x.title === 'Personal time')
    expect(at(p.recommended)).toMatchObject({ startMin: 20 * 60, endMin: 21 * 60 + 30 })
    expect(at(p.alternates[0])).toMatchObject({ startMin: 20 * 60, endMin: 20 * 60 + 30 })
    expect(at(p.alternates[1])).toBeUndefined()
  })

  it('a stated meal shape holds in every alternate: "meals only" keeps lunch inside 11:00-13:30', () => {
    const shape = rule('flex', 'personal time', {
      t: 'flex',
      minMin: 30,
      maxMin: 90,
      earliestStartMin: 20 * 60,
      latestStartMin: 21 * 60,
    })
    const p = proposeDay([meeting(12 * 60, 13 * 60 + 30)], TUE, [lunchShape, shape], ctx())!
    expect(p.alternates.map((a) => a.label)).toEqual(['at your minimums', 'meals only'])
    const lunchOf = (o: { pieces: { title: string; startMin: number; endMin: number }[] }) =>
      spans(o.pieces.filter((x) => x.title === 'Lunch'))
    expect(lunchOf(p.recommended)).toEqual([['Lunch', 11 * 60, 12 * 60]])
    /* meals only: the stated shape at its shortest, inside the window the owner gave */
    expect(lunchOf(p.alternates[1])).toEqual([['Lunch', 11 * 60, 11 * 60 + 45]])
    expect(p.alternates[1].pieces.map((x) => x.title)).not.toContain('Personal time')
  })

  it('a day that already holds what its rules and meals ask of it has nothing to propose', () => {
    const fed = [
      block({ id: 'l', title: 'Lunch', tag: 'private', startMin: 12 * 60, endMin: 12 * 60 + 45 }),
      block({ id: 'd', title: 'Dinner', tag: 'private', startMin: 19 * 60, endMin: 20 * 60 }),
    ]
    expect(proposeDay(fed, TUE, [], ctx())).toBeNull()
    expect(proposeDay([], TUE, [], ctx({ meals: null }))).toBeNull()
  })
})

/* Task 84: a day a shape set. Its pieces are the blocks a shape laid
   (`setBy`), still ahead, named as a piece of a shape; the planner reads
   them as movable and gives the shapes other than the one they make. The
   owner's blocks stay put, also one of theirs MEW rolled onto the day
   (a roll writes `estimateSource: 'mew'`). Two flex rules, so the day has
   other shapes with or without its lunch. */
describe('otherShapes — a set day', () => {
  const personalShape = rule('flex', 'personal time', {
    t: 'flex',
    minMin: 30,
    maxMin: 90,
    earliestStartMin: 20 * 60,
    latestStartMin: 21 * 60,
  })
  const rules = [lunchShape, personalShape]
  const day = [meeting(12 * 60, 13 * 60 + 30)]
  /* a shape's pieces, as setting it lays them */
  const lay = (pieces: { title: string; tag: Block['tag']; startMin: number; endMin: number }[]) =>
    pieces.map((x, i) =>
      block({
        id: `set-${i}`,
        title: x.title,
        tag: x.tag,
        startMin: x.startMin,
        endMin: x.endMin,
        estimateSource: 'mew',
        setBy: 'shape',
      })
    )
  const first = proposeDay(day, TUE, rules, ctx())!
  const set = lay(first.recommended.pieces)
  /* the same block, placed by the owner: no mark */
  const owners = ({ setBy: _laid, ...b }: Block): Block => ({ ...b, estimateSource: 'user' })
  const ids = (bs: readonly Block[]) => bs.map((b) => b.id)
  const overlaps = (o: { preview: { ghosts: { startMin: number; endMin: number }[] } }, b: Block) =>
    o.preview.ghosts.some((g) => g.startMin < b.endMin && b.startMin < g.endMin)

  it('gives the shapes the set one is not, with the pieces it set', () => {
    const o = otherShapes([...day, ...set], TUE, rules, ctx())!
    expect(o.set.map((b) => b.id)).toEqual(set.map((b) => b.id))
    expect(o.shapes.map((s) => s.id)).toEqual(first.alternates.map((a) => a.id))
    expect(o.shapes.length).toBeGreaterThan(0)
  })

  it("leaves the owner's blocks out of the set, a piece's name included", () => {
    expect(otherShapes([...day, ...set.map(owners)], TUE, rules, ctx())).toBeNull()
    /* the owner's own lunch stays theirs; MEW's other pieces are still the set */
    const mixed = set.map((b) => (b.title === 'Lunch' ? owners(b) : b))
    const o = otherShapes([...day, ...mixed], TUE, rules, ctx())
    expect(o, 'the day still has other shapes').not.toBeNull()
    expect(ids(o!.set)).toEqual(ids(set.filter((b) => b.title !== 'Lunch')))
  })

  it('leaves a piece already under way where it is', () => {
    /* at 11:30 the 11:00 lunch has started: it is no longer the planner's to move */
    const o = otherShapes([...day, ...set], TUE, rules, ctx({ nowMin: 11 * 60 + 30 }))
    expect(o, 'the day still has other shapes').not.toBeNull()
    expect(ids(o!.set)).toEqual(ids(set.filter((b) => b.title !== 'Lunch')))
  })

  it('gives nothing when the day holds no set piece: none at all, or only on another day', () => {
    expect(otherShapes(day, TUE, rules, ctx())).toBeNull()
    const elsewhere = set.map((b) => ({ ...b, dayKey: SAT }))
    expect(otherShapes([...day, ...elsewhere], TUE, rules, ctx())).toBeNull()
  })

  it("an owner's block MEW rolled onto the day, under a name no shape uses, stands in every shape's draw", () => {
    /* rolled to 20:00 before the day was set, so the set drew around it */
    const deck = block({
      id: 'deck',
      title: 'Q3 deck',
      startMin: 20 * 60,
      endMin: 21 * 60,
      estimateSource: 'mew',
    })
    const around = proposeDay([...day, deck], TUE, rules, ctx())!
    expect(overlaps(around.recommended, deck), 'the set drew around it').toBe(false)
    const o = otherShapes([...day, deck, ...lay(around.recommended.pieces)], TUE, rules, ctx())
    expect(o, 'the day still has other shapes').not.toBeNull()
    expect(ids(o!.set)).not.toContain('deck')
    expect(o!.shapes.filter((s) => overlaps(s, deck)).map((s) => s.id)).toEqual([])
  })

  it("an owner's lunch MEW rolled onto the day stays out of the set", () => {
    const lunch = block({
      id: 'own-lunch',
      title: 'Lunch',
      tag: 'private',
      startMin: 11 * 60,
      endMin: 12 * 60,
      estimateSource: 'mew',
    })
    const around = proposeDay([...day, lunch], TUE, rules, ctx())!
    const laid = lay(around.recommended.pieces)
    const o = otherShapes([...day, lunch, ...laid], TUE, rules, ctx())
    expect(o, 'the day still has other shapes').not.toBeNull()
    expect(ids(o!.set)).not.toContain('own-lunch')
    expect(ids(o!.set)).toEqual(ids(laid))
  })

  it('a piece a shape laid on another day, carried here by a roll, stays out of the set and stands in every shape’s draw', () => {
    /* Monday's shape laid a lunch; a carry rolls it to Tuesday 11:00 */
    const MON = '2026-06-08'
    const monday = lay(first.recommended.pieces).map((b) => ({
      ...b,
      id: `mon-${b.id}`,
      dayKey: MON,
    }))
    const monLunch = monday.find((b) => b.title === 'Lunch')
    expect(monLunch?.setBy, "Monday's lunch is a laid piece").toBe('shape')
    const { blocks: carriedWeek, rolled } = roll(monday, monLunch!.id, TUE, 11 * 60)
    const carried = rolled!
    expect(carried.dayKey, 'carried to Tuesday').toBe(TUE)
    /* Tuesday's own shape was set around it */
    const around = proposeDay([...day, carried], TUE, rules, ctx())!
    expect(overlaps(around.recommended, carried), 'the set drew around it').toBe(false)
    const laid = lay(around.recommended.pieces)
    const o = otherShapes([...day, ...carriedWeek, ...laid], TUE, rules, ctx())
    expect(o, 'the day still has other shapes').not.toBeNull()
    expect(ids(o!.set)).toEqual(ids(laid))
    expect(o!.shapes.filter((s) => overlaps(s, carried)).map((s) => s.id)).toEqual([])
  })

  it('a piece a shape laid on another day, moved here, stays out of the set and stands in every shape’s draw', () => {
    /* Monday's shape laid a lunch; the owner moves it to Tuesday 11:00 */
    const MON = '2026-06-08'
    const monday = lay(first.recommended.pieces).map((b) => ({
      ...b,
      id: `mon-${b.id}`,
      dayKey: MON,
    }))
    const monLunch = monday.find((b) => b.title === 'Lunch')
    expect(monLunch?.setBy, "Monday's lunch is a laid piece").toBe('shape')
    const movedWeek = move(monday, monLunch!.id, TUE, 11 * 60)
    const moved = movedWeek.find((b) => b.id === monLunch!.id)!
    expect(moved.dayKey, 'moved to Tuesday').toBe(TUE)
    /* Tuesday's own shape was set around it */
    const around = proposeDay([...day, moved], TUE, rules, ctx())!
    expect(overlaps(around.recommended, moved), 'the set drew around it').toBe(false)
    const laid = lay(around.recommended.pieces)
    const o = otherShapes([...day, ...movedWeek, ...laid], TUE, rules, ctx())
    expect(o, 'the day still has other shapes').not.toBeNull()
    expect(ids(o!.set)).toEqual(ids(laid))
    expect(o!.shapes.filter((s) => overlaps(s, moved)).map((s) => s.id)).toEqual([])
  })

  it('a piece moved within its own day is still one of the set', () => {
    const personal = set.find((b) => b.title.toLowerCase() === 'personal time')!
    expect(personal, 'the set day has its personal time').toBeDefined()
    const later = move(set, personal.id, TUE, personal.startMin + 15)
    expect(later.find((b) => b.id === personal.id)?.setBy, 'still marked').toBe('shape')
    const o = otherShapes([...day, ...later], TUE, rules, ctx())
    expect(o, 'the day still has other shapes').not.toBeNull()
    expect(ids(o!.set)).toContain(personal.id)
  })

  it('a piece rolled later the same day is still one of the set', () => {
    /* an interrupted piece's rest, or the close-loop carry into the evening */
    const personal = set.find((b) => b.title.toLowerCase() === 'personal time')!
    const { blocks: later, rolled } = roll(set, personal.id, TUE, personal.startMin + 30)
    expect(rolled?.setBy, 'still marked').toBe('shape')
    const o = otherShapes([...day, ...later], TUE, rules, ctx())
    expect(o, 'the day still has other shapes').not.toBeNull()
    expect(ids(o!.set)).toContain(rolled!.id)
  })

  it('a laid piece the owner renamed, still marked, stays out of the set and stands in every shape’s draw', () => {
    /* Personal time, renamed "Reading" where it was laid */
    const personal = set.find((b) => b.title.toLowerCase() === 'personal time')
    expect(personal, 'the set day has its personal time').toBeDefined()
    const reading: Block = { ...personal!, title: 'Reading' }
    expect(reading.setBy, 'still marked').toBe('shape')
    /* a draw with it out lays personal time across it */
    expect(overlaps(first.recommended, reading), 'the first draw lays across it').toBe(true)
    const renamed = set.map((b) => (b.id === reading.id ? reading : b))
    const o = otherShapes([...day, ...renamed], TUE, rules, ctx())
    expect(o, 'the day still has other shapes').not.toBeNull()
    expect(ids(o!.set)).toEqual(ids(set.filter((b) => b.id !== reading.id)))
    expect(o!.shapes.filter((s) => overlaps(s, reading)).map((s) => s.id)).toEqual([])
  })
})
