import type { Block, Tag } from '../../domain/types'
import { fmtTime } from '../../domain/time'
import { isBackground } from '../../domain/week'
import { crossDaySpan, visibleOrbit } from '../components/orbitGeometry'

export interface DayRowModel {
  id: string
  block: Block
  title: string
  note: string
  range: string
  tag: Tag
  relation: 'past' | 'current' | 'next' | 'upcoming'
  chip: { kind: 'fixed' | 'range' | 'float' }
  /** VIEW 5: while an option is pointed at, what it does to this row: the
      row it adds, moves, resizes or removes, or a change in place (`touch`) */
  ghost?: { kind?: 'add' | 'move' | 'resize' | 'remove'; touch?: string }
}

export function dayRowsFor(
  blocks: Block[],
  viewDayKey: string,
  nowMin: number,
  isToday: boolean
): DayRowModel[] {
  const rows = visibleOrbit(blocks, viewDayKey, nowMin / 60).map((block): DayRowModel => {
    const span = crossDaySpan(block.startMin, block.endMin)
    const [title, ...noteParts] = block.title.split('—')
    const current =
      isToday &&
      block.status === 'open' &&
      !block.optional &&
      !isBackground(block) &&
      span.drawStart <= nowMin &&
      nowMin < span.drawEnd
    const past = block.status === 'done' || span.drawEnd <= nowMin
    return {
      id: block.id,
      block,
      title: title.trim(),
      note: noteParts.join('—').trim(),
      range: `${fmtTime(block.startMin)} – ${fmtTime(span.endLabelMin)}`,
      tag: block.tag,
      relation: current ? 'current' : past ? 'past' : 'upcoming',
      chip: { kind: block.optional ? 'float' : 'fixed' },
    } satisfies DayRowModel
  })
  const next = rows.findIndex(
    (row) =>
      row.relation === 'upcoming' &&
      row.block.status === 'open' &&
      !row.block.optional &&
      !isBackground(row.block)
  )
  if (isToday && next >= 0) rows[next].relation = 'next'
  return rows
}

export interface DayRowWindow {
  rows: DayRowModel[]
  startIndex: number
  anchorIndex: number
}

export function windowDayRows(rows: DayRowModel[], capacity: number): DayRowWindow {
  const fits = Math.max(0, Math.floor(capacity))
  if (fits === 0 || rows.length === 0) return { rows: [], startIndex: 0, anchorIndex: -1 }
  const current = rows.findIndex((row) => row.relation === 'current')
  const next = rows.findIndex((row) => row.relation === 'next')
  const anchorIndex = current >= 0 ? current : next >= 0 ? next : rows.length - 1
  const preferredStart = Math.max(0, anchorIndex - (fits > 1 ? 1 : 0))
  const startIndex = Math.min(preferredStart, Math.max(0, rows.length - fits))
  return { rows: rows.slice(startIndex, startIndex + fits), startIndex, anchorIndex }
}

export function nearestRowScroll(
  scrollTop: number,
  rowTop: number,
  rowHeight: number,
  viewportHeight: number
): number {
  if (rowTop < scrollTop) return rowTop
  if (rowTop + rowHeight > scrollTop + viewportHeight) return rowTop + rowHeight - viewportHeight
  return scrollTop
}

/** The dial's grammar for a row's keys: Enter brings a background block to
    focus (and opens nothing), Enter on any other row and Space open its card. */
export function rowKeyAction(key: string, background: boolean): 'promote' | 'open' | null {
  if (key === 'Enter') return background ? 'promote' : 'open'
  if (key === ' ') return 'open'
  return null
}
