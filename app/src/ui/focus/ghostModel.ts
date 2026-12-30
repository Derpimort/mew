import {
  applyGhosts,
  ghostBlockId,
  leavesWeekAsIs,
  type GhostBlock,
  type OptionPreview,
} from '../../domain/preview'
import type { Block, Tag } from '../../domain/types'
import { dayWord, fmtShortDate, fmtTime } from '../../domain/time'
import { clockDeg } from '../components/dialGeometry'
import { crossDaySpan, OG, radiiFor, visibleOrbit } from '../components/orbitGeometry'
import { dayRowsFor, type DayRowModel } from './dayRows'

/* VIEW 5: what an option's preview looks like in the Focus view and the Week
   grid. Pure: the preview, the live blocks and the day in view in; arcs, rows,
   the summary line and the Week's ghosts out. The ghosts are where the option
   leaves each block (domain/preview.ts): an add where it lands, a move or a
   resize at its new span, with the span it leaves drawn faintly on its own
   day, a remove where it stands. */

export type GhostKind = GhostBlock['kind']
export type GhostShape = 'fixed' | 'range' | 'float'

const shapeOf = (ghost: GhostBlock): GhostShape =>
  ghost.range ? 'range' : ghost.float ? 'float' : 'fixed'

/** A ranged ghost's window: MEW picks the time inside it at the tap, so every
    view draws the whole window, from the earliest start to the latest end,
    and names it ("between 8:00 and 22:30"). */
function windowOf(ghost: GhostBlock): { startMin: number; endMin: number; words: string } | null {
  if (!ghost.range) return null
  const { earliestStartMin, latestStartMin, maxMin } = ghost.range
  const endMin = latestStartMin + maxMin
  const words = `between ${fmtTime(earliestStartMin)} and ${fmtTime(endMin % 1440)}`
  return { startMin: earliestStartMin, endMin, words }
}

const titleOf = (title: string) => title.split('—')[0].trim()

/** "12:00–13:00", the end folded past midnight as the dial and the rows show it. */
export function spanText(startMin: number, endMin: number): string {
  return `${fmtTime(startMin)}–${fmtTime(crossDaySpan(startMin, endMin).endLabelMin)}`
}

/** "tomorrow", a weekday within the week, else a short date. */
export function dayText(key: string, todayKey: string): string {
  return dayWord(key, todayKey) ?? fmtShortDate(key).toLowerCase()
}

/** The ids the would-be day gives each ghost: an add takes its ghost id (or
    the id of the block it brings back), the rest keep their block's. */
function ghostIds(preview: OptionPreview): Map<string, GhostBlock> {
  const ids = new Map<string, GhostBlock>()
  preview.ghosts.forEach((ghost, index) => {
    if (ghost.kind === 'add') ids.set(ghost.restores?.id ?? ghostBlockId(index), ghost)
    else if (ghost.blockId) ids.set(ghost.blockId, ghost)
  })
  return ids
}

/* ── the dial ─────────────────────────────────────────────────────────── */

export interface DialGhost {
  key: string
  /** `from` is the span a move or resize leaves; `touch` marks a block the
      option changes in place */
  kind: GhostKind | 'from' | 'touch'
  shape: GhostShape
  tag: Tag
  /** clock degrees and radius, as the dial draws an arc */
  d0: number
  d1: number
  r: number
  title: string
  label?: string
}

const arcOf = (block: Pick<Block, 'startMin' | 'endMin'>) => {
  const span = crossDaySpan(block.startMin, block.endMin)
  return { d0: clockDeg(span.drawStart / 60), d1: clockDeg(span.drawEnd / 60) }
}

/** A window's band on the 12-hour face: twelve hours or more cover the whole
    ring, so the band is the whole ring and its label names the window. */
const windowArc = (within: { startMin: number; endMin: number }) => {
  const end = Math.min(within.endMin, 24 * 60)
  if (end - within.startMin < 12 * 60) return arcOf({ startMin: within.startMin, endMin: end })
  const d0 = clockDeg(within.startMin / 60)
  return { d0, d1: d0 + 359 }
}

/** The arcs the dial draws for a preview on the day in view. A ghost takes the
    lane the dial would give it in the day as it would be (radiiFor over that
    day); the span a block leaves and the blocks it removes or touches stay on
    their live lanes (`radii`). A ghost on another day draws nothing here. */
export function dialGhosts(
  blocks: Block[],
  preview: OptionPreview,
  viewDayKey: string,
  radii: ReadonlyMap<string, number>,
  focusId: string | null
): DialGhost[] {
  if (leavesWeekAsIs(preview)) return []
  const after = visibleOrbit(applyGhosts(blocks, preview), viewDayKey, 0)
  const afterRadii = radiiFor(after, focusId, 0)
  const ids = ghostIds(preview)
  const out: DialGhost[] = []
  for (const block of after) {
    const ghost = ids.get(block.id)
    if (!ghost || ghost.kind === 'remove') continue
    const within = windowOf(ghost)
    out.push({
      key: `${ghost.kind}:${block.id}`,
      kind: ghost.kind,
      shape: shapeOf(ghost),
      tag: block.tag,
      ...(within ? windowArc(within) : arcOf(block)),
      r: afterRadii.get(block.id) ?? OG.ro,
      title: titleOf(block.title),
      ...(within ? { label: within.words } : {}),
    })
  }
  for (const ghost of preview.ghosts) {
    const left = ghost.kind === 'remove' ? ghost : ghost.from
    if (!left || left.dayKey !== viewDayKey || !ghost.blockId) continue
    const r = radii.get(ghost.blockId)
    if (r === undefined) continue
    out.push({
      key: `${ghost.kind === 'remove' ? 'remove' : 'from'}:${ghost.blockId}`,
      kind: ghost.kind === 'remove' ? 'remove' : 'from',
      shape: 'fixed',
      tag: ghost.tag,
      ...arcOf(left),
      r,
      title: titleOf(ghost.title),
    })
  }
  for (const touch of preview.touches ?? []) {
    const block = blocks.find((b) => b.id === touch.blockId)
    const r = radii.get(touch.blockId)
    if (!block || r === undefined) continue
    out.push({
      key: `touch:${block.id}`,
      kind: 'touch',
      shape: 'fixed',
      tag: block.tag,
      ...arcOf(block),
      r,
      title: titleOf(block.title),
      label: touch.label,
    })
  }
  return out
}

/* ── the day list ─────────────────────────────────────────────────────── */

/** The day list as the option would leave it: the would-be day's rows, each
    a ghost the option adds, moves or resizes marked, the rows it removes kept
    in place and marked, and the blocks it touches labelled. */
export function previewRows(
  blocks: Block[],
  preview: OptionPreview,
  viewDayKey: string,
  nowMin: number,
  isToday: boolean
): DayRowModel[] {
  if (leavesWeekAsIs(preview)) return dayRowsFor(blocks, viewDayKey, nowMin, isToday)
  const ids = ghostIds(preview)
  const touches = new Map((preview.touches ?? []).map((t) => [t.blockId, t.label]))
  const removed = new Set(
    preview.ghosts.filter((g) => g.kind === 'remove' && g.blockId).map((g) => g.blockId!)
  )
  const after = dayRowsFor(applyGhosts(blocks, preview), viewDayKey, nowMin, isToday)
  const gone = dayRowsFor(
    blocks.filter((b) => removed.has(b.id)),
    viewDayKey,
    nowMin,
    isToday
  )
  const rows = [...after, ...gone].map((row): DayRowModel => {
    const own = ids.get(row.id)
    const kind = removed.has(row.id) ? 'remove' : own?.kind
    const touch = touches.get(row.id)
    if (!kind && !touch) return row
    const within = own && windowOf(own)
    return {
      ...row,
      /* a window's row reads the window, on its hatched chip */
      ...(within
        ? { range: `${fmtTime(within.startMin)} – ${fmtTime(within.endMin % 1440)}` }
        : {}),
      chip: { kind: own ? shapeOf(own) : row.chip.kind },
      ghost: { ...(kind ? { kind } : {}), ...(touch ? { touch } : {}) },
    }
  })
  return rows.sort(
    (a, b) =>
      a.block.startMin - b.block.startMin ||
      crossDaySpan(a.block.startMin, a.block.endMin).drawEnd -
        crossDaySpan(b.block.startMin, b.block.endMin).drawEnd
  )
}

/* ── the summary line ─────────────────────────────────────────────────── */

export interface PreviewItem {
  key: string
  /** `add` items are the ghosts the day in view gains */
  kind: GhostKind | 'touch' | 'notes'
  /** the day it lands on, when that is another day than the one in view */
  day?: string
  text: string
}

function ghostText(ghost: GhostBlock): string {
  const title = titleOf(ghost.title)
  if (ghost.kind === 'remove') return `clears ${title} ${spanText(ghost.startMin, ghost.endMin)}`
  if (ghost.kind === 'resize') return `${title} runs ${spanText(ghost.startMin, ghost.endMin)}`
  /* a window, not a point: MEW picks the time inside it at the tap */
  const within = windowOf(ghost)
  if (within)
    return ghost.kind === 'move'
      ? `${title} moves to a time ${within.words}`
      : `${title} ${within.words}`
  if (ghost.kind === 'move') return `${title} moves to ${spanText(ghost.startMin, ghost.endMin)}`
  const span = `${title} ${spanText(ghost.startMin, ghost.endMin)}`
  return ghost.float ? `${span}, held for ${ghost.float.uses.join(' or ')}` : span
}

/** The option in words, for the panel's line and for every mode: what it adds
    and changes on the day in view; a ghost on another day, named with its
    day ("tomorrow: lunch 12:00–13:00"); the blocks it touches with their
    label; and its notes line when MEW works the change out at the pick. */
export function previewItems(
  blocks: Block[],
  preview: OptionPreview,
  viewDayKey: string,
  todayKey: string
): PreviewItem[] {
  if (leavesWeekAsIs(preview)) return []
  const items: PreviewItem[] = preview.ghosts.map((ghost, index) => {
    const here = ghost.dayKey === viewDayKey
    return {
      key: `${index}`,
      kind: ghost.kind,
      ...(here ? {} : { day: dayText(ghost.dayKey, todayKey) }),
      text: here ? ghostText(ghost) : `${dayText(ghost.dayKey, todayKey)}: ${ghostText(ghost)}`,
    }
  })
  for (const touch of preview.touches ?? []) {
    const block = blocks.find((b) => b.id === touch.blockId)
    if (!block) continue
    items.push({
      key: `touch:${block.id}`,
      kind: 'touch',
      text: `${titleOf(block.title)}: ${touch.label}`,
    })
  }
  if (preview.unresolved) {
    const notes = preview.notes.map((note) => note.text).join(' · ')
    items.push({
      key: 'notes',
      kind: 'notes',
      text: notes || 'MEW works out where it goes when you pick it',
    })
  }
  return items
}

/* ── the Week grid ────────────────────────────────────────────────────── */

export interface WeekGhost {
  key: string
  /** `from` is the span a move or resize leaves, on its own day */
  kind: GhostKind | 'from'
  shape: GhostShape
  tag: Tag
  title: string
  startMin: number
  endMin: number
  /** a window's words, in place of the span ("between 12:00 and 18:00") */
  label?: string
}

/** The ghosts one day of the Week grid shows: the blocks the option adds,
    moves or resizes land on their day, a remove shows where it stands, and a
    move or resize also marks the span it leaves on that span's day. */
export function weekGhostsForDay(preview: OptionPreview, key: string): WeekGhost[] {
  if (leavesWeekAsIs(preview)) return []
  const out: WeekGhost[] = []
  preview.ghosts.forEach((ghost, index) => {
    const title = titleOf(ghost.title)
    const within = windowOf(ghost)
    if (ghost.dayKey === key)
      out.push({
        key: `${index}`,
        kind: ghost.kind,
        shape: shapeOf(ghost),
        tag: ghost.tag,
        title,
        startMin: within?.startMin ?? ghost.startMin,
        endMin: within?.endMin ?? ghost.endMin,
        ...(within ? { label: within.words } : {}),
      })
    if (ghost.from?.dayKey === key)
      out.push({
        key: `${index}:from`,
        kind: 'from',
        shape: 'fixed',
        tag: ghost.tag,
        title,
        startMin: ghost.from.startMin,
        endMin: ghost.from.endMin,
      })
  })
  return out
}
