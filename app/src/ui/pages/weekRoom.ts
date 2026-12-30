/* Task 69: the desktop window goes down to the Focus view's minimum
   (FOCUS_HOLDS, 520×360), as the web build always has. The Week was laid out
   for the old minimum, 1100 px: a stage 648 px wide once the 452 px chat column
   is beside it. On a narrower stage it still draws, and one line at the
   stage's foot says Focus fits the window, with the tap that opens it. Its
   height needs no line: the grid scrolls, so every hour stays in reach. */

import { useEffect, useState, type RefObject } from 'react'

/** the stage width the Week was laid out for: 1100 px less the chat column */
export const WEEK_ROOM = 1100 - 452

export const weekHasRoom = (stageW: number): boolean => stageW >= WEEK_ROOM

/** the line the Week shows on a narrower stage, beside its "Focus view" tap */
export const WEEK_ROOM_LINE = 'The Week reads best in a wider window. Focus fits this one.'

/** The element's width as it lays out (its box, a scrollbar in it counted),
    kept as it resizes; null before the first layout, and where nothing lays
    out (no width to read). */
export function useStageWidth(ref: RefObject<HTMLElement | null>): number | null {
  const [width, setWidth] = useState<number | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const read = () => setWidth(el.offsetWidth || null)
    read()
    if (typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(read)
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref])
  return width
}
