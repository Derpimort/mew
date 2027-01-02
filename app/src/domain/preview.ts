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
   chip's preview is read from its reply (domain/replyPreview.ts, loaded after
   first paint), through chipReplyEffect, the same resolver the pick-time
   recheck uses, so the picture and the pick read the reply one way. Where the
   reply leaves the landing to the slot oracle (a move that names only a day, a
   plan with no clock), the ghost carries a `range`: the span it lands in. This
   file is the contract and the small builders every caller shares; it stays
   in the first-paint bundle. */

import type { Block, BlockWhy, Tag } from './types'
import type { Scenario } from './scenarios'
import { addDaysKey } from './time'

/* ── the contract ─────────────────────────────────────────────────────── */

/** What a placement note is about. Slice 1 writes these beside each placement
    ("past your usual 22:30", "shares 15:00 with Lunch"); VIEW shows them under
    the option. */
export type PlacementNoteKind =
  | 'overlaps'
  | 'past-hours'
  | 'budget'
  | 'anchor'
  | 'window'
  | 'other-day'
  | 'rest'
  /** PLANNER 6: a flexible piece runs shorter than its longest (additive) */
  | 'length'
  /** PLANNER 8: the place sits before the block the owner's "X after Y" puts first */
  | 'order'
  /** task 101: a lower-ranked or skippable piece rests so the ask fits */
  | 'yields'
  /** task 105: the option moves other blocks out of its way ("moves Q3 deck to 18:00") */
  | 'moves'
  /** a stated time today that the clock has already passed (additive) */
  | 'passed'
  /** a bare "at 7" read as 19:00 (ruling 3988) */
  | 'half-day'
  /** task 174: what a way back's tap says in place of the spans it puts back */
  | 'back-line'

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
  /** the fit in one line ("has room for your maximums: 30 min free around your blocks") */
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
  /** a shape's piece, when the option returns it to the day that laid it */
  setBy?: Block['setBy']
  /** the landing is a window, not a point (drawn hatched): the block starts
      somewhere between the two starts, and runs between the two lengths */
  range?: { earliestStartMin: number; latestStartMin: number; minMin: number; maxMin: number }
  /** a float: time held for one of several uses (drawn dashed) */
  float?: { uses: string[] }
  /** a day proposal's piece: the planner rule it stands for, so a tap checks
      the day by the same match the draw did (task 96) */
  match?: string
  /** "put it back" on a calendar event the owner moved: the pick returns the
      block as that event again, linked to its calendar and following its
      changes (PLANNER slice 1b) */
  relinks?: NonNullable<Block['external']>
  /** "put it back" after a merge, split or batch the owner asked for (PLANNER
      1c): the block as it stood. The pick puts back what the change did and
      keeps the owner's edits since (task 170, mover.ts wayBack). On an add,
      it returns a block the change removed. */
  restores?: Block
  /** task 170: the block as the change left it. On a way back's remove,
      the piece the change added: edited since, it holds the owner's edit, so
      the way back is stale. On a move or resize, the block the change moved
      or reshaped: the pick reads it field by field (mover.ts wayBack) */
  left?: Block
  /** task 105: a block the option moves out of the way of the block this id
      names. The view draws it as any move; the pick's own mover takes it
      there (the same rule a typed time follows), so applying a preview skips
      it */
  clears?: string
  /** task 107 (review Y2): "put it back" on the owner's own move: the reason
      the block had where this ghost puts it back, which comes back with the
      place (null: it had none, placed before reasons were kept). Absent on
      every other ghost, and on a chip posted before this was kept */
  backWhy?: BlockWhy | null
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
    else if (g.restores) out.push(g.restores)
    else if (g.kind === 'move' || g.kind === 'resize')
      out.push({
        ...b,
        dayKey: g.dayKey,
        startMin: g.startMin,
        endMin: g.endMin,
        ...(g.setBy ? { setBy: g.setBy } : {}),
      })
    /* a remove leaves the block out */
  }
  p.ghosts.forEach((g, i) => {
    if (g.kind !== 'add') return
    /* a block coming back keeps its own id and fields */
    if (g.restores) {
      out.push(g.restores)
      return
    }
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
    /* a block coming back: fresh while nothing else wears its id */
    if (g.kind === 'add') return !g.restores || !blocks.some((x) => x.id === g.restores!.id)
    const b = blocks.find((x) => x.id === g.blockId)
    const at = g.kind === 'remove' ? g : g.from
    return (
      !!b &&
      !!at &&
      b.status === 'open' &&
      b.dayKey === at.dayKey &&
      b.startMin === at.startMin &&
      b.endMin === at.endMin &&
      /* task 170: a block the way back takes away, edited since */
      !(g.kind === 'remove' && g.left && !sameBlock(b, g.left))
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

/** Whether two versions of a block are the same in every field. */
function sameBlock(a: Block, b: Block): boolean {
  if (a === b) return true
  /* task 107: a block's reason is no edit of the week */
  const keys = new Set([...Object.keys(a), ...Object.keys(b)].filter((k) => k !== 'why'))
  return [...keys].every(
    (k) =>
      JSON.stringify((a as unknown as Record<string, unknown>)[k]) ===
      JSON.stringify((b as unknown as Record<string, unknown>)[k])
  )
}

/** The way back after a merge, split or batch the owner asked for (PLANNER
    1c), from the week before and after the change: a block the change added
    goes, a block it removed comes back, and a block it changed gets back
    what the change set. Every ghost carries the block as it stood
    (`restores`) and as the change left it (`left`), and the view draws each
    one. */
export function restoreGhosts(before: readonly Block[], after: readonly Block[]): GhostBlock[] {
  const was = new Map(before.map((b) => [b.id, b]))
  const now = new Set(after.map((b) => b.id))
  const out: GhostBlock[] = []
  for (const b of after) {
    const old = was.get(b.id)
    if (!old) out.push({ ...ghostOf('remove', b), left: b })
    else if (!sameBlock(old, b)) {
      const moved = old.dayKey !== b.dayKey || old.startMin !== b.startMin
      out.push({ ...ghostOf(moved ? 'move' : 'resize', b, old), restores: old, left: b })
    }
  }
  for (const b of before)
    if (!now.has(b.id)) out.push({ ...addGhost(b.title, b.tag, b), restores: b })
  return out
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
