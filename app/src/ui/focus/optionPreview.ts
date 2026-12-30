import { useEffect, useSyncExternalStore } from 'react'
import type { OptionPreview } from '../../domain/preview'
import { askGhostDrawing } from './ghostLoad'

/* VIEW 5: the option the owner is pointing at, and the day it would make.

   A chat choice chip, a nudge action or a scenario card publishes its
   OptionPreview here while the pointer is over it or keyboard focus is on it;
   the dial, the day list, the panel's line and the Week grid read it and draw
   the ghosts. Two slots, as focusLink.ts keeps for the lit item: a hover wins
   while it lasts, and leaving falls back to the option the keyboard is on.

   Its own store, beside focusLink's: a row or arc hover re-renders none of the
   ghost layers, and a chip hover redraws no lit arc. Module state, read with
   useSyncExternalStore, so a hover renders the readers alone. */

export type OptionPreviewSlot = 'pointer' | 'focused'

export interface ShownPreview {
  /** the option's own key: its message and its id */
  key: string
  preview: OptionPreview
}

interface OptionPreviewState {
  /** what the views draw: `pointer ?? focused` */
  shown: ShownPreview | null
  pointer: ShownPreview | null
  focused: ShownPreview | null
}

let state: OptionPreviewState = { shown: null, pointer: null, focused: null }
const listeners = new Set<() => void>()

function publish(pointer: ShownPreview | null, focused: ShownPreview | null) {
  if (pointer === state.pointer && focused === state.focused) return
  state = { pointer, focused, shown: pointer ?? focused }
  for (const listener of listeners) listener()
}

/** The key an option publishes under: its message and its own id. */
export const optionKey = (msgId: string, optionId: string) => `${msgId}:${optionId}`

/** The pointer reached an option, or focus landed on it: its day shows (the
    first one asks for the drawing code, which then draws it). */
export function showOptionPreview(key: string, preview: OptionPreview, slot: OptionPreviewSlot) {
  askGhostDrawing()
  const current = state[slot]
  if (current?.key === key && current.preview === preview) return
  const next = { key, preview }
  if (slot === 'pointer') publish(next, state.focused)
  else publish(state.pointer, next)
}

/** The pointer left the option, or focus did (both slots when none is
    given). A newer option in the slot stays; with no key, the slot clears. */
export function clearOptionPreview(key?: string, slot?: OptionPreviewSlot) {
  const keep = (value: ShownPreview | null, which: OptionPreviewSlot) => {
    if (!value || (slot && slot !== which)) return value
    if (key && value.key !== key) return value
    return null
  }
  publish(keep(state.pointer, 'pointer'), keep(state.focused, 'focused'))
}

export function subscribeOptionPreview(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const getShownPreview = () => state.shown

/** The option being pointed at, or null. */
export function useShownPreview(): ShownPreview | null {
  return useSyncExternalStore(subscribeOptionPreview, getShownPreview, getShownPreview)
}

/** The handlers an option's element wears: hover and focus show its day,
    leaving clears it. A touch acts on its first tap, so a touch pointer shows
    nothing; the message's own text carries the change there. A spent option
    passes no preview and publishes nothing. */
export function optionPreviewHandlers(key: string, preview: OptionPreview | undefined) {
  if (!preview) return {}
  return {
    onPointerEnter: (event: { pointerType: string }) => {
      if (event.pointerType !== 'touch') showOptionPreview(key, preview, 'pointer')
    },
    onPointerLeave: () => clearOptionPreview(key, 'pointer'),
    onFocus: () => showOptionPreview(key, preview, 'focused'),
    onBlur: () => clearOptionPreview(key, 'focused'),
  }
}

/** An option that is spent (picked, superseded, a turn running) or leaves the
    screen takes its picture with it: a chip that goes inert under the pointer
    fires no pointerleave. */
export function useClearSpentPreviews(keys: readonly string[], active: boolean) {
  const joined = keys.join('\n')
  useEffect(
    () => () => {
      for (const key of joined.split('\n')) clearOptionPreview(key)
    },
    [joined, active]
  )
}
