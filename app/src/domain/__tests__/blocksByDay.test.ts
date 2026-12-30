/* PERF 13: the Week reads its days from blocksByDay, one pass over the
   blocks, where it ran blocksForDay once per day. The new path gives the old
   path's list for every day, in the same order, ties included. */

import { describe, expect, it } from 'vitest'
import { blocksByDay } from '../blocksByDay'
import { blocksForDay } from '../week'
import type { Block, BlockStatus } from '../types'

/** a small seeded generator, so the fixture is the same on every run */
function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

const STATUSES: BlockStatus[] = ['open', 'open', 'open', 'done', 'rolled']

/** blocks over 30 days: many starts shared, some ends shared too */
function year(n: number): Block[] {
  const r = rng(13)
  return Array.from({ length: n }, (_, i) => {
    const start = Math.floor(r() * 24) * 30
    return {
      id: `b${i}`,
      title: `block ${i}`,
      tag: r() < 0.5 ? 'work' : 'private',
      dayKey: `2026-06-${String(1 + Math.floor(r() * 30)).padStart(2, '0')}`,
      startMin: start,
      endMin: start + (1 + Math.floor(r() * 4)) * 15,
      protected: false,
      status: STATUSES[Math.floor(r() * STATUSES.length)],
      calendarRefs: [],
      estimateSource: 'user',
    } as Block
  })
}

describe('PERF 13 — blocksByDay is blocksForDay for every day', () => {
  it('gives each day the same blocks in the same order, rolled ones left out', () => {
    const blocks = year(3000)
    const byDay = blocksByDay(blocks)
    const days = new Set(blocks.map((b) => b.dayKey))
    for (const k of [...days, '2026-07-15']) {
      expect(byDay.get(k) ?? [], k).toEqual(blocksForDay(blocks, k))
    }
    /* a day whose every block rolled has no list, as blocksForDay gives none */
    for (const [k, list] of byDay) expect(list.length, k).toBeGreaterThan(0)
  })

  it('keeps the given order among blocks with the same start and end', () => {
    const tie = (id: string) =>
      ({
        id,
        title: id,
        tag: 'work',
        dayKey: '2026-06-09',
        startMin: 540,
        endMin: 600,
        protected: false,
        status: 'open',
        calendarRefs: [],
        estimateSource: 'user',
      }) as Block
    const blocks = [tie('c'), tie('a'), tie('b')]
    expect(
      blocksByDay(blocks)
        .get('2026-06-09')!
        .map((b) => b.id)
    ).toEqual(['c', 'a', 'b'])
    expect(blocksForDay(blocks, '2026-06-09').map((b) => b.id)).toEqual(['c', 'a', 'b'])
  })
})
