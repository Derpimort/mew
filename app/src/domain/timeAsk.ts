/* Task 73: how a plan's time reads, beyond the pick itself. With no time
   asked for, the habit start: the hour the owner's finished sessions of that
   title keep, when that span is free. With a time asked for, the turns the
   receipt says and the one tap beside it: a time already gone by today, "next
   friday" said on a Friday, and a bare "at 7" read as 19:00. Planner logic
   and receipt text, so it rides the day planner's chunk (dayProposal
   re-exports it; the bundle rule, board 4486): a plan made before the planner
   is in takes the usual pick and holds what was asked, with a plain receipt. */

import { normTitle } from './insights'
import type { Placement } from './placement'
import { matchesPref } from './prefs'
import type { PlacementNote } from './preview'
import { addDaysKey, fmtTime } from './time'
import { conflictsWith } from './week'
import type { Block, MemoryEvent, PrefPayload } from './types'

const STARTS = new WeakMap<readonly MemoryEvent[], Map<string, number>>()

function medianOf(arr: number[]): number {
  const mid = arr.length >> 1
  return arr.length % 2 ? arr[mid] : Math.round((arr[mid - 1] + arr[mid]) / 2)
}

/** The hour a title usually starts: the median start of its finished
    sessions in the trailing 8 weeks, on a 5-minute grid, when three or more
    began within an hour of one another. Read once per memory. */
export function usualStart(
  events: readonly MemoryEvent[],
  title: string,
  nowMs: number
): number | undefined {
  let map = STARTS.get(events)
  if (!map) {
    const floor = nowMs - 56 * 24 * 60 * 60 * 1000
    const starts = new Map<string, number[]>()
    for (const e of events) {
      if (e.kind !== 'completed' || e.ts < floor || e.ts > nowMs) continue
      if (!e.title || !e.plannedMin || e.startMin == null) continue
      const k = normTitle(e.title)
      starts.set(k, [...(starts.get(k) ?? []), e.startMin])
    }
    map = new Map()
    for (const [k, at] of starts) {
      at.sort((a, b) => a - b)
      if (at.length >= 3 && at[at.length - 1] - at[0] <= 60)
        map.set(k, Math.round(medianOf(at) / 5) * 5)
    }
    STARTS.set(events, map)
  }
  return map.get(normTitle(title))
}

/** Whether the usual start holds this plan: no planner rule says when the
    title goes, the hour is still ahead today, and its span is free that day. */
export function habitFree(
  habit: number,
  at: {
    title: string
    dayKey: string
    todayKey: string
    nowMin: number
    durationMin: number
    occupied: Block[]
    prefs: PrefPayload[]
  }
): boolean {
  return (
    !at.prefs.some(
      (r) =>
        !/^(priority|ordering|duration-default|budget|fact)$/.test(r.kind) &&
        matchesPref(at.title, r.match)
    ) &&
    (at.dayKey !== at.todayKey || habit >= at.nowMin) &&
    !conflictsWith(at.occupied, at.dayKey, habit, habit + at.durationMin, undefined, at.prefs)
      .length
  )
}

/** the same span on another day, as a placement's one-tap alternative */
function sameSpanOn(b: Block, dayKey: string, shift = 0): Placement {
  return {
    dayKey,
    startMin: b.startMin + shift,
    endMin: b.endMin + shift,
    score: 0,
    why: '',
    tier: 'other-day',
    notes: [],
  }
}

/** What a stated time says beside its receipt, and its one tap:
    - a time already passed today lands as asked, named, and the same span
      tomorrow waits as the alternative;
    - "next friday" said on a Friday lands a week on, and today's same time,
      while it is still ahead, is the alternative (task 73);
    - a bare "at 7" read as 19:00 says so, and the morning's same time, while
      it is still ahead, is the one tap (ruling 3988).
    `alternative` is set only when the placement had none (`taken`). */
export function statedTimeTurns(
  placed: Block,
  at: {
    landKey: string
    todayKey: string
    nowMin: number
    /** the owner asked for this place (not MEW's own pass, not background) */
    asked: boolean
    taken: boolean
    aWeekOn?: boolean
    halfDay?: boolean
    /** a ruled start gone by today, the place took the next free time (task 144) */
    gone?: number
  }
): { notes: PlacementNote[]; alternative: Placement | null } {
  const notes: PlacementNote[] = []
  let alternative: Placement | null = null
  const free = () => !at.taken && !alternative
  if (at.asked && free() && at.landKey === at.todayKey && placed.startMin < at.nowMin) {
    notes.push({ kind: 'passed', text: `${fmtTime(placed.startMin)} has already passed today` })
    alternative = sameSpanOn(placed, addDaysKey(at.todayKey, 1))
  }
  /* a ruled time gone by today: today took the next free time, and the
     ruled time tomorrow is the one tap (task 144) */
  if (at.gone != null && free()) {
    notes.push({ kind: 'passed', text: `${fmtTime(at.gone)} has already passed today` })
    alternative = sameSpanOn(placed, addDaysKey(at.todayKey, 1), at.gone - placed.startMin)
  }
  if (free() && at.aWeekOn && placed.startMin >= at.nowMin)
    alternative = sameSpanOn(placed, at.todayKey)
  if (at.halfDay && placed.startMin >= 720) {
    notes.push({
      kind: 'half-day',
      text: `"at ${placed.startMin % 60 ? fmtTime(placed.startMin - 720) : placed.startMin / 60 - 12}" reads as ${fmtTime(placed.startMin)}`,
    })
    if (free() && (at.landKey !== at.todayKey || placed.startMin - 720 >= at.nowMin))
      alternative = sameSpanOn(placed, at.landKey, -720)
  }
  return { notes, alternative }
}
