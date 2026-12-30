/* The when-&-where offer for a new capture holds the capture's stated length:
   a two-hour item is offered a two-hour slot, never the first half hour free
   (the #270 browser re-check, N1). Tuesday, June 9, 09:00. */

import { describe, expect, it } from 'vitest'
import { buildCtx, evaluateEvent, type EngineState, type TickInputs } from '../engine'
import type { Block, Capture } from '../../types'
import type { MemoryAggregates } from '../../memory'

const D = '2026-06-09'
const agg: MemoryAggregates = {
  realisticBestH: 5.5,
  carryRatioByWeek: [0.1, 0.1, 0.1, 0.1],
  carryRatio: 0.1,
  restKeptRatio: 0.9,
  restSkippedStreak: 0,
}
const fresh: EngineState = { lastFired: {}, lastDriftBlockId: null }
/* 9:45-12:00 is held: half an hour fits at 9:15, two hours from 12:00 */
const held: Block = {
  id: 'held',
  title: 'Review',
  tag: 'work',
  dayKey: D,
  startMin: 9 * 60 + 45,
  endMin: 12 * 60,
  protected: true,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
}
const tick: TickInputs = {
  nowMs: Date.UTC(2026, 5, 9, 9, 0),
  nowMin: 9 * 60,
  todayKey: D,
  blocks: [held],
  agg,
  idleMin: 0,
  interruptionsLastHour: 0,
  guardUntilMin: null,
}
const capture = (over: Partial<Capture> = {}): Capture => ({
  id: 'c1',
  title: 'taxes',
  createdAt: 0,
  status: 'open',
  ...over,
})
const offer = (cap: Capture) =>
  evaluateEvent(buildCtx(tick, fresh, { newCapture: cap })).find((n) => n.type === 'when-where')!

describe('when & where: the offer holds the capture whole', () => {
  it('a capture with no length is offered the first half hour free', () => {
    expect(offer(capture()).payload).toMatchObject({ dayKey: D, startMin: 9 * 60 + 15 })
  })

  it('a capture with a stated length is offered a slot that holds all of it', () => {
    expect(offer(capture({ durationMin: 120 })).payload).toMatchObject({
      dayKey: D,
      startMin: 12 * 60,
    })
  })
})
