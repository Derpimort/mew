/* The positive-voice ratchet for what MEW says about this device's copy and
   its backups (DS-1, DATA-SAFETY; manager ruling on #291): every line the
   owner reads says what happened and where the week is, with no negation.
   Each line is rendered in every form it takes, and a line added to
   backupLines without its forms here fails the first test, so the ratchet
   cannot fall behind the module. The keeper's lines and the open-failed
   line live in main (heldLines) and are read here too. */

import { describe, expect, it } from 'vitest'
import { NOT_LOADED } from '../firstUse'
import { backupLines } from '../backupLines'
import { heldLines } from '../heldLines'

/** The lane design's regex (positive-voice.test.ts), case-insensitive. */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/gi

const PATH = 'Documents/MEW/mew-backup.json'
const KEPT = 'Documents/MEW/mew-backup-kept-2026-12-30.json'

/* every form each line takes */
const forms: Record<keyof typeof backupLines | keyof typeof heldLines, () => string[]> = {
  offer: () => [backupLines.offer('Tuesday')],
  keptAndOffered: () => [backupLines.keptAndOffered(KEPT)],
  kept: () => [backupLines.kept(KEPT)],
  outOfReachAtStart: () => [backupLines.outOfReachAtStart(PATH)],
  outOfReach: () => [backupLines.outOfReach(PATH, true), backupLines.outOfReach(KEPT, false)],
  stillOutOfReach: () => [
    backupLines.stillOutOfReach(PATH, true),
    backupLines.stillOutOfReach(KEPT, false),
  ],
  gone: () => [backupLines.gone(PATH)],
  opened: () => [backupLines.opened(KEPT)],
  openedCopyWaits: () => [backupLines.openedCopyWaits(PATH)],
  otherThanBackup: () => [
    backupLines.otherThanBackup(PATH, true),
    backupLines.otherThanBackup(KEPT, false),
  ],
  freshStaysKept: () => [backupLines.freshStaysKept(KEPT)],
  freshKeptAs: () => [backupLines.freshKeptAs(KEPT)],
  freshCopyNext: () => [backupLines.freshCopyNext(PATH)],
  held: () => [heldLines.held(PATH), heldLines.held(null)],
  saved: () => [heldLines.saved],
  /* task 109: the reload's line while the close journal is refused too */
  leave: () => [heldLines.leave(PATH), heldLines.leave(null)],
  /* task 273: the line's reload with this window's copy refused, as said */
  refused: () => [heldLines.refused + heldLines.leave(null)],
  /* task 278: after a download, what the copy holds (the export, the screen) */
  downloaded: () => [
    heldLines.downloaded(false),
    heldLines.downloaded(true),
    /* task 282: the desktop window's form, with the name MEW asked for */
    heldLines.downloaded(false, 'mew-backup-2026-12-30.json'),
    heldLines.downloaded(true, 'mew-backup-2026-12-30.json'),
  ],
  heldOffer: () => [
    backupLines.heldOffer(PATH, 'today 9:00'),
    backupLines.heldOffer(PATH, 'Wed Dec 30'),
  ],
  heldKept: () => [backupLines.heldKept(KEPT)],
  heldStays: () => [backupLines.heldStays(PATH)],
  openFailed: () => [heldLines.openFailed],
  cleared: () => [backupLines.cleared('Documents/MEW'), backupLines.cleared(null)],
  restoreUnread: () => [backupLines.restoreUnread],
  restoreUnopened: () => [backupLines.restoreUnopened],
  restoreFailed: () => [backupLines.restoreFailed],
  snapshotOutOfReach: () => [
    backupLines.snapshotOutOfReach('Documents/MEW/mew-backup-before-restore.json'),
    backupLines.snapshotOutOfReach('Documents/MEW/mew-backup-before-put-back.json'),
  ],
  /* task 305: the last restore's copy (with this device's rules going to
     the brain again, and with the brain off), and the earlier one's */
  snapshotUnparsed: () => [
    backupLines.snapshotUnparsed('Documents/MEW/mew-backup-before-restore.json', false, true),
    backupLines.snapshotUnparsed('Documents/MEW/mew-backup-before-restore.json', false, false),
    backupLines.snapshotUnparsed(
      'Documents/MEW/mew-backup-before-earlier-restore.json',
      true,
      false
    ),
  ],
  putBackCopyOutOfReach: () => [
    backupLines.putBackCopyOutOfReach('Documents/MEW/mew-backup-before-put-back.json'),
  ],
  /* task 77 (H8): the words another tab shows for a way back it holds no copy of */
  tabKeptThere: () => [backupLines.tabKeptThere],
  askKeptThere: () => [backupLines.askKeptThere],
  restoreTapThere: () => [backupLines.restoreTapThere],
  restoreKeptThere: () => [backupLines.restoreKeptThere],
  bringBackThere: () => [backupLines.bringBackThere],
  putBackThere: () => [backupLines.putBackThere],
  earlierKept: () => [
    backupLines.earlierKept('Documents/MEW/mew-backup-before-earlier-restore.json'),
    backupLines.earlierKept(null),
  ],
  earlierReplaced: () => [backupLines.earlierReplaced],
}

describe('what MEW says about this device and its backups is positive', () => {
  it('every line in backupLines and heldLines is rendered here', () => {
    expect(Object.keys(forms).sort()).toEqual(
      [...Object.keys(backupLines), ...Object.keys(heldLines)].sort()
    )
  })

  it.each(Object.entries(forms))('%s holds no negation', (_name, render) => {
    for (const line of render()) {
      expect(line.length).toBeGreaterThan(0)
      expect(line.match(NEGATION) ?? []).toEqual([])
    }
  })

  it('task 282: the desktop form names the file MEW asked for and where to look, and never says the copy was downloaded', () => {
    for (const screen of [false, true]) {
      const line = heldLines.downloaded(screen, 'mew-backup-2026-12-30.json')
      expect(line).not.toMatch(/\bdownloaded\b/i)
      expect(line).toContain('save as mew-backup-2026-12-30.json')
      expect(line).toMatch(/Look for it in Downloads before you reload MEW\.$/)
    }
  })

  it('the storage line still says plainly where the changes are and what keeps them', () => {
    expect(heldLines.held(PATH)).toMatch(/held in this window/)
    expect(heldLines.held(PATH)).toContain(PATH)
    expect(heldLines.held(null)).toMatch(/download a copy/)
  })

  it('the line a backup line that did not arrive leaves says a reload brings it, positively', () => {
    expect(NOT_LOADED.backupLines).toMatch(/one reload away: reloading MEW brings/)
    expect(NOT_LOADED.backupLines.match(NEGATION) ?? []).toEqual([])
  })
})
