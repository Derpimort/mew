/* Where an ask lands when the day it names is over-full (task 101). Pure; it
   rides the planner chunk (dayProposal re-exports it), and the store falls
   back to placementsFor while that chunk is out.

   The order of choices, best first:
     (a) a free slot on the asked day inside the owner's hours, and for work
         ending by the work stop;
     (b) a lower-ranked or skippable flexible piece on that day gives its time:
         a series day is skipped and a one-off waits in the inbox, never
         deleted; the line says which, and the reply's own lasting chip gives
         it back (the ask's alternative gives it back too);
     (c) the nearest other day with a slot like (a), clear of the anchors;
   and only when none of those has room, the late slot (past the work stop,
   past the day's end) or time shared with own flexible work, in the order
   placementsFor gives them. The first real placement of a later kind is the
   one-tap alternative, so a late slot is offered, never taken while a clean
   one exists. Real means still ahead, clear of the owner's anchors, and clear
   of what the same reply placed or offered (`taken`).

   The rules are read the way the fit check reads them (asPlannerPrefs): a
   taught "work stop" time is the stop, a taught time with a length is an
   anchor. Work never takes a yielded slot before the owner's taught work
   start ("work is always at 8:20"). */

import {
  andList,
  bendNotes,
  placementTiers,
  type AskScope,
  type Placement,
  type PlanCtx,
} from './placement'
import { outranks, rankFor, workStopMin } from './plannerTerms'
import { matchesPref, parseTimeValue } from './prefs'
import type { GhostBlock, PlacementNote } from './preview'
import { scoreSlots, type SlotCandidate, type SlotQuery } from './scheduler'
import { asPlannerPrefs } from './standing'
import { mealClassOf, olderMealRule } from './sustenance'
import { dayWord, fmtDowLong, fmtTime, fromDayKey } from './time'
import type { Block, PlannableHours, PrefPayload, Tag } from './types'
import { freeWindows, isAllDay, isBackground, isFixedTime } from './week'

export interface AskOrder {
  best: Placement | null
  /** a different kind of answer, one tap away; real (see above) */
  alternative: Placement | null
  /** the pieces that rest on the asked day so the ask fits there (b) */
  yields: Block[]
}

/** a span the alternative keeps clear of: a placement or offer of the same reply */
export interface TakenSpan {
  dayKey: string
  startMin: number
  endMin: number
}

const DAY_MIN = 24 * 60
/** as placementTiers: the other-day reach past the asked day */
const OTHER_DAY_REACH = 7

/** the bend notes live in main (placement.ts), so a bend is said with this chunk out too */
export { bendNotes }

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')
const daysBetween = (from: string, to: string) =>
  Math.round((fromDayKey(to).getTime() - fromDayKey(from).getTime()) / 86_400_000)
const base = (t: string) => t.split('—')[0].trim()
const span = (b: { startMin: number; endMin: number }) =>
  `${fmtTime(b.startMin)}–${fmtTime(b.endMin)}`

/** The owner's taught work start ("work is always at 8:20"), for work. */
function workStartMin(prefs: readonly PrefPayload[]): number | null {
  for (const p of prefs) {
    if (norm(p.match) !== 'work' && norm(p.match) !== 'work start') continue
    if (p.spec?.t === 'anchor') return p.spec.atMin
    if (p.kind === 'time-default') {
      const at = parseTimeValue(p.value)
      if (at != null) return at
    }
  }
  return null
}

/** The bends of a landing the store placed (task 101 item 2: a named or
    standing time too), with the owner's work stop read as the fit check reads
    it. */
export function bendsFor(
  p: { startMin: number; endMin: number },
  tag: Tag,
  hours: PlannableHours,
  prefs: readonly PrefPayload[],
  have: readonly PlacementNote[]
): PlacementNote[] {
  return bendNotes(p, hours, tag === 'work' ? workStopMin(asPlannerPrefs(prefs)) : null, have)
}

/** One offer of a reply: the placed block, its alternative, the pieces that
    rested for it, and the ask to place again when its offer is taken. */
export interface Offer {
  placedId: string
  alternative: Placement | null
  yields?: Block[]
  redo?: SlotQuery
}

/** The reply's offers made real, in order (each alternative is set again, or
    to null): an offer that sits on what the reply placed (`mine`) or offered
    before it, or is no longer real, is found again from the week as it now
    stands, the pieces that rested put back. */
export function realOffers(
  offers: Offer[],
  blocks: readonly Block[],
  mine: readonly string[],
  ctx: PlanCtx
): void {
  const placed = blocks.filter((b) => mine.includes(b.id))
  const offered: TakenSpan[] = []
  for (const a of offers) {
    const self = blocks.find((b) => b.id === a.placedId)
    if (!self) {
      a.alternative = null
      continue
    }
    const taken = [...placed.filter((b) => b.id !== self.id), ...offered]
    const clear = (x: Placement) =>
      !(x.dayKey === self.dayKey && x.startMin === self.startMin) &&
      isReal(x, { title: self.title }, ctx, taken, blocks)
    if (a.alternative && !clear(a.alternative)) {
      const o = a.redo
        ? orderAsk(
            [...blocks.filter((b) => b.id !== self.id), ...(a.yields ?? [])],
            a.redo,
            { dayKey: self.dayKey },
            ctx,
            taken
          )
        : null
      a.alternative = [o?.best, o?.alternative].find((x): x is Placement => !!x && clear(x)) ?? null
    }
    if (a.alternative && a.yields?.length) {
      /* its tap gives the rested pieces back too, and the line says so (M1) */
      const back: PlacementNote = {
        kind: 'yields',
        text: `${andList(a.yields.map((b) => base(b.title)))} back at ${andList(a.yields.map(span))}`,
      }
      if (!a.alternative.notes.some((n) => n.text === back.text))
        a.alternative = { ...a.alternative, notes: [...a.alternative.notes, back] }
    }
    if (a.alternative) offered.push(a.alternative)
  }
}

/** The reply's own way back for the pieces that gave their time (round 3):
    one lasting chip that puts them back as they were, a one-off out of the
    inbox, and says what each then shares its time with in `blocks` (the week
    the reply left). */
export function yieldBackOffer(
  rested: readonly Block[],
  blocks: readonly Block[],
  todayKey: string
): { body: string; label: string; reply: string; ghosts: GhostBlock[] } | null {
  if (!rested.length) return null
  const one = rested.length === 1
  const name = one ? base(rested[0].title) : 'them'
  const where = andList(
    rested.map((b) => {
      const w = dayWord(b.dayKey, todayKey)
      return `${w === 'today' || w === 'tomorrow' ? w : fmtDowLong(b.dayKey)} ${span(b)}`
    })
  )
  const inbox = rested.some((b) => !b.recurringBlockId)
  const shares = rested.flatMap((b) => {
    const with_ = blocks.filter(
      (o) =>
        o.id !== b.id &&
        o.status === 'open' &&
        o.dayKey === b.dayKey &&
        o.startMin < b.endMin &&
        b.startMin < o.endMin
    )
    if (!with_.length) return []
    const from = Math.max(b.startMin, Math.min(...with_.map((o) => o.startMin)))
    const to = Math.min(b.endMin, Math.max(...with_.map((o) => o.endMin)))
    return [
      `${one ? 'it' : base(b.title)} then shares ${span({ startMin: from, endMin: to })} with ${andList(with_.map((o) => base(o.title)))}`,
    ]
  })
  return {
    body: `Putting ${name} back returns ${one ? 'it' : 'them'} to ${where}${inbox ? ` and takes ${one ? 'it' : 'what waits there'} out of your inbox` : ''}${shares.length ? `; ${shares.join('; ')}` : ''}.`,
    label: `put ${name} back`,
    reply: one ? `put the ${name} back` : 'put them back',
    ghosts: rested.map((b) => ({
      kind: 'add',
      title: b.title,
      tag: b.tag,
      dayKey: b.dayKey,
      startMin: b.startMin,
      endMin: b.endMin,
      restores: b,
    })),
  }
}

/** Whether a flex rule calls the piece skippable. */
const skippableIn = (b: Block, prefs: readonly PrefPayload[]) =>
  prefs.some((p) => p.spec?.t === 'flex' && p.spec.skippable && matchesPref(b.title, p.match))

/** "Friday", "today" */
const dayWords = (dayKey: string, todayKey: string) => {
  const w = dayWord(dayKey, todayKey)
  return w === 'today' || w === 'tomorrow' ? w : fmtDowLong(dayKey)
}

/** Whether a placement is still ahead, clear of `taken`, and clear of the
    owner's anchors as they stand on its day (the ask's own and the work stop
    aside). `blocks`: the week, for a budget's count (`standsOn`). */
export function isReal(
  p: Pick<Placement, 'dayKey' | 'startMin' | 'endMin'>,
  q: Pick<SlotQuery, 'title'>,
  ctx: PlanCtx,
  taken: readonly TakenSpan[] = [],
  blocks: readonly Block[] = []
): boolean {
  if (p.dayKey < ctx.todayKey || (p.dayKey === ctx.todayKey && p.startMin < ctx.nowMin))
    return false
  const over = (s: number, e: number) => p.startMin < e && s < p.endMin
  if (taken.some((t) => t.dayKey === p.dayKey && over(t.startMin, t.endMin))) return false
  /* the standing times that stand on that day (`standsOn`): a work one keeps
     to weekdays, a budget's to its days and its count in `blocks` */
  const standing = asPlannerPrefs(ctx.prefs ?? [], { dayKey: p.dayKey, blocks })
  return !standing.some((r) => {
    if (
      r.spec?.t !== 'anchor' ||
      norm(r.match) === 'work stop' ||
      matchesPref(q.title, r.match) ||
      /* task 255 (review F1): a meal's older anchor holds no time */
      olderMealRule(r, standing)
    )
      return false
    const at = r.spec.atMin
    return r.spec.durationMin ? over(at, at + r.spec.durationMin) : over(at, at + 1)
  })
}

/** (b) The slot on the asked day that a lower-ranked or skippable flexible
    piece gives: the start whose most important yielding piece ranks lowest,
    then the fewest minutes yielded, then the earliest. */
function yieldSlot(
  blocks: readonly Block[],
  q: SlotQuery,
  askDay: string,
  from: number,
  end: number,
  ctx: PlanCtx,
  prefs: readonly PrefPayload[]
): { placement: Placement; yields: Block[] } | null {
  const dur = q.durationMin
  const askRank = rankFor(q, prefs)
  const weight = new Map<string, number>()
  for (const b of blocks) {
    if (
      b.dayKey !== askDay ||
      b.status !== 'open' ||
      b.external ||
      /* a calendar event's own copy keeps its time: an inbox capture holds no
         mark of where its words came from (SEC 5b's takenFrom). A piece whose
         title only repeats an invite (SEC 5d's titleFrom) yields as any other. */
      b.takenFrom != null ||
      b.optional ||
      b.tag === 'rest' ||
      isFixedTime(b, [...prefs]) ||
      isBackground(b) ||
      isAllDay(b) ||
      mealClassOf(b.title) ||
      /* a piece already under way keeps its time: what was lived stays the
         owner's, and the store takes a rested piece whole (round 2, B1) */
      (askDay === ctx.todayKey && b.startMin < ctx.nowMin)
    )
      continue
    const rank = rankFor(b, prefs)
    const skippable = skippableIn(b, prefs)
    /* a rank or the owner's "skippable" speaks for every piece that yields */
    if (skippable || (rank != null && outranks(askRank, rank)))
      weight.set(b.id, skippable ? Infinity : rank!)
  }
  if (!weight.size) return null
  const hard = blocks.filter((b) => !weight.has(b.id))
  let pick: { s: number; top: number; min: number; over: Block[] } | null = null
  for (const w of freeWindows([...hard], askDay, from, end, ctx.bufferMin ?? 0)) {
    for (let s = Math.ceil(w.startMin / 15) * 15; s + dur <= w.endMin; s += 15) {
      const over = blocks.filter((b) => weight.has(b.id) && b.startMin < s + dur && b.endMin > s)
      if (!over.length) continue
      const top = Math.min(...over.map((b) => weight.get(b.id)!))
      const min = over.reduce((n, b) => n + b.endMin - b.startMin, 0)
      if (!pick || top > pick.top || (top === pick.top && min < pick.min))
        pick = { s, top, min, over }
    }
  }
  if (!pick) return null
  const notes: PlacementNote[] = pick.over.map((b) => ({
    kind: 'yields',
    /* never deleted (round 3): a series day is skipped, a one-off waits in the inbox */
    text: `${base(b.title)} ${b.recurringBlockId ? `skips ${dayWords(askDay, ctx.todayKey)} and gives it ${span(b)}` : `gives it ${span(b)} and waits in your inbox`}, as ${skippableIn(b, prefs) ? 'a skippable piece' : 'lower in your priorities'}`,
    blockId: b.id,
    minutes: b.endMin - b.startMin,
  }))
  return {
    placement: {
      dayKey: askDay,
      startMin: pick.s,
      endMin: pick.s + dur,
      score: 0,
      why: 'a lower piece gives its time',
      tier: 'yields',
      notes,
    },
    yields: pick.over,
  }
}

/** The order of choices for an ask (see the header). `taken`: what the same
    reply placed or offered, which an alternative stays clear of. */
export function orderAsk(
  blocks: Block[],
  q: SlotQuery,
  scope: AskScope,
  ctx: PlanCtx,
  taken: readonly TakenSpan[] = []
): AskOrder {
  const prefs = asPlannerPrefs(ctx.prefs ?? [])
  const plan: PlanCtx = { ...ctx, prefs }
  const { todayKey, nowMin, hours } = ctx
  const askDay = scope.dayKey < todayKey ? todayKey : scope.dayKey
  const stop = q.tag === 'work' ? workStopMin(prefs) : null
  const cleanEnd = Math.min(hours.endMin, stop ?? DAY_MIN)
  const late = (p: { startMin: number; endMin: number }) =>
    p.startMin < hours.startMin || p.endMin > cleanEnd
  const inScope = (c: SlotCandidate) =>
    (scope.fromMin == null || c.startMin >= scope.fromMin) &&
    (scope.untilMin == null || c.endMin <= scope.untilMin)
  const [fits, pastHours, otherDay, shares] = placementTiers(blocks, q, scope, plan)

  /* (a) */
  const clean = fits.filter((p) => !late(p))
  /* (b) */
  const from = Math.max(
    hours.startMin,
    scope.fromMin ?? 0,
    askDay === todayKey ? nowMin : 0,
    q.tag === 'work' ? (workStartMin(prefs) ?? 0) : 0
  )
  const end = Math.min(cleanEnd, scope.untilMin ?? DAY_MIN, q.due ?? DAY_MIN)
  const given = clean.length ? null : yieldSlot(blocks, q, askDay, from, end, ctx, prefs)
  /* (c): the nearest other day with a clean slot, at that day's top slot */
  const reach = Math.max(0, daysBetween(todayKey, askDay)) + OTHER_DAY_REACH
  const cleanAway =
    q.due != null
      ? []
      : scoreSlots(
          blocks,
          q,
          todayKey,
          nowMin,
          prefs,
          undefined,
          reach,
          undefined,
          ctx.bufferMin ?? 0,
          hours
        ).filter(
          (c) => c.dayKey !== askDay && inScope(c) && !late(c) && isReal(c, q, ctx, [], blocks)
        )
  const nearestOf = (cs: readonly SlotCandidate[]) =>
    [...new Set(cs.map((c) => c.dayKey))].sort(
      (a, b) =>
        Math.abs(daysBetween(askDay, a)) - Math.abs(daysBetween(askDay, b)) || a.localeCompare(b)
    )[0]
  const nearest = nearestOf(cleanAway)
  const away = cleanAway
    .filter((c) => c.dayKey === nearest)
    .slice(0, 1)
    .map((c): Placement => ({
      ...c,
      tier: 'other-day',
      notes: [{ kind: 'other-day', text: 'the nearest day with room' }, ...(c.notes ?? [])],
    }))

  const groups: Placement[][] = [
    clean,
    given ? [given.placement] : [],
    away,
    [...fits.filter(late), ...pastHours],
    otherDay.filter((p) => !away.some((a) => a.dayKey === p.dayKey && a.startMin === p.startMin)),
    shares,
  ]
  const at = groups.findIndex((g) => g.length > 0)
  if (at < 0) return { best: null, alternative: null, yields: [] }
  /* every bend is said: past the stop, past the day's end */
  const bent = (p: Placement): Placement => ({
    ...p,
    notes: [...p.notes, ...bendNotes(p, hours, stop, p.notes)],
  })
  const top = groups[at][0]
  const best = bent(top)
  const real = (p: Placement) => isReal(p, q, ctx, taken, blocks)
  /* a clean fit with a note (a budget, an anchor) offers the first clean
     place with none, as the scorer's pick always has: on its day, then on
     the nearest day that has one (a weekly cap's next week), then the
     nearest day with room */
  const bare = cleanAway
    .filter((c) => !c.notes?.length)
    .map((c): Placement => ({ ...c, tier: 'other-day', notes: [] }))
    .filter(real)
  const alternative: Placement | null =
    at === 0
      ? best.notes.length
        ? (groups[0].find((p) => p !== top && !p.notes.length && real(p)) ??
          bare.find((p) => p.dayKey === nearestOf(bare)) ??
          away.find(real) ??
          null)
        : null
      : (groups
          .slice(at + 1)
          .flat()
          .find(real) ?? null)
  return {
    best,
    alternative: alternative && bent(alternative),
    yields: at === 1 && given ? given.yields : [],
  }
}
