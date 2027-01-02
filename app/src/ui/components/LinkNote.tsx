import { Fragment, useEffect, useState } from 'react'
import { copySignInLink } from '../../adapters/signInLink'
import {
  addressParts,
  clearLinkNoticeAt,
  closeLinkNote,
  LINK_COPIED,
  LINK_COPY_BY_HAND,
  LINK_NOT_OPENED,
  useLinkNotice,
  type LinkPlace,
  type NoteEdge,
} from '../linkNotice'
import { Button } from '../primitives/Button'

/** A link the desktop app could not hand to the browser, said where it was
    clicked: the words and the address read once (role=status), then "copy
    link", the copy chip #512's sign-in link uses, and "ok" to close. Pure
    props, for the SSR rows; the page's own click stays off it, so the address
    can be selected. */
export function LinkNoteRow({
  url,
  onClose,
  copy = copySignInLink,
}: {
  url: string
  onClose: (from: NoteEdge) => void
  copy?: (url: string) => Promise<boolean>
}) {
  /* the last copy's outcome, for this address */
  const [copied, setCopied] = useState<boolean | null>(null)
  return (
    <div className="link-note" onClick={(e) => e.stopPropagation()}>
      <span className="link-note-text" role="status">
        {LINK_NOT_OPENED}{' '}
        <span className="link-addr">
          {addressParts(url).map((part, i) => (
            <Fragment key={i}>
              {i > 0 && <wbr />}
              {part}
            </Fragment>
          ))}
        </span>
        {copied != null && <> {copied ? LINK_COPIED : LINK_COPY_BY_HAND}</>}
      </span>
      <span className="link-note-acts">
        <button
          type="button"
          className="vis-chip det link-chip"
          onClick={() => void copy(url).then(setCopied)}
        >
          copy link
        </button>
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
    chat left for Settings), so it never shows up later out of context. */
export function LinkNoteSlot({ place }: { place: LinkPlace }) {
  const note = useLinkNotice()
  useEffect(() => () => clearLinkNoticeAt(place), [place])
  if (note?.place !== place) return null
  return <LinkNoteRow key={note.url} url={note.url} onClose={closeLinkNote} />
}
