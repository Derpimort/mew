import { useSyncExternalStore } from 'react'

/* A link the desktop app could not hand to the default browser says so where
   it was clicked, with the address and a way to copy it, so the owner is never
   left with a click that did nothing. The desktop's click hook
   (adapters/desktopShell.ts linkClickHook) reports the failure with the place
   of the link (the nearest data-link-place around it); main.tsx wires it here.
   Each place renders one LinkNoteSlot beside its links (LinkNote.tsx). It is
   the page's own note, not a chat line: nothing is written to the week or the
   log, and the next start shows none.

   Module state read with useSyncExternalStore, as optionPreview.ts keeps:
   one note at a time, the latest failure's. */

/** Where links sit, each with its own slot: the chat (a reply's links and its
    sources), the key setup (its keys page), and the tour (its console links). */
export type LinkPlace = 'chat' | 'keys' | 'tour'
export const LINK_PLACES: readonly LinkPlace[] = ['chat', 'keys', 'tour']

/** The place a click reported, or the chat's for a link outside every place. */
/* red first: every place is the chat's yet */
export const linkPlaceOf = (value: unknown): LinkPlace => (void value, 'chat')

export interface LinkNote {
  url: string
  place: LinkPlace
}

let shown: LinkNote | null = null
const listeners = new Set<() => void>()
const publish = () => {
  for (const l of listeners) l()
}

/** The address that did not open, at the place it was clicked, shown until
    the owner closes the note, another link opens, or that place goes. */
export function showLinkNotOpened(url: string, place: LinkPlace = 'chat'): void {
  /* red first: the place is not kept yet */
  void place
  shown = { url, place: 'chat' }
  publish()
}

export function clearLinkNotice(): void {
  if (shown === null) return
  shown = null
  publish()
}

/** Clear the note only if it shows at `place` (its slot is leaving). */
export function clearLinkNoticeAt(place: LinkPlace): void {
  if (shown?.place === place) clearLinkNotice()
}

export function subscribeLinkNotice(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const getLinkNotice = (): LinkNote | null => shown

export function useLinkNotice(): LinkNote | null {
  return useSyncExternalStore(subscribeLinkNotice, getLinkNotice, getLinkNotice)
}

/** The note's words: true first (the link did not open), then what opens it,
    then the address itself. */
/* red first: the earlier words */
export const LINK_NOT_OPENED = 'That link did not open in your browser. Its address:'
/** After "copy link": it is on the clipboard, or where to copy it by hand. */
export const LINK_COPIED = 'Copied.'
export const LINK_COPY_BY_HAND = 'Select the address and copy it.'
