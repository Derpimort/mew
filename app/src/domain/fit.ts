/* The fit check (PLANNER slice 3, design 1.2) — pure. Does a day hold what the
   owner asked of it? Two sums against the plannable hours: every flexible
   piece at its shortest, and every one at its longest. "Fits at your minimums
   with zero slack; at your maximums it runs 2h over" is the answer, a plain
   calculation for the model and the person. It informs; it never blocks a
   placement.

   What a day is asked to hold:
   - held time: the blocks already on it (union, clipped to the hours), done or
     open. Optional, background, all-day and rolled blocks hold no time here,
     as in the load math.
   - each rule not yet on the day as a block of its own match:
     an anchor with a length; a flex piece (its shortest, 0 when skippable, and
     its longest); a float's slot; a minutes budget's daily floor on its days,
     less what the day already holds for it and what its own flex pieces cover.
   A rule already on the day is in held time, so it counts once.

   Today, read with the clock (`nowMin`), measures the rest of the day: the
   hours from now to their end, the time blocks hold in that stretch, and the
   rules whose window is still open. A rule whose window has closed (an
   anchor past its tolerance, a flex piece past its latest start, a float
   past its start, a daily floor once the hours have ended) is named in
   `passed` and asks nothing more of the day. Once the hours have ended
   (`ended`), the day has nothing left to fit, and the line says so. */

import { dowOf, minutesOn, spanText } from './ledger'
import { matchesPref } from './prefs'
import { fmtTime } from './time'
import type { Block, Dow, PlannableHours, PrefKind, PrefPayload } from './types'
import { isAllDay, isBackground } from './week'

export interface FitPart {
  kind: PrefKind
  match: string
  minMin: number
  maxMin: number
  /** when its window opens, so the day reads in order; a budget's floor has none */
  startMin?: number
}

export interface FitReport {
  dayKey: string
  /** where the measure starts: the hours' start, or now when today is read
      with the clock */
  fromMin: number
  /** the hours from `fromMin` to their end */
  availableMin: number
  /** what the day's blocks already hold inside that stretch */
  heldMin: number
  /** held + every rule at its minimum / its maximum */
  minDemandMin: number
  maxDemandMin: number
  /** available − minDemand: room left at the minimums (negative = over) */
  slackAtMinMin: number
  /** maxDemand − available when the maximums run over, else 0 */
  overAtMaxMin: number
  /** the rules that add to the day beyond its blocks */
  parts: FitPart[]
  /** rules whose window closed before `fromMin`, in day order */
  passed: string[]
  /** today, read with the clock, after its hours ended: nothing left to fit */
  ended: boolean
  line: string
}

const WEEKDAYS: readonly Dow[] = ['mon', 'tue', 'wed', 'thu', 'fri']

/** minutes inside [start, end) covered by at least one of the spans */
export function unionMin(spans: { s: number; e: number }[], start: number, end: number): number {
  const clipped = spans
    .map(({ s, e }) => ({ s: Math.max(s, start), e: Math.min(e, end) }))
    .filter(({ s, e }) => e > s)
    .sort((a, b) => a.s - b.s)
  let total = 0
  let at = start
  for (const { s, e } of clipped) {
    const from = Math.max(s, at)
    if (e > from) {
      total += e - from
      at = e
    }
  }
  return total
}

/** When a rule's window closes on a day, for the clock read; null for a rule
    with no window (a budget). */
function closesAt(s: NonNullable<PrefPayload['spec']>, weekend: boolean): number | null {
  if (s.t === 'anchor')
    return (
      s.atMin + (weekend && s.weekendToleranceMin != null ? s.weekendToleranceMin : s.toleranceMin)
    )
  if (s.t === 'flex') return s.latestStartMin
  if (s.t === 'float') return s.startMin
  return null
}

/** `nowMin`, given for today only, measures the rest of the day (see above);
    without it the whole day is measured. */
/** The owner's records as the planner reads them for one day (task 100). */
export type ReadPrefs = (
  prefs: readonly PrefPayload[],
  day: { dayKey: string; blocks: readonly Block[] }
) => readonly PrefPayload[]

export function fitCheck(
  blocks: readonly Block[],
  dayKey: string,
  stored: readonly PrefPayload[],
  hours: PlannableHours,
  nowMin?: number,
  /** the planner's reading of the records (task 100: a taught time with a
      length is the anchor it is, on the days it stands); the store hands it
      in from the lazy planner once it is in, and the proposal reads first */
  read?: ReadPrefs
): FitReport {
  const prefs = read ? read(stored, { dayKey, blocks }) : stored
  const day = blocks.filter(
    (b) =>
      b.dayKey === dayKey &&
      b.status !== 'rolled' &&
      !b.optional &&
      !isAllDay(b) &&
      !isBackground(b)
  )
  const fromMin =
    nowMin == null ? hours.startMin : Math.min(hours.endMin, Math.max(hours.startMin, nowMin))
  const ended = nowMin != null && nowMin >= hours.endMin
  const availableMin = Math.max(0, hours.endMin - fromMin)
  const heldMin = unionMin(
    day.map((b) => ({ s: b.startMin, e: b.endMin })),
    fromMin,
    hours.endMin
  )
  const onDay = (match: string) => day.some((b) => matchesPref(b.title, match))
  const dow = dowOf(dayKey)
  const weekend = dow === 'sat' || dow === 'sun'

  const parts: FitPart[] = []
  const passed: { match: string; at: number }[] = []
  for (const p of prefs) {
    const s = p.spec
    if (!s || onDay(p.match)) continue
    const part: FitPart | null =
      s.t === 'anchor' && s.durationMin
        ? {
            kind: p.kind,
            match: p.match,
            minMin: s.durationMin,
            maxMin: s.durationMin,
            startMin: s.atMin,
          }
        : s.t === 'flex'
          ? {
              kind: p.kind,
              match: p.match,
              minMin: s.skippable ? 0 : s.minMin,
              maxMin: s.maxMin,
              startMin: s.earliestStartMin,
            }
          : s.t === 'float'
            ? {
                kind: p.kind,
                match: p.match,
                minMin: s.endMin - s.startMin,
                maxMin: s.endMin - s.startMin,
                startMin: s.startMin,
              }
            : null
    if (!part) continue
    const closes = closesAt(s, weekend)
    if (nowMin != null && closes != null && closes < nowMin)
      passed.push({ match: p.match, at: part.startMin ?? closes })
    else parts.push(part)
  }
  /* a minutes budget's daily floor, after what the day holds for it and what
     its own flex pieces (a flex whose match names the budget's) cover */
  for (const p of prefs) {
    const s = p.spec
    if (s?.t !== 'budget' || s.unit !== 'min' || !s.dailyFloorMin) continue
    if (!(s.days?.length ? s.days : WEEKDAYS).includes(dow)) continue
    const need = Math.max(0, s.dailyFloorMin - minutesOn(day, dayKey, p.match))
    const covering = parts.filter((x) => x.kind === 'flex' && matchesPref(x.match, p.match))
    const minMin = Math.max(0, need - covering.reduce((n, x) => n + x.minMin, 0))
    const maxMin = Math.max(0, need - covering.reduce((n, x) => n + x.maxMin, 0))
    if (!minMin && !maxMin) continue
    /* a daily floor's window is the hours: once they end, it has passed */
    if (ended) passed.push({ match: p.match, at: hours.endMin })
    else parts.push({ kind: p.kind, match: p.match, minMin, maxMin })
  }

  const minDemandMin = heldMin + parts.reduce((n, x) => n + x.minMin, 0)
  const maxDemandMin = heldMin + parts.reduce((n, x) => n + x.maxMin, 0)
  const slackAtMinMin = availableMin - minDemandMin
  const overAtMaxMin = Math.max(0, maxDemandMin - availableMin)
  return {
    dayKey,
    fromMin,
    availableMin,
    heldMin,
    minDemandMin,
    maxDemandMin,
    slackAtMinMin,
    overAtMaxMin,
    parts,
    passed: passed.sort((a, b) => a.at - b.at).map((x) => x.match),
    ended,
    line: ended
      ? `ended at ${fmtTime(hours.endMin)}, the end of your hours`
      : fitLine(availableMin, minDemandMin, maxDemandMin, parts.length + passed.length > 0),
  }
}

/** The fit in words; each reading starts with its verb, so "Today " + line
    reads as a sentence. */
export function fitLine(
  availableMin: number,
  minDemandMin: number,
  maxDemandMin: number,
  hasRules: boolean
): string {
  const room = (n: number, word: string) => (n > 0 ? `${spanText(n)} ${word}` : 'zero slack')
  if (!hasRules)
    return minDemandMin <= availableMin
      ? `fits with ${room(availableMin - minDemandMin, 'to spare')}`
      : `runs ${spanText(minDemandMin - availableMin)} past your hours`
  if (maxDemandMin <= availableMin)
    return `fits at your maximums with ${room(availableMin - maxDemandMin, 'to spare')}`
  if (minDemandMin <= availableMin)
    return `fits at your minimums with ${room(availableMin - minDemandMin, 'of slack')}; at your maximums it runs ${spanText(maxDemandMin - availableMin)} over`
  return `runs ${spanText(minDemandMin - availableMin)} over at your minimums and ${spanText(maxDemandMin - availableMin)} over at your maximums; trimming the lowest priority first makes room`
}
