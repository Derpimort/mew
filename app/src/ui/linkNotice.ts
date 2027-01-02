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
export const linkPlaceOf = (value: unknown): LinkPlace =>
  LINK_PLACES.find((place) => place === value) ?? 'chat'

/** What the note hands focus back to when it closes. */
export interface Focusable {
  focus(): void
  isConnected?: boolean
}

/** The link clicked, when it is one focus can land on. */
export const focusableOf = (node: unknown): Focusable | undefined =>
  typeof (node as { focus?: unknown } | null)?.focus === 'function'
    ? (node as Focusable)
    : undefined

export interface LinkNote {
  url: string
  place: LinkPlace
  /** the link clicked: a page element, held for this note alone, never stored */
  link?: Focusable
}

let shown: LinkNote | null = null
const listeners = new Set<() => void>()
const publish = () => {
  for (const l of listeners) l()
}

/** The address that did not open, at the place it was clicked, shown until
    the owner closes the note, another link opens, or that place goes. */
export function showLinkNotOpened(url: string, place: LinkPlace = 'chat', link?: unknown): void {
  const back = focusableOf(link)
  shown = back ? { url, place, link: back } : { url, place }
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

/** The address in pieces, each of which may end a line: after a slash, a dot,
    or a query's ? & = #, never inside the scheme's "//". A long address then
    wraps where it reads, not inside a word; it still copies whole. */
export function addressParts(url: string): string[] {
  const scheme = /^[a-z][a-z0-9+.-]*:\/\//i.exec(url)?.[0] ?? ''
  const parts = url
    .slice(scheme.length)
    .replace(/([/.?&=#])/g, '$1\u0000')
    .split('\u0000')
    .filter(Boolean)
  return parts.length ? [scheme + parts[0], ...parts.slice(1)] : [url]
}

/** What "ok" reads of itself to find where focus goes next. */
export interface NoteEdge {
  closest(selector: string): { querySelectorAll(selector: string): ArrayLike<NoteControl> } | null
}
type NoteControl = Focusable & { closest(selector: string): unknown }

const CONTROLS =
  'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** Where focus lands when the note closes: on the link that did not open,
    while it is on the page; else on the first control of the dialog the note
    sits in (the tour, the key setup), outside the note itself; else on the
    composer. Never the page itself. */
export function focusAfterNote(
  note: LinkNote | null,
  from: NoteEdge,
  composer: () => Focusable | null
): Focusable | null {
  if (note?.link && note.link.isConnected !== false) return note.link
  const dialog = from.closest('[role="dialog"]')
  if (dialog)
    return (
      Array.from(dialog.querySelectorAll(CONTROLS)).find((c) => !c.closest('.link-note')) ?? null
    )
  return composer()
}

const composerOnPage = (): Focusable | null =>
  typeof document === 'undefined'
    ? null
    : document.querySelector<HTMLTextAreaElement>('.prompt-card textarea')

/** The note's "ok": focus goes back first (focusAfterNote), then the note
    closes, so it never falls to the page with the chip that held it. */
export function closeLinkNote(from: NoteEdge, composer = composerOnPage): void {
  focusAfterNote(getLinkNotice(), from, composer)?.focus()
  clearLinkNotice()
}

/** The note's words: true first (the link did not open), then what opens it,
    then the address itself. */
export const LINK_NOT_OPENED =
  'That link did not open in your browser. Copy it and paste it there to open it:'
/** The same, beside a door whose own "copy link" chip is on screen (the key
    setup, the tour): the note points at that chip. */
export const LINK_NOT_OPENED_BESIDE =
  'That link did not open in your browser. Tap "copy link" beside it, then paste it there to open it:'
/** After "copy link": it is on the clipboard, or where to copy it by hand. */
export const LINK_COPIED = 'Copied.'
export const LINK_COPY_BY_HAND = 'Select the address and copy it.'
