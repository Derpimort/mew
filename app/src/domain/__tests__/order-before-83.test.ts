/* Task 83 (PLANNER follow-up): "X before Y" is placed, the way PLANNER 8
   places "X after Y" (learn-priorities.test.ts, round 3). Pure, keyless.

   On a day that holds Y, X goes into the last fitting slot that ends by the
   time Y starts, and the reply says why. A time the owner names for X that
   runs into Y holds, and the line says so. A day without Y places X as usual.
   With no room before Y inside the owner's hours, X goes where it fits, and
   the line says the order gives way. Blocks already on the week keep their
   times. Neutral fixtures: a Tuesday, a run on Sunday evening. */

import { describe, expect, it } from 'vitest'
import type { Block, PrefPayload, Tag } from '../types'
import { orderFor, orderGivesWay } from '../plannerTerms'
import { scoreSlots } from '../scheduler'

const TODAY = '2026-06-09' // a Tuesday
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
    /* the run starts as the owner's hours do */
    const blocks = [block(SUN, 'run', 'health', 8 * 60, 60)]
    const pick = pickOn(SUN, blocks, [BEFORE_RUN])!
    expect(pick.startMin).toBeGreaterThanOrEqual(9 * 60)
    expect('before' in pick).toBe(false)
    expect(pick.notes).toContainEqual({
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
      orderGivesWay(
        [block(SUN, 'run', 'health', 18 * 60, 60)],
        { title: 'stretch', dayKey: SUN, startMin: 19 * 60 },
        [BEFORE_RUN]
      )!.note.text,
    ]
    for (const line of lines) expect(line.match(NEGATION)).toBeNull()
  })
})
