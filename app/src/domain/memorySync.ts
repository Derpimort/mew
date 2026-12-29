/* Memory sync planning (MEMORY S3): pure. Which page each memory row lives on,
   which rows a page holds right now, when a changed page is due, and in what
   order a drain sends. The page format itself (slugs, rendering) is the
   brain adapter's (adapters/brain/records.ts, recordRender.ts); the I/O is
   state/brainOutbox.ts, behind the switch in state/brainSync.ts.

   The rule this serves: every change is saved on the device first and
   reaches the brain as soon as it answers, as one page per thing, however
   many times it changed in between. */

import { prefKey } from './prefMerge'
import type { MemoryEvent, MemoryKind } from './types'

/** The page kinds memory rows live on. */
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

/** A page, named by what it holds: enough to render it again from the
    local copy at any time. */
export type PageRef =
  | { rec: 'preference' | 'learned_rule'; key: string }
  | { rec: 'events'; day: string }
  | { rec: 'weekly_summary'; week: string }

/** The ISO week a dayKey falls in, as `<isoYear>-w<ww>` (2026-12-29 →
    2026-w53, 2025-12-29 → 2026-w01). Calendar math in UTC, so no time zone
    or DST shift can move a day into the wrong week. */
export function isoWeekKey(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  const x = new Date(Date.UTC(y, m - 1, d))
  x.setUTCDate(x.getUTCDate() + 4 - (x.getUTCDay() || 7)) // the week's Thursday
  const year = x.getUTCFullYear()
  const week = Math.ceil(((x.getTime() - Date.UTC(year, 0, 1)) / 86_400_000 + 1) / 7)
  return `${year}-w${String(week).padStart(2, '0')}`
}

/** A rulebook row's identity (prefKey for a pref, the exact match for a
    learned rule), or null for any other kind or a row with no payload. */
export function stateKeyOf(ev: MemoryEvent): string | null {
  const page = PAGE_OF[ev.kind]
  if (page === 'preference') return ev.pref ? prefKey(ev.pref) : null
  if (page === 'learned_rule') return ev.rule ? ev.rule.match : null
  return null
}

/** The page a row lives on; null for a rulebook row with nothing to key it
    by, or a kind this build does not know. */
export function refOf(ev: MemoryEvent): PageRef | null {
  const page = PAGE_OF[ev.kind]
  if (page === 'preference' || page === 'learned_rule') {
    const key = stateKeyOf(ev)
    return key === null ? null : { rec: page, key }
  }
  if (page === 'weekly_summary') return { rec: page, week: isoWeekKey(ev.dayKey) }
  if (page === 'events') return { rec: page, day: ev.dayKey }
  return null
}

export type StateRef = Extract<PageRef, { key: string }>

/** A rulebook page (one rule), as opposed to a log page (a day or a week). */
export function isStateRef(ref: PageRef): ref is StateRef {
  return ref.rec === 'preference' || ref.rec === 'learned_rule'
}

/** One string per page, for deduping refs. */
export function refId(ref: PageRef): string {
  if (isStateRef(ref)) return `${ref.rec}:${ref.key}`
  return ref.rec === 'events' ? `events:${ref.day}` : `weekly_summary:${ref.week}`
}

/** The distinct pages a set of rows touches, in first-seen order. */
export function refsOf(events: readonly MemoryEvent[]): PageRef[] {
  const out = new Map<string, PageRef>()
  for (const e of events) {
    const r = refOf(e)
    if (r && !out.has(refId(r))) out.set(refId(r), r)
  }
  return [...out.values()]
}

/** The rows a page holds now. A rulebook page holds the newest row for its
    key (the same "newest decides" as localPrefState), or none, which renders
    as retired: undoing the only remember must retire the brain's copy, or the
    next reconcile would bring it back. A log page is this device's own: it
    holds every row of its day or week that was created here (`by` is this
    device, or absent on a row from before origins were stamped). */
export function rowsFor(
  ref: PageRef,
  memory: readonly MemoryEvent[],
  device: string
): MemoryEvent[] {
  if (isStateRef(ref)) {
    for (let i = memory.length - 1; i >= 0; i--) {
      const e = memory[i]
      if (PAGE_OF[e.kind] === ref.rec && stateKeyOf(e) === ref.key) return [e]
    }
    return []
  }
  const own = (e: MemoryEvent) => (e.by ?? device) === device
  if (ref.rec === 'events') {
    const day = ref.day
    return memory.filter((e) => PAGE_OF[e.kind] === 'events' && e.dayKey === day && own(e))
  }
  const week = ref.week
  return memory.filter(
    (e) => e.kind === 'weekly_summary' && isoWeekKey(e.dayKey) === week && own(e)
  )
}

/** A rulebook edit lands within seconds; a day's log coalesces for a minute
    (the chat batcher's cadence), so a busy day rewrites its page rarely. */
export const STATE_DEBOUNCE_MS = 2_000
export const LOG_DEBOUNCE_MS = 60_000

export function debounceFor(ref: PageRef): number {
  return isStateRef(ref) ? STATE_DEBOUNCE_MS : LOG_DEBOUNCE_MS
}

/** A page marked again while its window is still open keeps the earlier due
    time, so the first change starts the clock and the rest ride along (the
    chat batcher's shape): a page that keeps changing still goes once per
    window. A mark whose due time has passed (its page is already going)
    starts a new window. Either way it is a new change, so its failed-send
    count starts over. */
export function remark<T extends { markedAt: number; dueAt: number; attempts: number }>(
  prev: T | undefined,
  next: T
): T {
  const open = prev !== undefined && prev.dueAt > next.markedAt
  return { ...next, dueAt: open ? Math.min(prev.dueAt, next.dueAt) : next.dueAt, attempts: 0 }
}

export const BACKOFF_MIN_MS = 1_000
export const BACKOFF_MAX_MS = 5 * 60_000

/** After the nth failed send in a row: 1 s, 2 s, 4 s, … up to 5 min. */
export function backoffMs(attempts: number): number {
  return Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * 2 ** Math.max(0, attempts - 1))
}

/* Send order: a week's summary before the day pages it empties (so the brain
   never holds a week with neither), then the rulebook, then the days. */
const ORDER: Record<PageRef['rec'], number> = {
  weekly_summary: 0,
  preference: 1,
  learned_rule: 1,
  events: 2,
}

/** The rows a drain sends now, in order. `all` (the window closing, or the
    brain coming back) sends every waiting row, debounce or backoff. */
export function drainPlan<T extends { ref: PageRef; dueAt: number }>(
  rows: readonly T[],
  now: number,
  all = false
): T[] {
  return rows
    .filter((r) => all || r.dueAt <= now)
    .sort((a, b) => ORDER[a.ref.rec] - ORDER[b.ref.rec] || a.dueAt - b.dueAt)
}
