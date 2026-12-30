/* One writer per profile (task 77): the handlers a following tab's pages
   take, so the owner reads them but changes nothing. Loaded when a tab first
   follows (App, followerUi.ts). */
import type { DragEvent, KeyboardEvent, SyntheticEvent } from 'react'

/* What a following tab's pages take: the wheel, a touch and the scroll keys
   move them, so the owner reads back through the chat and the week, and a
   selection copies. No tap, drag, typed key or paste reaches a handler: each
   stops here in the capture phase, before anything below sees it (portals
   too, as React routes their events through this tree). Tab and Escape pass,
   so focus moves and an open popover closes. (`inert` stopped the wheel as
   well, and Escape with it.) */
const SCROLL_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'PageUp',
  'PageDown',
  'Home',
  'End',
])
const isField = (t: EventTarget) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))
/** What changes only what this tab shows (the Focus / Week switch, marked
    data-reads): looking is not writing, so it takes taps and keys (H12). And
    a way back's chip (data-takes-seat): its tap is the owner's, as "use MEW
    here" is, and the store takes the seat before it acts (task 77, H8) */
const reads = (t: EventTarget) =>
  t instanceof Element && t.closest('[data-reads], [data-takes-seat]') !== null
/** nothing below sees it, and the browser does nothing with it */
const stop = (e: SyntheticEvent) => {
  if (reads(e.target)) return
  e.preventDefault()
  e.stopPropagation()
}
/** nothing below sees it; the browser's own action (a scroll, a copy) stays */
const quiet = (e: SyntheticEvent) => {
  if (!reads(e.target)) e.stopPropagation()
}
const key = (e: KeyboardEvent) => {
  if (e.key === 'Tab' || e.key === 'Escape') return
  const copy = (e.metaKey || e.ctrlKey) && (e.key === 'c' || e.key === 'a')
  if (copy || (SCROLL_KEYS.has(e.key) && !isField(e.target))) quiet(e)
  else stop(e)
}
/** What a following tab's pages take (App spreads them on its pages). */
export const readOnly = {
  onClickCapture: stop,
  onDoubleClickCapture: stop,
  onAuxClickCapture: stop,
  onContextMenuCapture: quiet,
  onPointerDownCapture: quiet,
  /* a field takes no focus (a range thumb no drag); text still selects */
  onMouseDownCapture: (e: SyntheticEvent) => (isField(e.target) ? stop(e) : quiet(e)),
  onTouchStartCapture: quiet,
  onKeyDownCapture: key,
  onKeyUpCapture: key,
  onBeforeInputCapture: stop,
  onInputCapture: quiet,
  onChangeCapture: quiet,
  onPasteCapture: stop,
  onCutCapture: stop,
  onDragStartCapture: stop,
  onDragOverCapture: (e: DragEvent) => {
    stop(e)
    e.dataTransfer.dropEffect = 'none'
  },
  onDropCapture: stop,
  onSubmitCapture: stop,
}
