/* The backup side MEW needs only now and then, in a chunk of its own, off
   main (#291 J7, PERF 16). hydrate starts it once the week is on screen, and
   whatever needs it waits on that one load (store.ts, the backupCare loader).
   It holds what MEW says about this device's copy and its backups
   (backupLines), Settings' restore picker, the dated copy a held backup
   writes, and DS-1's answers to the restore offer ("bring it back", "start
   fresh", and "try again now" on a backup that did not open). When it does
   not arrive, the offer stays open as it is and the reload line says what
   brings it.

   What stays in main, beside the write keeper: the keeper's lines and the
   open-failed line (heldLines), "download a copy" (the web's one way out
   while writes are refused, which a reload would drop), the put-back of a
   cleared copy (its writes never wait on a chunk; only its line does), the
   offer itself, the hold on the disk while it is open, and the copy kept
   before the next write (settleKeep), which the backup timer and the
   window's close use. */

import { backupPath, hasBackup, keepBackup, readBackup, writeBackup } from '../adapters/desktop'
import { logger } from '../adapters/logger'
import type { Settings } from '../domain/types'
import { backupLines } from './backupLines'
import type { ImportOutcome } from './store'

export { backupLines }

const log = logger.withContext('store')

/** Settings' restore picker (DATA-SAFETY m2): the line for a file that does
    not come back, said where the tap was, or null once it is restored. A
    restore is one transaction, so the week stays whole. `restore` is the
    store's restore of a backup; `openFailed` says a restore landed and its
    read-back failed, when the screen's own line speaks instead. */
export async function pickedFile(
  text: string | null,
  restore: (json: string) => Promise<unknown>,
  openFailed: () => boolean
): Promise<string | null> {
  if (text === null) return backupLines.restoreUnopened
  try {
    JSON.parse(text)
  } catch {
    return backupLines.restoreUnread
  }
  try {
    /* JSON that holds no MEW backup changes nothing (restore safety M4) */
    return (await restore(text)) === 'not-a-backup' ? backupLines.restoreUnread : null
  } catch (err) {
    if (openFailed()) return null
    log.warn('restore/file', { note: 'the week stays as it is' }, err)
    return backupLines.restoreFailed
  }
}

/** DS-1 ruling 7: while mew-backup.json waits to be kept, today's dated copy
    keeps the week on disk. The one this profile wrote at an earlier start
    today (`own`, kept with the hold) is its own, so a restart rewrites it
    (round 2, R2). The shell answers with the name it wrote: gives that
    name and its display path, or null. */
export async function datedCopy(
  json: () => Promise<string>,
  own: string | undefined
): Promise<{ path: string; file: string } | null> {
  const file = await writeBackup(await json(), { datedOnly: true, own })
  return typeof file === 'string' ? { path: backupPath(file), file } : null
}

/** What the answers use of the store (store.ts, offerDoor). */
export interface OfferDoor {
  /** mew-backup.json, the file every backup writes */
  latest: string
  /** the file the open offer names (settings.backupOffer) */
  offered(): string | undefined
  /** the backup the offer read and holds, and holding another, or none */
  held(): string | null
  hold(json: string | null): void
  /** machine settings, set in the store and on disk before the answer goes on */
  save(patch: Pick<Settings, 'backupHold' | 'backupOffer'>): Promise<unknown>
  queueBackup(): void
  /** a line in chat, and the offer's card (with `retry`, "try again now") */
  say(body: string): void
  offer(body: string, retry?: boolean): void
  /** the store's restore of a backup */
  restore(json: string): Promise<ImportOutcome>
  /** keep mew-backup.json under a dated name, then lift the hold */
  settleKeep(): Promise<'kept' | 'gone' | 'unread' | 'refused'>
  /** G1: the restore waits for its way back; the offer stays as it was, and
      its card says why */
  waits(outcome: ImportOutcome): void
}

/** The owner's answer to the restore offer: `accept` ("bring it back"),
    `decline` ("start fresh") or `retry` ("try again now"). Resolves once the
    answer is done and said. */
export function answerOffer(action: string, door: OfferDoor): Promise<void> {
  return action === 'accept' ? accept(door) : action === 'decline' ? decline(door) : retry(door)
}

/* DS-1: the backup the offer read and held; after a restart, the file the
   offer names (settings.backupOffer), which nothing has written since the
   offer */
async function accept(door: OfferDoor): Promise<void> {
  const file = door.offered() ?? door.latest
  const latest = file === door.latest
  const json = door.held() ?? (await readBackup(file))
  if (json === null) {
    if (!(await hasBackup(file))) {
      await door.save({ backupHold: undefined, backupOffer: undefined })
      door.queueBackup()
      door.say(backupLines.gone(backupPath(file)))
      return
    }
    /* the file is there and did not open just now: it stays as it is, and
       the offer stays owed until it opens */
    if (latest) await door.save({ backupHold: 'keep' })
    door.offer(backupLines.outOfReach(backupPath(file), latest), true)
    return
  }
  try {
    /* a file that holds no MEW backup takes the catch's path: the file
       kept, the offer answered, one line naming the file (the restore posts
       nothing for it) */
    const outcome = await door.restore(json)
    if (outcome === 'not-a-backup') throw new Error('the offered file is not a MEW backup')
    /* another tab writes now (task 77): the offer is its to answer, and
       this tab's line says so */
    if (outcome === 'not-here') return
    if (outcome !== 'restored') {
      /* G1: the restore waits for its way back; the offer stays as it was,
         with the backup it read, and its card says why */
      door.hold(json)
      door.waits(outcome)
      return
    }
    door.hold(null)
  } catch (err) {
    log.warn('backup/restore', { note: 'the backup stays on disk as it is' }, err)
    door.hold(null)
    /* the file stays; mew-backup.json is kept under a dated name before any
       next backup */
    await door.save({
      ...(latest ? { backupHold: 'keep' as const } : {}),
      backupOffer: undefined,
    })
    door.say(backupLines.otherThanBackup(backupPath(file), latest))
  }
}

async function decline(door: OfferDoor): Promise<void> {
  const file = door.offered() ?? door.latest
  if (file !== door.latest) {
    /* the offer's backup is a kept copy already, and stays one */
    door.hold(null)
    await door.save({ backupOffer: undefined })
    door.say(backupLines.freshStaysKept(backupPath(file)))
    return
  }
  const json = door.held() ?? (await readBackup())
  if (json === null && !(await hasBackup())) {
    await door.save({ backupHold: undefined, backupOffer: undefined })
    door.queueBackup()
    return
  }
  await door.save({ backupHold: 'keep', backupOffer: undefined })
  const where = json === null ? null : await keepBackup(json)
  if (where) {
    door.hold(null)
    await door.save({ backupHold: undefined })
    door.queueBackup()
    door.say(backupLines.freshKeptAs(where))
  } else door.say(backupLines.freshCopyNext(backupPath()))
}

/* DS-1: "try again now" on a backup that did not open */
async function retry(door: OfferDoor): Promise<void> {
  const file = door.offered() ?? door.latest
  if (file !== door.latest) {
    const json = await readBackup(file)
    if (json !== null) {
      door.hold(json)
      door.offer(backupLines.opened(backupPath(file)))
    } else if (await hasBackup(file))
      door.offer(backupLines.stillOutOfReach(backupPath(file), false), true)
    else {
      await door.save({ backupOffer: undefined })
      door.say(backupLines.gone(backupPath(file)))
    }
    return
  }
  const kept = await door.settleKeep()
  if (kept === 'unread') door.offer(backupLines.stillOutOfReach(backupPath(), true), true)
  else if (kept === 'refused')
    /* it opens; the copy waits for the disk, and the offer does not */
    door.offer(backupLines.openedCopyWaits(backupPath()))
  else {
    if (kept === 'gone') door.say(backupLines.gone(backupPath()))
    door.queueBackup()
  }
}

/** Task 77 (H8): a way-back line's words in a tab that holds no copy of its
    way back (on the web the copy is in the memory of the tab that made it).
    store.ts's wayBackHere keeps the chips this tab serves; `gone` names the
    kinds it does not, and `kept` is main's own wording of each sentence. */
export function wayBackBody(
  body: string,
  gone: { bring: boolean; ask: boolean; restore: boolean },
  kept: { tab: string; ask: string }
): string {
  const l = backupLines
  if (gone.bring) body = body.replace(kept.tab, l.tabKeptThere)
  if (gone.ask) body = body.replace(kept.ask, l.askKeptThere)
  if (gone.restore)
    body = body.includes('One tap puts it back')
      ? body.replace('One tap puts it back', l.restoreTapThere)
      : `${body}${l.restoreKeptThere}`
  return body
}
