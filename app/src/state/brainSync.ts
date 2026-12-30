/* Brain sync, the outbox (MEMORY S3): every memory change is saved on the
   device first and reaches the brain as soon as it answers.

   - save/remove write the memory rows and mark their pages dirty in ONE
     local transaction, so a crash can lose neither without the other.
   - The drain renders each due page from the local copy (recordRender.ts) and
     sends it with putRecord. A mark clears only when the brain acknowledged
     the page, and only if no newer change came in while it was in flight.
     Ten quick edits are one mark, so one page.
   - Debounce: 2 s for a rule, 60 s for a day's log, counted from the first
     change (the chat batcher's shape). Backoff after a failed send: 1 s
     doubling to 5 min. A reconnect or the window closing sends what waited,
     debounce or not. A page the brain refuses outright (BrainRejected)
     waits the longest backoff and holds up nothing behind it.
   - Marks are per brain (effectiveBrainKey). If the brain changes mid-drain,
     the drain stops, and the page that was in flight stays marked; the rest
     waits for its own brain to come back.
   - Origins (the EVENT ORIGIN ruling): a new event carries the id of the
     device it was created on (`by`, stamped in the store's logMemory). A day
     or week page holds this device's own rows and rows adopted when their
     origin has no page for that period; a row without `by` predates origins
     and counts as this device's. A rule's page is shared: its newest row
     decides, wherever it was made. A rule whose rows are all gone renders
     retired at the time they went, kept in the ledger.
   - Remote logs join a durable cache through the change-feed cursor. Only
     changed pages are read; a failed read leaves its cursor for a retry and
     does not hold back dirty puts. The production merged read covers days and
     weekly summaries, and one backup follows each changed reconcile.
   - At boot, a page whose render no longer matches what last landed is
     marked again (the safety net). Pages that never landed belong to the
     migration (S6), never to this.
   - A restore replaces the local copy, so what landed before is forgotten:
     every page the restored copy holds goes again, dated by the restore, so
     it is written to match the backup also where the brain's page is newer;
     nothing it lacks is retired (an older backup is never read as rules let
     go).

   Reconcile (MEMORY S4): gbrain is where memory is kept, so an edit made in
   the brain (by the owner or another agent) reaches placement here, and a
   forget made here reaches the brain.
   - It runs when the brain connects, when the window gains focus, every five
     minutes, and before any send that follows a connect. One at a time; a
     brain switch stops it.
   - mew/meta first. Absent: a brain MEW has not moved into (S6's
     migration); a brain absent after this device read it was wiped, and
     starts over from an empty base. A different brainId: the brain was
     reset, so nothing is read as a delete and every page goes again. A
     newer format: this build leaves the brain as it is and says so once.
   - Then the change feed from its cursor, and once a boot from the start
     with deleted pages too (a delete moves no updated_at). Each changed
     rulebook page is read and decided by planReconcile (domain/memorySync):
     the last edit wins, a tie goes to this device, and a fence edited by hand
     is dated by when the brain stored it. This device's side is dated by its
     newest change here, kept in the ledger whichever brain was on: an undo
     or a restore puts back older rows and is still the newest change.
   - What the brain's side wins becomes ordinary local rows, so placement
     reads it like any rule told here; the brainPrefs side cache is not used.
     The store posts one receipt line with "undo that".
   - A page deleted in the brain is a forget here, with undo. The rule's rows
     are kept in the ledger, so a later restore can bring it back. Sending
     to that page again restores it first: a put alone leaves it deleted.
   - A page that does not read (broken JSON, a match edited to name another
     rule, a newer or older MEW's format) is left exactly as it is, named
     once per edit in a note, and never overwritten.

   Behind the switch brainRecords, off: with it off, nothing here runs and the
   store writes memory exactly as before. S6 turns it on.

   This module is the switch and a door: the drain itself (state/brainOutbox,
   with the page codec and the ledger) loads on first use, so first paint
   carries none of it. */

import type { BrainPort } from '../adapters/brain/types'
import type { OutboxLedger } from '../adapters/brain/syncStore'
import type { MemoryEvent } from '../domain/types'

/* The switch. Off until S6 makes it a setting, on by default on desktop. */
let recordsOn = false
export function brainRecordsOn(): boolean {
  return recordsOn
}
export function setBrainRecords(on: boolean): void {
  recordsOn = on
}

export interface BrainSyncDeps {
  /** the ledger; IndexedDB unless a test hands in another. Opened on first
      use, so nothing touches it while the switch is off */
  openLedger?: () => OutboxLedger
  brain: Pick<BrainPort, 'putRecord' | 'getPage' | 'listChanged' | 'restorePage'>
  /** which brain a change is for (effectiveBrainKey) */
  brainKey: () => string
  /** whether that brain is on (a stopped sidecar is off) */
  brainOn: () => boolean
  /** changes whenever the connection does (a new endpoint, the sidecar's
      lifecycle): a reconnect sends what waited without waiting out a backoff */
  link: () => string
  /** the local copy every page renders from: the store's memory */
  memory: () => readonly MemoryEvent[]
  /** Apply the production merged read for one day to the store's local copy. */
  mergeEvents?: (day: string, events: MemoryEvent[]) => Promise<boolean>
  /** Apply the production merged read for one week's summaries. */
  mergeSummaries?: (week: string, events: MemoryEvent[]) => Promise<boolean>
  /** Persist one backup after a reconcile that changed the local copy. */
  reconciled?: () => Promise<void>
  /** the local copy has loaded */
  ready: () => boolean
  now: () => number
  /** the window-closing hook (desktop registerCloseFlush); taken on the first
      boot with the switch on, so with it off nothing is registered */
  onClose?: (isDirty: () => boolean, flush: () => Promise<void>) => void
  /** MEMORY S4: show what the brain held, already saved on the device (the
      store's adoptBrainRecords): the rows in memory, one receipt line with
      undo, and any note about a page left as it is */
  adopt?: (batch: BrainAdoption) => void
}

/** What a reconcile took from the brain, for the store to show. */
export interface BrainAdoption {
  /** rows to hold (new, or in place of the row with the same id) */
  put: MemoryEvent[]
  /** ids of rows to let go */
  del: string[]
  /** the one receipt line; absent when nothing that applies changed */
  receipt?: string
  /** pages left exactly as the brain holds them, or a brain left as it is */
  notes?: string[]
}

export interface BrainSync {
  /** The origin a new memory event carries ({ by: this device }), or nothing
      while the switch is off or before the outbox knows the device; a row
      without `by` counts as this device's own. */
  origin(): { by?: string }
  /** Write memory rows and mark their pages, in one transaction. */
  save(events: MemoryEvent[]): Promise<void>
  /** Delete memory rows and mark their pages, in one transaction. */
  remove(ids: string[]): Promise<void>
  /** Fold summaries and remove raw/absorbed rows in one local transaction. */
  fold(events: MemoryEvent[], removeIds: string[]): Promise<void>
  /** Whether this install writes the row's day/week page (own or adopted). */
  canFold(event: MemoryEvent): boolean
  /** Send what is due now; `all` (a reconnect, the window closing) sends
      every waiting page, debounce or backoff. */
  drain(all?: boolean): Promise<void>
  /** Call on every store change: boots once the copy loads, and sends what
      waited when the brain comes back or changes. */
  observe(): void
  /** The local copy was restored from a backup: every page it holds goes
      again, and nothing it lacks is retired. */
  restored(): Promise<void>
  /** Take what the brain changed since the last time (MEMORY S4). */
  reconcile(): Promise<void>
}

/** The outbox, loaded on first use. Until it has loaded, calls wait for it;
    after, observe runs in step with the store. */
export function createBrainSync(deps: BrainSyncDeps): BrainSync {
  let outbox: BrainSync | null = null
  let loading: Promise<BrainSync> | null = null
  /* a load that failed (a chunk missing after a partial update) is tried
     again on the next call, never kept */
  const load = () =>
    (loading ??= import('./brainOutbox').then(
      (m) => (outbox = m.createBrainOutbox(deps)),
      (err: unknown) => {
        loading = null
        throw err
      }
    ))
  return {
    origin: () => (recordsOn && outbox ? outbox.origin() : {}),
    save: async (events) => (await load()).save(events),
    remove: async (ids) => (await load()).remove(ids),
    fold: async (events, ids) => (await load()).fold(events, ids),
    canFold: (event) => outbox?.canFold(event) ?? false,
    drain: async (all) => (await load()).drain(all),
    restored: async () => (await load()).restored(),
    reconcile: async () => (await load()).reconcile(),
    observe() {
      if (!recordsOn) return
      if (outbox) outbox.observe()
      /* a failed load waits for the next store change, which tries again */ else
        void load().then(
          (o) => o.observe(),
          () => {}
        )
    },
  }
}
