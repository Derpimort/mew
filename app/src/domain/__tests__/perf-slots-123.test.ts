/* PERF 10 (task 123), the slot search: scoreSlots read the candidate's day
   from the whole history once per candidate (its spacing and its meal seam
   each ran blocksForDay for every slot of the week), so a year of blocks
   made "plan my week" and every Inbox offer grow with it.

   Claim: one search reads each candidate day's blocks once.
   Guard: the search and "plan my week" rank the week the same with a year
   behind it or none, with meals a read of another day would meet.
   The last test logs one search and one "plan my week" with the year
   behind and with the week alone, in turn, on this runner; nothing asserts
   a time. One synthetic year, a fixed seed, neutral titles; Tuesday
   2026-12-29, 9:40. */

import { describe, expect, it, vi } from 'vitest'
import { planAcross } from '../planAcross'
import { candidateSlots, scoreSlots, type SlotQuery } from '../scheduler'
import { addDaysKey, dayKey } from '../time'
import { DEFAULT_PLANNABLE_HOURS } from '../types'
import type { Block, PrefPayload, Tag } from '../types'

/* the slot search's reads of a day, as it asks for them */
const reads = vi.hoisted(() => ({ n: 0 }))
vi.mock('../week', async (importOriginal) => {
  const real = await importOriginal<typeof import('../week')>()
  return {
    ...real,
    blocksForDay: (...args: Parameters<typeof real.blocksForDay>) => {
      reads.n++
      return real.blocksForDay(...args)
    },
  }
})

const TODAY = new Date(2026, 11, 29, 9, 40)
const TODAY_KEY = dayKey(TODAY)
const NOW_MIN = 9 * 60 + 40

function seeded(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const TITLES = ['Draft notes', 'Review a deck', 'Walk', 'Reading', 'Inbox pass', 'Gym', 'Deploy']
const TAGS: Tag[] = ['work', 'health', 'rest', 'private']

/** A year behind today and a week ahead: 14 blocks a day, the past ones
    done or rolled, the week's open. */
function year(): Block[] {
  const rand = seeded(123)
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)]
  const blocks: Block[] = []
  let n = 0
  for (let i = 364; i >= -7; i--) {
    const day = addDaysKey(TODAY_KEY, -i)
    for (let k = 0; k < 14; k++) {
      const startMin = 420 + Math.floor(rand() * 52) * 15
      const plannedMin = pick([15, 30, 45, 60, 90])
      const tag = pick(TAGS)
      blocks.push({
        id: `b-${(n++).toString(36)}`,
        title: pick(TITLES),
        tag,
        dayKey: day,
        startMin,
        endMin: startMin + plannedMin,
        protected: tag === 'rest',
        status: i <= 0 ? 'open' : rand() < 0.85 ? 'done' : 'rolled',
        calendarRefs: [],
        estimateSource: 'user',
      })
    }
  }
  return blocks
}

const PREFS: PrefPayload[] = [
  { kind: 'time-default', match: 'gym', value: 'starts 07:00', stated: 'gym at 7' },
  { kind: 'duration-default', match: 'deploy', value: '45m', stated: 'deploys take 45m' },
]

/* a work item, a short one, a meal (its seam reads the day too), a firm
   window, and the gym its rule anchors */
const QUERIES: SlotQuery[] = [
  { title: 'Draft notes', tag: 'work', durationMin: 60 },
  { title: 'Inbox pass', tag: 'work', durationMin: 15 },
  { title: 'Lunch', tag: 'health', durationMin: 45 },
  { title: 'Reading', tag: 'private', durationMin: 30, window: 'evening', windowFirm: true },
  { title: 'Gym', tag: 'health', durationMin: 60 },
]

/* meals the lunch query is spaced from: a breakfast each day ahead, and a
   month of early dinners behind, which a read of another day would meet */
const meal = (title: string, day: string, startMin: number, endMin: number): Block => ({
  id: `m-${title}-${day}`,
  title,
  tag: 'health',
  dayKey: day,
  startMin,
  endMin,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
})
const MEALS = [
  ...Array.from({ length: 8 }, (_, d) => meal('Breakfast', addDaysKey(TODAY_KEY, d), 600, 630)),
  ...Array.from({ length: 30 }, (_, d) => meal('Dinner', addDaysKey(TODAY_KEY, -1 - d), 690, 735)),
]
const ALL = [...year(), ...MEALS]
const WEEK = ALL.filter((b) => b.dayKey >= TODAY_KEY)
const PLAN_ITEMS = [
  { title: 'Gym', tag: 'health' as const, durationMin: 60, count: 3 },
  { title: 'Draft notes', tag: 'work' as const, durationMin: 90, count: 2, upTo: 4 },
  { title: 'Reading', tag: 'private' as const, durationMin: 30, count: 2 },
]
const CTX = { todayKey: TODAY_KEY, nowMin: NOW_MIN, hours: DEFAULT_PLANNABLE_HOURS, prefs: PREFS }

describe('PERF 10: the slot search reads each day once, whatever lies behind it', () => {
  it('one search reads each candidate day’s blocks once', () => {
    expect(WEEK.length).toBeLessThan(ALL.length / 40) // the premise: a year behind the week
    for (const q of QUERIES) {
      const days = new Set(candidateSlots(ALL, q, TODAY_KEY, NOW_MIN).map((c) => c.dayKey))
      expect(days.size, `${q.title}: the premise, a week of candidates`).toBeGreaterThan(3)
      reads.n = 0
      scoreSlots(ALL, q, TODAY_KEY, NOW_MIN, PREFS)
      expect.soft(reads.n, `${q.title}: reads of a day`).toBeLessThanOrEqual(days.size)
    }
  })

  it('the search and "plan my week" rank the week the same, with a year behind it or none', () => {
    for (const q of QUERIES) {
      const ranked = scoreSlots(ALL, q, TODAY_KEY, NOW_MIN, PREFS)
      expect(ranked.length).toBeGreaterThan(0)
      expect(ranked, q.title).toEqual(scoreSlots(WEEK, q, TODAY_KEY, NOW_MIN, PREFS))
    }
    expect(
      scoreSlots(ALL, QUERIES[2], TODAY_KEY, NOW_MIN, PREFS).some((r) =>
        r.why.includes('close to another meal')
      ),
      'the premise: the breakfasts space the lunches'
    ).toBe(true)
    const plan = planAcross(ALL, PLAN_ITEMS, CTX)
    expect(plan.placed.length).toBeGreaterThan(4)
    expect(plan).toEqual(planAcross(WEEK, PLAN_ITEMS, CTX))
  })

  it('logs a search and "plan my week" with the year behind and with the week alone (no time asserted)', () => {
    const median = (ms: number[]) => [...ms].sort((a, b) => a - b)[ms.length >> 1].toFixed(2)
    const time = (run: () => unknown) => {
      const t = performance.now()
      run()
      return performance.now() - t
    }
    const search = { year: [] as number[], week: [] as number[] }
    const plan = { year: [] as number[], week: [] as number[] }
    for (let i = 0; i < 18; i++) {
      const warm = i < 3
      const s = {
        year: time(() => QUERIES.forEach((q) => scoreSlots(ALL, q, TODAY_KEY, NOW_MIN, PREFS))),
        week: time(() => QUERIES.forEach((q) => scoreSlots(WEEK, q, TODAY_KEY, NOW_MIN, PREFS))),
      }
      const p = {
        year: time(() => planAcross(ALL, PLAN_ITEMS, CTX)),
        week: time(() => planAcross(WEEK, PLAN_ITEMS, CTX)),
      }
      if (warm) continue
      search.year.push(s.year)
      search.week.push(s.week)
      plan.year.push(p.year)
      plan.week.push(p.week)
    }
    console.log(
      `PERF10 slots (${ALL.length} blocks behind and ahead, the week ${WEEK.length}): the five searches ${median(search.year)} ms with the year behind, ${median(search.week)} ms with the week alone; "plan my week" ${median(plan.year)} ms and ${median(plan.week)} ms (median of 15, in turn, this CI runner)`
    )
    expect(search.year).toHaveLength(15)
  })
})
