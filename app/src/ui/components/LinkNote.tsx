import { useEffect } from 'react'
import {
  clearLinkNotice,
  clearLinkNoticeAt,
  LINK_NOT_OPENED,
  useLinkNotice,
  type LinkPlace,
} from '../linkNotice'
import { Button } from '../primitives/Button'

/** red first: the earlier row, with no copy chip and the earlier name */
export function LinkNoteRow({
  url,
  onClose,
}: {
  url: string
  onClose: () => void
  copy?: (url: string) => Promise<boolean>
}) {
  return (
    <div className="link-note" onClick={(e) => e.stopPropagation()}>
      <span className="link-note-text" role="status">
        {LINK_NOT_OPENED} <span className="link-addr">{url}</span>
      </span>
      <Button variant="chip" size="sm" onClick={onClose} aria-label="close the link note">
        ok
      </Button>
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
  return <LinkNoteRow key={note.url} url={note.url} onClose={clearLinkNotice} />
}
