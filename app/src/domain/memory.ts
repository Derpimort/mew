/* Memory — append-only history; aggregates are always recomputed from events.
   Rule: history informs; the live week decides. Nothing here answers "now". */

import type { MemoryEvent, MemoryKind } from './types'
import { isSeedRow } from './seedRow'
import { addDaysKey, dayKey, fromDayKey, isoWeek, weekKey } from './time'

export type PageKind = 'preference' | 'learned_rule' | 'events' | 'weekly_summary'

/** Which page every memory kind lives on. Exhaustive by type, so a new
    MemoryKind fails to compile here until it has a home. */
export const PAGE_OF: Record<MemoryKind, PageKind> = {
  preference: 'preference',
  forgotten_pref: 'preference',
  learned_rule: 'learned_rule',
  dismissed_rule: 'learned_rule',
  weekly_summary: 'weekly_summary',
  completed: 'events',
  rolled: 'events',
  drift: 'events',
  interruption: 'events',
  nudge_outcome: 'events',
  rest_kept: 'events',
  rest_skipped: 'events',
}

export function isDayEvent(event: MemoryEvent): boolean {
  return PAGE_OF[event.kind] === 'events'
}

export interface MemoryAggregates {
  /** Trailing median of daily *completed* deep-work hours. Null until 3+ days of data. */
  realisticBestH: number | null
  /** rolled / (rolled + completed), per trailing Mon–Sun week, oldest → newest (up to 4). */
  carryRatioByWeek: number[]
  /** Carry-over of the most recent fully counted weeks. */
  carryRatio: number
  /** Rest blocks honored over the trailing 7 days, 0–1 (null when no rest planned). */
  restKeptRatio: number | null
  /** Consecutive trailing days (ending yesterday) with planned rest skipped. */
  restSkippedStreak: number
}

export function aggregates(events: MemoryEvent[], today: Date): MemoryAggregates {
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

  /* carry-over per Mon–Sun week, keyed by its Monday's dayKey (weekKey). A week
     number alone restarts at 1 every January, which emptied the window for the
     first four weeks of a year, and repeats every year, which merged a week
     with the same-numbered week a year earlier. */
  const byWeek = new Map<string, { rolled: number; completed: number }>()
  for (const e of events) {
    if (e.kind !== 'rolled' && e.kind !== 'completed') continue
    const wk = weekKey(fromDayKey(e.dayKey))
    const slot = byWeek.get(wk) ?? { rolled: 0, completed: 0 }
    if (e.kind === 'rolled') slot.rolled++
    else slot.completed++
    byWeek.set(wk, slot)
  }
  /* the four weeks before this one, by date */
  const thisWeek = weekKey(today)
  const firstWeek = addDaysKey(thisWeek, -28)
  const weeks = [...byWeek.entries()]
    .filter(([wk]) => wk < thisWeek && wk >= firstWeek)
    .sort(([a], [b]) => (a < b ? -1 : 1))
  const carryRatioByWeek = weeks.map(([, v]) =>
    v.rolled + v.completed === 0 ? 0 : v.rolled / (v.rolled + v.completed)
  )
  const carryRatio = carryRatioByWeek.length ? carryRatioByWeek[carryRatioByWeek.length - 1] : 0

  /* rest kept, trailing 7 days */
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
    /* days with no planned rest don't break or extend the streak */
  }

  return { realisticBestH, carryRatioByWeek, carryRatio, restKeptRatio, restSkippedStreak }
}

/** Four consecutive trailing weeks of carry-over above the threshold (kinder-plan trigger). */
export function heavyCarryWeeks(agg: MemoryAggregates, threshold = 0.3): boolean {
  return agg.carryRatioByWeek.length >= 4 && agg.carryRatioByWeek.every((r) => r > threshold)
}

/** Self-interruption count in the trailing hour (guard-the-block trigger). */
export function interruptionsLastHour(events: MemoryEvent[], now: number): number {
  return events.filter((e) => e.kind === 'interruption' && now - e.ts <= 60 * 60 * 1000).length
}

/* ── overnight consolidation (PRD §8) ─────────────────────────────────
   The brain sharpens while you sleep: raw events older than the analysis
   horizon compact into one weekly_summary per ISO week. Aggregates and
   insights only read recent raw events, so nothing they compute changes —
   this bounds growth while keeping deep history queryable. The sample
   week's history (DS-1's seed rows) is nobody's: past the horizon it is
   let go with no summary, so no week's numbers carry it (task 147). */

const CONSOLIDATE_AFTER_DAYS = 56

export function isoWeekKey(day: string): string {
  const date = fromDayKey(day)
  const week = isoWeek(date)
  const thursday = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()))
  thursday.setUTCDate(thursday.getUTCDate() + 4 - (thursday.getUTCDay() || 7))
  return `${thursday.getUTCFullYear()}-w${String(week).padStart(2, '0')}`
}

/* state, not history: a standing or learned rule (or a recorded dismissal)
   never ages out; compacting it would un-teach MEW (#327) */
const STATE_KINDS = new Set<string>([
  'weekly_summary',
  'preference',
  'learned_rule',
  'dismissed_rule',
  'forgotten_pref', // #15: a forget must outlive compaction, or the brain's copy returns
])
const pastHorizon = (e: MemoryEvent, floor: string) => !STATE_KINDS.has(e.kind) && e.dayKey < floor

/** Task 125: whether a fold at `today` has history past the horizon to take,
    before any say on which device writes it (consolidate's `canFold`). */
export function foldDue(events: MemoryEvent[], today: Date): boolean {
  const floor = addDaysKey(dayKey(today), -CONSOLIDATE_AFTER_DAYS)
  return events.some((e) => pastHorizon(e, floor))
}

export interface ConsolidationResult {
  kept: MemoryEvent[]
  removedIds: string[]
  summaries: MemoryEvent[]
}

export function consolidate(
  events: MemoryEvent[],
  today: Date,
  _uid: () => string,
  origin?: string,
  canFold: (event: MemoryEvent) => boolean = () => true
): ConsolidationResult {
  const floor = addDaysKey(dayKey(today), -CONSOLIDATE_AFTER_DAYS)
  const kept: MemoryEvent[] = []
  const old: MemoryEvent[] = []
  const dropped: string[] = []
  for (const e of events) {
    if (!pastHorizon(e, floor)) kept.push(e)
    else if (isSeedRow(e)) dropped.push(e.id)
    else if (canFold(e)) old.push(e)
    else kept.push(e)
  }
  if (!old.length) return { kept, removedIds: dropped, summaries: [] }

  const byWeek = new Map<string, { week: string; by?: string; events: MemoryEvent[] }>()
  for (const e of old) {
    const week = isoWeekKey(e.dayKey)
    const by = e.by ?? origin
    const key = `${week}\u0000${by ?? ''}`
    const current = byWeek.get(key) ?? { week, by, events: [] }
    byWeek.set(key, { ...current, events: [...current.events, e] })
  }
  const summaries: MemoryEvent[] = [...byWeek.values()].map(({ week, by, events: evs }) => {
    const first = evs.reduce((a, b) => (a.dayKey < b.dayKey ? a : b))
    return {
      id: `ws:${week}:${by ?? 'local'}`,
      ts: first.ts,
      kind: 'weekly_summary' as const,
      dayKey: first.dayKey,
      ...(by ? { by } : {}),
      foldedAt: today.getTime(),
      summary: {
        completed: evs.filter((e) => e.kind === 'completed').length,
        rolled: evs.filter((e) => e.kind === 'rolled').length,
        deepMin: evs
          .filter((e) => e.kind === 'completed' && e.deep)
          .reduce((s, e) => s + (e.plannedMin ?? 0), 0),
        restKept: evs.filter((e) => e.kind === 'rest_kept').length,
        restSkipped: evs.filter((e) => e.kind === 'rest_skipped').length,
        drifts: evs.filter((e) => e.kind === 'drift').length,
      },
    }
  })

  const folded: MemoryEvent[] = []
  const absorbedIds: string[] = []
  let keptWithFolds = [...kept]
  for (const next of summaries) {
    const week = isoWeekKey(next.dayKey)
    const by = next.by ?? origin
    const matching = keptWithFolds.filter(
      (e) => e.kind === 'weekly_summary' && isoWeekKey(e.dayKey) === week && (e.by ?? origin) === by
    )
    const rows = [...matching, next]
    const totals = rows.reduce<NonNullable<MemoryEvent['summary']>>(
      (sum, row) => ({
        completed: sum.completed + (row.summary?.completed ?? 0),
        rolled: sum.rolled + (row.summary?.rolled ?? 0),
        deepMin: sum.deepMin + (row.summary?.deepMin ?? 0),
        restKept: sum.restKept + (row.summary?.restKept ?? 0),
        restSkipped: sum.restSkipped + (row.summary?.restSkipped ?? 0),
        drifts: sum.drifts + (row.summary?.drifts ?? 0),
      }),
      { completed: 0, rolled: 0, deepMin: 0, restKept: 0, restSkipped: 0, drifts: 0 }
    )
    const foldedAt = Math.max(today.getTime(), ...matching.map((e) => (e.foldedAt ?? e.ts) + 1))
    const row: MemoryEvent = {
      ...next,
      ts: Math.min(...rows.map((e) => e.ts)),
      dayKey: rows.map((e) => e.dayKey).sort()[0],
      foldedAt,
      summary: totals,
    }
    if (matching.length) {
      absorbedIds.push(...matching.map((e) => e.id))
      const at = keptWithFolds.indexOf(matching[0])
      const remove = new Set(matching.map((e) => e.id))
      keptWithFolds = keptWithFolds.filter((e) => !remove.has(e.id))
      keptWithFolds.splice(at, 0, row)
    } else {
      keptWithFolds.push(row)
    }
    folded.push(row)
  }
  return {
    kept: keptWithFolds,
    removedIds: [...new Set([...dropped, ...old.map((e) => e.id), ...absorbedIds])],
    summaries: folded,
  }
}
