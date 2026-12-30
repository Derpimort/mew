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

/** How long an item stays lit after the pointer leaves it: long enough to cross
    the gap between two arcs (and about the callouts' own fade). The item the
    pointer reaches in that time takes over at once, so a move from arc to arc
    never shows the dial with nothing lit; past it, everything that keys on the
    lit item (row, chip, arc emphasis, readout, the callouts' step-back) lets go
    together, once. */
export const LET_GO_MS = 160
let letGo: ReturnType<typeof setTimeout> | undefined

function cancelLetGo() {
  if (letGo === undefined) return
  clearTimeout(letGo)
  letGo = undefined
}

export function setFocusLit(id: string, source: FocusLinkSource, slot: FocusLinkSlot) {
  // the pointer reached an item: it takes over now, even the one it just left
  if (slot === 'pointer') cancelLetGo()
  const current = snapshot[slot]
  if (current?.id === id && current.source === source) return
  const next = { id, source }
  if (slot === 'pointer') publish(next, snapshot.focused)
  else publish(snapshot.pointer, next)
}

/** The pointer left `id` (any item when none is given): it stays lit for
    LET_GO_MS, then clears with clearFocusLit, unless the pointer reaches an item
    first. One timer: a newer let-go replaces an older one. */
export function letGoFocusLit(id?: string, source?: FocusLinkSource) {
  const current = snapshot.pointer
  if (!current || (id && current.id !== id) || (source && current.source !== source)) return
  cancelLetGo()
  letGo = setTimeout(() => {
    letGo = undefined
    clearFocusLit(id, source, 'pointer')
  }, LET_GO_MS)
}

/** Clears the slot (both when none is given) at once if it still holds `id` from
    `source`; a newer item in that slot stays. */
export function clearFocusLit(id?: string, source?: FocusLinkSource, slot?: FocusLinkSlot) {
  const keep = (value: FocusLit | null, which: FocusLinkSlot) => {
    if (!value || (slot && slot !== which)) return value
    if (id && value.id !== id) return value
    if (source && value.source !== source) return value
    return null
  }
  const pointer = keep(snapshot.pointer, 'pointer')
  // nothing left under the pointer to let go of (Escape, or the let-go itself)
  if (!pointer) cancelLetGo()
  publish(pointer, keep(snapshot.focused, 'focused'))
}

export function useFocusLinkSnapshot() {
  return useSyncExternalStore(subscribeFocusLink, getFocusLinkSnapshot, getFocusLinkSnapshot)
}

export function useFocusLinkSelected(id: string) {
  const selected = useCallback(() => snapshot.lit?.id === id, [id])
  return useSyncExternalStore(subscribeFocusLink, selected, selected)
}
