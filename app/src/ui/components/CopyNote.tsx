import { useState } from 'react'
import { revealSavedCopy } from '../../adapters/desktop'
import type { KeptCopy } from '../../adapters/keepCopy'
import { heldLines } from '../../state/heldLines'
import { Button } from '../primitives/Button'

/** A copy Settings' note speaks of: every outcome but the web's download,
    which the browser shows itself. */
export type ShownCopy = Exclude<KeptCopy, { kind: 'downloaded' }>

/** Task 307: Settings' answer to its "download" on the desktop, under the
    button. A saved copy: its name, its folder, the whole path (shown here,
    while the note is on screen, and kept nowhere), and "show in folder". A
    copy handed to the webview's download (the desktop side out): the name and
    where to look. A refused copy: the shell's reason, and the "download"
    above tries again. Pure props with the reveal passed in, for the SSR rows.
    It speaks through CopyNoteSlot's live region. */
export function CopyNote({
  kept,
  reveal = revealSavedCopy,
}: {
  kept: ShownCopy
  reveal?: (file: string) => Promise<void>
}) {
  /* the folder stayed closed: where the copy was saved, in words */
  const [placeOnly, setPlaceOnly] = useState(false)
  if (kept.kind === 'refused')
    return (
      <div className="copy-note" data-copy="refused">
        <span className="copy-note-text">{heldLines.copyRefused(kept.reason, 'download')}</span>
      </div>
    )
  if (kept.kind === 'handed')
    return (
      <div className="copy-note" data-copy="handed">
        <span className="copy-note-text">{heldLines.copyHanded(kept.file)}</span>
      </div>
    )
  return (
    <div className="copy-note" data-copy="saved">
      <span className="copy-note-text">
        {heldLines.copySaved(kept.file, kept.folder)} <span className="copy-path">{kept.path}</span>
        {placeOnly && <> {heldLines.copyIn(kept.file, kept.folder)}</>}
      </span>
      <Button
        variant="chip"
        size="sm"
        onClick={() => void reveal(kept.file).catch(() => setPlaceOnly(true))}
      >
        show in folder
      </Button>
    </div>
  )
}

/** The note's place under Settings' Backup & restore row on the desktop: a
    live region that stays mounted, empty until a copy is asked for, so the
    note that arrives in it is read (review m2), as the page's other status
    lines are. */
export function CopyNoteSlot({
  kept,
  reveal,
}: {
  kept: ShownCopy | null
  reveal?: (file: string) => Promise<void>
}) {
  return (
    <div className="copy-slot" role="status">
      {kept && <CopyNote kept={kept} reveal={reveal} />}
    </div>
  )
}
