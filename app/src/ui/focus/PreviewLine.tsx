import { useMemo } from 'react'
import { useMew } from '../../state/store'
import { dayKey } from '../../domain/time'
import { useDrawnPreview } from './drawnPreview'
import { useGhostDrawing } from './ghostLoad'

/* VIEW 5: the option in words, under the panel, in every mode: what it adds
   and changes on the day in view, a ghost on another day named with its day,
   the blocks it touches with their label, and its notes line when MEW works
   the change out at the pick. Keyboard focus on an option reads it out: the
   live region is here from the first render, so a screen reader hears the
   first option too; the line itself is drawn by the ghost chunk. */
export function PreviewLine({ viewDayKey }: { viewDayKey: string }) {
  const preview = useDrawnPreview()
  const drawing = useGhostDrawing()
  const blocks = useMew((s) => s.blocks)
  const nowMs = useMew((s) => s.nowMs)
  const todayKey = dayKey(new Date(nowMs))
  const items = useMemo(
    () => (preview && drawing ? drawing.previewItems(blocks, preview, viewDayKey, todayKey) : []),
    [blocks, drawing, preview, todayKey, viewDayKey]
  )
  return (
    <>
      <span className="sr-only" aria-live="polite">
        {items.length ? `if you pick it: ${items.map((item) => item.text).join('; ')}` : ''}
      </span>
      {drawing && <drawing.PreviewItems items={items} />}
    </>
  )
}
