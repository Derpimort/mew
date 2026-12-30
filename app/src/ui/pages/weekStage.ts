/* PERF 15 (task 129): the Week's columns ride their own chunk, with what only
   they pull in (weekKeys, useGridDrag, allDayLane, lanes, hoverPreview). MEW
   starts in Focus, so the first paint never waits for it: MainPage asks for it
   once that paint is up, when the page is idle, so the switch to the Week is
   instant in practice and works offline once MEW has started.

   A tap on Week before it lands keeps Focus on screen and usable, and the Week
   shows when it lands: one switch. A load the owner asked for that fails says
   in the stage that a reload brings it, with the "reload MEW" chip (lazy-load
   rule 7); the next ask loads again (rule 1). The idle start asks quietly: a
   failure there is said only once the owner asks for the Week. */

import { useEffect, useSyncExternalStore } from 'react'
import { firstUse } from '../../state/firstUse'

export const weekColumns = firstUse(() => import('../components/WeekColumns'), 'WeekColumns')

/* the owner asked for the Week and it did not arrive */
let missing = false
const listeners = new Set<() => void>()
const changed = () => listeners.forEach((fn) => fn())
const subscribe = (fn: () => void) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
const snapshot = () => (weekColumns.ready() ? 'in' : missing ? 'missing' : 'out')

/** The owner asks for the Week: it loads (once), and resolves when it is in
    (true) or said missing (false). */
export function askWeek(): Promise<boolean> {
  if (missing) {
    missing = false
    changed()
  }
  return weekColumns.load().then((m) => {
    missing = !m
    changed()
    return m != null
  })
}

/** The quiet start: once the first paint is up and the page is idle (where the
    engine has no idle callback, at the next turn after that paint). Returns
    the cancel. */
export function startWeekAtIdle(): () => void {
  let idle: number | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  const start = () => void weekColumns.load().then(changed)
  const frame = requestAnimationFrame(() => {
    if (typeof requestIdleCallback === 'function')
      idle = requestIdleCallback(start, { timeout: 1000 })
    else timer = setTimeout(start, 0)
  })
  return () => {
    cancelAnimationFrame(frame)
    if (idle != null) cancelIdleCallback(idle)
    if (timer != null) clearTimeout(timer)
  }
}

/** The stage's Week for `view`: the columns once they are in, and whether the
    reload line shows. Asking for the Week loads it. */
export function useWeekStage(view: 'focus' | 'week') {
  const state = useSyncExternalStore(subscribe, snapshot, snapshot)
  const wanted = view === 'week'
  useEffect(() => {
    if (wanted) void askWeek()
  }, [wanted])
  const mod = weekColumns.ready()
  return {
    Week: wanted && mod ? mod.WeekColumns : null,
    missing: wanted && state === 'missing',
  }
}
