import { useState } from 'react'
import { revealSavedCopy } from '../../adapters/desktop'
import type { KeptCopy } from '../../adapters/keepCopy'
import { heldLines } from '../../state/heldLines'
import { Button } from '../primitives/Button'

/** Task 307: Settings' answer to its "download" on the desktop, under the
    button. A saved copy: its name, its folder, the whole path (shown here,
    while the note is on screen, and kept nowhere), and "show in folder". A
    refused copy: the shell's reason, and the "download" above tries again.
    Pure props with the reveal passed in, for the SSR rows. */
export type ShownCopy = Exclude<KeptCopy, { kind: 'downloaded' }>

export function CopyNote({
  kept,
  reveal = revealSavedCopy,
}: {
  kept: ShownCopy
  reveal?: (file: string) => Promise<void>
}) {
  /* the shell kept no path of this copy: where it is, in words */
  const [placeOnly, setPlaceOnly] = useState(false)
  if (kept.kind === 'handed') return null // red
  if (kept.kind === 'refused')
    return (
      <div className="copy-note" data-copy="refused">
        <span className="copy-note-text" role="status">
          {heldLines.copyRefused(kept.reason, 'download')}
        </span>
      </div>
    )
  return (
    <div className="copy-note" data-copy="saved">
      <span className="copy-note-text" role="status">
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

/* red: the note mounts with its words, as before */
export function CopyNoteSlot({
  kept,
  reveal,
}: {
  kept: ShownCopy | null
  reveal?: (file: string) => Promise<void>
}) {
  return kept ? <CopyNote kept={kept} reveal={reveal} /> : null
}
