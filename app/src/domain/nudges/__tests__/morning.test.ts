/* The morning's settle, pure: a moment's line made earlier the same morning,
   inside quiet hours, posts at the flush only while its moment still holds.
   The queue below is what a Thursday 07:50–08:25 makes; the flush is 08:30.
   The context is the engine's own (buildCtx), over the week as it is then. */

import { describe, expect, it } from 'vitest'
import { buildCtx, type EngineState, type TickInputs } from '../engine'
import { NUDGES } from '../library'
import { carrySlot, settleQueued } from '../morning'
import type { Block, ChatMessage, MemoryEvent, NudgeId } from '../../types'
import { addDaysKey } from '../../time'
import type { MemoryAggregates } from '../../memory'

const THU = '2026-06-11'
const at = (h: number, m = 0) => new Date(2026, 5, 11, h, m).getTime()
const FLUSH = 8 * 60 + 30

const block = (over: Partial<Block> & Pick<Block, 'id' | 'title'>): Block => ({
  tag: 'work',
  dayKey: THU,
  startMin: 9 * 60,
  endMin: 10 * 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
  ...over,
})
const agg: MemoryAggregates = {
  realisticBestH: 5,
  carryRatioByWeek: [0.1, 0.1, 0.1, 0.1],
  carryRatio: 0.1,
  restKeptRatio: 0.9,
  restSkippedStreak: 0,
}
const engine: EngineState = { lastFired: {}, lastDriftBlockId: null }

/** the engine's context at 08:30 over `blocks` */
function ctxAt(blocks: Block[], over: Partial<TickInputs> = {}) {
  return buildCtx(
    {
      nowMs: at(8, 30),
      nowMin: FLUSH,
      todayKey: THU,
      blocks,
      agg,
      idleMin: 0,
      interruptionsLastHour: 0,
      guardUntilMin: null,
      ...over,
    },
    engine
  )
}
/** a queued line of `type`, made at `h:m` this morning */
const queued = (
  type: NudgeId,
  [h, m]: [number, number],
  payload: Record<string, string | number>,
  body = `${type} made at ${h}:${m}`
): ChatMessage => ({
  id: `${type}-${h}${m}`,
  role: 'nudge',
  body,
  ts: at(h, m),
  nudgeType: type,
  payload,
})
const kinds = (out: ChatMessage[]) => out.map((m) => m.nudgeType)

/* the week this morning: an early call 7:00–8:00, standup at 8:00, a report
   due at 9:00 that runs on its own, a sync at 8:40, and a planning call that
   ended at 8:25 */
const early = block({
  id: 'early',
  title: 'Early call',
  startMin: 7 * 60,
  endMin: 8 * 60,
  protected: true,
})
const standup = block({
  id: 'standup',
  title: 'Standup',
  startMin: 8 * 60,
  endMin: 8 * 60 + 45,
  protected: true,
})
const report = block({
  id: 'report',
  title: 'Report',
  startMin: 8 * 60 + 10,
  endMin: 9 * 60,
  due: 9 * 60,
  attention: 'background',
})
const sync = block({
  id: 'sync',
  title: 'Sync with Sam',
  startMin: 8 * 60 + 40,
  endMin: 9 * 60 + 10,
  protected: true,
})
const planning = block({
  id: 'planning',
  title: 'Planning call',
  startMin: 7 * 60 + 30,
  endMin: 8 * 60 + 25,
  protected: true,
})

describe('a moment that passed earlier the same morning stays with its moment', () => {
  it('the heads-up for 8:00, "start by 8:10", and "just wrapped" for a meeting gone by post nothing at 8:30', () => {
    const out = settleQueued(
      [
        queued(
          'heads-up',
          [7, 50],
          { blockId: 'standup' },
          'Standup at 8:00 — what the brain holds'
        ),
        queued(
          'start-by',
          [8, 0],
          { blockId: 'report' },
          'start Report by 8:10 or it misses 9:00.'
        ),
        queued('post-buffer', [8, 1], { blockId: 'early' }, 'Early call just wrapped.'),
      ],
      ctxAt([early, standup, report, sync, planning])
    )
    expect(out).toEqual([])
  })

  it('a moment that still holds at 8:30 posts as made: the heads-up for 8:40, a start-by still ahead, a call that just ended', () => {
    const later = { ...report, id: 'report2', due: 9 * 60 + 40 } // its latest start is 8:50
    const made = [
      queued(
        'heads-up',
        [8, 28],
        { blockId: 'sync' },
        'Sync with Sam at 8:40 — what the brain holds'
      ),
      queued(
        'start-by',
        [8, 25],
        { blockId: 'report2' },
        'start Report by 8:50 or it misses 9:40.'
      ),
      queued('post-buffer', [8, 26], { blockId: 'planning' }, 'Planning call just wrapped.'),
    ]
    const out = settleQueued(made, ctxAt([standup, sync, planning, later]))
    expect(out).toEqual(made)
  })

  it('a drift check-in posts while its block is still the one running, counting the minutes again', () => {
    const deep = block({ id: 'deep', title: 'Deep work', startMin: 8 * 60, endMin: 10 * 60 })
    const drift = queued(
      'drift',
      [8, 12],
      { blockId: 'deep' },
      "Still on Deep work, or should I move it? You've been off it ~12 minutes."
    )
    const [now] = settleQueued([drift], ctxAt([deep], { idleMin: 30 }))
    expect(now.body).toBe(
      "Still on Deep work, or should I move it? You've been off it ~30 minutes."
    )
    expect(now.ts).toBe(at(8, 30))
    /* the block over by 8:30: the check-in has gone by */
    const early = { ...deep, endMin: 8 * 60 + 20 }
    expect(settleQueued([drift], ctxAt([early], { idleMin: 30 }))).toEqual([])
  })

  it('a guard offer posts while its block runs and the switches still count; a rest ask while the rest is ahead and still met', () => {
    const deep = block({ id: 'deep', title: 'Deep work', startMin: 8 * 60, endMin: 10 * 60 })
    const guard = queued('guard', [8, 20], { blockId: 'deep' })
    expect(kinds(settleQueued([guard], ctxAt([deep], { interruptionsLastHour: 3 })))).toEqual([
      'guard',
    ])
    expect(settleQueued([guard], ctxAt([deep], { interruptionsLastHour: 1 }))).toEqual([])

    const rest = block({
      id: 'walk',
      title: 'Walk',
      tag: 'rest',
      startMin: 12 * 60,
      endMin: 13 * 60,
    })
    const work = block({ id: 'deck', title: 'Deck', startMin: 11 * 60 + 30, endMin: 12 * 60 + 30 })
    const ask = queued('protect-rest', [8, 15], { restId: 'walk', intruderId: 'deck' })
    expect(kinds(settleQueued([ask], ctxAt([rest, work])))).toEqual(['protect-rest'])
    const moved = { ...work, startMin: 10 * 60, endMin: 11 * 60 }
    expect(settleQueued([ask], ctxAt([rest, moved]))).toEqual([])
  })

  it('the plain rest ask ("Rest has slipped two days running …", { restId } alone) posts while its rest is ahead', () => {
    const evening = block({
      id: 'walk',
      title: 'Evening walk',
      tag: 'rest',
      startMin: 19 * 60,
      endMin: 20 * 60,
    })
    const plain = queued(
      'protect-rest',
      [1, 0],
      { restId: 'walk' },
      "Rest has slipped two days running. Tonight's evening walk is yours — keep it?"
    )
    expect(settleQueued([plain], ctxAt([evening]))).toEqual([plain])
    /* a rest that has started by the flush: its ask has gone by */
    const early = { ...evening, startMin: 8 * 60, endMin: 8 * 60 + 45 }
    expect(settleQueued([plain], ctxAt([early]))).toEqual([])
  })
})

describe('a carry-over looks for today until the owner’s day ends', () => {
  const letters = block({
    id: 'letters',
    title: 'Letters',
    dayKey: '2026-06-10',
    startMin: 21 * 60,
    endMin: 22 * 60,
  })
  const call = block({
    id: 'call',
    title: 'Call with the bank',
    startMin: 16 * 60,
    endMin: 17 * 60,
  })
  const EOD = 18 * 60 // quiet hours from 18:30: the day ends half an hour before

  it('"Today at 16:00" taken, tapped at 13:00 with the afternoon open: today, a quarter hour on', () => {
    expect(carrySlot([letters, call], THU, 13 * 60, EOD, letters, THU, 16 * 60)).toEqual({
      toDayKey: THU,
      toStartMin: 13 * 60 + 15,
    })
  })

  it('past the day’s end the search starts tomorrow at 9:00', () => {
    expect(carrySlot([letters, call], THU, 18 * 60 + 10, EOD, letters, THU, 16 * 60)).toEqual({
      toDayKey: '2026-06-12',
      toStartMin: 9 * 60,
    })
  })

  it('today’s search ends with the day: an hour that only fits after it goes to tomorrow', () => {
    const busy = block({ id: 'busy', title: 'Workshop', startMin: 13 * 60, endMin: 17 * 60 + 30 })
    expect(carrySlot([letters, busy], THU, 13 * 60, EOD, letters, THU, 16 * 60)).toEqual({
      toDayKey: '2026-06-12',
      toStartMin: 9 * 60,
    })
  })
})

describe('the kinder plan reads true on either side of the night', () => {
  it('its offer names "the week ahead", which a Sunday-night line still means on Monday', () => {
    const def = NUDGES.find((d) => d.id === 'kinder-plan')!
    const body = def.build(ctxAt([])).body
    expect(body).toContain('a kinder shape for the week ahead')
    expect(body).not.toContain('next week')
  })
})

describe('an offer or a brief made earlier the same morning is true at 8:30', () => {
  /* "Inbox sweep" has rolled forward six times, so a 7:00 tick in quiet
     hours offered a starter; the flush is 8:30 */
  const rolls: MemoryEvent[] = Array.from({ length: 6 }, (_, i) => ({
    id: `roll-${i}`,
    ts: at(9) - (i + 1) * 86_400_000,
    kind: 'rolled',
    dayKey: addDaysKey(THU, -(i + 1)),
    title: 'Inbox sweep',
  }))
  const sweep = block({
    id: 'sweep',
    title: 'Inbox sweep',
    startMin: 15 * 60,
    endMin: 15 * 60 + 30,
  })
  /** the starter as the 7:00 tick queued it, offering today at `startMin` */
  const starter = (startMin: number): ChatMessage => ({
    ...queued(
      'break-smaller',
      [7, 0],
      { blockId: 'sweep', title: 'inbox sweep', dayKey: THU, startMin },
      '"inbox sweep" has rolled forward six times now. Want a 25-minute starter — just to crack it open?'
    ),
    actions: [
      {
        id: 'starter',
        label: `Starter today ${Math.floor(startMin / 60)}:${String(startMin % 60).padStart(2, '0')}`,
        kind: 'primary',
      },
      { id: 'leave', label: 'Leave it whole', kind: 'secondary' },
    ],
  })
  const labels = (out: ChatMessage[]) => out.flatMap((m) => (m.actions ?? []).map((a) => a.label))

  it('a starter for a block removed since, or done since, posts nothing', () => {
    expect(settleQueued([starter(8 * 60)], ctxAt([], { events: rolls }))).toEqual([])
    const done = { ...sweep, status: 'done' as const }
    expect(settleQueued([starter(10 * 60)], ctxAt([done], { events: rolls }))).toEqual([])
  })

  it('a starter whose time has gone by takes the next free time', () => {
    const out = settleQueued([starter(8 * 60)], ctxAt([sweep], { events: rolls }))
    expect(labels(out)).toEqual(['Starter today 8:45', 'Leave it whole'])
    expect(out[0].payload).toMatchObject({ blockId: 'sweep', dayKey: THU, startMin: 8 * 60 + 45 })
  })

  it('a starter whose time is still ahead and free keeps it; one taken since takes the next free time', () => {
    const kept = settleQueued([starter(10 * 60)], ctxAt([sweep], { events: rolls }))
    expect(labels(kept)).toEqual(['Starter today 10:00', 'Leave it whole'])
    const call = block({ id: 'call', title: 'Client call', startMin: 9 * 60 + 50, endMin: 11 * 60 })
    const moved = settleQueued([starter(10 * 60)], ctxAt([sweep, call], { events: rolls }))
    expect(labels(moved)).toEqual(['Starter today 8:45', 'Leave it whole'])
  })

  it('a carry-over made the same evening, under quiet hours that end that evening, posts as made', () => {
    /* quiet hours 19:00–21:00: made at 19:30 for tomorrow 9:00, flushed at 21:00 */
    const letters = block({ id: 'letters', title: 'Letters', startMin: 17 * 60, endMin: 18 * 60 })
    const carry = queued('close-loop', [19, 30], {
      blockId: 'letters',
      toDayKey: addDaysKey(THU, 1),
      toStartMin: 9 * 60,
    })
    const out = settleQueued([carry], ctxAt([letters], { nowMs: at(21), nowMin: 21 * 60 }))
    expect(out).toEqual([carry])
  })

  it('the brief made at 7:35 is built at 8:30, from the week as it is then', () => {
    const brief = queued('morning-brief', [7, 35], {}, 'today: 1 block, 15:00–15:30')
    const dentist = block({ id: 'dentist', title: 'Dentist', startMin: 10 * 60, endMin: 11 * 60 })
    const ctx = ctxAt([sweep, dentist], { briefMin: 7 * 60 + 30 })
    const out = settleQueued([brief], ctx)
    expect(out.map((m) => m.body)).toEqual([ctx.morningBrief!.body])
    expect(out[0].body).toContain('today: 2 blocks')
    expect(out[0].ts).toBe(at(8, 30))
  })
})

/* task 221: the weekly review's invite comes due on a Friday evening; one due
   inside quiet hours waits in the queue, and is made while its week lasts */
describe('the weekly review held overnight is true for its week', () => {
  const DAY = 86_400_000
  const review = (weekKey: string, madeAt: number): ChatMessage => ({
    ...queued('weekly-review', [19, 0], { weekKey }, 'want your week in review?'),
    ts: madeAt,
  })

  it('held from the evening before, its week still running: it posts at 8:30, said now', () => {
    const out = settleQueued([review('2026-06-08', at(19, 0) - DAY)], ctxAt([]))
    expect(kinds(out)).toEqual(['weekly-review'])
    expect(out[0].ts).toBe(at(8, 30))
  })

  it('held from a week that has ended since: it is let go', () => {
    expect(settleQueued([review('2026-06-01', at(19, 0) - 6 * DAY)], ctxAt([]))).toEqual([])
  })
})
