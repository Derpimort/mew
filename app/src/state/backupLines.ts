/* What MEW says about this device's copy of the week and its backups: the
   restore offer of a reinstall (DS-1) and storage trouble (DATA-SAFETY M5,
   M6, m2). Each line says what happened and where the owner's week is, in
   positive words; the ratchet in __tests__/backupLines.test.ts reads every
   line here, so a new one stays positive too. `path` is where a file sits,
   as backupPath() shows it (Documents/MEW/<file>).

   These ride the backup chunk (#291 J7, backupCare.ts): hydrate starts it
   once the week is on screen, and every line waits for it (store.ts,
   backupCare.load, its one firstUse loader). The lines the write keeper and a failed open say live in
   main (heldLines.ts), so a copy in trouble never waits on a chunk to say so. */

export const backupLines = {
  /* ── task 109: the copy a reload's line kept, offered at each start ── */
  heldOffer: (path: string, when: string) =>
    `Your changes from ${when} are kept in ${path}. Bringing them back restores that copy, with a way back to this one.`,
  /** "keep it in the folder": renamed, so no start offers it again */
  heldKept: (path: string) => `Kept in the folder as ${path}.`,
  /** a restore that did not land, or a rename that did not: the copy stays */
  heldStays: (path: string) =>
    `${path} stays in the folder as it is, and the next start offers it again.`,
  /* ── DS-1: the backup a reinstall finds, and the answers to its offer ── */
  offer: (when: string) =>
    `found a backup from ${when} in Documents/MEW — want me to bring it back?`,
  /** the offered backup kept under a dated name, and offered from there */
  keptAndOffered: (where: string) =>
    `Your earlier backup is kept as ${where}, and this week's backups go on from here. Want me to bring it back?`,
  /** task 113, R2: kept under a dated name once an import answered the
      offer it was owed to */
  kept: (where: string) =>
    `Your earlier backup is kept as ${where}, and this week's backups go on from here.`,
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

  /* ── DATA-SAFETY: this device's copy had trouble ── */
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
  /** task 305: a way back's copy on disk that reads as something other than
      whole JSON reads the same at every start, so its restore stays. Said
      once per file, as the chips that read it end; the file stays as it is.
      `earlier`: the copy from before the earlier of two restores. `brain`:
      this device's rules go to the brain again (its replay read that copy
      first, and the restore's file held it) */
  snapshotUnparsed: (path: string, earlier: boolean, brain: boolean) =>
    `The way back from your ${earlier ? 'earlier' : 'last'} restore has ended: the copy I kept from before it reads as something other than a MEW copy. It stays untouched in ${path}${brain ? ', and your rules go to your brain again' : ''}.`,
  /** the same for the copy a put-back kept, read when the next start
      finishes that put-back: the put-back is done, the copy stays put */
  putBackCopyOutOfReach: (path: string) =>
    `What changed since stays in ${path}, out of reach just now.`,

  /* ── task 77 (H8): on the web a way back's copy is in the memory of the tab
     that made it; another tab shows its line in these words, with no chip ── */
  /** a put-back line's sentence about what it set aside */
  tabKeptThere:
    ' What changed since is kept in the tab where you put it back, until that tab is reloaded or closed.',
  /** the ask before a put-back that sets something aside */
  askKeptThere:
    ', until the tab where you restored it is reloaded or closed, and one tap there brings it back.',
  /** a restore's line: its one tap, and where its way back is */
  restoreTapThere: 'One tap in the tab where you restored it puts it back',
  restoreKeptThere:
    ' Its way back is kept in the tab where you restored it, until that tab is reloaded or closed.',
  /** a way back typed in a tab that holds no copy of it */
  bringBackThere:
    'What the put-back set aside is kept in the tab where you put it back, until that tab is reloaded or closed: one tap there brings it back.',
  putBackThere:
    'The way back from that restore is kept in the tab where you restored it, until that tab is reloaded or closed: one tap there puts it back.',
  /** task 197: a restore made while an earlier one's way back was still
      offered: where the copy from before these restores is (`path` on the
      desktop, null on the web), and its chip */
  earlierKept: (path: string | null) =>
    path
      ? ` What you had before these restores stays in ${path}, and "put back the earlier copy" brings it back.`
      : ' What you had before these restores is kept in the tab where you restored them, until that tab is reloaded or closed, and "put back the earlier copy" there brings it back.',
  /** the same on the web, made in a tab that holds no copy of the earlier
      way back (it went with a reload, or stays in the tab this one took the
      seat from). Where it was kept, in the past tense, and what this tab
      offers: its own way back from this restore. A file written after the
      earlier restore can bring its chip back, and that tab shows it, so the
      line leaves the earlier way back as it stands (review round 2) */
  earlierReplaced:
    ' The earlier restore\'s way back was kept in the tab where you made it; here, "put it back" brings back what you had just before this restore.',
}
