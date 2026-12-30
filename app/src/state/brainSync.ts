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
     every page the restored copy holds goes again, and nothing it lacks is
     retired (an older backup is never read as rules let go).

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
  brain: Pick<BrainPort, 'putRecord'> & Partial<Pick<BrainPort, 'getPage' | 'listChanged'>>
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
