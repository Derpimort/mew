/* Task 69: the desktop window goes down to the Focus view's minimum
   (FOCUS_HOLDS, 520×360), as the web build always has. The Week's block is
   WEEK_W wide (730 px). On a narrower stage it still draws, cut on both
   sides, and one line at the stage's foot says Focus fits the window, with
   the tap that opens it. Its height needs no line: the grid scrolls, so
   every hour stays in reach. */

import { useEffect, useState, type RefObject } from 'react'
import { WEEK_W } from '../components/weekWidth'

/** the stage width the whole Week needs: its block's own width, the one
    number WeekColumns sets the block from */
export const WEEK_ROOM = WEEK_W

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
