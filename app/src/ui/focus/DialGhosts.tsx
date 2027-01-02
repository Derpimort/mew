import { useMemo } from 'react'
import { useLive, useMew } from '../../state/store'
import { dayKey } from '../../domain/time'
import type { DialTextMode } from './focusLayout'
import { useDrawnPreview } from './drawnPreview'
import { useGhostDrawing } from './ghostLoad'

/* VIEW 5: the dial's ghosts, while an option is pointed at. Their own
   aria-hidden svg above the dial (the panel's line says the same in words), in
   the dial's coordinates, so the dial's own svg takes no write on a hover. The
   arcs are drawn by the ghost chunk (ghostDrawing.tsx), once it is in. */
export function DialGhosts({
  radii,
  viewDayKey,
  dialScale,
  textMode,
}: {
  radii: ReadonlyMap<string, number>
  viewDayKey: string
  dialScale: number
  textMode: DialTextMode
}) {
  const preview = useDrawnPreview()
  const drawing = useGhostDrawing()
  const blocks = useMew((s) => s.blocks)
  const nowMs = useMew((s) => s.nowMs)
  const live = useLive()
  const focusId = viewDayKey === dayKey(new Date(nowMs)) ? (live.current?.id ?? null) : null
  const ghosts = useMemo(
    () =>
      preview && drawing ? drawing.dialGhosts(blocks, preview, viewDayKey, radii, focusId) : [],
    [blocks, drawing, focusId, preview, radii, viewDayKey]
  )
  return drawing ? (
    <drawing.DialGhostLayer ghosts={ghosts} scale={dialScale} textMode={textMode} />
  ) : null
}
