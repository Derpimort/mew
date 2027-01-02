/* Where an ask lands when the day it names is over-full (task 101). Pure; it
   rides the planner chunk (dayProposal re-exports it), and the store falls
   back to placementsFor while that chunk is out.

   The order of choices, best first:
     (a) a free slot on the asked day inside the owner's hours, and for work
         ending by the work stop;
     (b) a lower-ranked or skippable flexible piece on that day gives its time:
         only the time the ask needs when what it keeps is at least its least
         length (task 173: it keeps the rest where it is, trimmed); otherwise
         all of it: a series day is skipped and a one-off waits in the inbox,
         never deleted; the line says which, and the reply's own lasting chip
         gives it back (the ask's alternative gives it back too);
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
import { spanText } from './ledger'
import { outranks, rankFor, workStopMin } from './plannerTerms'
import { matchesPref, parseTimeValue } from './prefs'
import { previewFresh, previewOf, type GhostBlock, type PlacementNote } from './preview'
import { scoreSlots, type SlotCandidate, type SlotQuery } from './scheduler'
import { asPlannerPrefs } from './standing'
import { mealClassOf, olderMealRule } from './sustenance'
import { dayWord, fmtDowLong, fmtTime, fromDayKey } from './time'
import type { Block, ChatChoice, ChatMessage, PlannableHours, PrefPayload, Tag } from './types'
import { freeWindows, isAllDay, isBackground, isFixedTime } from './week'

export interface AskOrder {
  best: Placement | null
  /** a different kind of answer, one tap away; real (see above) */
  alternative: Placement | null
  /** the pieces that rest on the asked day so the ask fits there (b) */
  yields: Block[]
  /** the pieces that give part of their time and keep the rest (b, task 173) */
  trims: Trim[]
}

/** A piece that gives only part of its time (task 173): `block` as it stood,
    `keep` the one span of it that stays where it is. */
export interface Trim {
  block: Block
  keep: { startMin: number; endMin: number }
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
    rested or were trimmed for it, and the ask to place again when its offer
    is taken. */
export interface Offer {
  placedId: string
  alternative: Placement | null
  yields?: Block[]
  trims?: Trim[]
  redo?: SlotQuery
}

/** The pieces an offer gives back, each as it stood: the rested and the trimmed. */
const givenBack = (a: Pick<Offer, 'yields' | 'trims'>): Block[] => [
  ...(a.yields ?? []),
  ...(a.trims ?? []).map((t) => t.block),
]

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
      /* the week as it stood for the ask: a trimmed piece whole again (task 173) */
      const whole = (b: Block) => a.trims?.find((t) => t.block.id === b.id)?.block ?? b
      const o = a.redo
        ? orderAsk(
            [...blocks.filter((b) => b.id !== self.id).map(whole), ...(a.yields ?? [])],
            a.redo,
            { dayKey: self.dayKey },
            ctx,
            taken
          )
        : null
      a.alternative = [o?.best, o?.alternative].find((x): x is Placement => !!x && clear(x)) ?? null
    }
    const backs = givenBack(a)
    if (a.alternative && backs.length) {
      /* its tap gives the rested pieces back too, and the line says so (M1);
         a trimmed piece comes back whole (task 173), and the line says what
         it then shares, as the reply's way back does (round 3) */
      const shares = sharesOf(backs, blocks, self.id)
      const back: PlacementNote = {
        kind: 'yields',
        text: `${andList(backs.map((b) => base(b.title)))} back at ${andList(backs.map(span))}${shares.length ? `, where ${andList(shares)}` : ''}`,
      }
      if (!a.alternative.notes.some((n) => n.text === back.text))
        a.alternative = { ...a.alternative, notes: [...a.alternative.notes, back] }
    }
    if (a.alternative) offered.push(a.alternative)
  }
}

/** What each piece, back at the span it gave, then shares its time with in
    `blocks` (leaving out `skip`, the ask an other option moves away). */
function sharesOf(all: readonly Block[], blocks: readonly Block[], skip?: string): string[] {
  return all.flatMap((b) => {
    const with_ = blocks.filter(
      (o) =>
        o.id !== b.id &&
        o.id !== skip &&
        o.status === 'open' &&
        o.dayKey === b.dayKey &&
        o.startMin < b.endMin &&
        b.startMin < o.endMin
    )
    if (!with_.length) return []
    const from = Math.max(b.startMin, Math.min(...with_.map((o) => o.startMin)))
    const to = Math.min(b.endMin, Math.max(...with_.map((o) => o.endMin)))
    return [
      `${all.length === 1 ? 'it' : base(b.title)} then shares ${span({ startMin: from, endMin: to })} with ${andList(with_.map((o) => base(o.title)))}`,
    ]
  })
}

/** The reply's own way back for the pieces that gave their time (round 3):
    one lasting chip that puts them back as they were, a one-off out of the
    inbox, and says what each then shares its time with in `blocks` (the week
    the reply left). A trimmed piece (task 173) comes back to its whole span:
    its ghost grows the block the reply left, which never went to the inbox. */
export function yieldBackOffer(
  rested: readonly Block[],
  blocks: readonly Block[],
  todayKey: string,
  trims: readonly Trim[] = []
): { body: string; label: string; reply: string; ghosts: GhostBlock[] } | null {
  const all = givenBack({ yields: [...rested], trims: [...trims] })
  if (!all.length) return null
  const one = all.length === 1
  const name = one ? base(all[0].title) : 'them'
  const where = andList(
    all.map((b) => {
      const w = dayWord(b.dayKey, todayKey)
      return `${w === 'today' || w === 'tomorrow' ? w : fmtDowLong(b.dayKey)} ${span(b)}`
    })
  )
  const inbox = rested.some((b) => !b.recurringBlockId)
  const shares = sharesOf(all, blocks)
  return {
    body: `Putting ${name} back returns ${one ? 'it' : 'them'} to ${where}${inbox ? ` and takes ${one ? 'it' : 'what waits there'} out of your inbox` : ''}${shares.length ? `; ${shares.join('; ')}` : ''}.`,
    label: `put ${name} back`,
    reply: one ? `put the ${name} back` : 'put them back',
    ghosts: [
      ...rested.map((b): GhostBlock => ({
        kind: 'add',
        title: b.title,
        tag: b.tag,
        dayKey: b.dayKey,
        startMin: b.startMin,
        endMin: b.endMin,
        restores: b,
      })),
      ...trims.map((t) => regrowGhost(t, blocks)),
    ],
  }
}

/** What one ask of a reply took: the pieces that rested, and the trimmed. */
export interface Given {
  rested: readonly Block[]
  trims: readonly Trim[]
}

/** The reply's takings folded per piece (task 173, round 2). A later ask may
    cut again, or rest, a piece an earlier ask trimmed, so each piece is read
    at the end of the reply: at the latest keep, or rested.
    - `offers[i]`, ask i's other option: it gives back what that ask took,
      from where the reply left the piece (so it is never stale when offered):
      grown to its span before ask i, or put back as it stood then.
    - `back[i]`, the reply's lasting way back: each piece once, at the first
      ask that took from it, whole as the owner had it. A piece a later ask
      rested goes to the inbox at that whole length. */
export function foldGiven(gave: readonly Given[]): {
  offers: { rested: Block[]; trims: Trim[] }[]
  back: { rested: Block[]; trims: Trim[] }[]
} {
  const first = new Map<string, { at: number; block: Block }>()
  const last = new Map<string, Trim['keep'] | null>() // null: rested
  gave.forEach((g, at) => {
    for (const x of [...g.rested.map((b) => ({ block: b, keep: null })), ...g.trims]) {
      if (!first.has(x.block.id)) first.set(x.block.id, { at, block: x.block })
      last.set(x.block.id, x.keep)
    }
  })
  const shape = (pieces: readonly Block[]) => {
    const rested: Block[] = []
    const trims: Trim[] = []
    for (const b of pieces) {
      const keep = last.get(b.id)
      if (keep) trims.push({ block: b, keep })
      else rested.push(b)
    }
    return { rested, trims }
  }
  return {
    offers: gave.map((g) => shape([...g.rested, ...g.trims.map((t) => t.block)])),
    back: gave.map((_, at) =>
      shape([...first.values()].filter((f) => f.at === at).map((f) => f.block))
    ),
  }
}

/** The reply's lasting way backs again (task 173, rounds 3 and 4). When
    several asks took from one piece, an ask's other option gives back only
    what that ask took, so its tap leaves the piece short of its whole span
    and the way back (`id`) stale. Every way back that tap left stale (fresh
    in `was`, the week before it) comes again, one per chip, in the order the
    reply posted them: from where each piece now stands inside its whole
    span, a piece still at rest from the inbox as before. A piece two stale
    chips hold comes again once, on the newer. None when no piece stands
    short of its span. */
export function backAgain(
  chat: readonly ChatMessage[],
  id: string,
  was: readonly Block[],
  blocks: readonly Block[],
  todayKey: string
): { body: string; chip: ChatChoice }[] {
  const fresh = (week: readonly Block[], c: ChatChoice) =>
    !!c.preview && previewFresh([...week], c.preview, todayKey)
  const seen = new Set<string>()
  return chat
    .flatMap((m) => m.choices ?? [])
    .filter((c) => c.id === id && fresh(was, c) && !fresh(blocks, c))
    .reverse()
    .flatMap((old) => {
      const rested: Block[] = []
      const trims: Trim[] = []
      for (const g of old.preview?.ghosts ?? []) {
        const w = g.restores
        const b = w && blocks.find((x) => x.id === w.id)
        if (!w || seen.has(w.id)) continue
        seen.add(w.id)
        if (!b && g.kind === 'add') rested.push(w)
        else if (
          b &&
          b.status === 'open' &&
          b.dayKey === w.dayKey &&
          w.startMin <= b.startMin &&
          b.endMin <= w.endMin &&
          b.endMin - b.startMin < w.endMin - w.startMin
        )
          trims.push({ block: w, keep: { startMin: b.startMin, endMin: b.endMin } })
      }
      const back = trims.length ? yieldBackOffer(rested, blocks, todayKey, trims) : null
      return back
        ? [
            {
              body: back.body,
              chip: {
                id,
                label: back.label,
                reply: back.reply,
                preview: previewOf(todayKey, back.ghosts),
                appliesPreview: true,
                lasting: true,
              },
            },
          ]
        : []
    })
    .reverse()
}

/** The ghost that gives a trimmed piece its whole span back (task 173): a
    resize of the block the reply left (`left`, from `blocks`), fresh while it
    still stands at what it kept; the pick goes back field by field
    (mover.ts wayBack), so an edit the owner made since stays. */
export function regrowGhost(t: Trim, blocks: readonly Block[]): GhostBlock {
  const b = t.block
  return {
    kind: 'resize',
    blockId: b.id,
    title: b.title,
    tag: b.tag,
    dayKey: b.dayKey,
    startMin: b.startMin,
    endMin: b.endMin,
    from: { dayKey: b.dayKey, startMin: t.keep.startMin, endMin: t.keep.endMin },
    restores: b,
    left: blocks.find((x) => x.id === b.id) ?? { ...b, ...t.keep },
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

/** Task 173: the least length a piece keeps when it gives part of its time:
    its flex rule's minimum, or half an hour when no rule gives one. */
export const TRIM_FLOOR_MIN = 30
function leastOf(b: Block, prefs: readonly PrefPayload[]): number {
  const r = prefs.find((p) => p.spec?.t === 'flex' && matchesPref(b.title, p.match))
  return r?.spec?.t === 'flex' && r.spec.minMin > 0 ? r.spec.minMin : TRIM_FLOOR_MIN
}

/** Task 173: the one span of a piece that stays where it is around an ask at
    `s`–`e`: what is left before the ask or after it, when at least `least`
    long. With both, the longer stays, and the earlier on a tie (it keeps the
    start the owner gave it). Null: nothing left is long enough, so the piece
    gives all its time. The ask meets what is kept: the owner's buffer is for
    calendar meetings (week.ts busySpan), and a piece that yields is never one. */
export function keptOf(
  b: Pick<Block, 'startMin' | 'endMin'>,
  s: number,
  e: number,
  least: number
): { startMin: number; endMin: number } | null {
  const parts = [
    { startMin: b.startMin, endMin: Math.min(b.endMin, s) },
    { startMin: Math.max(b.startMin, e), endMin: b.endMin },
  ].filter((p) => p.endMin - p.startMin >= Math.max(1, least))
  if (!parts.length) return null
  return parts.reduce((x, y) => (y.endMin - y.startMin > x.endMin - x.startMin ? y : x))
}

/** (b) The slot on the asked day that a lower-ranked or skippable flexible
    piece gives: the start whose most important yielding piece ranks lowest,
    then the fewest minutes given (task 173: a trimmed piece gives only what
    it does not keep), then the earliest. Besides the quarter hours, the ask
    may start at a piece's start or end at its end, so a piece gives only the
    time the ask needs. */
function yieldSlot(
  blocks: readonly Block[],
  q: SlotQuery,
  askDay: string,
  from: number,
  end: number,
  ctx: PlanCtx,
  prefs: readonly PrefPayload[]
): { placement: Placement; yields: Block[]; trims: Trim[] } | null {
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
  const pieces = blocks.filter((b) => weight.has(b.id))
  const len = (x: { startMin: number; endMin: number }) => x.endMin - x.startMin
  type Cut = { b: Block; keep: { startMin: number; endMin: number } | null }
  let pick: { s: number; top: number; min: number; cut: Cut[] } | null = null
  for (const w of freeWindows([...hard], askDay, from, end, ctx.bufferMin ?? 0)) {
    const starts = new Set<number>()
    for (let s = Math.ceil(w.startMin / 15) * 15; s + dur <= w.endMin; s += 15) starts.add(s)
    for (const b of pieces)
      for (const s of [b.startMin, b.endMin - dur])
        if (s >= w.startMin && s + dur <= w.endMin) starts.add(s)
    for (const s of [...starts].sort((x, y) => x - y)) {
      const over = pieces.filter((b) => b.startMin < s + dur && b.endMin > s)
      if (!over.length) continue
      const cut = over.map((b): Cut => ({ b, keep: keptOf(b, s, s + dur, leastOf(b, prefs)) }))
      const top = Math.min(...over.map((b) => weight.get(b.id)!))
      const min = cut.reduce((n, c) => n + len(c.b) - (c.keep ? len(c.keep) : 0), 0)
      if (!pick || top > pick.top || (top === pick.top && min < pick.min))
        pick = { s, top, min, cut }
    }
  }
  if (!pick) return null
  const notes: PlacementNote[] = pick.cut.map(({ b, keep }) => {
    const as = skippableIn(b, prefs) ? 'a skippable piece' : 'lower in your priorities'
    if (keep) {
      /* task 173: what it gives is the rest of it, on one side of what it keeps */
      const gave =
        keep.startMin === b.startMin
          ? { startMin: keep.endMin, endMin: b.endMin }
          : { startMin: b.startMin, endMin: keep.startMin }
      return {
        kind: 'yields',
        /* "reading gives 1h (14:00–15:00) and keeps 1h at 15:00–16:00" */
        text: `${base(b.title)} gives ${spanText(len(gave))} (${span(gave)}) and keeps ${spanText(len(keep))} at ${span(keep)}, as ${as}`,
        blockId: b.id,
        minutes: len(gave),
      }
    }
    return {
      kind: 'yields',
      /* never deleted (round 3): a series day is skipped, a one-off waits in the inbox */
      text: `${base(b.title)} ${b.recurringBlockId ? `skips ${dayWords(askDay, ctx.todayKey)} and gives it ${span(b)}` : `gives it ${span(b)} and waits in your inbox`}, as ${as}`,
      blockId: b.id,
      minutes: len(b),
    }
  })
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
    yields: pick.cut.filter((c) => !c.keep).map((c) => c.b),
    trims: pick.cut.flatMap((c) => (c.keep ? [{ block: c.b, keep: c.keep }] : [])),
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
  if (at < 0) return { best: null, alternative: null, yields: [], trims: [] }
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
    trims: at === 1 && given ? given.trims : [],
  }
}
