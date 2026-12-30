/* PERF 13: search folds what it matches once (searchIndex), where it folded
   every candidate on every keystroke. The new path gives the old path's hits,
   in the same order, for every query; the old path is the tip's search.ts,
   kept word for word in searchBefore.ts. */

import { describe, expect, it } from 'vitest'
import type { Block, Capture, ChatMessage } from '../types'
import { search, searchIndex, searchIndexed } from '../search'
import { search as searchBefore } from './searchBefore'

const WEEK = [
  '2026-06-08',
  '2026-06-09',
  '2026-06-10',
  '2026-06-11',
  '2026-06-12',
  '2026-06-13',
  '2026-06-14',
]
const NOW = new Date(2026, 5, 9, 12, 0).getTime()

/** a small seeded generator, so the fixture is the same on every run */
function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

const WORDS = [
  'Deck',
  'deck prep',
  'Café run',
  'cafe',
  'Report — draft',
  'review',
  'Révision',
  'gym',
  'Gym  class',
  'the presentation',
  'a.b (c)',
  'Lunch',
  'lunch with Sam',
  'Paperwork',
  'walk',
  'Walk — park',
]

function fixture() {
  const r = rng(7)
  const pick = () => WORDS[Math.floor(r() * WORDS.length)]
  const blocks: Block[] = Array.from({ length: 600 }, (_, i) => ({
    id: `b${i}`,
    title: `${pick()}${r() < 0.3 ? ` ${pick()}` : ''}`,
    tag: r() < 0.5 ? 'work' : 'private',
    dayKey: `2026-06-${String(1 + Math.floor(r() * 30)).padStart(2, '0')}`,
    startMin: 540,
    endMin: 600,
    protected: false,
    status: r() < 0.7 ? 'open' : r() < 0.5 ? 'done' : 'rolled',
    calendarRefs: [],
    estimateSource: 'user',
    ...(r() < 0.1 ? { external: { provider: 'google', calendarId: 'c', eventId: `e${i}` } } : {}),
  })) as Block[]
  const captures: Capture[] = Array.from({ length: 80 }, (_, i) => ({
    id: `c${i}`,
    title: pick(),
    status: r() < 0.6 ? 'open' : 'placed',
    createdAt: NOW - Math.floor(r() * 20) * 86_400_000,
  })) as Capture[]
  const chat: ChatMessage[] = Array.from({ length: 900 }, (_, i) => ({
    id: `m${i}`,
    role: r() < 0.4 ? 'user' : r() < 0.5 ? 'nudge' : 'mew',
    body: r() < 0.05 ? '   ' : `${pick()} and then ${pick()}\n  about ${pick()}`,
    ts: NOW - Math.floor(r() * 30) * 3_600_000 * 7,
  })) as ChatMessage[]
  return { blocks, captures, chat }
}

const QUERIES = [
  '',
  '   ',
  'deck',
  'DECK',
  'de',
  'cafe',
  'café',
  'rev',
  'révision',
  'gym class',
  'gym  class',
  'presen',
  'a.b',
  '(c)',
  'lunch with',
  'walk — park',
  'zzz',
  'and then',
]

describe('PERF 13 — search over a folded index', () => {
  it('gives the old path’s hits for every query, in the same order', () => {
    const data = fixture()
    const index = searchIndex(data.blocks, data.captures, data.chat)
    for (const query of QUERIES) {
      const input = { ...data, query, weekKeys: WEEK, nowMs: NOW }
      const before = searchBefore(input)
      expect(searchIndexed(index, input), query).toEqual(before)
      expect(search(input), query).toEqual(before)
    }
  })

  it('keeps the per-kind limit the old path had', () => {
    const data = fixture()
    const index = searchIndex(data.blocks, data.captures, data.chat)
    for (const limitPerKind of [1, 3, 50]) {
      const input = { ...data, query: 'e', weekKeys: WEEK, nowMs: NOW, limitPerKind }
      expect(searchIndexed(index, input)).toEqual(searchBefore(input))
    }
  })
})
