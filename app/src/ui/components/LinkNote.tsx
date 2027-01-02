import { Fragment, useEffect } from 'react'
import {
  addressParts,
  clearLinkNoticeAt,
  closeLinkNote,
  LINK_NOT_OPENED,
  LINK_NOT_OPENED_BESIDE,
  useLinkNotice,
  type LinkPlace,
  type NoteEdge,
} from '../linkNotice'
import { Button } from '../primitives/Button'
import { CopyLinkChip } from './CopyLinkChip'

/** The site an address is on, for its copy chip's name ("copy link: doi.org"). */
function siteOf(url: string): string {
  try {
    return new URL(url).host || url
  } catch {
    return url
  }
}

/** A link the desktop app could not hand to the browser, said where it was
    clicked: the words and the address read once (role=status), then "copy
    link" (CopyLinkChip, the chip every door to the browser carries) and "ok"
    to close. `beside`: the door's own chip for this address is on screen
    beside the link (the key setup, the tour), so the note points at it and
    carries no second one. Pure props, for the SSR rows; the page's own click
    stays off it, so the address can be selected. */
export function LinkNoteRow({
  url,
  onClose,
  beside = false,
}: {
  url: string
  onClose: (from: NoteEdge) => void
  beside?: boolean
}) {
  return (
    <div className="link-note" onClick={(e) => e.stopPropagation()}>
      <span className="link-note-text" role="status">
        {beside ? LINK_NOT_OPENED_BESIDE : LINK_NOT_OPENED}{' '}
        <span className="link-addr">
          {addressParts(url).map((part, i) => (
            <Fragment key={i}>
              {i > 0 && <wbr />}
              {part}
            </Fragment>
          ))}
        </span>
      </span>
      <span className="link-note-acts">
        {!beside && <CopyLinkChip url={url} what={siteOf(url)} />}
        <Button
          variant="chip"
          size="sm"
          onClick={(e) => onClose(e.currentTarget)}
          aria-label="ok, close the link note"
        >
          ok
        </Button>
      </span>
    </div>
  )
}

/** The note's spot at one place: it shows the note when the link clicked sat
    there, and takes the note with it when the place goes (a closed dialog, the
    chat left for Settings), so it never shows up later out of context.
    `door`: the address the place's own copy chip copies, while that chip is
    on screen; a note for that same address points at it. */
export function LinkNoteSlot({ place, door }: { place: LinkPlace; door?: string }) {
  const note = useLinkNotice()
  useEffect(() => () => clearLinkNoticeAt(place), [place])
  if (note?.place !== place) return null
  return (
    <LinkNoteRow
      key={note.url}
      url={note.url}
      onClose={closeLinkNote}
      beside={door !== undefined && door === note.url}
    />
  )
}
