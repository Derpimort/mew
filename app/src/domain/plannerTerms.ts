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

import {
  budgetTag,
  countsFor,
  dowOf,
  ledgerLine,
  minutesOn,
  spanText,
  type BudgetSpec,
} from './ledger'
import { matchesPref, parseTimeValue } from './prefs'
import { budgetSpecOf, rankIn } from './planPrefs'
import { olderMealRule } from './sustenance'
import { fmtTime, fromDayKey, weekKeys } from './time'
import type { Block, Dow, PrefPayload, PrefSpec, Tag } from './types'
import type { PlacementNote } from './preview'
import type { SlotCandidate } from './scheduler'
import { busySpan, holdsTime, isAllDay, isBackground } from './week'

/** The day as a day proposal reads it (task 96): every block on it but a
    rolled one, an optional one, an all-day one or a background one. A done
    block counts: the owner did it there. The draw reads the day through this,
    and a tap checks it again, so the two agree. */
export const proposalDay = (blocks: readonly Block[], dayKey: string): Block[] =>
  blocks.filter(
    (b) =>
      b.dayKey === dayKey &&
      b.status !== 'rolled' &&
      !b.optional &&
      !isAllDay(b) &&
      !isBackground(b)
  )

/** The block of that day already holding a rule's own match, if any: the
    rule's piece is then left out of the shape, and a tap on a shape drawn
    before it lands no second one (task 96). */
export const heldOn = (day: readonly Block[], match: string): Block | undefined =>
  day.find((b) => matchesPref(b.title, match))

type AnchorSpec = Extract<PrefSpec, { t: 'anchor' }>
type FlexSpec = Extract<PrefSpec, { t: 'flex' }>

/** The planner rules that speak for one item, resolved once per query. */
export interface PlannerTerms {
  anchor?: { match: string; spec: AnchorSpec }
  flex?: { match: string; spec: FlexSpec }
  budget?: { match: string; spec: BudgetSpec }
  /** the owner's work-stop anchor, for a work item: past it, a slot ranks low */
  workStopMin?: number
  /** PLANNER 8: what the item follows ("X after Y"), stated or kept on a tap */
  order?: OrderTerm
}

const specOf = <T extends PrefSpec['t']>(
  prefs: readonly PrefPayload[],
  t: T,
  title: string
): { match: string; spec: Extract<PrefSpec, { t: T }> } | undefined => {
  /* task 255 (review F1): a meal's rule older than its taught rule speaks for nothing */
  const p = prefs.find(
    (x) => x.spec?.t === t && matchesPref(title, x.match) && !olderMealRule(x, prefs)
  )
  return p ? { match: p.match, spec: p.spec as Extract<PrefSpec, { t: T }> } : undefined
}

/** The convention the remember tool states: the time the owner stops work
    each day is an anchor whose match is "work stop". */
export const WORK_STOP_MATCH = 'work stop'
export const isWorkStop = (match: string) =>
  match.trim().toLowerCase().replace(/\s+/g, ' ') === WORK_STOP_MATCH
/* the stop said in plain words ("I stop work at 16:45"): the time the keyless floor writes */
const saidStop = (p: PrefPayload) => p.kind === 'time-default' && !p.spec && isWorkStop(p.match)

/** The owner's work-stop minute: the anchor named by the convention, or the
    plain time a keyless rule holds ("work stop: starts 16:45"), the way
    asPlannerPrefs reads it (task 252). Taught in both forms, the newer one
    holds, as the newest record of a meal does: the rulebook is newest first
    (prefMerge.ts), so the receipt for the last one said is true. */
export function workStopMin(prefs: readonly PrefPayload[]): number | null {
  const p = prefs.find((x) => (x.spec?.t === 'anchor' && isWorkStop(x.match)) || saidStop(x))
  if (!p) return null
  return p.spec?.t === 'anchor' ? p.spec.atMin : parseTimeValue(p.value)
}

/** The terms for an item, or null when no planner rule speaks for it. */
export function plannerTermsFor(
  q: { title: string; tag: Tag },
  prefs: readonly PrefPayload[]
): PlannerTerms | null {
  /* a budget kept with words only is read from its words (task 256) */
  if (!prefs.some((p) => p.spec || p.kind === 'ordering' || p.kind === 'budget' || saidStop(p)))
    return null
  const anchor = specOf(prefs, 'anchor', q.title)
  const flex = specOf(prefs, 'flex', q.title)
  /* task 158: a budget speaks for an item it would count. The one that names
     the item's title speaks first, in any order; a budget named for a tag
     speaks for the other items that carry the tag, the order rankFor keeps */
  const budgets = prefs.flatMap((p) => {
    const spec = budgetSpecOf(p)
    return spec && countsFor(p.match)(q) ? [{ match: p.match, spec }] : []
  })
  const budget = budgets.find((b) => !budgetTag(b.match)) ?? budgets[0]
  const stop = q.tag === 'work' ? workStopMin(prefs) : null
  const order = orderFor(q.title, prefs)
  const terms: PlannerTerms = {
    /* the work-stop anchor shapes the evening for work; it pulls no block */
    ...(anchor && !isWorkStop(anchor.match) ? { anchor } : {}),
    ...(flex ? { flex } : {}),
    ...(budget ? { budget } : {}),
    ...(stop != null ? { workStopMin: stop } : {}),
    ...(order ? { order } : {}),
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

/* ── the owner's order ("X after Y", "X before Y") ────────────────────── */

/** PLANNER 8 (the manager's ruling on #268): an order the owner keeps. A
    stated one ("paperwork after partner time") and one kept on a tap from what
    they do are the same ordering rule, whose words read "after Y". Task 83:
    "stretch before run" reads "before Y", and is placed the same way, on the
    other side of Y. Exactly one of `after` and `before` is set. */
export interface OrderTerm {
  /** X, as the rule names it */
  match: string
  /** Y, what X follows */
  after?: string
  /** Y, what X comes before (task 83) */
  before?: string
}

/* task 256: the words may lead with a verb, as the remember tool can keep
   them ("comes after walk", "should go before lunch", "has to be after work") */
const ORDER_WORDS =
  /^(?:(?:it|this|always|only|usually|should|must|can|has|have|needs?|to|comes?|go(?:es)?|happens?|is|are|be|right|just|straight)\s+)*(after|before)\s+(?:the\s+|my\s+)?(.+?)\s*$/i

/** Y, whichever side of it X keeps. */
const yOf = (order: OrderTerm): string => order.after ?? order.before ?? ''

/** The order rule for an item ("X after Y" or "X before Y"), or null. The
    rulebook comes newest first, so the newest rule for the item is the one
    that holds. */
export function orderFor(title: string, prefs: readonly PrefPayload[]): OrderTerm | null {
  for (const p of prefs) {
    if (p.kind !== 'ordering' || !matchesPref(title, p.match)) continue
    const m = p.value.trim().match(ORDER_WORDS)
    /* an item its own Y names has nothing to follow or precede */
    if (m && !matchesPref(title, m[2]))
      return m[1].toLowerCase() === 'before'
        ? { match: p.match, before: m[2] }
        : { match: p.match, after: m[2] }
  }
  return null
}

/** The block X keeps its order with on a day: the first one Y names
    (all-day labels and rolled blocks aside); null on a day without Y. */
export function followedOn(
  blocks: readonly Block[],
  dayKey: string,
  order: OrderTerm
): Block | null {
  return (
    blocks
      .filter(
        (b) =>
          b.dayKey === dayKey &&
          b.status !== 'rolled' &&
          !isAllDay(b) &&
          matchesPref(b.title, yOf(order)) &&
          !matchesPref(b.title, order.match)
      )
      .sort((a, b) => a.startMin - b.startMin)[0] ?? null
  )
}

/** The side of Y a slot lands on when the order gives way, and the side
    the order wants, as words. */
const sides = (order: OrderTerm) =>
  order.before != null ? (['after', 'before'] as const) : (['before', 'after'] as const)

/** The line a slot on the other side of Y carries when the hours on the
    order's side are full. */
export const orderFullNote = (order: OrderTerm): PlacementNote => {
  const [lands, wants] = sides(order)
  return { kind: 'order', text: `${lands} ${yOf(order)}, since your hours ${wants} it are full` }
}

/** The line a time the owner named on the other side of Y carries: their
    time stands. */
export const orderNamedNote = (order: OrderTerm): PlacementNote => {
  const [lands, wants] = sides(order)
  return { kind: 'order', text: `${lands} ${yOf(order)}, and you like ${order.match} ${wants} it` }
}

/** How a slot that keeps the order reads, given Y and the side it keeps
    ("after" unless named). */
export const orderKeptText = (y: string, side: 'after' | 'before' = 'after') =>
  `${side} ${y}, as you prefer`

/** The words for a slot that keeps the owner's order, on whichever side it
    keeps ("before run, as you prefer"), or undefined for a slot that keeps
    none (task 83). Every receipt that says why a slot was picked reads it. */
export const keptOrderText = (
  slot: { after?: string; before?: string } | null | undefined
): string | undefined =>
  slot?.before != null
    ? orderKeptText(slot.before, 'before')
    : slot?.after != null
      ? orderKeptText(slot.after)
      : undefined

/** The clock, the owner's hours, MEW's meeting buffer and X's deadline, so
    that a line where the order gives way says why in true words
    (orderGivesWayNote). */
type OrderDay = {
  dayKey: string
  nowMin: number
  dayStartMin: number
  dayEndMin: number
  bufferMin?: number
  due?: number
}

/** Why a day that holds Y has no slot on the order's side of it for X, as a
    true line. Y reads as MEW reads it when it looks for room (busySpan): a
    calendar Y keeps the meeting buffer on both sides, and a time that belongs
    to the buffer makes the buffer the subject (review n2).
    "X before Y" (task 83, review round 2): Y opens the owner's hours or
    starts ahead of them; today's clock leaves too little time before Y.
    "X after Y" (task 237, its mirror): Y closes the owner's hours or ends
    past them. Either side: blocks hold the hours there, and they are full;
    the room there is shorter than X; or X's deadline comes first (task 237,
    review m1). */
function orderGivesWayNote(
  order: OrderTerm,
  y: Block,
  blocks: readonly Block[],
  dayKey: string,
  today: OrderDay,
  len: number
): PlacementNote {
  const name = yOf(order)
  const before = order.before != null
  const { dayStartMin: start, dayEndMin: end, bufferMin = 0, due } = today
  const busy = busySpan(y, bufferMin)
  /* Y's edge on the order's side, as MEW measures the room beside it */
  const edge = before ? busy.startMin : busy.endMin
  const at = fmtTime(edge)
  /* a time that belongs to the buffer is the buffer's: it is the subject */
  const buffered = busy.endMin > y.endMin
  const who = buffered ? `its ${bufferMin} min meeting buffer` : name
  const isAt = buffered ? 'starts at' : 'is at'
  const said = (why: string): PlacementNote => ({
    kind: 'order',
    text: `${sides(order)[0]} ${name}, since ${why}`,
  })
  if (before) {
    if (edge === start) return said(`${who} opens your hours`)
    if (edge < start) return said(`${who} ${isAt} ${at}, before your hours start`)
    if (dayKey === today.dayKey && today.nowMin > start && edge - today.nowMin < len)
      return said(`${who} ${isAt} ${at} today`)
  } else {
    if (edge === end) return said(`${who} closes your hours`)
    if (edge > end) return said(`${who} ends at ${at}, after your hours end`)
  }
  /* the owner's free hours on the order's side of Y */
  const [from, to] = before ? [start, edge] : [edge, end]
  /* "full" is the scheduler's word for no room: a block counts as it counts
     when MEW looks for room (holdsTime and busySpan, freeWindows' own) */
  const held = blocks.some((b) => {
    const s = busySpan(b, bufferMin)
    return (
      b.dayKey === dayKey && b.id !== y.id && holdsTime(b) && s.startMin < to && s.endMin > from
    )
  })
  if (held) return orderFullNote(order)
  if (to - from < len)
    return said(
      before
        ? `${who} ${isAt} ${at}, ${spanText(to - from)} into your hours`
        : `${who} ends at ${at}, ${spanText(to - from)} before your hours end`
    )
  /* the room fits X, so what kept X from it is X's own deadline */
  return due != null
    ? said(`${order.match} is due by ${fmtTime(due)}`)
    : { kind: 'order', text: `${sides(order)[0]} ${name}` }
}

/** The order applied to one item's ranked slots (pure). On a day that holds
    Y, X goes into the first fitting slot after Y ends ("X after Y"), or the
    last fitting slot that ends as Y starts ("X before Y", task 83): that slot
    takes the day's best score, so the day ranks as it did and its pick is the
    one beside Y, and the slots on Y's other side step aside. With no slot on
    the order's side inside the owner's hours, every slot that day stays and
    says the order gives way. A day without Y keeps its slots as they were.
    Nothing here moves a block: Y, and any fixed-time block, stays where it
    is. `today`: the clock and the owner's hours, so that a line with no slot
    says why in true words (orderGivesWayNote): for "before", those hours
    have passed today (review M1), or Y opens them, or they are shorter than
    X (round 2); for "after", Y closes them or ends past them, or they are
    shorter than X (task 237). */
export function followOrder<C extends SlotCandidate>(
  slots: readonly C[],
  blocks: readonly Block[],
  order: OrderTerm,
  today?: OrderDay
): C[] {
  const byDay = new Map<string, C[]>()
  for (const c of slots) byDay.set(c.dayKey, [...(byDay.get(c.dayKey) ?? []), c])
  const out: C[] = []
  for (const [dayKey, day] of byDay) {
    const y = followedOn(blocks, dayKey, order)
    if (!y) {
      out.push(...day)
      continue
    }
    const kept =
      order.before != null
        ? day.filter((c) => c.endMin <= y.startMin).sort((a, b) => b.startMin - a.startMin)
        : day.filter((c) => c.startMin >= y.endMin).sort((a, b) => a.startMin - b.startMin)
    if (!kept.length) {
      const note = today
        ? orderGivesWayNote(order, y, blocks, dayKey, today, day[0].endMin - day[0].startMin)
        : orderFullNote(order)
      out.push(...day.map((c) => ({ ...c, notes: [...(c.notes ?? []), note] })))
      continue
    }
    const best = Math.max(...day.map((c) => c.score))
    const [first, ...later] = kept
    out.push(
      order.before != null
        ? {
            ...first,
            score: best,
            why: orderKeptText(order.before, 'before'),
            before: order.before,
          }
        : { ...first, score: best, why: orderKeptText(yOf(order)), after: yOf(order) },
      /* the ranking breaks a tie for the earlier start, which for "after" is
         the slot beside Y already; for "before" the earlier slots that tie it
         rank one step under it, so the pick is the one beside Y */
      ...(order.before != null
        ? later.map((c) =>
            c.score < best ? c : { ...c, score: Number((best - 0.001).toFixed(3)) }
          )
        : later)
    )
  }
  return out
}

/** A time named for X (in the owner's words, or by a standing time rule) on
    a day whose Y it lands on the other side of: before Y for "X after Y", or
    running past Y's start for "X before Y" (its end, when the time has one).
    The order and the line that says so; null when the time keeps the order or
    the day has no Y. The time stands. */
export function orderGivesWay(
  blocks: readonly Block[],
  at: { id?: string; title: string; dayKey: string; startMin: number; endMin?: number },
  prefs: readonly PrefPayload[]
): { order: OrderTerm; note: PlacementNote } | null {
  const order = orderFor(at.title, prefs)
  if (!order) return null
  const y = followedOn(
    blocks.filter((b) => b.id !== at.id),
    at.dayKey,
    order
  )
  if (!y) return null
  const keeps =
    order.before != null ? (at.endMin ?? at.startMin) <= y.startMin : at.startMin >= y.endMin
  if (keeps) return null
  return { order, note: orderNamedNote(order) }
}

/* ── priority rank ────────────────────────────────────────────────────── */

/** A block's priority rank: the rule whose match names its title, else the
    rule whose area is its tag; 1 matters most; a rule whose words hold no
    number is rank 1 when they put it first, else the next rank (task 256,
    rankIn), and with no numbered one, words that deny the lead rank nothing
    (review G3); null when no rule ranks it. */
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
    const r = named ? rankIn(p, prefs) : null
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
