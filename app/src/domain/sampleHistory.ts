/* Task 185: the sample history 2026.9.0's first-run seed wrote into every
   fresh profile (2026.12.0's seed is the same code), recognised by its exact
   shape so it stays on this device: on no brain page, kept raw by the fold,
   still in every backup, until the owner sends it too.

   That seed (36f1736, state/seed.ts) wrote plain uid() ids, so DS-1's id
   mark (seedRow.ts) misses its rows. What it wrote is otherwise exact: each
   row's kind, tag, length, title, times and its `ts`, to the millisecond, in
   local time, at a fixed offset from the day it ran. A row counts as sample
   only when every one of those matches a row the seed writes for one common
   first-run day, and that day is on or before the profile's first audit row
   (the first load writes it just before the seed runs). Age alone marks
   nothing: a restored profile's real rows older than the profile keep their
   own times, so they match no seed row.

   This module loads on its own (the start's pass, the move's line and its
   tap, state/store.ts), so main carries none of it. */

import { addDaysKey, dayKey, fromDayKey, isoWeek, weekKeys } from './time'
import { isSeedRow } from './seedRow'
import type { MemoryEvent, Settings, Tag } from './types'

interface DayPlan {
  tag: Tag
  start: number // hours
  end: number
}

/* the seed's own plans, the fields its memory rows read (title, protection
   and the open days ahead wrote blocks only) */
const PAST_DAY: DayPlan[] = [
  { tag: 'work', start: 9, end: 10 },
  { tag: 'work', start: 10, end: 13 },
  { tag: 'work', start: 14, end: 16 },
  { tag: 'private', start: 17, end: 18 },
]
const FIRST_DAY: DayPlan[] = [
  { tag: 'work', start: 9, end: 11.5 },
  { tag: 'work', start: 11.5, end: 12 },
  { tag: 'private', start: 13, end: 13.75 },
  { tag: 'work', start: 14.5, end: 15 },
  { tag: 'private', start: 16, end: 17 },
  { tag: 'rest', start: 18, end: 19 },
]
const DEEP_HOURS = [5, 5.5, 6, 5.5, 5] // Mon–Fri

const H = (h: number) => Math.round(h * 60)
/* as the seed wrote them: setHours drops a fractional hour (11.5 → 11:00) */
const tsAt = (key: string, hour: number) => fromDayKey(key).setHours(hour, 0, 0, 0)
const tsAtMin = (key: string, min: number) => fromDayKey(key).setHours(0, min, 0, 0)

type Row = Omit<MemoryEvent, 'id'>

/** The memory rows 2026.9.0's seed writes for a first run on `first`, its
    first day's rows all included (the seed wrote those whose block had ended
    by then; a row it did not write matches nothing). */
export function seedRows(first: string): Row[] {
  const week = weekKeys(fromDayKey(first))
  const rows: Row[] = []
  const planRow = (key: string, p: DayPlan, done: boolean): Row => ({
    ts: tsAt(key, p.end),
    kind: done ? 'completed' : 'rolled',
    dayKey: key,
    tag: p.tag,
    plannedMin: H(p.end - p.start),
    deep: p.tag === 'work' && p.end - p.start >= 1,
  })
  for (const key of week) {
    if (key < first) {
      for (const p of PAST_DAY) {
        rows.push(planRow(key, p, !(p.tag === 'work' && p.start >= 14)))
        if (p.tag !== 'work') rows.push({ ts: tsAt(key, 21), kind: 'rest_kept', dayKey: key })
      }
    } else if (key === first) for (const p of FIRST_DAY) rows.push(planRow(key, p, true))
  }
  for (let w = 1; w <= 3; w++) {
    const mon = addDaysKey(week[0], -7 * w)
    for (let d = 0; d < 5; d++) {
      const key = addDaysKey(mon, d)
      const deepEnd = 9 * 60 + H(DEEP_HOURS[d])
      rows.push({
        ts: tsAtMin(key, deepEnd + 20),
        kind: 'completed',
        dayKey: key,
        tag: 'work',
        plannedMin: H(DEEP_HOURS[d]),
        deep: true,
        title: 'Deep work',
        startMin: 9 * 60,
        endMin: deepEnd,
      })
      const holds = d <= 1
      rows.push({
        ts: tsAtMin(key, holds ? 16 * 60 + 15 : 18 * 60),
        kind: holds ? 'completed' : 'rolled',
        dayKey: key,
        tag: 'work',
        plannedMin: 45,
        deep: false,
        title: d === 4 ? 'Q3 deck — polish' : 'Inbox sweep',
        startMin: 15 * 60 + 30,
        endMin: 16 * 60 + 15,
      })
      if (d >= 2) rows.push({ ts: tsAtMin(key, 15 * 60 + 40), kind: 'drift', dayKey: key })
      rows.push({
        ts: tsAt(key, 21),
        kind: d === 2 && w === 1 ? 'rest_skipped' : 'rest_kept',
        dayKey: key,
      })
    }
  }
  return rows
}

/** The weekly summaries 2026.9.0's fold (36f1736, domain/memory.ts
    consolidate) makes of the seed's rows alone: one for each run of seed
    days it folded in one night, inside one of its weeks and before the first
    run (from that day on, the owner's own rows share the days). Its summary
    takes the day and `ts` of the last row of its first day: the rest row. */
export function seedSummaries(first: string): Row[] {
  const byDay = new Map<string, Row[]>()
  for (const r of seedRows(first))
    if (r.dayKey < first) byDay.set(r.dayKey, [...(byDay.get(r.dayKey) ?? []), r])
  const days = [...byDay.keys()].sort()
  const weekOf = (key: string) => {
    const d = fromDayKey(key)
    return `${d.getFullYear()}-w${isoWeek(d)}`
  }
  const out: Row[] = []
  for (let i = 0; i < days.length; i++) {
    const evs: Row[] = []
    for (let j = i; j < days.length && weekOf(days[j]) === weekOf(days[i]); j++) {
      evs.push(...byDay.get(days[j])!)
      const count = (kind: MemoryEvent['kind']) => evs.filter((e) => e.kind === kind).length
      out.push({
        ts: tsAt(days[i], 21),
        kind: 'weekly_summary',
        dayKey: days[i],
        summary: {
          completed: count('completed'),
          rolled: count('rolled'),
          deepMin: evs
            .filter((e) => e.kind === 'completed' && e.deep)
            .reduce((s, e) => s + (e.plannedMin ?? 0), 0),
          restKept: count('rest_kept'),
          restSkipped: count('rest_skipped'),
          drifts: count('drift'),
        },
      })
    }
  }
  return out
}

/* the fields the seed and its fold wrote; a row carrying any other (a block
   id, a focus setting, a nudge, a rule) was written by something else */
const SHAPE = new Set([
  'id',
  'ts',
  'kind',
  'dayKey',
  'tag',
  'plannedMin',
  'deep',
  'title',
  'startMin',
  'endMin',
  'summary',
  'by', // the move stamps it on every row
  'sample',
])
const sig = (e: Row) => {
  const m = e.summary
  return [
    e.kind,
    e.dayKey,
    e.ts,
    e.tag,
    e.plannedMin,
    e.deep,
    e.title,
    e.startMin,
    e.endMin,
    m && [m.completed, m.rolled, m.deepMin, m.restKept, m.restSkipped, m.drifts],
  ].join('|')
}

/** The ids of the rows 2026.9.0's seed (or its fold) wrote here, for the one
    first-run day that explains the most of them, on or before the profile's
    first audit row (`firstAudit`, its ms). Each id matches one seed row
    exactly; a profile that lost some keeps the rest as they are. */
export function sampleRows(memory: readonly MemoryEvent[], firstAudit: number): string[] {
  const last = dayKey(new Date(firstAudit))
  const bySig = new Map<string, string[]>()
  /* every seed row sits on a whole minute, within 27 days before its first
     run (the Monday three weeks before that week, through the day itself) */
  const firsts = new Set<string>()
  for (const e of memory) {
    if (isSeedRow(e) || e.ts % 60_000 !== 0 || Object.keys(e).some((k) => !SHAPE.has(k))) continue
    const k = sig(e)
    bySig.set(k, [...(bySig.get(k) ?? []), e.id])
    for (let i = 0; i <= 27; i++) {
      const f = addDaysKey(e.dayKey, i)
      if (f > last) break
      firsts.add(f)
    }
  }
  let best: string[] = []
  for (const first of firsts) {
    const ids: string[] = []
    for (const r of [...seedRows(first), ...seedSummaries(first)]) {
      const id = bySig.get(sig(r))?.find((x) => !ids.includes(x))
      if (id) ids.push(id)
    }
    if (ids.length > best.length) best = ids
  }
  return best
}

/** The start's pass: the sample rows in `memory`, marked to stay here.
    `audit` is the audit log, newest first, so its last row is the
    profile's first; a profile with none marks nothing. */
export function markedRows(
  memory: readonly MemoryEvent[],
  audit: readonly { timestamp: number }[]
): MemoryEvent[] {
  const first = audit[audit.length - 1]?.timestamp
  const ids = new Set(first == null ? [] : sampleRows(memory, first))
  return memory.filter((e) => ids.has(e.id)).map((e) => ({ ...e, sample: true as const }))
}

/** "send them too": every marked row, its mark let go */
export const unmarked = (memory: readonly MemoryEvent[]): MemoryEvent[] =>
  memory.filter((e) => e.sample).map(({ sample: _sample, ...e }) => e)

/* the move's line and its chip live in main (store.ts sampleKeptLine), so
   the move says it whether or not this chunk is in (lazy-load rule 7) */
export const sentLine = (n: number) =>
  `Done: the ${n} sample entr${n === 1 ? 'y goes' : 'ies go'} to your brain too.`

/** "send them too": every marked row, its mark let go, the owner's word
    that keeps a later start from marking them again, and the line */
export function sendAll(s: { memory: readonly MemoryEvent[]; settings: Settings }) {
  const rows = unmarked(s.memory)
  return {
    rows,
    settings: { ...s.settings, sampleSent: true as const },
    line: sentLine(rows.length),
  }
}
