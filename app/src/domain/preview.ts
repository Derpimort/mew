/* What an option would do to the week, as a picture (PLANNER slice 0).

   Every option MEW posts in chat (a choice chip, a scenario card, and later a
   nudge action) carries an OptionPreview: the blocks it would add, move, resize
   or remove, as ghosts. The VIEW lane draws them on the dial and the day list
   while the owner hovers or focuses the option; hover state lives in ui/**,
   never here. An option that leaves the week as it is carries `ghosts: []`.

   THE CONTRACT IS SHARED: VIEW imports these types, and later PLANNER slices
   fill `notes` (placement notes) and `fit` (the day's fit line). It is frozen
   after slice 0 and only grows additively — new optional fields, new note kinds.

   Pure, like the rest of domain/: no store, no clock of its own. Two builders
   feed it today. A scenario's preview is exact (its places ARE the quote). A
   chip's preview is derived from its reply through chipReplyEffect, the same
   resolver the pick-time recheck uses, so the picture and the pick read the
   reply one way. Where the reply leaves the landing to the slot oracle (a move
   that names only a day), the ghost carries a `range`: the span it lands in. */

import type { Block, PlannableHours, Tag } from './types'
import { DEFAULT_PLANNABLE_HOURS } from './types'
import type { Scenario } from './scenarios'
import { planBatch, type BatchOp, type BatchScope, type BatchSelector } from './batch'
import { chipReplyEffect } from './chipEffect'
import { parseCommand } from './parse'
import { nextPartTitle, splitGeometry } from './split'
import { addDaysKey, dayKey, minOfDay } from './time'
import * as week from './week'

/* ── the contract ─────────────────────────────────────────────────────── */

/** What a placement note is about. Slice 1 writes these beside each placement
    ("past your usual 22:30", "shares 15:00 with Lunch"); VIEW shows them under
    the option. */
export type PlacementNoteKind =
  'overlaps' | 'past-hours' | 'budget' | 'anchor' | 'window' | 'other-day' | 'rest'

export interface PlacementNote {
  kind: PlacementNoteKind
  /** one short line in MEW's voice, written to be read as is */
  text: string
  blockId?: string
  minutes?: number
}

/** A day's fit at the owner's minimums and maximums (slice 3 computes it). */
export interface FitReport {
  availableMin: number
  minDemandMin: number
  maxDemandMin: number
  slackAtMinMin: number
  overAtMaxMin: number
  /** the fit in one line ("fits at your minimums with 30 min to spare") */
  line: string
}

/** Where a block sits: a day and a span, minutes from that day's midnight. */
export interface GhostSpan {
  dayKey: string
  startMin: number
  endMin: number
}

/** One block as the option would leave it. `dayKey/startMin/endMin` is where
    it ends up (absolute); for a remove, where it stands now. */
export interface GhostBlock extends GhostSpan {
  kind: 'add' | 'move' | 'resize' | 'remove'
  /** the live block this ghost is about; absent for an add */
  blockId?: string
  title: string
  tag: Tag
  /** move and resize: where the block stands now */
  from?: GhostSpan
  /** the landing is a window, not a point (drawn hatched): the block starts
      somewhere between the two starts, and runs between the two lengths */
  range?: { earliestStartMin: number; latestStartMin: number; minMin: number; maxMin: number }
  /** a float: time held for one of several uses (drawn dashed) */
  float?: { uses: string[] }
}

export interface OptionPreview {
  v: 1
  /** the day the option was offered on; day words in its reply mean this day */
  todayKey: string
  ghosts: GhostBlock[]
  notes: PlacementNote[]
  fit?: FitReport
  /** picking this option first restores the week from before the last change */
  replacesLast?: boolean
}

/* ── reading a preview ────────────────────────────────────────────────── */

/** The ghosts a day shows: those landing on it, and those leaving it. A move
    across days appears on both: on its new day at its new time, and on its
    old day through `from`, so the day it leaves can draw the gap. */
export function ghostsForDay(p: OptionPreview, key: string): GhostBlock[] {
  return p.ghosts.filter((g) => g.dayKey === key || g.from?.dayKey === key)
}

/** The ids an added ghost takes in `applyGhosts`, in ghost order: stable, so a
    view can key the would-be block, and never a live block's id. */
export const ghostBlockId = (index: number): string => `ghost-${index + 1}`

/** The week as it would be with the option applied: removes drop out, moves
    and resizes take their new span (and day), adds join with a ghost id. Input
    order is kept and adds come last; nothing else about a block changes. */
export function applyGhosts(blocks: Block[], p: OptionPreview): Block[] {
  const byId = new Map<string, GhostBlock>()
  for (const g of p.ghosts) if (g.kind !== 'add' && g.blockId) byId.set(g.blockId, g)
  const out: Block[] = []
  for (const b of blocks) {
    const g = byId.get(b.id)
    if (!g) out.push(b)
    else if (g.kind === 'move' || g.kind === 'resize')
      out.push({ ...b, dayKey: g.dayKey, startMin: g.startMin, endMin: g.endMin })
    /* a remove leaves the block out */
  }
  p.ghosts.forEach((g, i) => {
    if (g.kind !== 'add') return
    out.push({
      id: ghostBlockId(i),
      title: g.title,
      tag: g.tag,
      dayKey: g.dayKey,
      startMin: g.startMin,
      endMin: g.endMin,
      protected: false,
      status: 'open',
      calendarRefs: [],
      estimateSource: 'mew',
    })
  })
  return out
}

/** Whether a preview still describes the live week: offered on `todayKey`,
    and every block it moves, resizes or removes still open and standing where
    the preview found it. A pick applies a preview only while this holds. */
export function previewFresh(blocks: Block[], p: OptionPreview, todayKey: string): boolean {
  if (p.todayKey !== todayKey) return false
  return p.ghosts.every((g) => {
    if (g.kind === 'add') return true
    const b = blocks.find((x) => x.id === g.blockId)
    const at = g.kind === 'remove' ? g : g.from
    return (
      !!b &&
      !!at &&
      b.status === 'open' &&
      b.dayKey === at.dayKey &&
      b.startMin === at.startMin &&
      b.endMin === at.endMin
    )
  })
}

/* ── building a preview ───────────────────────────────────────────────── */

/** An option that leaves the week as it is: an acknowledgment, a question, a
    view. */
export function noChangePreview(todayKey: string): OptionPreview {
  return { v: 1, todayKey, ghosts: [], notes: [] }
}

export function previewOf(
  todayKey: string,
  ghosts: GhostBlock[],
  notes: PlacementNote[] = []
): OptionPreview {
  return { v: 1, todayKey, ghosts, notes }
}

/** A ghost for a live block: removed where it stands, or moved/resized to `to`. */
export function ghostOf(
  kind: 'move' | 'resize' | 'remove',
  b: Block,
  to: GhostSpan = b
): GhostBlock {
  return {
    kind,
    blockId: b.id,
    title: b.title,
    tag: b.tag,
    dayKey: to.dayKey,
    startMin: to.startMin,
    endMin: to.endMin,
    ...(kind === 'remove'
      ? {}
      : { from: { dayKey: b.dayKey, startMin: b.startMin, endMin: b.endMin } }),
  }
}

/** A new block's ghost. */
export function addGhost(title: string, tag: Tag, at: GhostSpan): GhostBlock {
  return { kind: 'add', title, tag, dayKey: at.dayKey, startMin: at.startMin, endMin: at.endMin }
}

/** A scenario's preview is its quote: one added block per place, exactly where
    the pick will put it. */
export function scenarioPreview(sc: Pick<Scenario, 'todayKey' | 'places'>): OptionPreview {
  return previewOf(
    sc.todayKey,
    sc.places.map((pl) => {
      const startMin = pl.startMin
      return addGhost(pl.title, pl.tag, {
        dayKey: addDaysKey(sc.todayKey, pl.dayOffset),
        startMin,
        endMin: startMin + pl.durationMin,
      })
    })
  )
}

/** The span an edit leaves a block on: the store's edit path (applyEditPatch)
    reads its new start and end from here, so a preview and the edit itself
    can never disagree. A retime keeps the length; a relative length stays
    between 5 minutes and 12 hours; an end at or before the start becomes a
    quarter hour. */
export function editedSpan(
  b: Pick<Block, 'startMin' | 'endMin'>,
  patch: { startMin?: number; endMin?: number; durationMin?: number; relDurationMin?: number }
): { startMin: number; endMin: number } {
  const startMin = patch.startMin ?? b.startMin
  let endMin = patch.endMin ?? b.endMin
  if (patch.durationMin != null) endMin = startMin + patch.durationMin
  if (patch.relDurationMin != null)
    endMin = startMin + Math.max(5, Math.min(720, b.endMin - b.startMin + patch.relDurationMin))
  if (
    patch.startMin != null &&
    patch.endMin == null &&
    patch.durationMin == null &&
    patch.relDurationMin == null
  )
    endMin = startMin + (b.endMin - b.startMin) // a retime keeps the length
  if (endMin <= startMin) endMin = startMin + 15
  return { startMin, endMin }
}

/** What the preview of a chip's reply reads besides the week: the owner's
    plannable hours and meeting buffer, the same two the executor places by. */
export interface ReplyPreviewCtx {
  todayKey?: string
  hours?: PlannableHours
  bufferMin?: number
}

/** The preview of a chip whose pick speaks `reply`, resolved at `now` the way
    the rules floor and the executors will. A reply that changes nothing
    day-bound (an acknowledgment, a capture, a stated preference, a view) gives
    `ghosts: []`, and so does a change this reader leaves to the executor (a
    rename, a retag, a clear, a completion). */
export function replyPreview(
  blocks: Block[],
  reply: string,
  now: Date,
  ctx: ReplyPreviewCtx = {}
): OptionPreview {
  const todayKey = ctx.todayKey ?? dayKey(now)
  return previewOf(todayKey, replyGhosts(blocks, reply, now, todayKey, ctx))
}

type Scope = 'this' | 'following' | 'series' | undefined

/** The occurrences a scope word reaches from `b`: the block alone, it and the
    later open occurrences of its series, or the whole open series. Later reads
    the day first and the clock second, as a batch's scope does. */
function scoped(blocks: Block[], b: Block, scope: Scope): Block[] {
  if (!scope || scope === 'this' || !b.recurringBlockId) return [b]
  return week
    .seriesOf(blocks, b)
    .filter(
      (o) =>
        scope === 'series' ||
        o.id === b.id ||
        o.dayKey > b.dayKey ||
        (o.dayKey === b.dayKey && o.startMin > b.startMin)
    )
}

/** A start shifted within the day, kept whole inside it (the executor's clamp). */
const clampStart = (startMin: number, durMin: number) =>
  Math.max(0, Math.min(24 * 60 - durMin, startMin))

function replyGhosts(
  blocks: Block[],
  reply: string,
  now: Date,
  todayKey: string,
  ctx: ReplyPreviewCtx
): GhostBlock[] {
  const e = chipReplyEffect(blocks, reply, now, todayKey)
  if (!e) return []
  const byId = (id: unknown): Block | undefined =>
    typeof id === 'string' ? blocks.find((b) => b.id === id) : undefined
  const scope = (e.seriesScope ?? undefined) as Scope
  const hours = ctx.hours ?? DEFAULT_PLANNABLE_HOURS
  const moveTo = (b: Block, key: string, startMin: number) =>
    ghostOf('move', b, { dayKey: key, startMin, endMin: startMin + week.duration(b) })

  switch (e.kind) {
    case 'remove': {
      const seen = new Set<string>()
      return (e.remove as string[])
        .map(byId)
        .filter((b): b is Block => !!b)
        .flatMap((b) => scoped(blocks, b, scope))
        .filter((b) => !seen.has(b.id) && !!seen.add(b.id))
        .map((b) => ghostOf('remove', b))
    }
    case 'move': {
      const b = byId(e.target)
      if (!b) return []
      const toKey = (e.toKey as string | null) ?? b.dayKey
      const dur = week.duration(b)
      if (e.toStartMin != null) return [moveTo(b, toKey, e.toStartMin as number)]
      if (e.relStartMin != null)
        return [moveTo(b, toKey, clampStart(b.startMin + (e.relStartMin as number), dur))]
      if (e.toKey == null) return []
      /* a day with no time: the slot oracle picks the start inside the owner's
         hours (from now, today), so the ghost holds the window and sits at the
         block's own clock within it */
      const earliest = toKey === todayKey ? Math.max(hours.startMin, minOfDay(now)) : hours.startMin
      const latest = Math.max(earliest, hours.endMin - dur)
      const at = Math.max(earliest, Math.min(latest, b.startMin))
      return [
        {
          ...moveTo(b, toKey, at),
          range: { earliestStartMin: earliest, latestStartMin: latest, minMin: dur, maxMin: dur },
        },
      ]
    }
    case 'resize':
    case 'edit': {
      const b = byId(e.target)
      const patch = (e.kind === 'resize' ? e.resize : e.edit) as
        | { startMin?: number; endMin?: number; durationMin?: number; relDurationMin?: number }
        | undefined
      if (!b || !patch) return []
      const timed =
        patch.startMin != null ||
        patch.endMin != null ||
        patch.durationMin != null ||
        patch.relDurationMin != null
      if (!timed) return [] // a rename or retag keeps every span
      return scoped(blocks, b, scope).map((o) => {
        const span = editedSpan(o, patch)
        const kind = span.startMin !== o.startMin ? 'move' : 'resize'
        return ghostOf(kind, o, { dayKey: o.dayKey, ...span })
      })
    }
    case 'duplicate': {
      const b = byId(e.target)
      if (!b) return []
      const toKey = (e.toKey as string | undefined) ?? b.dayKey
      const startMin =
        (e.toStartMin as number | undefined) ?? (toKey !== b.dayKey ? b.startMin : undefined)
      if (startMin == null) return [] // the next free slot that day: the executor's call
      return [
        addGhost(b.title, b.tag, { dayKey: toKey, startMin, endMin: startMin + week.duration(b) }),
      ]
    }
    case 'relmove': {
      const b = byId(e.target)
      const rel = e.relmove as { direction: string; amountMin?: number } | undefined
      if (!b || !rel) return []
      const dur = week.duration(b)
      if (rel.direction === 'earlier' || rel.direction === 'later') {
        const amt = rel.amountMin ?? 30
        return [
          moveTo(
            b,
            b.dayKey,
            clampStart(b.startMin + (rel.direction === 'earlier' ? -amt : amt), dur)
          ),
        ]
      }
      if (rel.direction === 'next_day') return [moveTo(b, addDaysKey(b.dayKey, 1), b.startMin)]
      /* next_free: the earliest clear slot from now, its own slot read as free */
      const slot = week.nextFreeSlot(
        blocks.filter((o) => o.id !== b.id),
        todayKey,
        Math.ceil(minOfDay(now) / 5) * 5 + 15,
        dur,
        13,
        ctx.bufferMin ?? 0,
        hours
      )
      return slot ? [moveTo(b, slot.dayKey, slot.startMin)] : []
    }
    case 'split': {
      const b = byId(e.target)
      if (!b) return []
      const around = e.around as { startMin: number; endMin: number } | string | null | undefined
      const gap =
        e.gapStartMin != null
          ? { startMin: e.gapStartMin as number, endMin: e.gapEndMin as number }
          : typeof around === 'string'
            ? byId(around)
            : (around ?? undefined)
      if (!gap) return []
      const tailMin = (e.tailMin as number | null) ?? undefined
      /* a scope word splits every occurrence it reaches around the same clock gap */
      return scoped(blocks, b, scope).flatMap((o) => {
        const geo = splitGeometry(o, gap.startMin, gap.endMin, tailMin)
        if (!geo.ok) return []
        return [
          ghostOf('resize', o, { dayKey: o.dayKey, ...geo.head }),
          addGhost(nextPartTitle(o.title.split('—')[0].trim()), o.tag, {
            dayKey: o.dayKey,
            ...geo.tail,
          }),
        ]
      })
    }
    case 'batch': {
      /* the sweep the executor plans, read from the same parse it acts on */
      const bt = parseCommand(reply, now).batch
      if (!bt || bt.op === 'setTag') return [] // a retag keeps every span
      const sel: BatchSelector = {
        dayKey: addDaysKey(todayKey, bt.dayOffset ?? 0),
        afterMin: bt.afterMin != null && bt.afterMin > 0 ? bt.afterMin : undefined,
        beforeMin: bt.beforeMin != null && bt.beforeMin < 24 * 60 ? bt.beforeMin : undefined,
        tag: bt.tag,
        titleQuery: bt.titleQuery?.trim() || undefined,
      }
      const op: BatchOp =
        bt.op === 'shift'
          ? { kind: 'shift', deltaMin: bt.deltaMin ?? 0 }
          : { kind: 'moveToDay', toDayKey: addDaysKey(todayKey, bt.toDayOffset ?? 0) }
      if (op.kind === 'shift' && !op.deltaMin) return []
      return planBatch(blocks, sel, op, [], scope as BatchScope | undefined).moves.map((m) =>
        ghostOf('move', m.block, { dayKey: m.dayKey, startMin: m.startMin, endMin: m.endMin })
      )
    }
    case 'plan': {
      /* the places the reply pins to a clock; one the executor sizes or slots
         itself is its call, so it is left out of the picture */
      const places = (e.places ?? []) as {
        title: string
        tag: Tag
        dayKey: string
        startMin?: number
        endMin?: number
        durationMin?: number
      }[]
      return places.flatMap((pl) => {
        if (pl.startMin == null) return []
        const endMin =
          pl.endMin ?? (pl.durationMin != null ? pl.startMin + pl.durationMin : undefined)
        if (endMin == null || endMin <= pl.startMin) return []
        return [addGhost(pl.title, pl.tag, { dayKey: pl.dayKey, startMin: pl.startMin, endMin })]
      })
    }
    default:
      return []
  }
}
