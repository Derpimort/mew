/* The fit check (PLANNER slice 3, design 1.2) — pure. Does a day hold what the
   owner asked of it? Two sums against the plannable hours: every flexible
   piece at its shortest, and every one at its longest. "Has room at your
   minimums, filling your hours exactly; at your maximums it runs 2 hours over" is
   the answer, a plain calculation for the model and the person, said as a plan
   (to the quarter hour). Time a block holds past the hours and time two blocks
   share are the day's bends: counted, and said first (task 101). It informs;
   it never blocks a placement.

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
   (`ended`), the day has nothing left to fit, and the line says so.

   A bent day (task 101 item 4): blocks that run past the hours' end or
   start before them, and blocks that share time, are counted too: the time
   outside the hours, and what two blocks share over their union, are time
   the day needs, so a day that holds them never reads as fitting. The line
   says each bend first, by name, then the day counted with them. Times
   read as a plan, to the quarter hour (item 6). */

import { dowOf, minutesOn } from './ledger'
import { budgetSpecOf } from './planPrefs'
import { matchesPref } from './prefs'
import { olderMealRule } from './sustenance'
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
  /** what the day's blocks hold past the hours' end, and before their start
      (the whole day only), from `fromMin` (task 101) */
  pastEndMin: number
  beforeStartMin: number
  /** what blocks hold over their union, from `fromMin`: the time two (or
      more) share; `shares` names the pairs, the most first */
  sharedMin: number
  shares: { a: string; b: string; min: number }[]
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
  const spans = day.map((b) => ({ s: b.startMin, e: b.endMin }))
  const heldMin = unionMin(spans, fromMin, hours.endMin)
  /* the bends: outside the hours, and shared (task 101 item 4) */
  const DAY_END = 24 * 60
  const pastEndMin = unionMin(spans, Math.max(fromMin, hours.endMin), DAY_END)
  const beforeStartMin = nowMin == null ? unionMin(spans, 0, hours.startMin) : 0
  const from = nowMin == null ? 0 : fromMin
  const sharedMin =
    spans.reduce((n, x) => n + Math.max(0, Math.min(x.e, DAY_END) - Math.max(x.s, from)), 0) -
    unionMin(spans, from, DAY_END)
  const shares: FitReport['shares'] = []
  if (sharedMin > 0)
    day.forEach((x, i) =>
      day.slice(i + 1).forEach((y) => {
        const min = Math.min(x.endMin, y.endMin) - Math.max(x.startMin, y.startMin, from)
        if (min > 0) shares.push({ a: x.title, b: y.title, min })
      })
    )
  shares.sort((p, q) => q.min - p.min)
  const bentMin = pastEndMin + beforeStartMin + sharedMin
  const onDay = (match: string) => day.some((b) => matchesPref(b.title, match))
  const dow = dowOf(dayKey)
  const weekend = dow === 'sat' || dow === 'sun'

  const parts: FitPart[] = []
  const passed: { match: string; at: number }[] = []
  for (const p of prefs) {
    const s = p.spec
    /* task 255 (review F1): a meal's older rule asks for nothing */
    if (!s || onDay(p.match) || olderMealRule(p, prefs)) continue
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
    const s = budgetSpecOf(p) // its words when it has no spec (task 256)
    if (!s || s.unit !== 'min' || !s.dailyFloorMin) continue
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

  const minDemandMin = heldMin + bentMin + parts.reduce((n, x) => n + x.minMin, 0)
  const maxDemandMin = heldMin + bentMin + parts.reduce((n, x) => n + x.maxMin, 0)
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
    pastEndMin,
    beforeStartMin,
    sharedMin,
    shares,
    ended,
    line: ended
      ? `ended at ${fmtTime(hours.endMin)}, the end of your hours`
      : bentLine(
          { pastEndMin, beforeStartMin, sharedMin, shares },
          hours,
          fitLine(availableMin, minDemandMin, maxDemandMin, parts.length + passed.length > 0)
        ),
  }
}

/** Minutes said as a plan, to the quarter hour: "about 8 hours", "2h 45m",
    "30 min", "a few minutes"; "about" when the rounding changed them. */
export function aboutText(min: number): string {
  const m = Math.max(0, Math.round(min))
  const q = Math.round(m / 15) * 15
  if (q === 0) return m === 0 ? '0 min' : 'a few minutes'
  const h = Math.floor(q / 60)
  const r = q % 60
  const text = q < 60 ? `${q} min` : r ? `${h}h ${r}m` : `${h} hour${h === 1 ? '' : 's'}`
  return q === m ? text : `about ${text}`
}

/** The bends a day holds, said first and by name ("runs 1h 30m past 22:00,
    and paperwork and budget review share 2 hours"), then the day's reading
    counted with them; with no bend, the reading alone. */
export function bentLine(
  bent: Pick<FitReport, 'pastEndMin' | 'beforeStartMin' | 'sharedMin' | 'shares'>,
  hours: PlannableHours,
  reading: string
): string {
  const said: string[] = []
  if (bent.beforeStartMin > 0)
    said.push(`starts ${aboutText(bent.beforeStartMin)} before ${fmtTime(hours.startMin)}`)
  if (bent.pastEndMin > 0)
    said.push(`runs ${aboutText(bent.pastEndMin)} past ${fmtTime(hours.endMin)}`)
  if (bent.sharedMin > 0) {
    const [top, ...more] = bent.shares
    said.push(
      top
        ? `${top.a} and ${top.b} share ${aboutText(top.min)}${more.length ? `, with ${more.length} more overlap${more.length === 1 ? '' : 's'}` : ''}`
        : `blocks share ${aboutText(bent.sharedMin)}`
    )
  }
  if (!said.length) return reading
  const list = said.length < 2 ? said[0] : `${said.slice(0, -1).join(', ')}, and ${said.at(-1)}`
  return `${list}; counting ${said.length < 2 ? 'that' : 'those'} inside your hours, it ${reading}`
}

/** The fit in words, as a plan; each reading starts with its verb, so
    "Today " + line reads as a sentence. */
export function fitLine(
  availableMin: number,
  minDemandMin: number,
  maxDemandMin: number,
  hasRules: boolean
): string {
  const free = (n: number) => `${aboutText(n)} free around your blocks`
  if (!hasRules) {
    if (minDemandMin > availableMin)
      return `runs ${aboutText(minDemandMin - availableMin)} past your hours`
    return availableMin > minDemandMin
      ? `has room: ${free(availableMin - minDemandMin)}`
      : 'has room for your blocks, filling your hours exactly'
  }
  if (maxDemandMin <= availableMin)
    return availableMin > maxDemandMin
      ? `has room for your maximums: ${free(availableMin - maxDemandMin)}`
      : 'has room for your maximums, filling your hours exactly'
  if (minDemandMin <= availableMin)
    return `has room at your minimums, ${availableMin > minDemandMin ? `with ${aboutText(availableMin - minDemandMin)} free` : 'filling your hours exactly'}; at your maximums it runs ${aboutText(maxDemandMin - availableMin)} over`
  return `runs ${aboutText(minDemandMin - availableMin)} over at your minimums and ${aboutText(maxDemandMin - availableMin)} over at your maximums; trimming the lowest priority first makes room`
}
