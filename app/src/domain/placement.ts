/* Where an ask lands when its first choice is taken (PLANNER slice 1).

   The owner's rule: an ask lands, and the other option is one tap away. MEW
   used to answer "no room" and place nothing when the asked span was full; now
   it picks the best place it can find, says what that place costs (a note), and
   keeps the runner-up as the alternative the owner can swap to with one tap.

   placementsFor walks four tiers, best first, and stops at the first that has
   room:
     1. fits        free air in the asked span, inside the owner's hours
     2. other-day   the nearest other day with room (its top-ranked slot)
     3. past-hours  free air on the asked day, running past the owner's hours
     4. shares      the asked day, sharing time with own flexible work
   (task 101: the late slot is the offer, not the act. An ask that names a
   part of the day, "tonight", keeps past-hours second, by the ruling on
   #248.) With the planner chunk in, a new ask takes askOrder's fuller order:
   the work stop, and a lower piece's time before another day.
   The best placement is the first tier that has one; the alternative is the
   first placement of any later tier, so it is a different kind of answer
   (tonight past the usual end, or tomorrow morning), never a near-twin slot.

   Each tier past the first adds a PlacementNote, data the VIEW lane draws and an
   MCP client reads, with one short line of text in MEW's voice. Pure: no store,
   no clock of its own. Tier 1 is the scoring oracle unchanged (scoreSlots), so a
   placement that fits ranks exactly as before. MEW's own choices keep going
   around fixed-time, calendar and protected-rest blocks: tier 4 shares time only
   with the owner's own flexible work. */

import type { Block, PlannableHours, PrefPayload } from './types'
import type { PlacementNote } from './preview'
import { scoreSlots, type SlotCandidate, type SlotQuery } from './scheduler'
import { dayInWords, dayWord, fmtTime, fromDayKey, snapStart } from './time'
import { conflictsWith, freeWindows, isAllDay, isBackground, isFixedTime } from './week'
import { rankFor } from './plannerTerms'
import { spanText } from './ledger'

const DAY_MIN = 24 * 60
/** the other-day tier looks this many days past the asked day */
const OTHER_DAY_REACH = 7

/** `yields`: a lower-ranked or skippable piece gives its time (task 101, askOrder) */
export type PlacementTier = 'fits' | 'past-hours' | 'other-day' | 'shares' | 'yields'

export interface Placement extends SlotCandidate {
  tier: PlacementTier
  /** what this placement costs, as data; empty for a clean fit */
  notes: PlacementNote[]
  /** a part-of-day ask's earliest free time on another day, on that day's own
      terms: its one-tap alternative */
  earliest?: true
}

export interface Placements {
  /** the best place for the ask; null only when eight days hold no free air
      before midnight and no flexible work to share time with */
  best: Placement | null
  /** a different kind of answer the owner can swap to with one tap */
  alternative: Placement | null
}

/** The live context a placement reads. */
export interface PlanCtx {
  todayKey: string
  nowMin: number
  hours: PlannableHours
  prefs?: PrefPayload[]
  bufferMin?: number
}

/** The span the ask names: a day, optionally from and until a minute. */
export interface AskScope {
  dayKey: string
  /** earliest start on the asked day ("tonight" starts in the evening) */
  fromMin?: number
  /** latest end (a stated ceiling) */
  untilMin?: number
  /** the ask names a part of the day ("tonight", "this evening"): on another
      day it keeps that part of the day first, and the earliest free time on
      that day's own terms is the one-tap alternative */
  dayBound?: boolean
  /** the part of the day a dayBound ask names, for its note */
  partOfDay?: 'morning' | 'afternoon' | 'evening'
  /** blocks the shares tier leaves whole (a copy's own original) */
  keepIds?: string[]
}

/** "today", "tomorrow", "Thursday": how a placement's day reads. */
export function dayLabel(key: string, todayKey: string): string {
  const w = dayWord(key, todayKey)
  return w === 'today' || w === 'tomorrow' ? w : dayInWords(key, todayKey)
}

/** "today 22:00–23:00"; an end at the day's close reads "midnight", and an
    end past it reads its clock time ("today 23:30–0:30"), as the receipt does */
export function placementLabel(
  p: Pick<Placement, 'dayKey' | 'startMin' | 'endMin'>,
  todayKey: string
) {
  const end = p.endMin === DAY_MIN ? 'midnight' : fmtTime(p.endMin)
  return `${dayLabel(p.dayKey, todayKey)} ${fmtTime(p.startMin)}–${end}`
}

/** #90: "a", "a and b", "a, b and c", "a, b and 2 more" — a short, human list */
export function andList(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? ''
  if (parts.length > 3) return `${parts.slice(0, 2).join(', ')} and ${parts.length - 2} more`
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}

/** The notes as one clause for a tool result ("runs 30 min past your usual
    22:30"); empty when there are none. */
export function notesText(notes: PlacementNote[]): string {
  return notes.map((n) => n.text).join('; ')
}

const daysBetween = (from: string, to: string) =>
  Math.round((fromDayKey(to).getTime() - fromDayKey(from).getTime()) / 86_400_000)

/** The past-hours note: how far a placement runs past the owner's usual end. */
export function pastHoursNote(
  endMin: number,
  startMin: number,
  hours: PlannableHours
): PlacementNote {
  const over = endMin - hours.endMin
  return {
    kind: 'past-hours',
    text:
      startMin >= hours.endMin
        ? `past your usual ${fmtTime(hours.endMin)}`
        : `runs ${spanText(over)} past your usual ${fmtTime(hours.endMin)}`,
    minutes: over,
  }
}

/** Task 101: what a landing bends, as notes, each said once (`have` holds
    the notes it already carries): past the work stop for work, past the day's
    end, before the day's start. */
export function bendNotes(
  p: { startMin: number; endMin: number },
  hours: PlannableHours,
  stopMin: number | null,
  have: readonly PlacementNote[]
): PlacementNote[] {
  const out: PlacementNote[] = []
  const said = (word: string) => have.some((n) => n.kind === 'past-hours' && n.text.includes(word))
  if (stopMin != null && p.endMin > stopMin && !said('stop'))
    out.push({
      kind: 'past-hours',
      text:
        p.startMin >= stopMin
          ? `after your ${fmtTime(stopMin)} stop`
          : `runs ${spanText(p.endMin - stopMin)} past your ${fmtTime(stopMin)} stop`,
      minutes: p.endMin - Math.max(stopMin, p.startMin),
    })
  if (p.endMin > hours.endMin && !said(`usual ${fmtTime(hours.endMin)}`))
    out.push(pastHoursNote(p.endMin, p.startMin, hours))
  if (p.startMin < hours.startMin && !said('before'))
    out.push({
      kind: 'past-hours',
      text: `starts ${spanText(hours.startMin - p.startMin)} before your usual ${fmtTime(hours.startMin)}`,
      minutes: hours.startMin - p.startMin,
    })
  return out
}

/** Own flexible work: what MEW may share time with when nothing else is open.
    Fixed-time and calendar blocks, protected rest, background holds, all-day
    labels and optional events stay out of it. */
function sharable(b: Block, prefs: PrefPayload[]): boolean {
  return (
    b.status === 'open' &&
    !b.external &&
    !isFixedTime(b, prefs) &&
    !(b.tag === 'rest' && b.protected) &&
    !isBackground(b) &&
    !isAllDay(b) &&
    !b.optional
  )
}

/** What a landing the owner named shares time with among the blocks that
    stay where they are: fixed-time and calendar blocks and protected rest
    (owner answers Q1-Q3: the owner's time lands, with a note). A drag also
    counts the owner's protected blocks (`protectedToo`), which a gesture used
    to bounce off. Read it after any drift has run, so own flexible work that
    moved clear is left out. One 'overlaps' note per block, as data. */
export function heldOverlapNotes(
  blocks: Block[],
  dayKey: string,
  startMin: number,
  endMin: number,
  selfId: string | undefined,
  prefs: PrefPayload[] = [],
  protectedToo = false
): PlacementNote[] {
  return noteOverlaps(
    conflictsWith(blocks, dayKey, startMin, endMin, selfId, prefs).filter(
      (b) =>
        b.external ||
        isFixedTime(b, prefs) ||
        (b.tag === 'rest' && b.protected) ||
        (protectedToo && b.protected)
    ),
    startMin,
    endMin,
    prefs
  )
}

/** One 'overlaps' note per block a landing at startMin–endMin shares time
    with, naming what kind of time it is: a calendar event, a fixed time,
    protected rest, a protected block, or one already done; the owner's own
    flexible block reads by its name alone (PLANNER 1c: a merge, split or
    batch names every block it lands over). */
export function noteOverlaps(
  over: readonly Block[],
  startMin: number,
  endMin: number,
  prefs: PrefPayload[] = []
): PlacementNote[] {
  return over.map((b) => {
    const a = Math.max(b.startMin, startMin)
    const z = Math.min(b.endMin, endMin)
    const what = b.external
      ? ', from your calendar'
      : isFixedTime(b, prefs)
        ? ', a fixed time'
        : b.tag === 'rest' && b.protected
          ? ', your protected rest'
          : b.protected
            ? ', a protected block'
            : b.status === 'done'
              ? ', already done'
              : ''
    return {
      kind: 'overlaps' as const,
      text: `shares ${fmtTime(a)}–${fmtTime(z)} with ${b.title.split('—')[0].trim()}${what}`,
      blockId: b.id,
      minutes: z - a,
    }
  })
}

/** Every placement tier for an ask, in order. Exported for the read-only tools,
    which name more than the best two. */
export function placementTiers(
  blocks: Block[],
  q: SlotQuery,
  scope: AskScope,
  ctx: PlanCtx
): Placement[][] {
  const { todayKey, nowMin, hours } = ctx
  const prefs = ctx.prefs ?? []
  const bufferMin = ctx.bufferMin ?? 0
  const dur = q.durationMin
  const askDay = scope.dayKey < todayKey ? todayKey : scope.dayKey
  const reach = Math.max(0, daysBetween(todayKey, askDay)) + OTHER_DAY_REACH
  const until = Math.min(scope.untilMin ?? DAY_MIN, q.due ?? DAY_MIN)
  const ranked = (query: SlotQuery) =>
    scoreSlots(
      blocks,
      query,
      todayKey,
      nowMin,
      prefs,
      undefined,
      reach,
      undefined,
      bufferMin,
      hours
    )
  const asPlacement = (
    c: SlotCandidate,
    tier: PlacementTier,
    notes: PlacementNote[]
  ): Placement => ({
    ...c,
    tier,
    notes,
  })

  /* 1. fits: the oracle's own ranking, inside the asked span */
  const all = ranked(q)
  const fits = all
    .filter(
      (c) =>
        c.dayKey === askDay &&
        (scope.fromMin == null || c.startMin >= scope.fromMin) &&
        c.endMin <= until
    )
    .map((c) => asPlacement(c, 'fits', c.notes ?? []))

  /* 2. past-hours: the earliest human start on the asked day whose free air
     only holds it by running past the owner's usual end */
  const pastHours: Placement[] = []
  const from = Math.max(scope.fromMin ?? hours.startMin, askDay === todayKey ? nowMin : 0)
  for (const w of freeWindows(blocks, askDay, from, until, bufferMin)) {
    const at = snapStart(w.startMin, w.endMin - dur)
    if (at == null || at + dur <= hours.endMin) continue
    pastHours.push(
      asPlacement(
        {
          dayKey: askDay,
          startMin: at,
          endMin: at + dur,
          score: 0,
          why: 'free air past your usual hours',
        },
        'past-hours',
        [pastHoursNote(at + dur, at, hours)]
      )
    )
    break
  }

  /* 3. other-day: the nearest other day with room, at that day's top slot,
     inside the asked span. An ask that names a part of the day ("tonight")
     keeps it there (the manager's ruling on #248): the nearest such part with
     room comes first, and the earliest free time, the oracle's pick on the
     nearest day with room at any time of day, comes second, as its one-tap
     alternative. */
  const otherDay: Placement[] = []
  if (q.due == null) {
    const nearestDay = (pool: SlotCandidate[]) =>
      [...new Set(pool.map((c) => c.dayKey))].sort(
        (a, b) =>
          Math.abs(daysBetween(askDay, a)) - Math.abs(daysBetween(askDay, b)) || a.localeCompare(b)
      )[0]
    const kept = all.filter(
      (c) =>
        c.dayKey !== askDay &&
        (scope.fromMin == null || c.startMin >= scope.fromMin) &&
        (scope.untilMin == null || c.endMin <= scope.untilMin)
    )
    const keptDay = nearestDay(kept)
    const top = keptDay ? kept.find((c) => c.dayKey === keptDay) : undefined
    const part = scope.dayBound ? scope.partOfDay : undefined
    const held =
      askDay === todayKey
        ? part === 'evening'
          ? 'tonight'
          : `this ${part}`
        : `${dayLabel(askDay, todayKey)} ${part}`
    if (top)
      otherDay.push(
        asPlacement(top, 'other-day', [
          {
            kind: 'other-day',
            text: part
              ? `${held} is held, so this is the nearest ${part} with room`
              : 'the nearest day with room',
          },
          ...(top.notes ?? []),
        ])
      )
    if (scope.dayBound) {
      const loose = ranked({ ...q, window: undefined, windowFirm: undefined }).filter(
        (c) => c.dayKey !== askDay
      )
      const looseDay = nearestDay(loose)
      /* the oracle's own pick on the nearest day with room, any time of day */
      const earliest = loose.find((c) => c.dayKey === looseDay)
      if (
        earliest &&
        !(top && top.dayKey === earliest.dayKey && top.startMin === earliest.startMin)
      )
        otherDay.push({
          ...asPlacement(earliest, 'other-day', [
            { kind: 'other-day', text: 'the nearest day with room' },
            ...(earliest.notes ?? []),
          ]),
          earliest: true,
        })
    }
  }

  /* 4. shares: inside the owner's hours on the asked day, the slot that shares
     the fewest minutes with own flexible work (and nothing else). PLANNER 5:
     rank comes first — the slot whose most important shared block ranks
     lowest wins (an unranked block lowest of all), so the lower-ranked block
     is the one that shares; with no priorities this is the fewest minutes. */
  const shares: Placement[] = []
  const shareable = (b: Block) =>
    b.dayKey === askDay && sharable(b, prefs) && !scope.keepIds?.includes(b.id)
  const flex = blocks.filter(shareable)
  if (flex.length) {
    const hard = blocks.filter((b) => !shareable(b))
    const end = Math.min(hours.endMin, until)
    const weight = new Map(flex.map((b) => [b.id, rankFor(b, prefs) ?? Infinity]))
    let pick: { startMin: number; top: number; overlap: number } | null = null
    for (const w of freeWindows(hard, askDay, from, end, bufferMin)) {
      const starts = new Set<number>()
      const tight = snapStart(w.startMin, w.endMin - dur)
      if (tight != null) starts.add(tight)
      for (let s = Math.ceil(w.startMin / 30) * 30; s + dur <= w.endMin; s += 30) starts.add(s)
      for (const s of [...starts].sort((a, b) => a - b)) {
        const shared = (b: Block) =>
          Math.max(0, Math.min(b.endMin, s + dur) - Math.max(b.startMin, s))
        const overlap = flex.reduce((sum, b) => sum + shared(b), 0)
        /* the most important block this start shares time with */
        const top = Math.min(...flex.filter((b) => shared(b) > 0).map((b) => weight.get(b.id)!))
        if (
          overlap > 0 &&
          (!pick || top > pick.top || (top === pick.top && overlap < pick.overlap))
        )
          pick = { startMin: s, top, overlap }
      }
    }
    if (pick) {
      const s = pick.startMin
      const e = s + dur
      shares.push(
        asPlacement(
          {
            dayKey: askDay,
            startMin: s,
            endMin: e,
            score: 0,
            why: 'shares time with flexible work',
          },
          'shares',
          flex
            .filter((b) => b.startMin < e && b.endMin > s)
            .map((b) => {
              const a = Math.max(b.startMin, s)
              const z = Math.min(b.endMin, e)
              return {
                kind: 'overlaps' as const,
                text: `shares ${fmtTime(a)}–${fmtTime(z)} with ${b.title.split('—')[0].trim()}`,
                blockId: b.id,
                minutes: z - a,
              }
            })
        )
      )
    }
  }

  return [fits, pastHours, otherDay, shares]
}

/** The best place for an ask and the alternative beside it. The alternative
    comes from a later tier than the best, so the two are different kinds of
    answer; a clean fit with nothing else to offer has none. */
export function placementsFor(
  blocks: Block[],
  q: SlotQuery,
  scope: AskScope,
  ctx: PlanCtx
): Placements {
  const [fits, pastHours, otherDay, shares] = placementTiers(blocks, q, scope, ctx)
  /* task 101: the nearest day with room comes before running past the hours,
     so the late slot is the offer, not the act; an ask that names a part of
     the day keeps its own order (the manager's ruling on #248) */
  const tiers = scope.dayBound
    ? [fits, pastHours, otherDay, shares]
    : [fits, otherDay, pastHours, shares]
  const at = tiers.findIndex((t) => t.length > 0)
  if (at < 0) return { best: null, alternative: null }
  const best = tiers[at][0]
  /* a part-of-day ask offers the earliest free time on another day as its
     alternative, wherever it lands itself (the manager's ruling on #248) */
  const earliest = tiers.flat().find((p) => p.earliest)
  const alternative =
    (earliest && earliest !== best ? earliest : undefined) ??
    tiers.slice(at + 1).find((t) => t.length > 0 && t[0] !== earliest)?.[0] ??
    null
  return { best, alternative }
}
