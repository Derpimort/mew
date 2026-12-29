import { useCallback, useSyncExternalStore } from 'react'

export type FocusLinkSource = 'row' | 'dial'
export interface FocusLit {
  id: string
  source: FocusLinkSource
}
interface FocusLinkState {
  lit: FocusLit | null
  preview: null
}

let snapshot: FocusLinkState = { lit: null, preview: null }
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

export function setFocusLit(id: string, source: FocusLinkSource) {
  if (snapshot.lit?.id === id && snapshot.lit.source === source) return
  snapshot = { ...snapshot, lit: { id, source } }
  for (const listener of listeners) listener(snapshot)
}

export function clearFocusLit(id?: string, source?: FocusLinkSource) {
  if (!snapshot.lit) return
  if (id && snapshot.lit.id !== id) return
  if (source && snapshot.lit.source !== source) return
  snapshot = { ...snapshot, lit: null }
  for (const listener of listeners) listener(snapshot)
}

export function useFocusLinkSnapshot() {
  return useSyncExternalStore(subscribeFocusLink, getFocusLinkSnapshot, getFocusLinkSnapshot)
}

export function useFocusLinkSelected(id: string) {
  const selected = useCallback(() => snapshot.lit?.id === id, [id])
  return useSyncExternalStore(subscribeFocusLink, selected, selected)
}
