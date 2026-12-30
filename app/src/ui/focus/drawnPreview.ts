import { previewFresh, type OptionPreview } from '../../domain/preview'
import { dayKey } from '../../domain/time'
import { useMew } from '../../state/store'
import type { Block } from '../../domain/types'
import { useShownPreview, type ShownPreview } from './optionPreview'

/** The preview the views draw: the option being pointed at, while its preview
    still describes the live week, judged as the pick judges it
    (previewFresh on the store's day). A picture of a week that has moved on
    since the option was offered would show a day the tap may not make, so it
    draws nothing. */
export function drawnPreview(
  shown: ShownPreview | null,
  blocks: Block[],
  todayKey: string
): OptionPreview | null {
  if (!shown) return null
  return previewFresh(blocks, shown.preview, todayKey) ? shown.preview : null
}

export function useDrawnPreview(): OptionPreview | null {
  const shown = useShownPreview()
  const blocks = useMew((s) => s.blocks)
  const nowMs = useMew((s) => s.nowMs)
  return drawnPreview(shown, blocks, dayKey(new Date(nowMs)))
}
