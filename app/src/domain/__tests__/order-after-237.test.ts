/* Task 237 (PLANNER follow-up): "X after Y" says true words when Y ends at
   the end of the owner's hours, the mirror of task 83's "before" lines
   (order-before-83.test.ts). Pure, keyless.

   With no slot after Y inside the owner's hours, X goes where it fits and
   the line says why the order gives way. Y that ends as the owner's hours
   end, or after them, has no hours after it, and free time after Y that is
   shorter than X is not full either: each line says what is so. A day whose
   hours after Y are held by blocks keeps the "full" words. Only the line
   changes: the slots, their times and their scores stay as they were.
   Neutral fixtures: a Tuesday, a run on Sunday; the owner's hours are
   8:00 to 22:30 unless a row sets its own. */

import { describe, expect, it } from 'vitest'
import type { Block, PlannableHours, PrefPayload, Tag } from '../types'
import { scoreSlots } from '../scheduler'

const TODAY = '2026-06-09' // a Tuesday
const SUN = '2026-06-14'

let n = 0
const block = (day: string, title: string, tag: Tag, startMin: number, min: number): Block => ({
  id: `b${n++}`,
  title,
  tag,
  dayKey: day,
  startMin,
  endMin: startMin + min,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
})

const AFTER_RUN: PrefPayload = {
  kind: 'ordering',
  match: 'stretch',
  value: 'after run',
  stated: 'stretch after run',
  source: 'stated',
}

const STRETCH = { title: 'stretch', tag: 'health' as Tag, durationMin: 30 }
const slotsWith = (blocks: Block[], prefs: PrefPayload[], hours?: PlannableHours) =>
  scoreSlots(
    blocks,
    STRETCH,
    TODAY,
    9 * 60 + 40,
    prefs,
    undefined,
    undefined,
    undefined,
    undefined,
    hours
  )
const pickOn = (day: string, blocks: Block[], prefs: PrefPayload[], hours?: PlannableHours) =>
  slotsWith(blocks, prefs, hours).find((c) => c.dayKey === day)
const lines = (c: { notes?: { text: string }[] } | undefined) => (c?.notes ?? []).map((x) => x.text)

const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/gi

/* each Sunday a row reads: the run, and the line its stretch carries */
const CLOSES = () => [block(SUN, 'run', 'health', 21 * 60 + 30, 60)] // 21:30–22:30
const PAST = () => [block(SUN, 'run', 'health', 22 * 60, 60)] // 22:00–23:00
const SHORT = () => [block(SUN, 'run', 'health', 21 * 60 + 10, 60)] // 21:10–22:10

describe('task 237: "X after Y" says true words when Y ends at the end of the owner’s hours (pure)', () => {
  it('a Y that ends as the owner’s hours end: X goes where it fits, and the line says Y closes them', () => {
    const pick = pickOn(SUN, CLOSES(), [AFTER_RUN])!
    expect(pick.endMin, '(precondition) X lands before the run').toBeLessThanOrEqual(21 * 60 + 30)
    expect('after' in pick, '(precondition) the order gives way that day').toBe(false)
    expect(pick.notes, 'the line says the run closes the owner’s hours').toContainEqual({
      kind: 'order',
      text: 'before run, since run closes your hours',
    })
    expect(
      lines(pick).some((t) => t.includes('are full')),
      'there are no hours after it'
    ).toBe(false)
  })

  it('the owner’s own hours decide it: with hours that end at 21:00, a run to 21:00 closes them', () => {
    const run = [block(SUN, 'run', 'health', 20 * 60, 60)] // 20:00–21:00
    const own = { startMin: 8 * 60, endMin: 21 * 60 }
    expect(
      pickOn(SUN, run, [AFTER_RUN], own)!.notes,
      'the line reads the owner’s hours'
    ).toContainEqual({ kind: 'order', text: 'before run, since run closes your hours' })
    /* the same run with the default hours, to 22:30, has room after it: the order holds */
    expect(pickOn(SUN, run, [AFTER_RUN])).toMatchObject({ startMin: 21 * 60, after: 'run' })
  })

  it('a Y that ends after the owner’s hours end: the line says when Y ends', () => {
    const pick = pickOn(SUN, PAST(), [AFTER_RUN])!
    expect('after' in pick, '(precondition) the order gives way that day').toBe(false)
    expect(pick.notes, 'the line says the run ends after the owner’s hours').toContainEqual({
      kind: 'order',
      text: 'before run, since run ends at 23:00, after your hours end',
    })
    expect(lines(pick).some((t) => t.includes('are full'))).toBe(false)
  })

  it('free time after Y that is shorter than X: the line says when Y ends and how much is left', () => {
    /* a run to 22:10: twenty free minutes to 22:30, a 30-minute stretch */
    const pick = pickOn(SUN, SHORT(), [AFTER_RUN])!
    expect('after' in pick, '(precondition) the order gives way that day').toBe(false)
    expect(pick.notes, 'the line says the twenty minutes left').toContainEqual({
      kind: 'order',
      text: 'before run, since run ends at 22:10, 20 min before your hours end',
    })
    expect(lines(pick).some((t) => t.includes('are full'))).toBe(false)
  })

  /* "full" is the scheduler's own word for no room: a block MEW looks past
     when it looks for room leaves the time after Y free */
  const LOOKED_PAST: [string, Partial<Pick<Block, 'optional' | 'status'>>][] = [
    ['an optional block', { optional: true }],
    ['a block already done', { status: 'done' }],
  ]
  it.each(LOOKED_PAST)(
    'free time after Y that holds only %s: the line says when Y ends and how much is left',
    (_what, as) => {
      const read = { ...block(SUN, 'read', 'private', 22 * 60 + 10, 20), ...as }
      const pick = pickOn(SUN, [...SHORT(), read], [AFTER_RUN])!
      expect('after' in pick, '(precondition) the order gives way that day').toBe(false)
      expect(pick.notes).toContainEqual({
        kind: 'order',
        text: 'before run, since run ends at 22:10, 20 min before your hours end',
      })
      expect(lines(pick).some((t) => t.includes('are full'))).toBe(false)
    }
  )

  it('(guard) hours after Y that blocks hold keep the "full" words', () => {
    /* a film holds the owner's hours from the run's end to 22:30 */
    const film = [
      block(SUN, 'run', 'health', 18 * 60, 60),
      block(SUN, 'film', 'private', 19 * 60, 3 * 60 + 30),
    ]
    expect(pickOn(SUN, film, [AFTER_RUN])!.notes).toContainEqual({
      kind: 'order',
      text: 'before run, since your hours after it are full',
    })
    /* an optional block that is a calendar event holds its time */
    const event = {
      ...block(SUN, 'dentist', 'private', 22 * 60 + 10, 20),
      optional: true,
      external: { calId: 'family', eventId: 'dentist' },
    }
    expect(pickOn(SUN, [...SHORT(), event], [AFTER_RUN])!.notes).toContainEqual({
      kind: 'order',
      text: 'before run, since your hours after it are full',
    })
  })

  it('(guard) only the line changes: each day’s slots, times and scores are the ones MEW finds with no order', () => {
    const bare = <C extends object>(c: C) => ({ ...c, notes: undefined })
    for (const blocks of [CLOSES(), PAST(), SHORT()])
      expect(slotsWith(blocks, [AFTER_RUN]).map(bare)).toEqual(slotsWith(blocks, []).map(bare))
  })

  it('(guard) every line the "after" order says when it gives way is positive', () => {
    for (const blocks of [CLOSES(), PAST(), SHORT()])
      for (const line of lines(pickOn(SUN, blocks, [AFTER_RUN])))
        expect(line.match(NEGATION), line).toBeNull()
  })
})

/* Review round 1, m1: the line that gives the room on the order's side says
   so only when that room, measured as MEW measures room, is shorter than X.
   A calendar Y keeps the owner's meeting buffer on both sides (busySpan), so
   the room starts at its buffer's end ("after") or ends at its buffer's start
   ("before"), and the line names the buffer. When the room fits X, the line
   names what kept the order's side: X's own deadline. */
describe('task 237, m1: the room beside Y as MEW measures it', () => {
  const ranked = (
    blocks: Block[],
    prefs: PrefPayload[],
    q: typeof STRETCH & { due?: number } = STRETCH,
    bufferMin = 0
  ) => scoreSlots(blocks, q, TODAY, 9 * 60 + 40, prefs, undefined, undefined, undefined, bufferMin)
  const order = (value: string): PrefPayload => ({
    kind: 'ordering',
    match: 'stretch',
    value,
    stated: `stretch ${value}`,
    source: 'stated',
  })
  const calendar = (b: Block): Block => ({ ...b, external: { calId: 'work', eventId: b.title } })

  it('"after": a calendar Y with a 15 min buffer leaves 25 min after it, and the line names the buffer', () => {
    /* yoga 21:00–21:50 from the calendar; with the buffer MEW keeps room from 22:05 */
    const yoga = [calendar(block(SUN, 'yoga', 'health', 21 * 60, 50))]
    const pick = ranked(yoga, [order('after yoga')], STRETCH, 15).find((c) => c.dayKey === SUN)!
    expect('after' in pick, '(precondition) the order gives way that day').toBe(false)
    expect(pick.notes, 'the line gives the room as MEW measured it').toContainEqual({
      kind: 'order',
      text: 'before yoga, since its 15 min meeting buffer ends at 22:05, 25 min before your hours end',
    })
  })

  it('"before": a calendar Y with a 15 min buffer leaves 20 min before it, and the line names the buffer', () => {
    /* yoga 8:35–9:35 from the calendar; with the buffer the room before it ends at 8:20 */
    const yoga = [calendar(block(SUN, 'yoga', 'health', 8 * 60 + 35, 60))]
    const pick = ranked(yoga, [order('before yoga')], STRETCH, 15).find((c) => c.dayKey === SUN)!
    expect('before' in pick, '(precondition) the order gives way that day').toBe(false)
    expect(pick.notes, 'the line gives the room as MEW measured it').toContainEqual({
      kind: 'order',
      text: 'after yoga, since its 15 min meeting buffer starts at 8:20, 20 min into your hours',
    })
  })

  it('a deadline that ends before the room after Y does: the line names the deadline', () => {
    /* today's run ends at 21:00 and the hours run to 22:30, but stretch is due by 21:15 */
    const run = [block(TODAY, 'run', 'health', 20 * 60, 60)]
    const pick = ranked(run, [order('after run')], { ...STRETCH, due: 21 * 60 + 15 }).find(
      (c) => c.dayKey === TODAY
    )!
    expect(pick.endMin, '(precondition) X ends by its deadline').toBeLessThanOrEqual(21 * 60 + 15)
    expect('after' in pick, '(precondition) the order gives way that day').toBe(false)
    expect(pick.notes, 'the line names the deadline').toContainEqual({
      kind: 'order',
      text: 'before run, since stretch is due by 21:15',
    })
  })

  /* review round 2, n2: a time that belongs to the buffer is the buffer's,
     so the buffer is the subject; each line the reader says with a buffer */
  const BUFFERED: [string, string, number, number, string, string][] = [
    [
      'opens the owner’s hours',
      SUN,
      8 * 60 + 15,
      60,
      'before yoga',
      'after yoga, since its 15 min meeting buffer opens your hours',
    ],
    [
      'starts before the owner’s hours',
      SUN,
      8 * 60 + 10,
      60,
      'before yoga',
      'after yoga, since its 15 min meeting buffer starts at 7:55, before your hours start',
    ],
    [
      'starts too soon today',
      TODAY,
      10 * 60 + 20,
      60,
      'before yoga',
      'after yoga, since its 15 min meeting buffer starts at 10:05 today',
    ],
    [
      'closes the owner’s hours',
      SUN,
      21 * 60,
      75,
      'after yoga',
      'before yoga, since its 15 min meeting buffer closes your hours',
    ],
    [
      'ends after the owner’s hours',
      SUN,
      21 * 60 + 30,
      50,
      'after yoga',
      'before yoga, since its 15 min meeting buffer ends at 22:35, after your hours end',
    ],
  ]
  it.each(BUFFERED)(
    'a calendar Y whose 15 min buffer %s: the line makes the buffer its subject',
    (_what, day, startMin, min, value, text) => {
      const yoga = [calendar(block(day, 'yoga', 'health', startMin, min))]
      const pick = ranked(yoga, [order(value)], STRETCH, 15).find((c) => c.dayKey === day)!
      expect(value.split(' ')[0] in pick, '(precondition) the order gives way that day').toBe(false)
      expect(pick.notes, 'the buffer is the subject of its own time').toContainEqual({
        kind: 'order',
        text,
      })
      expect(text.match(NEGATION)).toBeNull()
    }
  )

  it('(guard) MEW’s own Y keeps no buffer: with the same 15 min, the room after it fits X and the order holds', () => {
    const yoga = [block(SUN, 'yoga', 'health', 21 * 60, 50)]
    const pick = ranked(yoga, [order('after yoga')], STRETCH, 15).find((c) => c.dayKey === SUN)!
    expect(pick).toMatchObject({ after: 'yoga' })
    expect(pick.startMin).toBeGreaterThanOrEqual(21 * 60 + 50)
  })

  it('(guard) every new line is positive', () => {
    const lines = [
      ...ranked(
        [calendar(block(SUN, 'yoga', 'health', 21 * 60, 50))],
        [order('after yoga')],
        STRETCH,
        15
      ),
      ...ranked(
        [calendar(block(SUN, 'yoga', 'health', 8 * 60 + 35, 60))],
        [order('before yoga')],
        STRETCH,
        15
      ),
      ...ranked([block(TODAY, 'run', 'health', 20 * 60, 60)], [order('after run')], {
        ...STRETCH,
        due: 21 * 60 + 15,
      }),
    ].flatMap((c) => (c.notes ?? []).map((x) => x.text))
    for (const line of lines) expect(line.match(NEGATION), line).toBeNull()
  })
})
