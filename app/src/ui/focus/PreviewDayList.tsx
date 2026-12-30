import { useMemo, type ComponentProps } from 'react'
import type { Block } from '../../domain/types'
import { DayList } from './DayList'
import { dayRowsFor } from './dayRows'
import { useDrawnPreview } from './drawnPreview'
import { previewRows } from './ghostModel'

/* The day list, and VIEW 5's picture of it: while an option is pointed at,
   the rows are the day it would make. The one part of the Focus view that
   reads the option pointed at, so a hover renders the list alone and the
   dial (FocusOrbit) holds still. */
export function PreviewDayList({
  blocks,
  viewDayKey,
  nowMin,
  isToday,
  ...list
}: Omit<ComponentProps<typeof DayList>, 'rows'> & {
  blocks: Block[]
  viewDayKey: string
  nowMin: number
  isToday: boolean
}) {
  const preview = useDrawnPreview()
  const rows = useMemo(
    () =>
      preview
        ? previewRows(blocks, preview, viewDayKey, nowMin, isToday)
        : dayRowsFor(blocks, viewDayKey, nowMin, isToday),
    [blocks, preview, viewDayKey, nowMin, isToday]
  )
  return <DayList rows={rows} {...list} />
}
