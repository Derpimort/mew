/* The planner's scoring terms (PLANNER slice 5, design 1.2). Pure.

   The owner's standing planner rules (slice 2) guide where MEW places work:
   an anchor pulls its block toward its usual time, a flex window holds a
   block's start inside its window, a weekly budget spreads its sessions and
   scores a day behind its floor up and a week past its cap down, and the
   priority rank decides who yields when two blocks want the same time. Each
   term changes ranking and adds a note; none refuses a placement, and an
   explicit time the owner names still lands there.

   Every term is zero when no planner rule applies, so with no planner prefs
   the scorer's ranking is byte-identical to before this slice. */

import { dowOf, ledgerLine, minutesOn, spanText, type BudgetSpec } from './ledger'
import { matchesPref } from './prefs'
import { rankOf } from './planPrefs'
import { fmtTime, fromDayKey, weekKeys } from './time'
import type { Block, Dow, PrefPayload, PrefSpec, Tag } from './types'
import type { PlacementNote } from './preview'

type AnchorSpec = Extract<PrefSpec, { t: 'anchor' }>
type FlexSpec = Extract<PrefSpec, { t: 'flex' }>

/** The planner rules that speak for one item, resolved once per query. */
export interface PlannerTerms {
  anchor?: { match: string; spec: AnchorSpec }
  flex?: { match: string; spec: FlexSpec }
  budget?: { match: string; spec: BudgetSpec }
  /** the owner's work-stop anchor, for a work item: past it, a slot ranks low */
  workStopMin?: number
}

const specOf = <T extends PrefSpec['t']>(
  prefs: readonly PrefPayload[],
  t: T,
  title: string
): { match: string; spec: Extract<PrefSpec, { t: T }> } | undefined => {
  const p = prefs.find((x) => x.spec?.t === t && matchesPref(title, x.match))
  return p ? { match: p.match, spec: p.spec as Extract<PrefSpec, { t: T }> } : undefined
}

/** The convention the remember tool states: the time the owner stops work
    each day is an anchor whose match is "work stop". */
export const WORK_STOP_MATCH = 'work stop'
const isWorkStop = (match: string) =>
  match.trim().toLowerCase().replace(/\s+/g, ' ') === WORK_STOP_MATCH

/** The owner's work-stop minute: the anchor named by the convention. */
export function workStopMin(prefs: readonly PrefPayload[]): number | null {
  const p = prefs.find((x) => x.spec?.t === 'anchor' && isWorkStop(x.match))
  return p?.spec?.t === 'anchor' ? p.spec.atMin : null
}

/** The terms for an item, or null when no planner rule speaks for it. */
export function plannerTermsFor(
  q: { title: string; tag: Tag },
  prefs: readonly PrefPayload[]
): PlannerTerms | null {
  if (!prefs.some((p) => p.spec)) return null
  const anchor = specOf(prefs, 'anchor', q.title)
  const flex = specOf(prefs, 'flex', q.title)
  const budget = specOf(prefs, 'budget', q.title)
  const stop = q.tag === 'work' ? workStopMin(prefs) : null
  const terms: PlannerTerms = {
    /* the work-stop anchor shapes the evening for work; it pulls no block */
    ...(anchor && !isWorkStop(anchor.match) ? { anchor } : {}),
    ...(flex ? { flex } : {}),
    ...(budget ? { budget } : {}),
    ...(stop != null ? { workStopMin: stop } : {}),
  }
  return Object.keys(terms).length ? terms : null
}

const WEEKDAYS: readonly Dow[] = ['mon', 'tue', 'wed', 'thu', 'fri']
const weekend = (dayKey: string) => ['sat', 'sun'].includes(dowOf(dayKey))

/* ── anchor proximity ─────────────────────────────────────────────────── */

/** past the tolerance, the anchor's pull fades over this many minutes */
const ANCHOR_FADE = 120

/** The anchor's pull on a start: 1 inside its tolerance (the weekend's on a
    weekend), fading to 0 over two hours beyond it; and the note when the
    start sits outside the tolerance. */
export function anchorTerm(
  a: NonNullable<PlannerTerms['anchor']>,
  dayKey: string,
  startMin: number
): { score: number; note: PlacementNote | null } {
  const tol =
    weekend(dayKey) && a.spec.weekendToleranceMin != null
      ? a.spec.weekendToleranceMin
      : a.spec.toleranceMin
  const off = Math.abs(startMin - a.spec.atMin)
  if (off <= tol) return { score: 1, note: null }
  return {
    score: Math.max(0, 1 - (off - tol) / ANCHOR_FADE),
    note: {
      kind: 'anchor',
      text: `starts ${spanText(off)} ${startMin < a.spec.atMin ? 'before' : 'after'} your usual ${fmtTime(a.spec.atMin)}`,
      minutes: off,
    },
  }
}

/* ── flex start window ────────────────────────────────────────────────── */

/** Whether a start sits inside the flex window, and the note when it sits
    outside. */
export function flexTerm(
  f: NonNullable<PlannerTerms['flex']>,
  startMin: number
): { inside: boolean; note: PlacementNote | null } {
  const inside = startMin >= f.spec.earliestStartMin && startMin <= f.spec.latestStartMin
  return {
    inside,
    note: inside
      ? null
      : {
          kind: 'window',
          text: `starts outside your ${fmtTime(f.spec.earliestStartMin)}–${fmtTime(f.spec.latestStartMin)} window for ${f.match}`,
        },
  }
}

/* ── weekly budget ────────────────────────────────────────────────────── */

/** a day below its daily floor scores this much higher */
export const BEHIND = 1.1
/** a day that already holds a session scores this fraction, so sessions spread */
export const SAME_DAY = 0.85
/** a slot that takes the week past its cap scores this fraction */
export const OVER_CAP = 0.5

/** How a weekly budget weighs one slot, as one factor: a slot that takes the
    week past its cap scores down, a day behind its daily floor scores up, and
    a day that already holds a session scores a little lower so the sessions
    spread. The note names the cap the slot passes. */
export function budgetTerm(
  b: NonNullable<PlannerTerms['budget']>,
  blocks: readonly Block[],
  dayKey: string,
  durationMin: number
): { factor: number; note: PlacementNote | null } {
  const days = weekKeys(fromDayKey(dayKey))
  const line = ledgerLine(blocks, b.match, b.spec, days, days[0])
  const add = b.spec.unit === 'count' ? 1 : durationMin
  const past = b.spec.cap != null ? line.planned + add - b.spec.cap : 0
  const onDay = minutesOn(blocks, dayKey, b.match)
  const floorDays = b.spec.days?.length ? b.spec.days : WEEKDAYS
  const behind =
    b.spec.dailyFloorMin != null &&
    floorDays.includes(dowOf(dayKey)) &&
    onDay < b.spec.dailyFloorMin
  const factor = (past > 0 ? OVER_CAP : 1) * (behind ? BEHIND : onDay > 0 ? SAME_DAY : 1)
  const capText = b.spec.unit === 'count' ? `${b.spec.cap} sessions` : spanText(b.spec.cap ?? 0)
  return {
    factor,
    note:
      past > 0
        ? {
            kind: 'budget',
            text: `takes ${b.match} past your ${capText} a week`,
            ...(b.spec.unit === 'count' ? {} : { minutes: past }),
          }
        : null,
  }
}

/* ── priority rank ────────────────────────────────────────────────────── */

/** A block's priority rank: the rule whose match names its title, else the
    rule whose area is its tag; 1 matters most; null when no rule ranks it. */
export function rankFor(
  b: { title: string; tag: Tag },
  prefs: readonly PrefPayload[]
): number | null {
  let best: number | null = null
  for (const p of prefs) {
    if (p.kind !== 'priority') continue
    const named =
      matchesPref(b.title, p.match) ||
      (p.spec?.t === 'priority' && p.spec.tag != null && p.spec.tag === b.tag) ||
      p.match.toLowerCase() === b.tag
    const r = named ? rankOf(p) : null
    if (r != null && (best == null || r < best)) best = r
  }
  return best
}

/** Whether `a` outranks `b`: a ranked block outranks an unranked one, and a
    smaller rank outranks a larger one. */
export function outranks(a: number | null, b: number | null): boolean {
  return a != null && (b == null || a < b)
}

/** A day's pieces as one line: "lunch 11:00–12:00 · personal time 19:00–21:00"
    (PLANNER slice 6; the proposal, its receipt and propose_day's result). */
export function piecesLine(
  pieces: readonly { title: string; startMin: number; endMin: number }[]
): string {
  return pieces
    .map((x) => `${x.title.toLowerCase()} ${fmtTime(x.startMin)}–${fmtTime(x.endMin)}`)
    .join(' · ')
}
