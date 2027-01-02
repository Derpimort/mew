import { useSyncExternalStore } from 'react'

/* A chat link the desktop app could not hand to the default browser says so
   in one plain line under the chat box, with the address, so the owner is
   never left with a click that did nothing. The desktop's click hook
   (adapters/desktopShell.ts linkClickHook) reports the failure; main.tsx
   wires it here. It is the page's own note, not a chat line: nothing is
   written to the week or the log, and the next start shows none.

   Module state read with useSyncExternalStore, as optionPreview.ts keeps:
   one address at a time, the latest failure's. */

let shown: string | null = null
const listeners = new Set<() => void>()
const publish = () => {
  for (const l of listeners) l()
}

/** The address that did not open, shown until the owner closes the line or
    another link opens. */
export function showLinkNotOpened(url: string): void {
  shown = url
  publish()
}

export function clearLinkNotice(): void {
  if (shown === null) return
  shown = null
  publish()
}

export function subscribeLinkNotice(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const getLinkNotice = (): string | null => shown

export function useLinkNotice(): string | null {
  return useSyncExternalStore(subscribeLinkNotice, getLinkNotice, getLinkNotice)
}

/** The line's words: what happened, and the address to open by hand. */
export const LINK_NOT_OPENED = 'That link did not open in your browser. Its address:'
