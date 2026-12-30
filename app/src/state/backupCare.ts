/* PERF 16 (task 135): DS-1's answers to the restore offer ("bring it back",
   "start fresh", and "try again now" on a backup that did not open) and what
   they say, in a chunk of their own, off main. The offer is on screen only on
   the desktop, after a first start found a backup there, so on the desktop
   hydrate starts this chunk in its one wait, and a tap before it is in waits
   on that one load (store.ts, the backupCare loader and nudgeAction). When it
   does not arrive, the offer stays open as it is and the reload line says
   what brings it.

   What stays in main: the offer itself, the hold on the disk while it is
   open, and the copy kept before the next write (settleKeep), which the
   backup timer and the window's close use. */

import { backupPath, hasBackup, keepBackup, readBackup } from '../adapters/desktop'
import { logger } from '../adapters/logger'
import type { Settings } from '../domain/types'
import type { ImportOutcome } from './store'

const log = logger.withContext('store')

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
      door.say(`${backupPath(file)} holds no backup now, so this week stays as it is.`)
      return
    }
    /* the file is there and did not open just now: it stays as it is, and
       the offer stays owed until it opens */
    if (latest) await door.save({ backupHold: 'keep' })
    door.offer(
      latest
        ? `${backupPath(file)} did not open just now, so this week stays as it is. I keep that file as it is and write nothing over it, and I try it again at the next start.`
        : `${backupPath(file)} did not open just now, so this week stays as it is. That file stays as it is.`,
      true
    )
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
    door.say(
      `That file opened as something other than a MEW backup, so this week stays as it is. The backup stays in ${backupPath(file)}${latest ? ', and I keep a copy of it before I write the next backup' : ''}.`
    )
  }
}

async function decline(door: OfferDoor): Promise<void> {
  const file = door.offered() ?? door.latest
  if (file !== door.latest) {
    /* the offer's backup is a kept copy already, and stays one */
    door.hold(null)
    await door.save({ backupOffer: undefined })
    door.say(`Starting fresh. Your earlier backup stays kept as ${backupPath(file)}.`)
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
    door.say(`Starting fresh. Your earlier backup is kept as ${where}.`)
  } else
    door.say(
      `Starting fresh. Your earlier backup stays in ${backupPath()}, and I keep a copy of it before I write the next backup.`
    )
}

/* DS-1: "try again now" on a backup that did not open */
async function retry(door: OfferDoor): Promise<void> {
  const file = door.offered() ?? door.latest
  if (file !== door.latest) {
    const json = await readBackup(file)
    if (json !== null) {
      door.hold(json)
      door.offer(`${backupPath(file)} opened. Want me to bring it back?`)
    } else if (await hasBackup(file))
      door.offer(`${backupPath(file)} still did not open, so it stays as it is.`, true)
    else {
      await door.save({ backupOffer: undefined })
      door.say(`${backupPath(file)} holds no backup now, so this week stays as it is.`)
    }
    return
  }
  const kept = await door.settleKeep()
  if (kept === 'unread')
    door.offer(
      `${backupPath()} still did not open, so it stays as it is, and I try it again at the next start.`,
      true
    )
  else if (kept === 'refused')
    /* it opens; the copy waits for the disk, and the offer does not */
    door.offer(
      `${backupPath()} opened. Want me to bring it back? Until then it stays as it is, and I keep a copy of it before I write the next backup.`
    )
  else {
    if (kept === 'gone')
      door.say(`${backupPath()} holds no backup now, so this week stays as it is.`)
    door.queueBackup()
  }
}
