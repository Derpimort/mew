/* PERF 10 (task 123): the tick's folds stop growing with history. The guard:
   aggregates and detectTaskRules as they were (word for word, but for their
   names) and as they are, run on one synthetic year, RAW and FOLDED, give the
   same answer on every day around today. And aggregates, the insights, the
   energy profile (the memory console reads it with the day's fold) and the
   drift check (which standing rules the last two weeks contradict) read only
   the day of the moment they are given, so one read a day serves every tick
   of it.
   Each test also logs both paths' median times on this runner, run in turn;
   they are this runner's numbers, and nothing here asserts a time. */

import { describe, expect, it } from 'vitest'
import { energyProfile } from '../energy'
import { computeInsights, normTitle, prefContradictions } from '../insights'
import { detectTaskRules, type RuleCandidate } from '../learn'
import { aggregates, type MemoryAggregates } from '../memory'
import { matchesPref } from '../prefs'
import { windowOf } from '../scheduler'
import { addDaysKey, dayKey, fromDayKey, weekKey } from '../time'
import type { MemoryEvent } from '../types'
import { perfYear, YEAR_NOW } from './perfYear'

/* ── aggregates as it was (50c2a77), word for word ── */

function aggregatesAsItWas(events: MemoryEvent[], today: Date): MemoryAggregates {
  const todayKey = dayKey(today)

  /* realistic best: per-day sum of completed deep minutes, trailing 14 days (excl. today) */
  const deepByDay = new Map<string, number>()
  for (const e of events) {
    if (e.kind !== 'completed' || !e.deep || !e.plannedMin) continue
    if (e.dayKey >= todayKey) continue
    deepByDay.set(e.dayKey, (deepByDay.get(e.dayKey) ?? 0) + e.plannedMin)
  }
  const floor14 = addDaysKey(todayKey, -14)
  const recent = [...deepByDay.entries()].filter(([k]) => k >= floor14).map(([, v]) => v / 60)
  recent.sort((a, b) => a - b)
  const realisticBestH =
    recent.length >= 3
      ? Math.round(
          (recent.length % 2
            ? recent[(recent.length - 1) / 2]
            : (recent[recent.length / 2 - 1] + recent[recent.length / 2]) / 2) * 2
        ) / 2
      : null

  const byWeek = new Map<string, { rolled: number; completed: number }>()
  for (const e of events) {
    if (e.kind !== 'rolled' && e.kind !== 'completed') continue
    const wk = weekKey(fromDayKey(e.dayKey))
    const slot = byWeek.get(wk) ?? { rolled: 0, completed: 0 }
    if (e.kind === 'rolled') slot.rolled++
    else slot.completed++
    byWeek.set(wk, slot)
  }
  const thisWeek = weekKey(today)
  const firstWeek = addDaysKey(thisWeek, -28)
  const weeks = [...byWeek.entries()]
    .filter(([wk]) => wk < thisWeek && wk >= firstWeek)
    .sort(([a], [b]) => (a < b ? -1 : 1))
  const carryRatioByWeek = weeks.map(([, v]) =>
    v.rolled + v.completed === 0 ? 0 : v.rolled / (v.rolled + v.completed)
  )
  const carryRatio = carryRatioByWeek.length ? carryRatioByWeek[carryRatioByWeek.length - 1] : 0

  const floor7 = addDaysKey(todayKey, -7)
  let kept = 0
  let skipped = 0
  const restByDay = new Map<string, 'kept' | 'skipped'>()
  for (const e of events) {
    if (e.kind !== 'rest_kept' && e.kind !== 'rest_skipped') continue
    if (e.dayKey < floor7 || e.dayKey >= todayKey) continue
    if (e.kind === 'rest_kept') kept++
    else skipped++
    restByDay.set(e.dayKey, e.kind === 'rest_kept' ? 'kept' : 'skipped')
  }
  const restKeptRatio = kept + skipped === 0 ? null : kept / (kept + skipped)

  let restSkippedStreak = 0
  for (let i = 1; i <= 7; i++) {
    const k = addDaysKey(todayKey, -i)
    const v = restByDay.get(k)
    if (v === 'skipped') restSkippedStreak++
    else if (v === 'kept') break
  }

  return { realisticBestH, carryRatioByWeek, carryRatio, restKeptRatio, restSkippedStreak }
}

/* ── detectTaskRules as it was (50c2a77), word for word, with its helpers ── */

function detectTaskRulesAsItWas(
  events: readonly MemoryEvent[],
  covered: readonly string[],
  dismissed: readonly string[],
  opts: { minSupport?: number } = {}
): RuleCandidate[] {
  const minSupport = opts.minSupport ?? 3
  const groups = new Map<string, MemoryEvent[]>()
  for (const e of events) {
    if (e.kind !== 'completed' || !e.title) continue
    const k = normTitle(e.title)
    if (!k) continue
    groups.set(k, [...(groups.get(k) ?? []), e])
  }

  const out: RuleCandidate[] = []
  for (const [match, evs] of groups) {
    if (evs.length < minSupport) continue
    if (dismissed.includes(match)) continue
    if (covered.some((c) => matchesPref(match, c))) continue
    const dims = signature(evs)
    if (!hasDim(dims)) continue
    out.push({ match, title: baseTitle(evs[evs.length - 1].title!), support: evs.length, dims })
  }

  return out.sort(
    (a, b) =>
      b.support - a.support ||
      dimCount(b.dims) - dimCount(a.dims) ||
      (a.match < b.match ? -1 : a.match > b.match ? 1 : 0)
  )
}
function signature(evs: MemoryEvent[]): RuleCandidate['dims'] {
  const dims: RuleCandidate['dims'] = {}
  const durs = evs.map((e) => e.plannedMin).filter((d): d is number => d != null)
  if (durs.length === evs.length && durs.length > 0) {
    const sorted = [...durs].sort((a, b) => a - b)
    if (sorted[sorted.length - 1] - sorted[0] <= 15) dims.durationMin = median(sorted)
  }
  const tag = unanimous(evs.map((e) => e.tag))
  if (tag) dims.tag = tag
  const window = unanimous(evs.map((e) => (e.startMin != null ? windowOf(e.startMin) : null)))
  if (window) dims.window = window
  const attention = unanimous(
    evs.map((e) => (e.attention === 'background' ? 'background' : 'focus'))
  )
  if (attention === 'background') dims.attention = 'background'
  return dims
}
function baseTitle(title: string): string {
  return title.split('—')[0].trim()
}
function unanimous<T>(vals: (T | null | undefined)[]): T | null {
  const first = vals[0]
  if (first == null) return null
  return vals.every((v) => v === first) ? first : null
}
function median(sorted: number[]): number {
  const mid = sorted.length >> 1
  const m = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
  return Math.round(m / 5) * 5
}
function hasDim(d: RuleCandidate['dims']): boolean {
  return d.durationMin != null || d.tag != null || d.window != null || d.attention != null
}
function dimCount(d: RuleCandidate['dims']): number {
  return (
    (d.durationMin != null ? 1 : 0) +
    (d.tag != null ? 1 : 0) +
    (d.window != null ? 1 : 0) +
    (d.attention != null ? 1 : 0)
  )
}

/* ── timing: both paths in turn, so neither runs first every time; the
   median of fifteen runs each after three warm-ups ── */

function medians(was: () => unknown, is: () => unknown): [number, number] {
  for (let i = 0; i < 3; i++) {
    was()
    is()
  }
  const ms: [number[], number[]] = [[], []]
  const time = (run: () => unknown, into: number[]) => {
    const t = performance.now()
    run()
    into.push(performance.now() - t)
  }
  for (let i = 0; i < 15; i++) {
    if (i % 2) {
      time(is, ms[1])
      time(was, ms[0])
    } else {
      time(was, ms[0])
      time(is, ms[1])
    }
  }
  const mid = (xs: number[]) => [...xs].sort((x, y) => x - y)[xs.length >> 1]
  return [mid(ms[0]), mid(ms[1])]
}
const fmt = (ms: number) => `${ms.toFixed(2)} ms`

const TODAY = dayKey(YEAR_NOW)
/* ten weeks back to ten days on: week starts, the turn of the year, and
   days the year holds nothing for */
const AROUND = Array.from({ length: 81 }, (_, i) => addDaysKey(TODAY, i - 70))
const at = (day: string, h: number, m = 0) => {
  const d = fromDayKey(day)
  d.setHours(h, m)
  return d
}

describe('PERF 10: the tick folds the year once a day', () => {
  for (const shape of ['raw', 'folded'] as const)
    it(`aggregates gives the answer it gave on every day around today (${shape} year)`, () => {
      const { memory } = perfYear(shape)
      /* the year exercises every number: a realistic best, four weeks of
         carry-over, and a rest streak */
      const now = aggregatesAsItWas(memory, YEAR_NOW)
      expect(now.realisticBestH).not.toBeNull()
      expect(now.carryRatioByWeek).toHaveLength(4)
      expect(now.restKeptRatio).not.toBeNull()
      for (const day of AROUND)
        expect([day, aggregates(memory, at(day, 10))]).toEqual([
          day,
          aggregatesAsItWas(memory, at(day, 10)),
        ])
      const [was, is] = medians(
        () => aggregatesAsItWas(memory, YEAR_NOW),
        () => aggregates(memory, YEAR_NOW)
      )
      console.log(
        `PERF10 aggregates, ${shape} year (${memory.length} events): as it was ${fmt(was)}, as it is ${fmt(is)} (median of 15, in turn, this CI runner)`
      )
    }, 60_000)

  it('aggregates, the insights, the energy profile and the drift check read only the day: every moment of a day gives one answer', () => {
    const { memory } = perfYear('raw')
    const prefs = memory.flatMap((e) => (e.pref ? [e.pref] : []))
    for (const day of [TODAY, addDaysKey(TODAY, -6), addDaysKey(TODAY, 3)]) {
      const first = at(day, 0, 0)
      const agg = aggregates(memory, first)
      const insights = computeInsights(memory, agg, first)
      const energy = energyProfile(memory, agg, first)
      expect(energy, `${day}: the premise, a profile`).not.toBeNull()
      const drifts = prefContradictions(prefs, memory, first)
      for (const [h, m] of [
        [0, 1],
        [9, 30],
        [12, 0],
        [18, 45],
        [23, 59],
      ] as const) {
        const moment = at(day, h, m)
        expect(aggregates(memory, moment)).toEqual(agg)
        expect(computeInsights(memory, aggregates(memory, moment), moment)).toEqual(insights)
        expect(energyProfile(memory, aggregates(memory, moment), moment)).toEqual(energy)
        expect(prefContradictions(prefs, memory, moment)).toEqual(drifts)
      }
    }
  }, 60_000)

  for (const shape of ['raw', 'folded'] as const)
    it(`detectTaskRules gives the candidates it gave (${shape} year)`, () => {
      const { memory } = perfYear(shape)
      const cases: [string[], string[]][] = [
        [[], []],
        [['walk'], []],
        [[], ['reading', 'inbox pass']],
        [['draft notes'], ['walk']],
      ]
      for (const [covered, dismissed] of cases)
        expect(detectTaskRules(memory, covered, dismissed)).toEqual(
          detectTaskRulesAsItWas(memory, covered, dismissed)
        )
      /* the year holds habits to offer */
      expect(detectTaskRulesAsItWas(memory, [], []).length).toBeGreaterThan(1)
      const [was, is] = medians(
        () => detectTaskRulesAsItWas(memory, [], []),
        () => detectTaskRules(memory, [], [])
      )
      console.log(
        `PERF10 detectTaskRules, ${shape} year (${memory.length} events): as it was ${fmt(was)}, as it is ${fmt(is)} (median of 15, in turn, this CI runner)`
      )
    }, 60_000)
})
