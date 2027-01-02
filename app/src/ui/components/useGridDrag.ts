/* Drag-to-reschedule interaction hook (#158) — owns the press→drag→drop gesture
   for the week grid: threshold arming, live drop tracking, the blocks the drop
   lands beside, the ghost footprint and Escape abort. Every drop lands (PLANNER
   slice 1b), so nothing bounces. All the
   geometry is pure (dragGeometry.ts); all mutation goes through the store's
   dragMove (the executor law). The view just wires the returned handlers/refs to
   the DOM and renders the ghost — keeping WeekColumns a thin skin. */

import { useEffect, useRef, useState } from 'react'
import type { Block, PrefPayload } from '../../domain/types'
import { dragRulebook, useMew } from '../../state/store'
import { holdEscape } from '../layers'
import {
  type ColRect,
  type DragState,
  dropNoted,
  dropOffWindow,
  dropTarget,
  isMoved,
  isResized,
  resizeTo,
  startDrag,
  startResize,
} from './dragGeometry'

/* a press only becomes a drag past this many px — below it a click still pins,
   so direct manipulation never steals the pin/preview interaction. */
const DRAG_THRESHOLD = 4
export interface GridDrag {
  /** live drag, or null when idle — the view dims the source + renders the ghost */
  drag: DragState | null
  /** the ghost's grid-relative horizontal footprint (full target column) */
  ghostBox: { left: number; width: number } | null
  /** ids of blocks the candidate drop lands beside with a note (`dropNoted`
      in dragGeometry.ts): the view paints them, and the ghost, with the calm
      'lands with a note' tint. Every drop lands (PLANNER slice 1b). */
  dragNoted: Set<string>
  /** the dragged meal lands outside its usual window (`dropOffWindow`): the
      ghost wears the same cue, since the drop's reply names the window */
  dragOffWindow: boolean
  /** attach to the grid container — column rects + ghost coords are read from it */
  gridRef: React.RefObject<HTMLDivElement | null>
  /** call on a block's onMouseDown to arm a potential drag (move) */
  beginPress: (b: Block, e: React.MouseEvent) => void
  /** call on an edge handle's onMouseDown to arm a potential resize */
  beginResize: (b: Block, edge: 'top' | 'bottom', e: React.MouseEvent) => void
  /** true on the click that trails a real drag — the view swallows exactly one */
  consumeSuppressedClick: () => boolean
}

/** Drives the week-grid drag. `H` is the column height (px); `onArm` fires the
    instant a press promotes to a real drag (the view clears hover and moves the
    roving stop). `dayBlocks` is Week's existing day index, scoped to the target. */
export function useGridDrag(
  H: number,
  onArm: (id: string) => void,
  dayBlocks: ReadonlyMap<string, Block[]>
): GridDrag {
  const dragMove = useMew((s) => s.dragMove)

  const [drag, setDrag] = useState<DragState | null>(null)
  const [ghostBox, setGhostBox] = useState<{ left: number; width: number } | null>(null)
  const [dragNoted, setDragNoted] = useState<Set<string>>(new Set())
  const [dragOffWindow, setDragOffWindow] = useState(false)

  const gridRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<DragState | null>(null)
  /* `cancelled`: Escape ended the gesture; its release lands nothing, and its
     click acts on nothing */
  const pressRef = useRef<{
    startX: number
    startY: number
    armed: boolean
    cancelled?: boolean
  } | null>(null)
  /* task 91 (review B1): from its press to its release, the gesture is the top
     layer for Escape (layers.ts): Escape cancels it, and nothing else closes on
     that press, the Week dock the pressed block belongs to included */
  const cancelRef = useRef<() => void>(() => {})
  const letGoEscapeRef = useRef<(() => void) | null>(null)
  const holdGesture = () => {
    letGoEscapeRef.current?.()
    letGoEscapeRef.current = holdEscape(() => cancelRef.current())
  }
  const pressSeedRef = useRef<DragState | null>(null)
  const colRectsRef = useRef<ColRect[]>([])
  const gridRectRef = useRef<DOMRect | null>(null)
  const suppressClickRef = useRef(false)

  /* the listener effect mounts once; everything it reads that can change between
     frames is held in a ref, kept fresh by the effect below — so it never
     re-subscribes and never reads a stale closure. */
  const dayBlocksRef = useRef(dayBlocks)
  /* the owner's rulebook for the drag in flight (null between drags) */
  const prefsRef = useRef<PrefPayload[] | null>(null)
  const dragMoveRef = useRef(dragMove)
  const onArmRef = useRef(onArm)
  useEffect(() => {
    dayBlocksRef.current = dayBlocks
    dragMoveRef.current = dragMove
    onArmRef.current = onArm
  })

  // snapshot every day column's on-screen box now — widths vary (the selected
  // day is 2.3×), so the day hit-test reads real rects, not a uniform stride
  const captureColumns = () => {
    const grid = gridRef.current
    if (!grid) return
    gridRectRef.current = grid.getBoundingClientRect()
    colRectsRef.current = [...grid.querySelectorAll<HTMLElement>('[data-daykey]')].map((col) => {
      const r = col.getBoundingClientRect()
      return { dayKey: col.dataset.daykey!, left: r.left, right: r.right }
    })
  }

  const beginPress = (b: Block, e: React.MouseEvent) => {
    /* every block can be picked up: a calendar event dropped elsewhere becomes
       MEW's own copy, and chat names that with "put it back" on screen
       (slice 1b). A plain click still works for every block. */
    /* claim the press for the gesture: without this a grid press can start a
       text selection, and a later press over selected tile text starts a
       NATIVE drag session — mousemove/mouseup stop mid-gesture and the drag
       freezes armed (seen on CI runners; onDragStart below is the backstop).
       preventDefault also suppresses mousedown's click-to-focus, so restore
       it by hand — the roving tab stop (#303) must still follow a click. */
    e.preventDefault()
    const el = e.currentTarget as HTMLElement
    el.focus({ preventScroll: true })
    pressRef.current = { startX: e.clientX, startY: e.clientY, armed: false }
    /* the grab is measured from the block's start line, where the drop reads its
       top (dropTarget), not from the tile's box: the tile is drawn 1.5 px below that
       line, about 4 minutes of a 560 px day, which the 5-minute snap rounded into a
       level carry landing 5 minutes late (task 89) */
    const gridTop = gridRef.current?.getBoundingClientRect().top
    const grabOffsetPx =
      gridTop === undefined
        ? e.clientY - el.getBoundingClientRect().top
        : e.clientY - gridTop - (b.startMin / (24 * 60)) * H
    captureColumns()
    pressSeedRef.current = startDrag(b, grabOffsetPx)
    holdGesture()
  }

  const beginResize = (b: Block, edge: 'top' | 'bottom', e: React.MouseEvent) => {
    // the handle sits inside the block — claim the press so it resizes, never
    // also starting a move (beginPress) or pinning the card underneath
    e.stopPropagation()
    if (e.button !== 0) return
    e.preventDefault() // same claim as beginPress — an edge drag must not select text
    // the handle isn't focusable; hand focus to its tile like the default would have
    ;(e.currentTarget as HTMLElement).closest<HTMLElement>('.nxb-blk')?.focus({
      preventScroll: true,
    })
    pressRef.current = { startX: e.clientX, startY: e.clientY, armed: false }
    captureColumns()
    const gridTop = gridRef.current?.getBoundingClientRect().top
    const edgeMin = edge === 'top' ? b.startMin : b.endMin
    const grabOffsetPx = gridTop === undefined ? 0 : e.clientY - gridTop - (edgeMin / (24 * 60)) * H
    pressSeedRef.current = startResize(b, edge, grabOffsetPx)
    holdGesture()
  }

  useEffect(() => {
    /* one geometry read per gesture (and on scroll), not one per frame */
    captureColumns()
    const onScroll = () => {
      if (pressRef.current) captureColumns()
    }
    window.addEventListener('scroll', onScroll, true)
    /* PERF 13: the drag's work (its drop, the blocks it lands beside, the
       ghost) runs once per animation frame, on the frame's last pointer
       position; a release, or Escape, settles the frame still waiting */
    let pending: { x: number; y: number } | null = null
    let frame = 0
    const settle = () => {
      if (frame) cancelAnimationFrame(frame)
      frame = 0
      const at = pending
      pending = null
      if (at) track(at.x, at.y)
    }
    const onMove = (e: MouseEvent) => {
      const press = pressRef.current
      const seed = pressSeedRef.current
      if (!press || !seed || press.cancelled) return
      /* the press becomes a drag on the move that crosses the threshold,
         as it did per move; only the work after it waits for the frame */
      if (!press.armed) {
        const far = Math.hypot(e.clientX - press.startX, e.clientY - press.startY) >= DRAG_THRESHOLD
        if (!far) return
        press.armed = true
        onArmRef.current(seed.id)
        setDrag(seed)
      }
      pending = { x: e.clientX, y: e.clientY }
      frame ||= requestAnimationFrame(settle)
    }
    const track = (clientX: number, clientY: number) => {
      const press = pressRef.current
      const seed = pressSeedRef.current
      if (!press?.armed || !seed) return
      const grid = gridRef.current
      if (!grid) return
      const gr = gridRectRef.current ?? grid.getBoundingClientRect()
      const cur = dragRef.current ?? seed
      let next: DragState
      if (cur.mode === 'resize') {
        // an edge follows the cursor; the day and the anchored edge stay put
        const r = resizeTo(cur, clientY, gr.top, H)
        next = { ...cur, toStartMin: r.toStartMin, durationMin: r.durationMin }
      } else {
        const t = dropTarget(cur, clientX, gr.top, clientY, H, colRectsRef.current)
        next = { ...cur, toDayKey: t.dayKey, toStartMin: t.startMin }
      }
      /* a frame inside the same snapped target has no new drop to draw or
         evaluate: keep the last ghost and skip the rulebook reads */
      if (
        dragRef.current?.toDayKey === next.toDayKey &&
        dragRef.current.toStartMin === next.toStartMin &&
        dragRef.current.durationMin === next.durationMin
      )
        return
      dragRef.current = next
      setDrag(next)
      /* honest glow: the drop lands, and these are the blocks its reply will
         name (slice 1b) */
      /* the owner's rulebook, read once per drag: the same one the drop reads */
      const prefs = (prefsRef.current ??= dragRulebook())
      const candidates = dayBlocksRef.current.get(seed.fromDayKey) ?? []
      setDragNoted(new Set(dropNoted(candidates, next, prefs).map((bl) => bl.id)))
      const sourceBlocks = dayBlocksRef.current.get(seed.fromDayKey) ?? []
      setDragOffWindow(dropOffWindow(sourceBlocks, next, prefs))
      // ghost spans the FULL target column (grid-relative) so a multi-lane drop
      // reads as landing across every occupied lane, not just lane 0
      const col = colRectsRef.current.find((c) => c.dayKey === next.toDayKey)
      if (col) setGhostBox({ left: col.left - gr.left + 4, width: col.right - col.left - 8 })
    }
    const reset = () => {
      dragRef.current = null
      prefsRef.current = null
      setDrag(null)
      setGhostBox(null)
      setDragNoted(new Set())
      setDragOffWindow(false)
    }
    const finishPress = () => {
      pressRef.current = null
      pressSeedRef.current = null
      letGoEscapeRef.current?.()
      letGoEscapeRef.current = null
    }
    /* Escape: the gesture ends without a change (acceptance). The press stays
       until its release, which lands nothing; the click that release makes
       acts on nothing (the page under it would unpin the dock), and only that
       click: the swallow goes once the release's turn ends */
    const cancel = () => {
      if (frame) cancelAnimationFrame(frame)
      frame = 0
      pending = null
      if (pressRef.current) pressRef.current.cancelled = true
      else finishPress()
      letGoEscapeRef.current?.()
      letGoEscapeRef.current = null
      reset()
    }
    cancelRef.current = cancel
    const swallowClick = () => {
      const stop = (e: MouseEvent) => {
        e.stopPropagation()
        e.preventDefault()
      }
      window.addEventListener('click', stop, { capture: true, once: true })
      setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 0)
    }
    const onUp = () => {
      if (pressRef.current?.cancelled) {
        finishPress()
        swallowClick()
        return
      }
      settle() // the drop lands where the pointer last was
      const cur = dragRef.current
      const armed = pressRef.current?.armed === true
      finishPress()
      if (!armed || !cur) {
        reset() // never crossed threshold → a click; the block's onClick pins it
        return
      }
      /* swallow the click that trails a real drag, and only that one: it comes in this
         input's turn, on the block, or on the grid when the drop carried the tile to
         another column; once the turn ends the swallow goes, so the next click on a
         block opens it (task 89) */
      suppressClickRef.current = true
      setTimeout(() => {
        suppressClickRef.current = false
      }, 0)
      reset()
      const changed = cur.mode === 'resize' ? isResized(cur) : isMoved(cur)
      if (!changed) return // dropped home → no-op, no chat
      // one door for both gestures: a resize passes its new length, a move omits
      // it (byte-unchanged move behaviour). The store commits, and the drop
      // lands where it fell (slice 1b), so there is no bounce to play.
      if (cur.mode === 'resize')
        dragMoveRef.current(cur.id, cur.toDayKey, cur.toStartMin, cur.durationMin)
      else dragMoveRef.current(cur.id, cur.toDayKey, cur.toStartMin)
    }
    const onKey = (e: KeyboardEvent) => {
      /* Escape aborts a drag mid-flight without mutation (acceptance). With a
         layer open, the layers' handler hands it to the gesture first (above),
         and this one never hears it */
      if (
        e.key === 'Escape' &&
        (dragRef.current || pressRef.current) &&
        !pressRef.current?.cancelled
      ) {
        e.preventDefault()
        cancel()
      }
    }
    const onDragStart = (e: DragEvent) => {
      // backstop: a native drag (pre-existing selection, an image under the
      // press) would swallow mousemove/mouseup mid-gesture — the grid press
      // owns this pointer sequence
      if (pressRef.current) e.preventDefault()
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    window.addEventListener('keydown', onKey)
    window.addEventListener('dragstart', onDragStart)
    return () => {
      /* a new grid height re-runs this effect mid-drag: the move still
         waiting for its frame lands now, so the next listeners drop at it */
      settle()
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('dragstart', onDragStart)
    }
  }, [H])
  /* a grid that goes mid-press lets go of Escape with it */
  useEffect(
    () => () => {
      letGoEscapeRef.current?.()
      letGoEscapeRef.current = null
    },
    []
  )

  const consumeSuppressedClick = (): boolean => {
    if (!suppressClickRef.current) return false
    suppressClickRef.current = false
    return true
  }

  return {
    drag,
    ghostBox,
    dragNoted,
    dragOffWindow,
    gridRef,
    beginPress,
    beginResize,
    consumeSuppressedClick,
  }
}
