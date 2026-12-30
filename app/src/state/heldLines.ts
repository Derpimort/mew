/* What MEW says while this device's copy of the week is in trouble: the write
   keeper's two lines (DATA-SAFETY M5) and the line a copy that did not open
   shows in place of the week. They stay in main, beside the keeper: a copy in
   trouble is never waiting on a chunk to say so. Every other line about the
   copy and its backups rides a chunk of its own (backupCare). The ratchet in
   __tests__/backupLines.test.ts reads these too, so they stay positive. */

export const heldLines = {
  /** M5: the retries keep failing; on the desktop the backup holds the window */
  held: (backup: string | null) =>
    `Your latest changes are held in this window, and I keep writing them to this device every half minute. ${
      backup
        ? `Everything from this window is safe in ${backup}, written just now.`
        : 'Keep MEW open, or download a copy now.'
    }`,
  /** M5: everything held has landed */
  saved: 'Saved: everything from this window is on this device now.',
  /** M5: the copy is out of reach at the start; nothing is written to it */
  openFailed:
    'Your week on this device is out of reach just now, so I keep it exactly as it is and write to it once it opens.',
}
