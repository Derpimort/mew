/* Task 69: the desktop window goes down to the Focus view's minimum
   (FOCUS_HOLDS, 520×360), as the web build always has. The Week's block is
   WEEK_W wide (730 px). Task 294: in the Week, a window under 1236 px folds
   the chat behind its toggle (focus.css), so the block has the window's
   width; a stage narrower than WEEK_ROOM still (a window under 747 px, or the
   folded chat opened) draws no Week, and one line in its place says what is
   true: where closing the opened chat gives the Week its room, that, with the
   tap that closes it; otherwise that Focus fits the window, with the tap that
   opens it. Its height needs no line: the stage scrolls, so every hour stays
   in reach. */

import { useEffect, useLayoutEffect, useState, type RefObject } from 'react'
import { WEEK_W } from '../components/weekWidth'

/** the stage width the whole Week needs: its block's own width, the one
    number WeekColumns sets the block from, and the 17 px a scrollbar takes
    where the stage's scrollbar is not an overlay (it scrolls up and down) */
export const WEEK_ROOM = WEEK_W + 17

export const weekHasRoom = (stageW: number): boolean => stageW >= WEEK_ROOM

/** the line a stage too narrow for the Week shows, beside its "Focus view" tap */
export const WEEK_ROOM_LINE = 'The Week reads best in a wider window. Focus fits this one.'

/** the line in the Week's place when the chat, opened over a fold, takes the
    room the Week needs and closing it gives that room back; beside its
    "close chat" tap (task 294) */
export const WEEK_FOLD_LINE = 'The Week shows whole with the chat closed.'

/** The element's width as it lays out (its box, a scrollbar in it counted),
    kept as it resizes; null before the first layout, and where nothing lays
    out (no width to read). `layout` names what changes the width by a class
    (task 294: the Week folding the chat, the chat opened): a change is read
    again before paint, so no frame draws with the width from before. */
export function useStageWidth(ref: RefObject<HTMLElement | null>, layout?: string): number | null {
  const [width, setWidth] = useState<number | null>(null)
  useLayoutEffect(() => {
    setWidth(ref.current?.offsetWidth || null)
  }, [ref, layout])
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(() => setWidth(el.offsetWidth || null))
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref])
  return width
}
