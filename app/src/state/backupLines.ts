/* What MEW says about this device's copy of the week and its backups: the
   restore offer of a reinstall (DS-1) and storage trouble (DATA-SAFETY M5,
   M6, m2). Each line says what happened and where the owner's week is, in
   positive words; the ratchet in __tests__/backupLines.test.ts reads every
   line here, so a new one stays positive too. `path` is where a file sits,
   as backupPath() shows it (Documents/MEW/<file>). */

export const backupLines = {
  /* ── DS-1: the backup a reinstall finds, and the answers to its offer ── */
  offer: (when: string) =>
    `found a backup from ${when} in Documents/MEW — want me to bring it back?`,
  /** the offered backup kept under a dated name, and offered from there */
  keptAndOffered: (where: string) =>
    `Your earlier backup is kept as ${where}, and this week's backups go on from here. Want me to bring it back?`,
  /** at the start: the file is there and out of reach (a cloud file still
      offline, a locked file); it is kept as it is, and "try again now" */
  outOfReachAtStart: (path: string) =>
    `Your backup in ${path} is there and out of reach just now, so I keep it exactly as it is and try it again at the next start.`,
  /** a tap on the offer: the file is out of reach; mew-backup.json waits for
      the next start, a kept copy simply stays */
  outOfReach: (path: string, latest: boolean) =>
    latest
      ? `${path} is out of reach just now, so this week stays as it is. I keep that file exactly as it is and try it again at the next start.`
      : `${path} is out of reach just now, so this week stays as it is, and so does that file.`,
  /** "try again now", and the file is still out of reach */
  stillOutOfReach: (path: string, latest: boolean) =>
    latest
      ? `${path} is still out of reach, so it stays as it is, and I try it again at the next start.`
      : `${path} is still out of reach, so it stays as it is.`,
  /** the file has gone from the folder since it was offered */
  gone: (path: string) => `${path} is gone now, so this week stays as it is.`,
  opened: (path: string) => `${path} opened. Want me to bring it back?`,
  /** it opens, and keeping a copy of it waits for the disk */
  openedCopyWaits: (path: string) =>
    `${path} opened. Want me to bring it back? Until then it stays as it is, and I keep a copy of it before I write the next backup.`,
  otherThanBackup: (path: string, latest: boolean) =>
    `That file opened as something other than a MEW backup, so this week stays as it is. The backup stays in ${path}${latest ? ', and I keep a copy of it before I write the next backup' : ''}.`,
  freshStaysKept: (path: string) => `Starting fresh. Your earlier backup stays kept as ${path}.`,
  freshKeptAs: (where: string) => `Starting fresh. Your earlier backup is kept as ${where}.`,
  freshCopyNext: (path: string) =>
    `Starting fresh. Your earlier backup stays in ${path}, and I keep a copy of it before I write the next backup.`,

  /* ── DATA-SAFETY: this device's copy has trouble ── */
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
  /** M6: the copy was cleared under the running app and everything on screen
      went back into it; `folder` is the dated backups' folder on the desktop */
  cleared: (folder: string | null) =>
    `This device's copy of your week was cleared while MEW was open, so I saved everything on screen into it again: the week, captures, memory, settings and the chat on screen.${folder ? ` Older chat stays in your dated backups in ${folder}.` : ''}`,
  /** m2: Settings' restore picker, a file that is not a MEW backup */
  restoreUnread:
    'That file reads as something other than a MEW backup, so your week stays as it is.',
  /** m2: Settings' restore picker, a file that did not read at all (moved,
      or locked while it was picked) */
  restoreUnopened:
    'That file was out of reach just now, so your week stays as it is. Pick it again, or another copy.',
  /** m2: Settings' restore picker, a restore that threw (one transaction) */
  restoreFailed:
    'That restore stopped before it changed anything, so your week stays as it is, and so does the file, ready for another try.',
  /** forward join J2: the copy a way-back chip reads is on disk and reads as
      something other than whole JSON (cut off by a write in place) */
  snapshotOutOfReach: (path: string) =>
    `${path} is out of reach just now, so your week stays as it is, and so does that copy, ready for another try.`,
  /** the same for the copy a put-back kept, read when the next start
      finishes that put-back: the put-back is done, the copy stays put */
  putBackCopyOutOfReach: (path: string) =>
    `What changed since stays in ${path}, out of reach just now.`,
}
