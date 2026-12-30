import { useSyncExternalStore } from 'react'
import { firstUse } from '../../state/firstUse'
import { useMew } from '../../state/store'

/* VIEW 5: the drawing code of an option's picture (ghostDrawing.ts) rides
   its own chunk, so main carries only what publishes an option and the thin
   readers that mount the picture. The first hover or focus on an option asks
   for it (optionPreview.ts); the picture draws once it is in, and every
   hover after draws in the same turn. A load that did not arrive says in one
   line that a reload brings it (lazy-load rule 7); the next hover asks again
   (rule 1), and the option's own words say what it does meanwhile. */

export const ghostDrawing = firstUse(() => import('./ghostDrawing'), 'DialGhostLayer')

export type GhostDrawing = typeof import('./ghostDrawing')

export const GHOSTS_NOT_LOADED = `The picture of an option's day is one reload away: reloading MEW brings it, and each option's own words say what it does, with your week and chats as they are.`

const listeners = new Set<() => void>()
/** The readers' subscription: told once, when the drawing code lands. */
export const subscribeGhostDrawing = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

let asking = false

/** An option is pointed at: the drawing code loads (once, however many
    hovers ask while it is on its way), and the readers draw when it lands. */
export function askGhostDrawing(): void {
  if (asking || ghostDrawing.ready()) return
  asking = true
  void ghostDrawing.load().then((drawing) => {
    asking = false
    if (drawing) listeners.forEach((listener) => listener())
    else useMew.getState().noteNotLoaded(GHOSTS_NOT_LOADED)
  })
}

/** The drawing code once it is in, else null. */
export function useGhostDrawing(): GhostDrawing | null {
  return useSyncExternalStore(subscribeGhostDrawing, ghostDrawing.ready, ghostDrawing.ready)
}
