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
