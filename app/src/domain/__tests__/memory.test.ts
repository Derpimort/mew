import { describe, expect, it } from 'vitest'
import { consolidate } from '../memory'
import type { MemoryEvent } from '../types'

describe('weekly consolidation across nights', () => {
  it("one week consolidated over several nights keeps the base's totals", () => {
    const noRandomId = () => {
      throw new Error('summary ids are deterministic')
    }
    const raw = (id: string, dayKey: string, ts: number, extra: Partial<MemoryEvent> = {}) => ({
      id,
      ts,
      kind: 'completed' as const,
      dayKey,
      deep: true,
      plannedMin: 30,
      ...extra,
    })
    let rows: MemoryEvent[] = [
      raw('c1', '2026-03-25', 1),
      raw('c2', '2026-03-25', 2, { plannedMin: 45 }),
    ]
    const first = consolidate(rows, new Date(2026, 5, 10), noRandomId)
    rows = [...first.kept, raw('c3', '2026-03-26', 3)]
    const second = consolidate(rows, new Date(2026, 5, 11), noRandomId)
    rows = [
      ...second.kept,
      raw('c4', '2026-03-27', 4, { plannedMin: 15 }),
      raw('r1', '2026-03-27', 5, { kind: 'rolled', deep: undefined, plannedMin: undefined }),
    ]
    const third = consolidate(rows, new Date(2026, 5, 12), noRandomId)

    const summaries = third.kept.filter((event) => event.kind === 'weekly_summary')
    expect(summaries).toHaveLength(1)
    expect(summaries[0].id).toBe('ws:2026-w13:local')
    expect(summaries[0].summary).toEqual({
      completed: 4,
      rolled: 1,
      deepMin: 120,
      restKept: 0,
      restSkipped: 0,
      drifts: 0,
    })
    expect(third.kept.some((event) => /^[cr]\d$/.test(event.id))).toBe(false)
    const persisted = new Map(third.kept.map((event) => [event.id, event]))
    expect([...persisted.values()]).toEqual([summaries[0]])
    expect(second.summaries[0].foldedAt!).toBeGreaterThan(first.summaries[0].foldedAt!)
    expect(third.summaries[0].foldedAt!).toBeGreaterThan(second.summaries[0].foldedAt!)
  })

  it('a straggler folds into a week that is already summarised', () => {
    const first: MemoryEvent = {
      id: 'c1',
      ts: 1,
      kind: 'completed',
      dayKey: '2026-03-25',
      plannedMin: 30,
      deep: true,
    }
    const initial = consolidate([first], new Date(2026, 5, 10), () => 'unused')
    const late: MemoryEvent = { ...first, id: 'late', ts: 2 }
    const folded = consolidate([...initial.kept, late], new Date(2026, 5, 11), () => 'unused')

    expect(folded.kept).toHaveLength(1)
    expect(folded.kept[0].id).toBe('ws:2026-w13:local')
    expect(folded.kept[0].summary).toMatchObject({ completed: 2, deepMin: 60 })
  })
})

/* task 147: the sample week's history (DS-1's seed rows) is nobody's */
describe("the sample week's history at the horizon", () => {
  const row = (id: string, dayKey: string, extra: Partial<MemoryEvent> = {}): MemoryEvent => ({
    id,
    ts: 1,
    kind: 'completed',
    dayKey,
    deep: true,
    plannedMin: 30,
    ...extra,
  })

  it("is let go with no summary: a week's numbers are the owner's rows alone", () => {
    const rows = [
      row('seed-a', '2026-03-24'),
      row('seed-b', '2026-03-25', { kind: 'rolled' }),
      row('seed-c', '2026-03-31'),
      row('c1', '2026-03-25'),
    ]
    const out = consolidate(rows, new Date(2026, 5, 10), () => 'unused')
    expect(out.summaries.map((e) => [e.id, e.summary])).toEqual([
      [
        'ws:2026-w13:local',
        { completed: 1, rolled: 0, deepMin: 30, restKept: 0, restSkipped: 0, drifts: 0 },
      ],
    ])
    expect(out.kept.map((e) => e.id)).toEqual(['ws:2026-w13:local'])
    expect(out.removedIds.sort()).toEqual(['c1', 'seed-a', 'seed-b', 'seed-c'])
  })

  it('a week of demo rows alone makes no summary, and its rows still go', () => {
    const out = consolidate([row('seed-a', '2026-03-24')], new Date(2026, 5, 10), () => 'unused')
    expect(out).toEqual({ kept: [], removedIds: ['seed-a'], summaries: [] })
  })

  it('inside the horizon they stay, as every recent row does', () => {
    const recent = row('seed-a', '2026-06-01')
    expect(consolidate([recent], new Date(2026, 5, 10), () => 'unused')).toEqual({
      kept: [recent],
      removedIds: [],
      summaries: [],
    })
  })
})
