/* Keyboard-first week (#303) — the key→intent rules as pure logic (the
   sessionWindow / dialGeometry precedent): what a keypress on a focused block
   MEANS (weekKeyIntent), where it would LAND (weekKeyCommand), how focus walks
   the grid (weekFocusOrder / stepWeekFocus), and what the live region SAYS
   (edge/commit announcements). Nothing here mutates — the store's dragMove
   (the exact action the drag gesture commits through) stays the only door;
   the view wires these rules to it. All pure, unit-tested without a DOM. */

import type { Block } from '../../domain/types'
import { addDaysKey, fmtDowLong, fmtTime } from '../../domain/time'
import { blocksForDay, duration, isAllDay } from '../../domain/week'
import { layoutAllDay, type LaneChip } from './allDayLane'
import { SNAP_MIN, snapMin } from './dragGeometry'
import { DAY_MIN } from './orbitGeometry'

/** One Shift+arrow nudges this many minutes (the issue's 15-min step). */
export const NUDGE_STEP_MIN = 15
/** One Alt+arrow grows/shrinks the block's end by this many minutes, and one
    Shift+Alt+arrow moves its start by as many (task 92). */
export const RESIZE_STEP_MIN = 15
/** A block never resizes below this — the same floor execEdit keeps. */
export const MIN_BLOCK_MIN = 15

/* ── the grammar: key + modifiers → intent (APG Application pattern) ────────
   Plain arrows move FOCUS between blocks (roving tabindex — #253's dial
   grammar on a grid); Shift+↑/↓ nudge the block ±15 min, Shift+←/→ hop it a
   day; Alt+↑/↓ resize its end, Shift+Alt+↑/↓ move its start (task 92: the
   top grip's key pair; the end stays where it is). Alt+←/→ and Shift+Alt+←/→
   stay unclaimed — they are browser history keys and MEW never hijacks those.
   Tab and characters return null so the event keeps bubbling (no keyboard
   trap, §2.1.2). */

export interface WeekKeyMods {
  shift?: boolean
  alt?: boolean
}

export type FocusDir = 'up' | 'down' | 'left' | 'right'

export type WeekKeyIntent =
  | { kind: 'focus-move'; dir: FocusDir }
  | { kind: 'nudge'; deltaMin: number; deltaDay: number } // one axis per press; the other is 0
  | { kind: 'resize'; deltaMin: number }
  | { kind: 'resize-start'; deltaMin: number } // the start moves; the end stays
  | null

const ARROW_DIRS: Record<string, FocusDir> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
}

export function weekKeyIntent(key: string, mods: WeekKeyMods): WeekKeyIntent {
  const dir = ARROW_DIRS[key]
  if (!dir) return null // only arrows are claimed; Enter/Space stay the open-card keys
  const shift = !!mods.shift
  const alt = !!mods.alt
  if (shift && alt) {
    if (dir === 'up') return { kind: 'resize-start', deltaMin: -RESIZE_STEP_MIN }
    if (dir === 'down') return { kind: 'resize-start', deltaMin: RESIZE_STEP_MIN }
    return null // with ←/→ the chord is the browser's — let it bubble
  }
  if (shift) {
    switch (dir) {
      case 'up':
        return { kind: 'nudge', deltaMin: -NUDGE_STEP_MIN, deltaDay: 0 }
      case 'down':
        return { kind: 'nudge', deltaMin: NUDGE_STEP_MIN, deltaDay: 0 }
      case 'left':
        return { kind: 'nudge', deltaMin: 0, deltaDay: -1 }
      case 'right':
        return { kind: 'nudge', deltaMin: 0, deltaDay: 1 }
    }
  }
  if (alt) {
    switch (dir) {
      case 'up':
        return { kind: 'resize', deltaMin: -RESIZE_STEP_MIN }
      case 'down':
        return { kind: 'resize', deltaMin: RESIZE_STEP_MIN }
      default:
        return null // Alt+←/→ are the browser's back/forward — never claimed
    }
  }
  return { kind: 'focus-move', dir }
}

/* ── where an intent lands: the block-derived candidate, or the edge ────────
   A nudge/resize either yields the exact arguments the view hands dragMove
   (already clamped/snapped, the same snapMin rules a drag drop obeys) or
   names the edge that stopped it — so the attempt is ALWAYS announceable and
   a keypress is never a silent no-op. */

export type MutIntent = Extract<
  NonNullable<WeekKeyIntent>,
  { kind: 'nudge' | 'resize' | 'resize-start' }
>

export type WeekEdge =
  | 'day-start' // nudged up against 0:00
  | 'day-end' // nudged down against midnight
  | 'week-start' // day-hopped off the visible week's left edge
  | 'week-end' // …or its right edge
  | 'min-length' // shrunk to the 15-min floor
  | 'max-length' // grown to the end of the day
  | 'all-day' // an all-day entry labels its day(s) — no clock to nudge along (#27)

export type WeekKeyCommand =
  | { kind: 'move'; toDayKey: string; toStartMin: number }
  | { kind: 'resize'; toDurationMin: number }
  | { kind: 'resize-start'; toStartMin: number; toDurationMin: number }
  | { kind: 'edge'; edge: WeekEdge }

/** a clock-minute on the drag's 5-min grid, unclamped */
const gridMin = (min: number): number => Math.round(min / SNAP_MIN) * SNAP_MIN

export function weekKeyCommand(
  b: Block,
  intent: MutIntent,
  weekDayKeys: readonly string[]
): WeekKeyCommand {
  /* a holiday holds no time: nothing to slide or stretch, and it never reaches
     the drag door — the attempt is still spoken, never a silent no-op */
  if (isAllDay(b)) return { kind: 'edge', edge: 'all-day' }
  if (intent.kind === 'resize') {
    const dur = duration(b)
    if (intent.deltaMin < 0) {
      if (dur <= MIN_BLOCK_MIN) return { kind: 'edge', edge: 'min-length' }
      return { kind: 'resize', toDurationMin: Math.max(MIN_BLOCK_MIN, dur + intent.deltaMin) }
    }
    const ceiling = DAY_MIN - b.startMin // the end never runs past midnight (same as drag)
    if (dur >= ceiling) return { kind: 'edge', edge: 'max-length' }
    return { kind: 'resize', toDurationMin: Math.min(ceiling, dur + intent.deltaMin) }
  }
  if (intent.kind === 'resize-start') {
    /* the top grip by keys (task 92): the start moves on the drag's 5-min
       grid and the end stays, so the length changes by what the start moved.
       Later never passes the 15-min floor; earlier never passes 0:00 */
    if (intent.deltaMin > 0) {
      if (duration(b) <= MIN_BLOCK_MIN) return { kind: 'edge', edge: 'min-length' }
      const start = Math.min(b.endMin - MIN_BLOCK_MIN, gridMin(b.startMin + intent.deltaMin))
      return { kind: 'resize-start', toStartMin: start, toDurationMin: b.endMin - start }
    }
    if (b.startMin <= 0) return { kind: 'edge', edge: 'day-start' }
    const start = Math.max(0, gridMin(b.startMin + intent.deltaMin))
    return { kind: 'resize-start', toStartMin: start, toDurationMin: b.endMin - start }
  }
  if (intent.deltaDay !== 0) {
    /* day hops stay inside the visible week — exactly the reach a drag has
       (its column hit-test only sees rendered columns); the week's ‹ › pager
       is the way to a different week. */
    const i = weekDayKeys.indexOf(b.dayKey)
    if (i === -1) {
      // not in the rendered week (defensive) — hop by calendar day, unclamped
      return {
        kind: 'move',
        toDayKey: addDaysKey(b.dayKey, intent.deltaDay),
        toStartMin: b.startMin,
      }
    }
    const j = i + intent.deltaDay
    if (j < 0) return { kind: 'edge', edge: 'week-start' }
    if (j >= weekDayKeys.length) return { kind: 'edge', edge: 'week-end' }
    return { kind: 'move', toDayKey: weekDayKeys[j], toStartMin: b.startMin }
  }
  /* ±15 min inside the day, snapped/clamped by the very rule a drag drop uses
     (snapMin) — an off-grid block's first nudge tidies onto the 5-min grid the
     way any drag would. A press that clamps back onto the current start is the
     day's edge, not a mutation. */
  const next = snapMin(b.startMin + intent.deltaMin, duration(b))
  if (next === b.startMin)
    return { kind: 'edge', edge: intent.deltaMin < 0 ? 'day-start' : 'day-end' }
  return { kind: 'move', toDayKey: b.dayKey, toStartMin: next }
}

/* ── focus traversal: one tab stop, arrows walk the visual order ────────────
   The grid's reading order is day-major (columns left→right) then time-minor
   (top→bottom) — the exact order blocksForDay renders. ↑/↓ walk that flat
   order (wrapping, so a keyboard user never dead-ends); ←/→ hop to the
   nearest-by-start block of an adjacent day with blocks, mirroring the dial's
   two-axis grammar (#253). rovingFocusId (orbitGeometry) picks the single
   tab stop from this order.

   All-day chips (#27) sit above 0:00, so a day's chips lead its tiles — in
   lane row order, each chip on the first visible day it covers. Pass exactly
   what is drawn: a chip tucked behind "+N more" is not in the order. */

/** One day's items in reading order: the chips starting on it, then its tiles. */
function dayItems(blocks: Block[], lane: LaneChip[], weekDayKeys: readonly string[], i: number) {
  return [
    ...lane
      .filter((c) => c.col === i)
      .sort((a, z) => a.row - z.row)
      .map((c) => c.block),
    ...blocksForDay(blocks, weekDayKeys[i]).filter((b) => !isAllDay(b)),
  ]
}

export function weekFocusOrder(blocks: Block[], weekDayKeys: readonly string[]): string[] {
  const lane = layoutAllDay(blocks, weekDayKeys).chips
  return weekDayKeys.flatMap((_, i) => dayItems(blocks, lane, weekDayKeys, i).map((b) => b.id))
}

export function stepWeekFocus(
  blocks: Block[],
  weekDayKeys: readonly string[],
  currentId: string | null,
  dir: FocusDir
): string | null {
  const order = weekFocusOrder(blocks, weekDayKeys)
  if (order.length === 0) return currentId
  // no anchor yet → land on the first/last block so the first arrow always works
  if (currentId == null || !order.includes(currentId))
    return dir === 'down' || dir === 'right' ? order[0] : order[order.length - 1]

  if (dir === 'up' || dir === 'down') {
    const i = order.indexOf(currentId)
    const step = dir === 'down' ? 1 : -1
    return order[(i + step + order.length) % order.length]
  }

  // ←/→: the adjacent day (skipping empty columns, wrapping) — nearest start
  const cur = blocks.find((b) => b.id === currentId)!
  const lane = layoutAllDay(blocks, weekDayKeys).chips
  const chip = lane.find((c) => c.block.id === currentId)
  /* a chip spans days: → leaves from its LAST visible day, ← from its first */
  const di = chip
    ? dir === 'right'
      ? chip.col + chip.span - 1
      : chip.col
    : weekDayKeys.indexOf(cur.dayKey)
  if (di === -1) return currentId
  /* a chip reads as the top of its day, just above 0:00 */
  const at = (b: Block): number => (isAllDay(b) ? -1 : b.startMin)
  const step = dir === 'right' ? 1 : -1
  for (let hop = 1; hop < weekDayKeys.length; hop++) {
    // |step·hop| < length, so one added length keeps the modulo in range
    const i = (di + step * hop + weekDayKeys.length) % weekDayKeys.length
    const day = dayItems(blocks, lane, weekDayKeys, i).filter((b) => b.id !== currentId)
    if (day.length === 0) continue
    let best = day[0]
    for (const cand of day) {
      if (Math.abs(at(cand) - at(cur)) < Math.abs(at(best) - at(cur))) best = cand
    }
    return best.id
  }
  return currentId // the only day with blocks — stay put
}

/* ── the spoken side (§1.1.1/§4.1.2 + the live region's grammar) ───────────
   The tile's accessible name reads like the dial's arcs; commit/edge copy is
   positive-only (things "stay", nothing "fails") and rides an aria-live
   region, so the ATTEMPT on an immovable block is announced, never silent. */

/** The tile's accessible name: title, times, then its nature (done / calendar /
    held) — so a screen reader knows an immovable block before trying it. */
export function blockAriaLabel(b: Block): string {
  const done = b.status === 'done' ? ', done' : ''
  if (isAllDay(b)) {
    /* a day label speaks its days, never a clock span it doesn't hold (#27) */
    const days = b.endDayKey
      ? `, ${fmtDowLong(b.dayKey).toLowerCase()} to ${fmtDowLong(b.endDayKey).toLowerCase()}`
      : ''
    return `${b.title}, all day${days}${done}${b.external ? ', from your calendar' : ''}`
  }
  const nature = b.external ? ', from your calendar' : b.protected ? ', held' : ''
  return `${b.title}, ${fmtTime(b.startMin)} to ${fmtTime(b.endMin)}${done}${nature}`
}

const spokenTitle = (b: Block): string => b.title.split('—')[0].trim()

const dow = (key: string): string => fmtDowLong(key).toLowerCase()

/** The week a day hop past the shown week's edge goes to (task 92). */
export type WeekEdgeCross = Extract<WeekEdge, 'week-start' | 'week-end'>
const crossDir = (edge: WeekEdgeCross): 1 | -1 => (edge === 'week-end' ? 1 : -1)
const crossWhere = (b: Block, edge: WeekEdgeCross): string =>
  `${dow(addDaysKey(b.dayKey, crossDir(edge)))} ${edge === 'week-end' ? 'next' : 'last'} week`

/** What the live region says when an intent stopped at an edge. With
    `offersCross`, a week's edge says what the same key does next (task 92). */
export function edgeAnnouncement(b: Block, edge: WeekEdge, offersCross = false): string {
  const t = spokenTitle(b)
  switch (edge) {
    case 'day-start':
      return `${t} is already at the start of the day`
    case 'day-end':
      return `${t} is already at the end of the day`
    case 'week-start':
    case 'week-end': {
      const line = `that's the ${edge === 'week-end' ? 'edge' : 'start'} of this week — ${t} stays on ${dow(b.dayKey)}`
      return offersCross ? `${line}; the same key again moves it to ${crossWhere(b, edge)}` : line
    }
    case 'min-length':
      return `${t} is already at its smallest — ${MIN_BLOCK_MIN} minutes`
    case 'max-length':
      return `${t} already runs to the end of the day`
    case 'all-day':
      return b.endDayKey
        ? `${t} covers ${fmtDowLong(b.dayKey).toLowerCase()} to ${fmtDowLong(b.endDayKey).toLowerCase()} — it stays`
        : `${t} covers the whole day — it stays`
  }
}

/** What the live region says after the executor ruled on a commit attempt.
    `b` is the block BEFORE the commit, `cmd` what was attempted, `outcome`
    dragMove's verdict — so the copy never claims more than the store did. */
export function commitAnnouncement(
  b: Block,
  cmd: Exclude<WeekKeyCommand, { kind: 'edge' }>,
  outcome: 'moved' | 'resized' | 'external' | 'conflict' | 'noop'
): string {
  const t = spokenTitle(b)
  const span = `${fmtTime(b.startMin)} to ${fmtTime(b.endMin)}`
  switch (outcome) {
    case 'moved': {
      const to =
        cmd.kind === 'move'
          ? cmd
          : {
              toDayKey: b.dayKey,
              toStartMin: cmd.kind === 'resize-start' ? cmd.toStartMin : b.startMin,
            }
      const where =
        to.toDayKey === b.dayKey
          ? fmtTime(to.toStartMin)
          : `${dow(to.toDayKey)} at ${fmtTime(to.toStartMin)}`
      return `${t}, ${span}, moved to ${where}`
    }
    case 'resized': {
      const start = cmd.kind === 'resize-start' ? cmd.toStartMin : b.startMin
      const dur = cmd.kind === 'move' ? duration(b) : cmd.toDurationMin
      return `${t}, now ${fmtTime(start)} to ${fmtTime(start + dur)}`
    }
    case 'external':
      return `${t}, this one's from your calendar — it stays`
    case 'conflict':
      return cmd.kind === 'move'
        ? `${t} stays at ${fmtTime(b.startMin)} — that slot is taken`
        : cmd.kind === 'resize-start'
          ? `${t} stays ${span} — the room before ${fmtTime(b.startMin)} is taken`
          : `${t} stays ${span} — the room past ${fmtTime(b.endMin)} is taken`
    case 'noop':
      return `${t} is already there`
  }
}

/** An action the dock's card takes on its block (task 92). */
export type DockAct =
  | 'done'
  | 'reopen'
  | 'interrupt'
  | 'start'
  | 'move'
  | 'hold'
  | 'release'
  | 'remove'
  | 'copy'
  | 'split'

/** What the Week's status says after a dock action (task 92): read from the
    block before the tap and the store's block after it, so the line never
    claims more than the store did. The store's chat line says the rest. */
export function dockAnnouncement(before: Block, after: Block | undefined, act: DockAct): string {
  const t = spokenTitle(before)
  if (!after) return `${t}, removed`
  const placed = after.dayKey !== before.dayKey || after.startMin !== before.startMin
  const changed = placed || after.endMin !== before.endMin || after.status !== before.status
  switch (act) {
    case 'done':
      return after.status === 'done' ? `${t}, done — a mew` : `${t} stays open`
    case 'reopen':
      return after.status === 'done' ? `${t} stays done` : `${t}, open again — its mew taken back`
    case 'start':
      return after.startedAt != null && after.startedAt !== before.startedAt
        ? `${t}, started at ${fmtTime(after.startMin)}`
        : `${t} is already running`
    case 'interrupt':
      return changed ? `${t}, paused — the rest goes to the next free slot` : `${t} stays open`
    case 'move': {
      if (!placed) return `${t} stays at ${fmtTime(before.startMin)}`
      const where =
        after.dayKey === before.dayKey
          ? fmtTime(after.startMin)
          : `${fmtDowLong(after.dayKey).toLowerCase()} at ${fmtTime(after.startMin)}`
      return `${t}, moved to ${where}`
    }
    case 'hold':
      return after.protected ? `${t}, held` : `${t} stays as it was`
    case 'release':
      return after.protected ? `${t} stays held` : `${t}, hold released`
    case 'remove':
      return `${t} stays`
    case 'copy':
      return after.external ? `${t} stays on your calendar` : `${t}, your own copy`
    case 'split':
      return changed ? `${t}, split in two` : `${t} stays whole`
  }
}

/* ── the dispatcher: one claimed keypress → focus step, or ONE door call ────
   The seams are injected so the contract is pinned with a recording fake and
   the real store action alike: `dragMove` IS the store's drag door — keyboard
   never gets a second mutation path. */

export interface WeekKeyDeps {
  /** the store's dragMove — the exact action a drag drop commits through */
  dragMove: (
    id: string,
    toDayKey: string,
    toStartMin: number,
    durationMin?: number
  ) => 'moved' | 'resized' | 'external' | 'conflict' | 'noop'
  /** move the roving focus (the view's rAF-refocus lives behind this) */
  moveFocus: (id: string | null) => void
  /** feed the polite live region — every attempt speaks, never a silent no-op */
  announce: (line: string) => void
  /** Task 92: past the shown week's edge. A day hop that stops there arms
      the block and says the same key moves it on; the armed press moves it to
      the next (or previous) week's first (or last) day and pages the view
      there. The view owns the arm, and any other key (or a blur) drops it.
      Without this, an edge only speaks. */
  crossWeek?: {
    armed: (id: string, edge: WeekEdgeCross) => boolean
    arm: (id: string, edge: WeekEdgeCross) => void
    page: (dir: 1 | -1) => void
  }
}

export function applyWeekKey(
  blocks: Block[],
  weekDayKeys: readonly string[],
  b: Block,
  intent: NonNullable<WeekKeyIntent>,
  deps: WeekKeyDeps
): void {
  if (intent.kind === 'focus-move') {
    deps.moveFocus(stepWeekFocus(blocks, weekDayKeys, b.id, intent.dir))
    return
  }
  const cmd = weekKeyCommand(b, intent, weekDayKeys)
  if (cmd.kind === 'edge') {
    const crossEdge = cmd.edge === 'week-start' || cmd.edge === 'week-end' ? cmd.edge : null
    const cross = crossEdge ? deps.crossWeek : undefined
    if (crossEdge && cross?.armed(b.id, crossEdge)) {
      const toDayKey = addDaysKey(b.dayKey, crossDir(crossEdge))
      const outcome = deps.dragMove(b.id, toDayKey, b.startMin)
      if (outcome === 'moved') {
        deps.announce(
          `${spokenTitle(b)}, ${fmtTime(b.startMin)} to ${fmtTime(b.endMin)}, moved to ${crossWhere(b, crossEdge)} at ${fmtTime(b.startMin)}`
        )
        cross.page(crossDir(crossEdge))
        deps.moveFocus(b.id)
      } else {
        deps.announce(
          commitAnnouncement(b, { kind: 'move', toDayKey, toStartMin: b.startMin }, outcome)
        )
      }
      return
    }
    if (crossEdge && cross) cross.arm(b.id, crossEdge)
    deps.announce(edgeAnnouncement(b, cmd.edge, !!cross))
    return
  }
  const outcome =
    cmd.kind === 'move'
      ? deps.dragMove(b.id, cmd.toDayKey, cmd.toStartMin)
      : cmd.kind === 'resize-start'
        ? deps.dragMove(b.id, b.dayKey, cmd.toStartMin, cmd.toDurationMin)
        : deps.dragMove(b.id, b.dayKey, b.startMin, cmd.toDurationMin)
  deps.announce(commitAnnouncement(b, cmd, outcome))
  // a committed day hop remounts the tile in its new column — focus follows it
  if (outcome === 'moved' || outcome === 'resized') deps.moveFocus(b.id)
}

/* ── the dock card's 'longer' and 'shorter' (task 89) ───────────────────────
   On a laptop Week an hour is about 23 px tall, so the dock's card is the
   pointer's other way to resize. One tap moves the block's end by the keys'
   15-minute step through the same dragMove door: one 'undo that' takes the last
   step back. Only midnight and the 15-minute floor hold it. A neighbour shares
   the time as the owner asked, with the drag's receipt and way back. */

export type DockStep =
  | { kind: 'resize'; toDurationMin: number }
  /** `why` is the card's own short line; `line` is what the live region says */
  | { kind: 'hold'; why: string; line: string }

export function dockStep(b: Block, dir: 1 | -1, _blocks: Block[]): DockStep {
  const hold = (edge: WeekEdge, why: string): DockStep => ({
    kind: 'hold',
    why,
    line: edgeAnnouncement(b, edge),
  })
  if (isAllDay(b)) return hold('all-day', 'it covers the whole day')
  if (dir < 0) {
    if (duration(b) <= MIN_BLOCK_MIN)
      return hold('min-length', `already at its smallest, ${MIN_BLOCK_MIN} min`)
    return {
      kind: 'resize',
      toDurationMin: Math.max(MIN_BLOCK_MIN, duration(b) - RESIZE_STEP_MIN),
    }
  }
  if (b.endMin >= DAY_MIN) return hold('max-length', 'it runs to the end of the day')
  const end = Math.min(DAY_MIN, b.endMin + RESIZE_STEP_MIN)
  return { kind: 'resize', toDurationMin: end - b.startMin }
}
