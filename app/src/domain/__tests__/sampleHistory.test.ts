/* Task 185: the sample history 2026.9.0's first-run seed wrote is known by
   its exact shape, and only by it. The fixtures run that release's own seed
   and fold (seed2026_9.ts), so what is recognised is what it wrote. */

import { describe, expect, it } from 'vitest'
import { consolidate2026_9, seed } from './seed2026_9'
import { sampleRows } from '../sampleHistory'
import { consolidate } from '../memory'
import { addDaysKey, dayKey, fromDayKey, isoWeek, uid } from '../time'
import type { MemoryEvent } from '../types'

/* a first run on a Friday afternoon, and the profile's first audit row, a
   moment before the seed ran (the first load writes it) */
const FIRST_RUN = new Date(2026, 8, 18, 14, 10)
const AUDIT = FIRST_RUN.getTime() - 5
const born = (at = FIRST_RUN) => seed(at).memory

/* a row the owner made: a real moment, never on a whole minute */
const own = (key: string, over: Partial<MemoryEvent> = {}): MemoryEvent =>
  ({
    id: uid(),
    ts: fromDayKey(key).setHours(14, 23, 17, 482),
    kind: 'completed',
    dayKey: key,
    tag: 'work',
    plannedMin: 60,
    deep: true,
    title: 'Grant draft',
    startMin: 13 * 60,
    endMin: 14 * 60,
    ...over,
  }) as MemoryEvent

const sorted = (ids: string[]) => [...ids].sort()

describe('task 185: the sample history 2026.9.0 wrote is known by its shape', () => {
  it('every row the seed wrote, the 54 of its three earlier weeks among them, is known', () => {
    const memory = born()
    const ids = sampleRows(memory, AUDIT)
    expect(sorted(ids)).toEqual(sorted(memory.map((e) => e.id)))
    /* a first run on a Monday morning writes the three earlier weeks alone */
    const monday = born(new Date(2026, 8, 14, 8, 0))
    expect(monday).toHaveLength(54)
    expect(sampleRows(monday, new Date(2026, 8, 14, 8, 0).getTime() - 5)).toHaveLength(54)
  })

  it("the owner's rows that look alike stay theirs: the same title, kind and length on another day or at another moment", () => {
    const memory = born()
    const deep = memory.find((e) => e.title === 'Deep work')!
    const alike = [
      /* the seed's Deep work, three days after the first run */
      own(addDaysKey(dayKey(FIRST_RUN), 3), {
        title: 'Deep work',
        plannedMin: deep.plannedMin,
        startMin: deep.startMin,
        endMin: deep.endMin,
      }),
      /* on a seed day, at the owner's own moment, and a minute after the
         seed's */
      { ...deep, id: uid(), ts: deep.ts + 67_311 },
      { ...deep, id: uid(), ts: deep.ts + 60_000 },
      /* the seed's very row, with a field only a later check-off writes */
      { ...deep, id: uid(), attention: 'background' },
      /* a rest verdict of the owner's, on a seed day */
      {
        id: uid(),
        ts: fromDayKey(deep.dayKey).setHours(23, 59, 2, 7),
        kind: 'rest_kept',
        dayKey: deep.dayKey,
      },
    ] as MemoryEvent[]
    /* the owner's rows come first, so a match that let them in would take
       them ahead of the seed's own */
    const ids = sampleRows([...alike, ...memory], AUDIT)
    expect(sorted(ids)).toEqual(sorted(memory.map((e) => e.id)))
  })

  it('a restored profile keeps its real rows older than itself as they are', () => {
    /* the profile was made on 5 October and restored a backup whose history
       starts in August: rows of every kind the seed writes, on the seed's
       weekdays and hours, at the owner's own moments */
    const restored: MemoryEvent[] = []
    for (let d = 0; d < 40; d++) {
      const key = addDaysKey('2026-08-17', d)
      restored.push(own(key, { title: 'Deep work', plannedMin: 300, startMin: 540, endMin: 840 }))
      restored.push(own(key, { kind: 'rolled', title: 'Inbox sweep', plannedMin: 45 }))
      restored.push({
        id: uid(),
        ts: fromDayKey(key).setHours(21, 0, 4, 120),
        kind: 'rest_kept',
        dayKey: key,
      })
    }
    expect(sampleRows(restored, new Date(2026, 9, 5, 9).getTime())).toEqual([])
  })

  it("a row only a first run after the profile's first audit row writes stays as it is", () => {
    /* the bound: the seed runs right after a profile's first load. With the
       first audit row before every row the seed wrote, nothing is marked */
    const memory = born()
    expect(sampleRows(memory, new Date(2026, 7, 1, 9).getTime())).toEqual([])
    /* with it a few days before the first run's week, a first run on or
       before it writes the same weekday rows for two of the three earlier
       weeks (and the rest rows of its own week's first days), so those are
       marked; the first run's own week, which only a later first run
       writes, stays */
    const ids = new Set(sampleRows(memory, new Date(2026, 8, 10, 9).getTime()))
    const week = '2026-09-14'
    expect(memory.filter((e) => ids.has(e.id)).every((e) => e.dayKey < week)).toBe(true)
    expect(memory.filter((e) => e.dayKey >= week && !ids.has(e.id))).toHaveLength(
      memory.filter((e) => e.dayKey >= week).length
    )
    expect(ids.size).toBeGreaterThan(30)
  })

  it('a profile that lost some sample rows keeps the rest marked, and only those', () => {
    const memory = born().filter((_, i) => i % 7 !== 3)
    const ids = sampleRows([...memory, own('2026-09-21')], AUDIT)
    expect(sorted(ids)).toEqual(sorted(memory.map((e) => e.id)))
  })

  it("2026.9.0's fold of the seed's days alone is known; a summary with the owner's rows in it stays theirs", () => {
    /* the owner checks off one block a day from the first run on; MEW was
       open at some midnights, and each fold ran then */
    const seedIds = new Set<string>()
    let memory = born()
    for (const e of memory) seedIds.add(e.id)
    for (let d = 0; d < 80; d++) memory.push(own(addDaysKey(dayKey(FIRST_RUN), d)))
    const weekOf = (key: string) => `${fromDayKey(key).getFullYear()}-w${isoWeek(fromDayKey(key))}`
    const pure = new Set<string>()
    const mixed = new Set<string>()
    for (const night of [40, 41, 42, 45, 46, 49, 53, 54, 55, 56, 60, 61, 70]) {
      const at = fromDayKey(addDaysKey(dayKey(FIRST_RUN), night))
      const before = new Map(memory.map((e) => [e.id, e]))
      const r = consolidate2026_9(memory, at, uid)
      /* which summary folded only seed rows: the rows it took, by its week */
      const took = new Map<string, MemoryEvent[]>()
      for (const id of r.removedIds) {
        const e = before.get(id)!
        took.set(weekOf(e.dayKey), [...(took.get(weekOf(e.dayKey)) ?? []), e])
      }
      for (const s of r.summaries)
        (took.get(weekOf(s.dayKey))!.every((e) => seedIds.has(e.id)) ? pure : mixed).add(s.id)
      memory = r.kept
    }
    expect(pure.size).toBeGreaterThan(5)
    expect(mixed.size).toBeGreaterThan(2)
    const left = memory.filter((e) => seedIds.has(e.id)).map((e) => e.id)
    const ids = sampleRows(memory, AUDIT)
    expect(sorted(ids)).toEqual(sorted([...pure, ...left]))
  })

  it("this build's fold keeps a marked sample row raw, and still lets a demo row go", () => {
    const memory = born()
    const marked = memory.map((e) => ({ ...e, sample: true as const }))
    const demo = { ...memory[0], id: 'seed-demo-row' }
    const r = consolidate([...marked, demo], new Date(2027, 0, 30), uid)
    expect(r.summaries).toEqual([])
    expect(r.removedIds).toEqual(['seed-demo-row'])
    expect(sorted(r.kept.map((e) => e.id))).toEqual(sorted(memory.map((e) => e.id)))
  })
})
