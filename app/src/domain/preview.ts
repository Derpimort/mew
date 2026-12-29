/* What an option would do to the week, as a picture (PLANNER slice 0).

   Every option MEW posts in chat (a choice chip, a scenario card, and later a
   nudge action) carries an OptionPreview: the blocks it would add, move, resize
   or remove, as ghosts. The VIEW lane draws them on the dial and the day list
   while the owner hovers or focuses the option; hover state lives in ui/**,
   never here. A change a ghost cannot draw (a rename, a retag, a completion)
   rides as a `touch` on the block it changes, and a change MEW works out only
   when the option is picked carries `unresolved`. So `ghosts: []` with neither
   means one thing: the week stays as it is.

   THE CONTRACT IS SHARED: VIEW imports these types, and later PLANNER slices
   fill `notes` (placement notes) and `fit` (the day's fit line). It is frozen
   after slice 0 and only grows additively — new optional fields, new note kinds.

   Pure, like the rest of domain/: no store, no clock of its own. Two builders
   feed it today. A scenario's preview is exact (its places ARE the quote). A
   chip's preview is derived from its reply through chipReplyEffect, the same
   resolver the pick-time recheck uses, so the picture and the pick read the
   reply one way. Where the reply leaves the landing to the slot oracle (a move
   that names only a day, a plan with no clock), the ghost carries a `range`:
   the span it lands in. */

import type { Block, ClearScope, PlanMode, PlannableHours, ScheduleIntent, Tag } from './types'
import { DEFAULT_PLANNABLE_HOURS } from './types'
import type { Scenario } from './scenarios'
import { planBatch, type BatchOp, type BatchScope, type BatchSelector } from './batch'
import { chipReplyEffect, type ChipEffect } from './chipEffect'
import { captureLeadIn, parseCommand } from './parse'
import { parseTimeValue } from './prefs'
import { expandRrule, RRULE_DEFAULT_WEEKS, type Rrule } from './recurrence'
import { nextPartTitle, splitGeometry } from './split'
import { addDaysKey, dayKey, fmtTime, minOfDay } from './time'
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

/** A block the option changes in a way a ghost cannot draw: a rename, a retag,
    a completion. The view marks the block with the label. */
export interface BlockTouch {
  blockId: string
  /** what changes, in a few words ("marked done", "renamed to Taxes") */
  label: string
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
  /** blocks the option changes in place: the name, the tag, done */
  touches?: BlockTouch[]
  /** the option changes the week, and MEW works out how when it is picked (a
      reply only the model reads, a block MEW asks about first); the view shows
      the option's notes line for it */
  unresolved?: true
}

/** Whether a preview leaves the week as it is: no ghost, no touch, nothing
    left to work out at the pick. */
export const leavesWeekAsIs = (p: OptionPreview): boolean =>
  !p.ghosts.length && !p.touches?.length && !p.unresolved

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

/** An option its builder knows leaves the week as it is: an acknowledgment, a
    view. */
export function noChangePreview(todayKey: string): OptionPreview {
  return { v: 1, todayKey, ghosts: [], notes: [] }
}

/** A preview from its parts. `marks` adds the touches and the unresolved flag
    only when there is something to say, so a plain preview stays plain. */
export function previewOf(
  todayKey: string,
  ghosts: GhostBlock[],
  notes: PlacementNote[] = [],
  marks: { touches?: BlockTouch[]; unresolved?: boolean } = {}
): OptionPreview {
  return {
    v: 1,
    todayKey,
    ghosts,
    notes,
    ...(marks.touches?.length ? { touches: marks.touches } : {}),
    ...(marks.unresolved ? { unresolved: true as const } : {}),
  }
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
    plannable hours, meeting buffer and plan-mode gear, the same the executor
    places by, and (when the store has them) the length a standing rule or the
    owner's history gives a task with none stated (execPlan's resolveTaskSpec). */
export interface ReplyPreviewCtx {
  todayKey?: string
  hours?: PlannableHours
  bufferMin?: number
  planMode?: PlanMode
  lengthOf?: (title: string, tag: Tag) => number | undefined
}

/** The chip replies that leave the week as it is: an acknowledgment ("ok,
    keep it as it is", "ok, leave them as they are", "ok, keep it as planned",
    "ok, not now", "no thanks"). */
export const KEEP_REPLY =
  /^\s*(?:ok(?:ay)?,?\s+)?(?:(?:keep|leave)\s+(?:it|them|both|everything)\s+(?:as|where)\s+(?:(?:it|they)\s+)?(?:is|are|planned)|not now|no,? thanks)\s*[.!]?\s*$/i

/** The preview of a chip whose pick speaks `reply`, resolved at `now` the way
    the rules floor and the executors will. What the reader can work out it
    draws: ghosts for blocks added, moved, resized and removed, a `range` where
    the slot oracle picks the time, touches for a rename, a retag or a
    completion. A reply that changes the week in a way only the pick settles (a
    reply only the model reads, a block MEW asks about first) carries
    `unresolved`. What is left, `ghosts: []` with no mark, is a reply that
    leaves the week as it is: an acknowledgment, a capture, a stated
    preference, a view, the weekly ritual's picker. */
export function replyPreview(
  blocks: Block[],
  reply: string,
  now: Date,
  ctx: ReplyPreviewCtx = {}
): OptionPreview {
  const todayKey = ctx.todayKey ?? dayKey(now)
  const parts = replyParts(blocks, reply, now, todayKey, ctx)
  const touches = parts.touches ?? []
  /* the rule the contract keeps: a reply that changes the week carries a
     ghost, a touch or the unresolved mark */
  const unresolved =
    parts.unresolved || (!parts.leavesWeek && !parts.ghosts.length && !touches.length)
  return previewOf(todayKey, parts.ghosts, [], { touches, unresolved })
}

/** What one reply would do, before the contract's rule marks it. `leavesWeek`
    says the reader KNOWS the week stays as it is (an acknowledgment, a view,
    a sweep that finds nothing); without it, no ghost and no touch reads as
    "MEW works it out at the pick". */
interface ReplyParts {
  ghosts: GhostBlock[]
  touches?: BlockTouch[]
  unresolved?: boolean
  leavesWeek?: boolean
}

const drawn = (ghosts: GhostBlock[], touches: BlockTouch[] = []): ReplyParts => ({
  ghosts,
  touches,
})
const STAYS: ReplyParts = { ghosts: [], leavesWeek: true }
const AT_PICK: ReplyParts = { ghosts: [], unresolved: true }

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

/** What a block keeps of an edit that a ghost cannot draw: the name, the tag,
    focus or background, a due time. */
function editLabel(patch: {
  title?: string
  tag?: Tag
  attention?: 'focus' | 'background'
  due?: number
}): string | null {
  const parts = [
    patch.title != null ? `renamed to ${patch.title}` : null,
    patch.tag != null ? `tagged ${patch.tag}` : null,
    patch.attention === 'background'
      ? 'runs in the background'
      : patch.attention === 'focus'
        ? 'holds your focus'
        : null,
    patch.due != null ? `due ${fmtTime(patch.due)}` : null,
  ].filter((x): x is string => !!x)
  return parts.length ? parts.join(', ') : null
}

/** An add the slot oracle places somewhere in `[earliest, latest + len]` on its
    day: drawn at the window's first start, hatched across the window. */
function rangeAdd(
  title: string,
  tag: Tag,
  key: string,
  earliest: number,
  latestEnd: number,
  len: number
): GhostBlock | null {
  const latest = latestEnd - len
  if (latest < earliest) return null
  return {
    ...addGhost(title, tag, { dayKey: key, startMin: earliest, endMin: earliest + len }),
    range: { earliestStartMin: earliest, latestStartMin: latest, minMin: len, maxMin: len },
  }
}

function replyParts(
  blocks: Block[],
  reply: string,
  now: Date,
  todayKey: string,
  ctx: ReplyPreviewCtx
): ReplyParts {
  const e = chipReplyEffect(blocks, reply, now, todayKey)
  if (!e) {
    /* the kinds that change nothing bound to a day. A recognised view, a
       stated preference and a capture said as one leave the week as it is; so
       does an acknowledgment. Any other conversation, and a bare phrase the
       floor would jot down, is read by the model at the pick: it may change
       the week, so MEW works it out then. */
    const ask = parseCommand(reply, now)
    if (ask.kind === 'remember' || ask.kind === 'insights' || ask.kind === 'list') return STAYS
    if (KEEP_REPLY.test(reply)) return STAYS
    if (ask.kind === 'capture' && captureLeadIn(reply)) return STAYS
    /* giveRoom: the pad offer posts its own exact preview (store); a bare "give
       room" reply grows whatever pad is pending at the pick */
    return AT_PICK
  }
  const byId = (id: unknown): Block | undefined =>
    typeof id === 'string' ? blocks.find((b) => b.id === id) : undefined
  const scope = (e.seriesScope ?? undefined) as Scope
  const hours = ctx.hours ?? DEFAULT_PLANNABLE_HOURS
  const bufferMin = ctx.bufferMin ?? 0
  const nowMin = minOfDay(now)
  const moveTo = (b: Block, key: string, startMin: number) =>
    ghostOf('move', b, { dayKey: key, startMin, endMin: startMin + week.duration(b) })
  /* #343: an edit that lands on a live series with no scope word asks "just
     this one or the series?" first, so the pick itself changes nothing yet */
  const asksScope = (b: Block) =>
    !scope && b.status === 'open' && (week.seriesMembership(blocks, b)?.count ?? 0) > 1

  switch (e.kind) {
    case 'ritual':
      /* "plan my week" posts the scenario picker; each card carries its quote */
      return STAYS
    case 'remove': {
      const seen = new Set<string>()
      const hits = (e.remove as string[]).map(byId).filter((b): b is Block => !!b)
      /* #343: a drop that lands on one live series with no scope word (and no
         "all") asks this one / following / the series first */
      const sid = hits[0]?.recurringBlockId
      if (
        sid &&
        !parseCommand(reply, now).remove?.all &&
        hits.every((b) => b.recurringBlockId === sid) &&
        asksScope(hits[0])
      )
        return AT_PICK
      return drawn(
        hits
          .flatMap((b) => scoped(blocks, b, scope))
          .filter((b) => !seen.has(b.id) && !!seen.add(b.id))
          .map((b) => ghostOf('remove', b))
      )
    }
    case 'clear': {
      /* exactly the broom's reach: one rule with execClear (week.clearSweep).
         Done blocks stay; a sweep that finds nothing open leaves the week */
      const swept = week.clearSweep(blocks, e.scope as ClearScope | undefined, todayKey)
      return swept.length ? drawn(swept.map((b) => ghostOf('remove', b))) : STAYS
    }
    case 'complete': {
      const b = byId(e.target)
      if (!b) return AT_PICK
      return b.status === 'done' ? STAYS : drawn([], [{ blockId: b.id, label: 'marked done' }])
    }
    case 'move': {
      const b = byId(e.target)
      if (!b) return AT_PICK
      const toKey = (e.toKey as string | null) ?? b.dayKey
      const dur = week.duration(b)
      if (e.toStartMin != null) return drawn([moveTo(b, toKey, e.toStartMin as number)])
      if (e.relStartMin != null)
        return drawn([moveTo(b, toKey, clampStart(b.startMin + (e.relStartMin as number), dur))])
      if (e.toKey == null) return AT_PICK
      /* a day with no time: the slot oracle picks the start inside the owner's
         hours (from now, today), so the ghost holds the window and sits at the
         block's own clock within it. A day with no free stretch that long is
         settled at the pick. */
      const others = blocks.filter((o) => o.id !== b.id)
      const fromMin = toKey === todayKey ? nowMin + 15 : hours.startMin
      if (!week.findFreeSlot(others, toKey, dur, fromMin, hours.endMin, bufferMin)) return AT_PICK
      const earliest = toKey === todayKey ? Math.max(hours.startMin, nowMin) : hours.startMin
      const latest = Math.max(earliest, hours.endMin - dur)
      const at = Math.max(earliest, Math.min(latest, b.startMin))
      return drawn([
        {
          ...moveTo(b, toKey, at),
          range: { earliestStartMin: earliest, latestStartMin: latest, minMin: dur, maxMin: dur },
        },
      ])
    }
    case 'resize':
    case 'edit': {
      const b = byId(e.target)
      const patch = (e.kind === 'resize' ? e.resize : e.edit) as
        | {
            startMin?: number
            endMin?: number
            durationMin?: number
            relDurationMin?: number
            title?: string
            tag?: Tag
            attention?: 'focus' | 'background'
            due?: number
          }
        | undefined
      if (!b || !patch) return AT_PICK
      const timed =
        patch.startMin != null ||
        patch.endMin != null ||
        patch.durationMin != null ||
        patch.relDurationMin != null
      if (asksScope(b) && (timed || patch.title != null)) return AT_PICK
      const reach = scoped(blocks, b, scope)
      const label = editLabel(patch)
      const touches = label ? reach.map((o) => ({ blockId: o.id, label })) : []
      const ghosts = timed
        ? reach.map((o) => {
            const span = editedSpan(o, patch)
            const kind = span.startMin !== o.startMin ? 'move' : 'resize'
            return ghostOf(kind, o, { dayKey: o.dayKey, ...span })
          })
        : []
      return drawn(ghosts, touches)
    }
    case 'duplicate': {
      const b = byId(e.target)
      if (!b) return AT_PICK
      const toKey = (e.toKey as string | undefined) ?? b.dayKey
      const dur = week.duration(b)
      const rrule = e.rrule as Rrule | undefined
      if (rrule) {
        /* the copy seeds a new series: execDuplicate's walk, one add per date */
        const anchor = (e.toStartMin as number | undefined) ?? b.startMin
        return drawn(
          expandRrule(
            rrule,
            toKey,
            anchor,
            dur,
            toKey,
            addDaysKey(toKey, RRULE_DEFAULT_WEEKS * 7)
          ).map((o) =>
            addGhost(b.title, b.tag, { dayKey: o.dayKey, startMin: o.startMin, endMin: o.endMin })
          )
        )
      }
      let startMin =
        (e.toStartMin as number | undefined) ?? (toKey !== b.dayKey ? b.startMin : undefined)
      if (startMin == null) {
        /* a copy on its own day with no time: the next free slot, exactly the
           search execDuplicate runs first (from a quarter hour on, today) */
        const slot = week.findFreeSlot(
          blocks,
          toKey,
          dur,
          toKey === todayKey ? nowMin + 15 : hours.startMin,
          hours.endMin,
          bufferMin
        )
        /* PLANNER slice 1: no clean slot, and the copy still lands at the best
           place the tiers find (past the usual hours, another day, shared
           time), which reads the owner's fixed times: settled at the pick */
        if (!slot) return AT_PICK
        startMin = slot.startMin
      }
      return drawn([addGhost(b.title, b.tag, { dayKey: toKey, startMin, endMin: startMin + dur })])
    }
    case 'relmove': {
      const b = byId(e.target)
      const rel = e.relmove as { direction: string; amountMin?: number } | undefined
      if (!b || !rel) return AT_PICK
      const dur = week.duration(b)
      if (rel.direction === 'earlier' || rel.direction === 'later') {
        const amt = rel.amountMin ?? 30
        return drawn([
          moveTo(
            b,
            b.dayKey,
            clampStart(b.startMin + (rel.direction === 'earlier' ? -amt : amt), dur)
          ),
        ])
      }
      if (rel.direction === 'next_day')
        return drawn([moveTo(b, addDaysKey(b.dayKey, 1), b.startMin)])
      /* next_free: the earliest clear slot from now, its own slot read as free */
      const slot = week.nextFreeSlot(
        blocks.filter((o) => o.id !== b.id),
        todayKey,
        Math.ceil(nowMin / 5) * 5 + 15,
        dur,
        13,
        bufferMin,
        hours
      )
      if (!slot) return AT_PICK // PLANNER slice 1: it still lands, through the tiers
      if (slot.dayKey === b.dayKey && slot.startMin === b.startMin) return STAYS // already there
      return drawn([moveTo(b, slot.dayKey, slot.startMin)])
    }
    case 'split': {
      const b = byId(e.target)
      if (!b) return AT_PICK
      const around = e.around as { startMin: number; endMin: number } | string | null | undefined
      const gap =
        e.gapStartMin != null
          ? { startMin: e.gapStartMin as number, endMin: e.gapEndMin as number }
          : typeof around === 'string'
            ? byId(around)
            : (around ?? undefined)
      if (!gap || asksScope(b)) return AT_PICK // #343: a live series asks how far first
      const tailMin = (e.tailMin as number | null) ?? undefined
      /* a scope word splits every occurrence it reaches around the same clock gap */
      return drawn(
        scoped(blocks, b, scope).flatMap((o) => {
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
      )
    }
    case 'merge': {
      /* execMerge's resolution: the parts on one day, joined across free air
         into the first, or nothing at all (MEW says what holds them apart) */
      const ask = parseCommand(reply, now)
      const cands = week.mergeCandidates(blocks, ask.query ?? '', todayKey, {
        dayKey:
          ask.merge?.dayOffset != null ? addDaysKey(todayKey, ask.merge.dayOffset) : undefined,
        at: ask.at ? parseTimeValue(ask.at) : null,
      })
      if (cands.status !== 'ok') return cands.status === 'single' ? STAYS : AT_PICK
      const run = week.mergeRun(
        blocks,
        cands.parts.map((p) => p.id)
      )
      if (!run.ok) return STAYS
      const keep = run.keep
      return drawn([
        ghostOf(run.startMin !== keep.startMin ? 'move' : 'resize', keep, {
          dayKey: keep.dayKey,
          startMin: run.startMin,
          endMin: run.endMin,
        }),
        ...run.removeIds
          .map(byId)
          .filter((p): p is Block => !!p)
          .map((p) => ghostOf('remove', p)),
      ])
    }
    case 'batch': {
      /* the sweep the executor plans, read from the same parse it acts on */
      const bt = parseCommand(reply, now).batch
      if (!bt) return AT_PICK
      const sel: BatchSelector = {
        dayKey: addDaysKey(todayKey, bt.dayOffset ?? 0),
        afterMin: bt.afterMin != null && bt.afterMin > 0 ? bt.afterMin : undefined,
        beforeMin: bt.beforeMin != null && bt.beforeMin < 24 * 60 ? bt.beforeMin : undefined,
        tag: bt.tag,
        titleQuery: bt.titleQuery?.trim() || undefined,
      }
      if (bt.op === 'setTag' && !bt.toTag) return AT_PICK
      const op: BatchOp =
        bt.op === 'setTag'
          ? { kind: 'setTag', tag: bt.toTag! }
          : bt.op === 'shift'
            ? { kind: 'shift', deltaMin: bt.deltaMin ?? 0 }
            : { kind: 'moveToDay', toDayKey: addDaysKey(todayKey, bt.toDayOffset ?? 0) }
      if (op.kind === 'shift' && !op.deltaMin) return STAYS
      const moves = planBatch(blocks, sel, op, [], scope as BatchScope | undefined).moves
      if (!moves.length) return STAYS // MEW names what stays put, and why
      /* a retag keeps every span: each block it reaches wears the new tag */
      if (op.kind === 'setTag')
        return drawn(
          [],
          moves.map((m) => ({ blockId: m.block.id, label: `tagged ${op.tag}` }))
        )
      return drawn(
        moves.map((m) =>
          ghostOf('move', m.block, { dayKey: m.dayKey, startMin: m.startMin, endMin: m.endMin })
        )
      )
    }
    case 'plan':
      return planParts(
        blocks,
        e,
        parseCommand(reply, now).places ?? [],
        todayKey,
        nowMin,
        hours,
        ctx
      )
    default:
      /* undo and any kind not modelled here: MEW works it out at the pick */
      return AT_PICK
  }
}

type PlanPlace = {
  title: string
  tag: Tag
  dayKey: string
  startMin?: number
  endMin?: number
  durationMin?: number
  attention?: 'focus' | 'background'
  rrule?: Rrule
  /** #117: "tonight" places from the classic day's end */
  window?: 'evening'
}

/** A plan reply's picture, as execPlan lands it: a place with a clock is an
    add there (or a move, when its block already lives on that day); one with
    no clock lands where the slot oracle scores best inside the owner's hours,
    drawn as a range (a day with no free stretch that long settles at the
    pick); a kept-free window is held as "Kept free". A braindump of
    un-pinned places that the floor turns into the scenario picker (plan-mode
    gear) is worked out at the pick, and its cards carry their own quotes. */
function planParts(
  blocks: Block[],
  e: ChipEffect,
  asked: NonNullable<ScheduleIntent['places']>,
  todayKey: string,
  nowMin: number,
  hours: PlannableHours,
  ctx: ReplyPreviewCtx
): ReplyParts {
  const places = (e.places ?? []) as PlanPlace[]
  const frees = (e.frees ?? []) as { dayKey?: string; startMin: number; endMin: number }[]
  /* the floor's picker gear (rules.ts), read off the places as asked */
  const mode = ctx.planMode ?? 'auto'
  const unpinned = (p: (typeof asked)[number]) =>
    p.startMin == null &&
    p.dayOffset == null &&
    !p.rrule &&
    p.attention !== 'background' &&
    p.window == null
  if (
    mode !== 'off' &&
    !frees.length &&
    asked.length >= (mode === 'always' ? 2 : 3) &&
    asked.every(unpinned)
  )
    return AT_PICK
  if (places.some((p) => p.rrule)) return AT_PICK // a series: its dates and fits settle at the pick
  const ghosts: GhostBlock[] = []
  let atPick = false // a place whose day has no free stretch for it settles at the pick
  for (const p of places) {
    const stated =
      p.durationMin ?? (p.startMin != null && p.endMin != null ? p.endMin - p.startMin : undefined)
    const len = stated ?? ctx.lengthOf?.(p.title, p.tag) ?? 60
    /* #89: a place whose block already lives on that day moves it, keeping its
       own length unless one was stated */
    const base = p.title.split('—')[0].trim().toLowerCase()
    const existing =
      p.attention !== 'background' && p.tag !== 'rest'
        ? blocks.find(
            (b) =>
              b.dayKey === p.dayKey &&
              b.status === 'open' &&
              !week.isBackground(b) &&
              !b.external &&
              b.title.split('—')[0].trim().toLowerCase() === base
          )
        : undefined
    if (p.startMin != null) {
      if (existing) {
        ghosts.push(
          ghostOf('move', existing, {
            dayKey: p.dayKey,
            startMin: p.startMin,
            endMin: p.startMin + (stated ?? week.duration(existing)),
          })
        )
      } else
        ghosts.push(
          addGhost(p.title, p.tag, {
            dayKey: p.dayKey,
            startMin: p.startMin,
            endMin: p.startMin + len,
          })
        )
      continue
    }
    if (p.attention === 'background') {
      /* a background hold claims no slot: it starts now-ish today, or at the
         start of the owner's day */
      const at =
        p.dayKey === todayKey ? Math.max(hours.startMin, Math.ceil(nowMin / 5) * 5) : hours.startMin
      ghosts.push(addGhost(p.title, p.tag, { dayKey: p.dayKey, startMin: at, endMin: at + len }))
      continue
    }
    if (p.dayKey < todayKey) continue // a day already lived has no slot to find
    const earliest = Math.max(
      p.dayKey === todayKey ? Math.max(hours.startMin, nowMin) : hours.startMin,
      p.window != null ? week.DAY_END : 0
    )
    if (existing) {
      const dur = stated ?? week.duration(existing)
      const latest = Math.max(earliest, hours.endMin - dur)
      const at = Math.max(earliest, Math.min(latest, existing.startMin))
      ghosts.push({
        ...ghostOf('move', existing, { dayKey: p.dayKey, startMin: at, endMin: at + dur }),
        range: { earliestStartMin: earliest, latestStartMin: latest, minMin: dur, maxMin: dur },
      })
      continue
    }
    const g = week.findFreeSlot(blocks, p.dayKey, len, earliest, hours.endMin, ctx.bufferMin ?? 0)
      ? rangeAdd(p.title, p.tag, p.dayKey, earliest, hours.endMin, len)
      : null
    if (g) ghosts.push(g)
    else atPick = true
  }
  for (const f of frees) {
    if (f.dayKey == null) continue
    ghosts.push(
      addGhost('Kept free', 'rest', { dayKey: f.dayKey, startMin: f.startMin, endMin: f.endMin })
    )
  }
  return { ghosts, unresolved: atPick }
}
