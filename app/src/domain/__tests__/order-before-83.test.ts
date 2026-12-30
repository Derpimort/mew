/* Task 83 (PLANNER follow-up): "X before Y" is placed, the way PLANNER 8
   places "X after Y" (learn-priorities.test.ts, round 3). Pure, keyless.

   On a day that holds Y, X goes into the last fitting slot that ends by the
   time Y starts, and the reply says why. A time the owner names for X that
   runs into Y holds, and the line says so. A day without Y places X as usual.
   With no room before Y inside the owner's hours, X goes where it fits, and
   the line says the order gives way. Blocks already on the week keep their
   times. Today, when the clock leaves too little time before Y, the line
   says when Y is, since those hours have passed rather than filled (review
   M1). A Y at the start of the owner's hours, or ahead of them, has no
   hours before it, and free hours before Y that are shorter than X are not
   full either: each line says what is so (review round 2, M1). Neutral
   fixtures: a Tuesday, a run on Sunday. */

import { describe, expect, it } from 'vitest'
import type { Block, PrefPayload, Tag } from '../types'
import { orderFor, orderGivesWay } from '../plannerTerms'
import { scoreSlots } from '../scheduler'

const TODAY = '2026-06-09' // a Tuesday
const WED = '2026-06-10'
const SAT = '2026-06-13'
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

const BEFORE_RUN: PrefPayload = {
  kind: 'ordering',
  match: 'stretch',
  value: 'before run',
  stated: 'stretch before run',
  source: 'stated',
}
const AFTER_RUN: PrefPayload = {
  kind: 'ordering',
  match: 'stretch',
  value: 'after run',
  stated: 'stretch after run',
  source: 'stated',
}

const STRETCH = { title: 'stretch', tag: 'health' as Tag, durationMin: 30 }
const slotsWith = (blocks: Block[], prefs: PrefPayload[]) =>
  scoreSlots(blocks, STRETCH, TODAY, 9 * 60 + 40, prefs)
const pickOn = (day: string, blocks: Block[], prefs: PrefPayload[]) =>
  slotsWith(blocks, prefs).find((c) => c.dayKey === day)

const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/gi

describe('task 83: a kept "X before Y" in placement (pure)', () => {
  it('reads a "before" order as it reads an "after" one', () => {
    expect(orderFor('stretch', [BEFORE_RUN])).toEqual({ match: 'stretch', before: 'run' })
    /* the "after" order reads as it did */
    expect(orderFor('stretch', [AFTER_RUN])).toEqual({ match: 'stretch', after: 'run' })
    /* Y itself has nothing to precede */
    expect(orderFor('run', [BEFORE_RUN])).toBeNull()
    /* the rulebook comes newest first: the newest order for X holds */
    expect(orderFor('stretch', [BEFORE_RUN, AFTER_RUN])).toEqual({
      match: 'stretch',
      before: 'run',
    })
  })

  it('on a day that holds Y, MEW picks the last fitting slot that ends as Y starts, and says why', () => {
    const blocks = [block(SUN, 'run', 'health', 18 * 60, 60)]
    expect(pickOn(SUN, blocks, [BEFORE_RUN])).toMatchObject({
      startMin: 17 * 60 + 30,
      endMin: 18 * 60,
      why: 'before run, as you prefer',
      before: 'run',
    })
    /* the slots after the run step aside that day */
    expect(
      slotsWith(blocks, [BEFORE_RUN]).filter((c) => c.dayKey === SUN && c.endMin > 18 * 60)
    ).toEqual([])
    /* the day ranks as it did: its best score moves to the slot before Y */
    const plain = slotsWith(blocks, []).filter((c) => c.dayKey === SUN)
    expect(pickOn(SUN, blocks, [BEFORE_RUN])!.score).toBe(Math.max(...plain.map((c) => c.score)))
  })

  it('a day without Y places X as usual', () => {
    const blocks = [block(SUN, 'run', 'health', 18 * 60, 60)]
    const day = (prefs: PrefPayload[]) => slotsWith(blocks, prefs).filter((c) => c.dayKey === SAT)
    expect(day([BEFORE_RUN])).toEqual(day([]))
    expect(day([BEFORE_RUN]).some((c) => 'before' in c)).toBe(false)
  })

  it('with no room before Y inside the owner’s hours, X goes where it fits and says the order gives way', () => {
    /* a call holds the owner's hours from their 8:00 start to an 11:00 run */
    const blocks = [
      block(SUN, 'call', 'work', 8 * 60, 3 * 60),
      block(SUN, 'run', 'health', 11 * 60, 60),
    ]
    const pick = pickOn(SUN, blocks, [BEFORE_RUN])!
    expect(pick.startMin).toBeGreaterThanOrEqual(12 * 60)
    expect('before' in pick).toBe(false)
    expect(pick.notes).toContainEqual({
      kind: 'order',
      text: 'after run, since your hours before it are full',
    })
  })

  it('a Y at the start of the owner’s hours, or ahead of them: the line says so, as there are no hours before it', () => {
    /* the owner's hours start at 8:00 */
    const opens = pickOn(SUN, [block(SUN, 'run', 'health', 8 * 60, 60)], [BEFORE_RUN])!
    expect(opens.startMin).toBeGreaterThanOrEqual(9 * 60)
    expect('before' in opens).toBe(false)
    expect(opens.notes).toContainEqual({
      kind: 'order',
      text: 'after run, since run opens your hours',
    })
    const early = pickOn(SUN, [block(SUN, 'run', 'health', 7 * 60 + 30, 60)], [BEFORE_RUN])!
    expect(early.notes).toContainEqual({
      kind: 'order',
      text: 'after run, since run is at 7:30, before your hours start',
    })
    for (const c of [opens, early]) {
      expect(c.notes!.some((x) => x.text.includes('are full'))).toBe(false)
      expect(
        c
          .notes!.map((x) => x.text)
          .join(' ')
          .match(NEGATION)
      ).toBeNull()
    }
  })

  it('free hours before Y that are shorter than X: the line says when Y is', () => {
    /* 8:00 to an 8:20 run: twenty free minutes, a 30-minute stretch */
    const pick = pickOn(SUN, [block(SUN, 'run', 'health', 8 * 60 + 20, 60)], [BEFORE_RUN])!
    expect('before' in pick).toBe(false)
    expect(pick.notes).toContainEqual({
      kind: 'order',
      text: 'after run, since run is at 8:20, 20 min into your hours',
    })
    expect(pick.notes!.some((x) => x.text.includes('are full'))).toBe(false)
  })

  /* review round 2's answer, n1: "full" is the scheduler's own word for no
     room, so a block that holds no time when MEW looks for room (freeWindows:
     an optional block not fixed in time, or one already done) leaves the
     span free, and the line says when Y is */
  const LOOKED_PAST: [string, Partial<Pick<Block, 'optional' | 'status'>>][] = [
    ['an optional block', { optional: true }],
    ['a block already done', { status: 'done' }],
  ]
  it.each(LOOKED_PAST)(
    'free hours before Y that hold only %s: the line says when Y is',
    (_what, as) => {
      /* 8:00 to an 8:20 run, the twenty minutes held by a block MEW looks past */
      const read = { ...block(SUN, 'read', 'private', 8 * 60, 20), ...as }
      const pick = pickOn(SUN, [read, block(SUN, 'run', 'health', 8 * 60 + 20, 60)], [BEFORE_RUN])!
      expect('before' in pick).toBe(false)
      expect(pick.notes).toContainEqual({
        kind: 'order',
        text: 'after run, since run is at 8:20, 20 min into your hours',
      })
      expect(pick.notes!.some((x) => x.text.includes('are full'))).toBe(false)
    }
  )

  it('an optional block that is a calendar event holds its time: the hours before Y are full', () => {
    const event = {
      ...block(SUN, 'school run', 'private', 8 * 60, 20),
      optional: true,
      external: { calId: 'family', eventId: 'school-run' },
    }
    const pick = pickOn(SUN, [event, block(SUN, 'run', 'health', 8 * 60 + 20, 60)], [BEFORE_RUN])!
    expect(pick.notes).toContainEqual({
      kind: 'order',
      text: 'after run, since your hours before it are full',
    })
  })

  it('a Y that started earlier today: each of today’s slots says when Y is, and the next day with Y keeps the order', () => {
    /* asked at 9:40: today's run started at 9:00 and runs to 10:00 */
    const blocks = [
      block(TODAY, 'run', 'health', 9 * 60, 60),
      block(WED, 'run', 'health', 9 * 60, 60),
    ]
    const today = slotsWith(blocks, [BEFORE_RUN]).filter((c) => c.dayKey === TODAY)
    expect(today.length).toBeGreaterThan(0)
    for (const c of today) {
      expect(c.startMin).toBeGreaterThanOrEqual(10 * 60)
      expect('before' in c).toBe(false)
      expect(c.notes).toContainEqual({
        kind: 'order',
        text: 'after run, since run is at 9:00 today',
      })
      expect(c.notes!.some((x) => x.text.includes('are full'))).toBe(false)
    }
    /* the next day that holds Y, with room before it, keeps the order */
    expect(pickOn(WED, blocks, [BEFORE_RUN])).toMatchObject({
      startMin: 8 * 60 + 30,
      endMin: 9 * 60,
      before: 'run',
    })
  })

  it('today, the clock decides the line: Y too soon for X says when Y is; hours filled by blocks say they are full', () => {
    /* asked at 9:40: twenty minutes before a 10:00 run, too few for a 30-minute stretch */
    const soon = pickOn(TODAY, [block(TODAY, 'run', 'health', 10 * 60, 60)], [BEFORE_RUN])!
    expect('before' in soon).toBe(false)
    expect(soon.notes).toContainEqual({
      kind: 'order',
      text: 'after run, since run is at 10:00 today',
    })
    /* a call holds 9:40 to 11:00, so the time before an 11:00 run is full */
    const held = [
      block(TODAY, 'call', 'work', 9 * 60 + 40, 80),
      block(TODAY, 'run', 'health', 11 * 60, 60),
    ]
    expect(pickOn(TODAY, held, [BEFORE_RUN])!.notes).toContainEqual({
      kind: 'order',
      text: 'after run, since your hours before it are full',
    })
  })

  it('the last fitting slot before Y steps around a block already there, which keeps its time', () => {
    const call = block(SUN, 'team call', 'work', 17 * 60, 60)
    const blocks = [block(SUN, 'run', 'health', 18 * 60, 60), call]
    expect(pickOn(SUN, blocks, [BEFORE_RUN])).toMatchObject({
      startMin: 16 * 60 + 30,
      endMin: 17 * 60,
      before: 'run',
    })
    expect(blocks[1]).toEqual(call)
  })

  it('a time named for X that runs into Y gets one line; one that ends as Y starts, or a day without Y, holds quietly', () => {
    const blocks = [block(SUN, 'run', 'health', 18 * 60, 60)]
    const at = (day: string, startMin: number) => {
      const named = { title: 'stretch', dayKey: day, startMin, endMin: startMin + 30 }
      return orderGivesWay(blocks, named, [BEFORE_RUN])
    }
    expect(at(SUN, 19 * 60)?.note).toEqual({
      kind: 'order',
      text: 'after run, and you like stretch before it',
    })
    /* a start inside the run is past where the order wants it, too */
    expect(at(SUN, 17 * 60 + 45)?.note.text).toBe('after run, and you like stretch before it')
    expect(at(SUN, 17 * 60 + 30)).toBeNull()
    expect(at(SUN, 10 * 60)).toBeNull()
    expect(at(SAT, 19 * 60)).toBeNull()
  })

  it('every line the "before" order says is positive', () => {
    const lines = [
      pickOn(SUN, [block(SUN, 'run', 'health', 18 * 60, 60)], [BEFORE_RUN])!.why,
      ...pickOn(SUN, [block(SUN, 'run', 'health', 8 * 60, 60)], [BEFORE_RUN])!.notes!.map(
        (x) => x.text
      ),
      ...pickOn(TODAY, [block(TODAY, 'run', 'health', 9 * 60, 60)], [BEFORE_RUN])!.notes!.map(
        (x) => x.text
      ),
      orderGivesWay(
        [block(SUN, 'run', 'health', 18 * 60, 60)],
        { title: 'stretch', dayKey: SUN, startMin: 19 * 60 },
        [BEFORE_RUN]
      )!.note.text,
    ]
    for (const line of lines) expect(line.match(NEGATION)).toBeNull()
  })
})
