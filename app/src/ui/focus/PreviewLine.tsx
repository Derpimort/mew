import { useMemo } from 'react'
import { useMew } from '../../state/store'
import { dayKey } from '../../domain/time'
import { useDrawnPreview } from './drawnPreview'
import { previewItems, type PreviewItem } from './ghostModel'

/* VIEW 5: the option in words, under the panel, in every mode: what it adds
   and changes on the day in view, a ghost on another day named with its day,
   the blocks it touches with their label, and its notes line when MEW works
   the change out at the pick. Keyboard focus on an option reads it out. */
export function PreviewLine({ viewDayKey }: { viewDayKey: string }) {
  const preview = useDrawnPreview()
  const blocks = useMew((s) => s.blocks)
  const nowMs = useMew((s) => s.nowMs)
  const todayKey = dayKey(new Date(nowMs))
  const items = useMemo(
    () => (preview ? previewItems(blocks, preview, viewDayKey, todayKey) : []),
    [blocks, preview, todayKey, viewDayKey]
  )
  return <PreviewItems items={items} />
}

/** The line itself (pure: the items in, the markup out). The words reach a
    screen reader through a live region that takes no room; the line shows
    only while there is something to say. */
export function PreviewItems({ items }: { items: PreviewItem[] }) {
  return (
    <>
      <span className="sr-only" aria-live="polite">
        {items.length ? `if you pick it: ${items.map((item) => item.text).join('; ')}` : ''}
      </span>
      {items.length > 0 && (
        <div className="focus-preview" aria-hidden="true">
          {items.map((item) => (
            <span
              key={item.key}
              className={`focus-preview-item ${item.kind}`}
              data-ghost={item.kind}
              data-ghost-day={item.day}
            >
              {item.text}
            </span>
          ))}
        </div>
      )}
    </>
  )
}
