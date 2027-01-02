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
  /** task 109: "reload MEW" while rows are held and the close journal is
      refused too. On the desktop a copy of its own was written first, which
      the next start offers back; on the web the line says how a downloaded
      copy comes back (review m1) */
  leave: (held: string | null) =>
    held
      ? `Your latest changes live in this window for now, and everything from this window is safe in ${held}, written just now. A reload starts from this device's copy, which is from before them, and the next start offers that file back.`
      : 'Your latest changes live in this window for now: a reload starts from this device\'s copy, which is from before them. Download a copy first, then reload MEW; once this device takes writes again, "restore…" under Backup & restore in Settings brings that copy back.',
  /** task 273: the line's reload, with this window's copy refused on the
      desktop: the page stays, and the line goes on as the web's (leave) */
  refused: "This device refused this window's copy just now, so this page stays open. ",
  /** task 278: after "download a copy", what that copy holds. Task 307,
      RED: today's desktop words stand in, with the file MEW asked for */
  downloaded: (screen: boolean, saved?: { file: string; folder: string }) => {
    const holds = screen
      ? 'what this window shows: the week, captures, the chat on screen, memory and settings'
      : 'this window as it is now, your latest changes included'
    return saved
      ? `I handed the system a copy to save as ${saved.file}, holding ${holds}. Look for it in Downloads before you reload MEW.`
      : `The copy you just downloaded holds ${holds}.`
  },
  /** task 307, RED: today's words stand in */
  copySaved: (file: string, _folder: string) => `I handed the system a copy to save as ${file}.`,
  copyRefused: (_reason: string, _chip: string) => 'I handed the system a copy.',
  copyIn: (file: string, _folder: string) => `Look for ${file} in Downloads.`,
  /** M5: the copy is out of reach at the start; nothing is written to it */
  openFailed:
    'Your week on this device is out of reach just now, so I keep it exactly as it is and write to it once it opens.',
}
