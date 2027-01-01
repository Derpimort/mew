/* The backup side MEW needs only now and then, in a chunk of its own, off
   main (#291 J7, PERF 16). hydrate starts it once the week is on screen, and
   whatever needs it waits on that one load (store.ts, the backupCare loader).
   It holds what MEW says about this device's copy and its backups
   (backupLines), Settings' restore picker, the dated copy a held backup
   writes, DS-1's answers to the restore offer ("bring it back", "start
   fresh", and "try again now" on a backup that did not open), and the
   earlier way back a later restore keeps (task 197). When it does not
   arrive, the offer stays open as it is and the reload line says what
   brings it.

   What stays in main, beside the write keeper: the keeper's lines and the
   open-failed line (heldLines), "download a copy" (the web's one way out
   while writes are refused, which a reload would drop), the put-back of a
   cleared copy (its writes never wait on a chunk; only its line does), the
   offer itself, the hold on the disk while it is open, and the copy kept
   before the next write (settleKeep), which the backup timer and the
   window's close use. */

import {
  backupPath,
  endHeldCopy,
  hasBackup,
  isTauri,
  keepBackup,
  readBackup,
  readRestoreSnapshot,
  restoreSnapshotPath,
  writeBackup,
  writeRestoreSnapshot,
} from '../adapters/desktop'
import { logger } from '../adapters/logger'
import { dayKey, fmtDow, fmtShortDate, fmtTime } from '../domain/time'
import type { ChatChoice, ChatMessage, PrefPayload, Settings } from '../domain/types'
import type { StoragePort } from '../adapters/storage'
import { brainRecordsOn, type BrainSync } from './brainSync'
import { prefKey } from '../domain/prefMerge'
import { backupLines } from './backupLines'
import { heldLines } from './heldLines'
import type { BrainSent, ImportOutcome, RestoreSnapshot } from './store'

export { backupLines }

/** The line a device that keeps refusing writes posts. */
export function storageNudge(
  written: string | null,
  id: string,
  ts: number,
  mark: (id: string) => void
): ChatMessage {
  mark(id)
  return {
    id,
    role: 'nudge',
    body: heldLines.held(written),
    ts,
    nudgeType: 'storage',
    nudgeLabel: 'saving',
    actions: written
      ? [{ id: 'folder', label: 'open the folder', kind: 'secondary' }]
      : [{ id: 'download', label: 'download a copy', kind: 'primary' }],
  }
}

type BackupLineWords = typeof backupLines
type RestoreNudge = (body: string, retry?: boolean) => ChatMessage

/** The start's backup offer, with the store's settings and posting doors. */
export async function offerBackupAtStart(d: {
  ready: () => Promise<boolean>
  save: (patch: Partial<Pick<Settings, 'backupHold' | 'backupOffer'>>) => Promise<unknown>
  held: (json: string) => void
  latest: () => Promise<string | null>
  say: (make: (lines: BackupLineWords) => ChatMessage) => Promise<unknown>
  nudge: RestoreNudge
}): Promise<void> {
  if (!(await d.ready())) {
    await d.save({ backupHold: 'keep' })
    return
  }
  const json = await readBackup()
  if (json === null) {
    if (await hasBackup()) {
      await d.save({ backupHold: 'keep' })
      await d.say((l) => d.nudge(l.outOfReachAtStart(backupPath()), true))
    } else await d.save({ backupHold: undefined, backupOffer: undefined })
    return
  }
  d.held(json)
  const when = (await d.latest()) ?? 'earlier'
  await d.say((l) => d.nudge(l.offer(when)))
}

/** The backup queue, with the store's current write and seat. */
export class BackupQueue {
  private importsLanding = 0
  private backupAfterLanding = false
  private backupsUnderWay = 0
  private queue: Promise<unknown> = Promise.resolve()
  private idle: (() => void)[] = []
  private d: {
    following: () => boolean
    writeNow: () => Promise<string | null>
  }

  constructor(d: { following: () => boolean; writeNow: () => Promise<string | null> }) {
    this.d = d
  }

  underWay(): number {
    return this.backupsUnderWay
  }

  async whileLanding<T>(run: () => Promise<T>): Promise<T> {
    this.importsLanding++
    try {
      return await run()
    } finally {
      this.importsLanding--
      if (!this.importsLanding && this.backupAfterLanding) {
        this.backupAfterLanding = false
        void this.backupToDisk()
          .catch((err: unknown) =>
            log.warn('backup/write', { note: 'will retry on the next change' }, err)
          )
          .finally(() => this.landed())
      }
    }
  }

  private afterLanding(): null {
    if (!this.backupAfterLanding) this.backupsUnderWay++
    this.backupAfterLanding = true
    return null
  }

  private landed(): void {
    if (--this.backupsUnderWay) return
    const waiting = this.idle
    this.idle = []
    for (const done of waiting) done()
  }

  backupsLanded(): Promise<void> {
    return this.backupsUnderWay ? new Promise((done) => this.idle.push(done)) : Promise.resolve()
  }

  async backupToDisk(): Promise<string | null> {
    if (!isTauri() || this.d.following()) return null
    if (this.importsLanding) return this.afterLanding()
    this.backupsUnderWay++
    const write = this.queue.then(() =>
      this.d.following() ? null : this.importsLanding ? this.afterLanding() : this.d.writeNow()
    )
    this.queue = write.catch(() => undefined)
    try {
      return await write
    } finally {
      this.landed()
    }
  }
}

export type Landing = { keep: boolean; dated: string | undefined } | 'put-back'

/** The backup side of an import that landed. */
export async function landTables(
  landing: Landing,
  d: {
    imported?: () => Promise<void>
    stillSeated: () => Promise<boolean>
    holdDropped: () => void
    unshown: () => boolean
    importing: (on: boolean) => void
    hydrate: () => Promise<unknown>
    held: () => void
    settings: () => Settings
    chat: () => ChatMessage[]
    save: (
      patch: Partial<Pick<Settings, 'backupHold' | 'backupOffer' | 'backupKept' | 'backupDated'>>
    ) => Promise<unknown>
    resolve: (id: string, answer: string) => void
  }
): Promise<void> {
  try {
    if (d.imported) await d.imported()
  } finally {
    if (!(await d.stillSeated())) d.holdDropped()
    else {
      if (d.unshown()) {
        d.importing(true)
        try {
          await d.hydrate()
        } finally {
          d.importing(false)
        }
      }
      d.held()
      const machine = d.settings()
      if (landing === 'put-back') {
        if (machine.backupKept) await d.save({ backupKept: undefined })
      } else {
        const hold = landing.keep ? ('keep' as const) : undefined
        const dated = landing.keep ? landing.dated : undefined
        if (
          machine.backupHold !== hold ||
          machine.backupOffer !== undefined ||
          machine.backupKept !== undefined ||
          machine.backupDated !== dated
        )
          await d.save({
            backupHold: hold,
            backupOffer: undefined,
            backupKept: undefined,
            backupDated: dated,
          })
      }
      if (landing !== 'put-back' || !d.settings().backupOffer)
        for (const m of d.chat())
          if (m.nudgeType === 'restore' && !m.resolved && m.actions?.length)
            d.resolve(m.id, 'answered by the data brought back')
    }
  }
}

type PutBackCopy =
  | { id: string; changed: boolean; at: false | 'tab' | 'memory' | string }
  | 'unread'
  | 'waiting'
  | null

/** Finish a put-back whose import landed. */
export async function endPutBack(
  id: string,
  kept: boolean,
  snap: Pick<RestoreSnapshot, 'brainSent' | 'had'> | null,
  late: boolean,
  d: {
    seated: () => boolean
    settings: () => Settings
    chat: () => ChatMessage[]
    latest: string
    records: BrainSync
    stopReplays: () => Promise<boolean>
    takeBack: (sent: readonly BrainSent[], had?: readonly PrefPayload[] | null) => void
    mine: { sent: BrainSent[]; had?: readonly PrefPayload[] | null } | null
    clearMine: () => void
    refresh: () => void
    tick: () => void
    lineId: (kind: string, id: string) => string
    copy: (id: string) => Promise<PutBackCopy>
    line: (kept: boolean, aside?: false | 'tab' | 'memory' | string) => string
    lateLine: (chip: string) => string
    mew: (body: string) => ChatMessage
    choices: (body: string, choices: ChatChoice[]) => ChatMessage
    bringBack: (id: string) => ChatChoice
    post: (msg: ChatMessage) => void
    keepSince: (asideId: string, at: number, msg: string) => void
    said: (id: string) => Promise<unknown>
    offerOn: (file: string) => boolean
    say: (make: (lines: BackupLineWords) => ChatMessage, settled?: string) => Promise<unknown>
    nudge: RestoreNudge
    backup: () => Promise<string | null>
  }
): Promise<void> {
  if (!d.seated()) return
  const p = brainRecordsOn() ? await d.records.putBackState() : null
  if (p?.id === id) {
    if (p.stage === 'planned') await d.records.putBackImported()
    await d.records.finishPutBack()
  }
  if (!d.seated()) return
  if (!kept) {
    const stopped = await d.stopReplays()
    if (!d.seated()) return
    const sent = snap?.brainSent ?? []
    const here = d.mine?.sent ?? []
    const all = [...sent, ...here.filter((x) => !sent.some((y) => prefKey(y) === prefKey(x)))]
    d.takeBack(all, snap?.had ?? d.mine?.had)
    if (!all.length && stopped && !brainRecordsOn()) d.refresh()
  }
  d.clearMine()
  d.tick()
  const said = d.lineId('said', id)
  if (!d.chat().some((m) => m.id === said)) {
    const copy = await d.copy(id)
    if (copy === 'waiting' || !d.seated()) return
    const line =
      copy === 'unread'
        ? d.mew(
            `${d.line(kept)} ${backupLines.putBackCopyOutOfReach(restoreSnapshotPath('put-back'))}`
          )
        : copy.changed
          ? d.choices(`${d.line(kept, copy.at)}${late ? d.lateLine('bring it back') : ''}`, [
              d.bringBack(copy.id),
            ])
          : d.mew(d.line(kept))
    d.post({ ...line, id: said })
    if (copy !== 'unread' && copy.changed) d.keepSince(copy.id, line.ts, said)
  }
  await d.said(id)
  const offer = d.settings().backupOffer
  if (offer && offer !== d.latest && !d.offerOn(offer))
    await d.say((l) => d.nudge(l.keptAndOffered(backupPath(offer))), 'kept as a dated copy')
  if (d.settings().backupHold === 'keep')
    void d
      .backup()
      .catch((err: unknown) =>
        log.warn('backup/write', { note: 'will retry on the next change' }, err)
      )
}

const log = logger.withContext('store')

/** A way back's copy as a tab holds it: its id, and the copy itself. */
type Copy = { id: string; json: string }
/** Task 197: the two copies this tab holds (store.ts MewState): the last
    restore's, and the one kept before it */
type HeldCopies = { restoreSnapshot: Copy | null; restoreEarlier: Copy | null }
/* store.ts's chip for a restore's way back, by the copy's id (PUT_BACK) */
const PUT_BACK = 'put-back-'
const EARLIER = 'put back the earlier copy'

/** Task 197: while an earlier restore's way back is still offered (a chip
    for it is in `chat`, the whole stored chat), a later restore keeps it
    beside its own before it writes anything: under its own name on the
    desktop (SNAPSHOT_FILE.earlier), in this tab's memory on the web. It
    goes when its offer does: its put-back lands (the import takes its chips
    with the chat), or its chips leave the chat; on the web, also with the
    tab, as every way back there. Of three in a row, the middle copy goes
    with the third, as an unanswered way back went before. With brain
    records on (`brought`), what the last restore brought is kept for it
    too, so its put-back lets go of every restore's pages since. `get` and
    `set` are the store's own, for the copies this tab holds. Gives the
    words and the chip for the later restore's line; null when none is
    offered; false when the copy could not be kept (the disk took none, or
    MEW's desktop side is out), and the restore then waits, as for its own.
    Task 272: the copies are read, and the earlier one written, in `line`,
    the one every write of the way back goes in (store.ts inRestoreLine),
    so a write of the last copy already in it lands first. */
export async function keepEarlier(
  chat: readonly ChatMessage[] | undefined,
  get: () => HeldCopies,
  set: (held: { restoreEarlier: Copy }) => void,
  brought: ((id: string) => Promise<void>) | false,
  line: <T>(step: () => Promise<T>) => Promise<T>
): Promise<{ words: string; choices: ChatChoice[] } | null | false> {
  const offered = new Set(
    (chat ?? []).flatMap((m) =>
      (m.choices ?? []).flatMap((c) =>
        c.id.startsWith(PUT_BACK) ? [c.id.slice(PUT_BACK.length)] : []
      )
    )
  )
  /* a copy and its id, held here or read from its file; one that does not
     parse is no way back (its tap says so), and it is replaced as before */
  const copyOf = async (which: 'restore' | 'earlier'): Promise<Copy | null> => {
    const json =
      get()[which === 'restore' ? 'restoreSnapshot' : 'restoreEarlier']?.json ??
      (await readRestoreSnapshot(which))
    try {
      const id =
        json && (JSON.parse(json) as { restoreSnapshot?: { id?: string } }).restoreSnapshot?.id
      return json && id ? { id, json } : null
    } catch {
      return null
    }
  }
  try {
    const keep = await line(async () => {
      const last = offered.size ? await copyOf('restore') : null
      /* the kept copy is read only when a chip offers a copy the last one
         is not, so a file the chat no longer offers never holds a restore up */
      const kept = [...offered].some((o) => o !== last?.id) ? await copyOf('earlier') : null
      const keep = kept && offered.has(kept.id) ? kept : last && offered.has(last.id) ? last : null
      if (keep && keep === last) {
        if ((await writeRestoreSnapshot(keep.json, 'earlier')) === false) return false
        set({ restoreEarlier: keep })
      }
      return keep
    })
    if (keep === false) return false
    /* on the web a copy lives in the tab that made it (task 77, H8): one
       offered that this tab does not hold went with a reload, or stays in
       a tab this one took the seat from, and a tab cannot tell the two
       apart. This restore takes the place of that way back, and its line
       says so (review m1) */
    if (!keep)
      return isTauri() || !offered.size ? null : { words: backupLines.earlierReplaced, choices: [] }
    /* one the ledger does not take leaves the brain's part as a restore
       made while the brain is out leaves it */
    if (brought)
      await brought(keep.id).catch((err: unknown) =>
        log.warn('restore/earlier', { note: 'its brain pages may stay' }, err)
      )
    return {
      words: backupLines.earlierKept(isTauri() ? restoreSnapshotPath('earlier') : null),
      choices: [{ id: `${PUT_BACK}${keep.id}`, label: EARLIER, reply: EARLIER, lasting: true }],
    }
  } catch {
    return false
  }
}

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

/** What the held copy's answers use of the store (store.ts, heldDoor). */
export interface HeldDoor {
  /** a line in chat */
  say(body: string): void
  /** the store's restore of a backup, with its way back */
  restore(json: string): Promise<ImportOutcome>
  /** G1: the restore waits for its way back, and says why */
  waits(outcome: ImportOutcome): void
}

/** Task 109 (review round 3, n1): when a held copy was written, from the
    `heldAt` first in the file (store.ts heldStamped), or null when it holds
    none. The start offers the copies by it, the newest first: a name an
    answered copy freed is taken again, so the name's order is not the
    writing order. */
export function heldAt(json: string | null): number | null {
  const at = /^\{"heldAt":(\d+)[,}]/.exec(json ?? '')
  return at ? Number(at[1]) : null
}

/** Task 109 (review round 2, m1): when a held copy was written, for its
    offer: "today 9:00", or "Wed Dec 30 14:05" on another day. The time is
    the copy's `heldAt`; a copy that holds none names the day in its name
    ("today", "Wed Dec 30"). */
export function heldWhen(json: string | null, file: string, now: number): string {
  const today = dayKey(new Date(now))
  const day = (key: string) => (key === today ? 'today' : `${fmtDow(key)} ${fmtShortDate(key)}`)
  const at = heldAt(json)
  if (at != null) {
    const written = new Date(at)
    return `${day(dayKey(written))} ${fmtTime(written.getHours() * 60 + written.getMinutes())}`
  }
  const named = /-held-(\d{4}-\d{2}-\d{2})/.exec(file)
  return named ? day(named[1]) : 'an earlier start'
}

/** Task 109 (review M1): the answer to a start's offer of a copy a reload's
    line kept (`file`, in Documents/MEW): `accept` ("bring them back")
    restores it, and once that lands the copy takes a kept name; `keep`
    ("keep it in the folder") gives it a kept name now. A kept name is one
    no start offers. A restore that does not land, or a rename that does
    not, leaves the copy as it is, and the next start offers it again. */
export async function answerHeld(action: string, file: string, door: HeldDoor): Promise<void> {
  const path = backupPath(file)
  if (action === 'keep') {
    const kept = await endHeldCopy(file)
    door.say(kept ? backupLines.heldKept(backupPath(kept)) : backupLines.heldStays(path))
    return
  }
  const json = await readBackup(file)
  if (json === null) {
    door.say((await hasBackup(file)) ? backupLines.heldStays(path) : backupLines.gone(path))
    return
  }
  let outcome: ImportOutcome
  try {
    outcome = await door.restore(json)
  } catch (err) {
    log.warn('backup/held', { note: 'the copy stays, offered again at the next start' }, err)
    door.say(backupLines.heldStays(path))
    return
  }
  /* another tab writes now (task 77): the copy is its to bring back */
  if (outcome === 'not-here') return
  if (outcome === 'restored') {
    /* review round 2 (n1): a rename that did not land leaves the held name,
       which the next start offers again: the line says so */
    if (!(await endHeldCopy(file))) door.say(backupLines.heldStays(path))
    return
  }
  if (outcome === 'copy-waits' || outcome === 'needs-reload') door.waits(outcome)
  door.say(backupLines.heldStays(path))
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
