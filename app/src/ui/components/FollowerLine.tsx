/* One writer per profile (task 77): the line a following tab shows, and the
   pages under it, which the owner reads but does not change. The week below
   is the one storage holds; one tap on the line makes this tab the one that
   writes. */
import {
  useState,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  type SyntheticEvent,
} from 'react'
import { useMew } from '../../state/store'
import { Button } from '../primitives'

export function FollowerLine() {
  const takeOverHere = useMew((s) => s.takeOverHere)
  /* this tab's own change met a seat that had moved (store: seatLostWrite) */
  const lost = useMew((s) => s.seatLostWrite)
  const [taking, setTaking] = useState(false)
  return (
    <div className="follower-line" role="status">
      <span>
        {lost
          ? 'Your last change here is not in your week: MEW is open in another tab, which writes it now.'
          : 'MEW is open in another tab, so this one shows your week as it is.'}
      </span>
      <Button
        variant="chip"
        size="sm"
        disabled={taking}
        onClick={() => {
          setTaking(true)
          void takeOverHere().finally(() => setTaking(false))
        }}
      >
        use MEW here
      </Button>
    </div>
  )
}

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
/** nothing below sees it, and the browser does nothing with it */
const stop = (e: SyntheticEvent) => {
  e.preventDefault()
  e.stopPropagation()
}
/** nothing below sees it; the browser's own action (a scroll, a copy) stays */
const quiet = (e: SyntheticEvent) => e.stopPropagation()
const key = (e: KeyboardEvent) => {
  if (e.key === 'Tab' || e.key === 'Escape') return
  const copy = (e.metaKey || e.ctrlKey) && (e.key === 'c' || e.key === 'a')
  if (copy || (SCROLL_KEYS.has(e.key) && !isField(e.target))) quiet(e)
  else stop(e)
}
const readOnly = {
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

/** The pages, read-only while this tab follows. One element either way, so
    taking or losing the seat keeps the pages mounted (and scrolled). */
export function FollowerPages({
  following,
  children,
}: {
  following: boolean
  children: ReactNode
}) {
  return (
    <div
      style={{ display: 'contents' }}
      data-following={following || undefined}
      {...(following ? readOnly : {})}
    >
      {children}
    </div>
  )
}
