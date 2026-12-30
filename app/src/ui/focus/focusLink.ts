import { useCallback, useSyncExternalStore } from 'react'

export type FocusLinkSource = 'row' | 'dial'
/** Two ways to point at an item. `pointer` is the mouse over it; `focused` is
    keyboard focus on it. A hover wins while it lasts, and leaving falls back to
    the focused item, so a mouse passing over another arc never drops the
    readout of the one the keyboard is on. */
export type FocusLinkSlot = 'pointer' | 'focused'
export interface FocusLit {
  id: string
  source: FocusLinkSource
}
interface FocusLinkState {
  /** what the view shows: `pointer ?? focused` */
  lit: FocusLit | null
  pointer: FocusLit | null
  focused: FocusLit | null
  preview: null
}

let snapshot: FocusLinkState = { lit: null, pointer: null, focused: null, preview: null }
const listeners = new Set<(state: FocusLinkState) => void>()

export function subscribeFocusLink(listener: (state: FocusLinkState) => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getFocusLinkSnapshot() {
  return snapshot
}

function publish(pointer: FocusLit | null, focused: FocusLit | null) {
  if (pointer === snapshot.pointer && focused === snapshot.focused) return
  snapshot = { ...snapshot, pointer, focused, lit: pointer ?? focused }
  for (const listener of listeners) listener(snapshot)
}

export function setFocusLit(id: string, source: FocusLinkSource, slot: FocusLinkSlot) {
  const current = snapshot[slot]
  if (current?.id === id && current.source === source) return
  const next = { id, source }
  if (slot === 'pointer') publish(next, snapshot.focused)
  else publish(snapshot.pointer, next)
}

/** Clears the slot (both when none is given) if it still holds `id` from `source`;
    a newer item in that slot stays. */
export function clearFocusLit(id?: string, source?: FocusLinkSource, slot?: FocusLinkSlot) {
  const keep = (value: FocusLit | null, which: FocusLinkSlot) => {
    if (!value || (slot && slot !== which)) return value
    if (id && value.id !== id) return value
    if (source && value.source !== source) return value
    return null
  }
  publish(keep(snapshot.pointer, 'pointer'), keep(snapshot.focused, 'focused'))
}

export function useFocusLinkSnapshot() {
  return useSyncExternalStore(subscribeFocusLink, getFocusLinkSnapshot, getFocusLinkSnapshot)
}

export function useFocusLinkSelected(id: string) {
  const selected = useCallback(() => snapshot.lit?.id === id, [id])
  return useSyncExternalStore(subscribeFocusLink, selected, selected)
}
