/* A source's preview: the few words under a page's title in the sources list
   beneath a reply. It comes only from what the turn already had in hand: the
   text a keyed Claude search cited from the page, or an evidence-table paper's
   finding. MEW never fetches a page to make one. The text is kept with the
   chat message (so a backup carries it) and shown as plain text; no model
   reads it back.

   Pure string helper. No I/O. */

/** The most characters a preview keeps (the search's own cited text runs to
    about 150). */
export const PREVIEW_MAX = 160

/** A preview as stored and shown: whitespace folded to single spaces, at most
    PREVIEW_MAX characters with an ellipsis when cut; undefined when there is no
    text. A stored preview passes through unchanged, so a restored backup's
    longer text is cut the same way. */
export function sourcePreview(text: unknown): string | undefined {
  if (typeof text !== 'string') return undefined
  const flat = text.replace(/\s+/g, ' ').trim()
  if (!flat) return undefined
  return flat.length > PREVIEW_MAX ? `${flat.slice(0, PREVIEW_MAX - 1).trimEnd()}…` : flat
}
