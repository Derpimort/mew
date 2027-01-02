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
     rule, a newer MEW's format) is left exactly as it is, named once per
     edit in a note, and never overwritten.
   - A page an older MEW wrote over a rule's page (an rc1 device, or this
     build's own switch-off writes before task 72) reads as the move reads
     it: an older copy of the rule, dated when the brain stored it. Written
     over what this device landed, with nothing changed here since, it is
     the newer (cause before clock); otherwise the newer wins by date. Either
     way the page is written back in this format, never held, and a page an
     earlier build held is read again at the next launch.

   The move (MEMORY S6): the first sync with a brain that has no mew/meta
   moves memory in. It keeps a safety backup first, takes what the brain
   already holds (an older MEW's pages upgrade in place, and a newer forget
   here still wins), marks every page, sends them, reads each one back, and
   writes mew/meta last. Until then the local copy is the authority: nothing
   is read as a delete and no chat is pruned. A move that stops anywhere is
   picked up by the next sync.

   The switch is the setting brainRecords: unset, it is on with the
   desktop's built-in brain, and for your own gbrain MEW asks once. Off,
   nothing here runs, the copy on this device is the record, and nothing in
   the brain is deleted. A rule changed while off still reaches a connected
   brain (task 72, offWrite): a brain MEW has moved into takes the rule's
   record, so the brain keeps one format; a brain never moved takes the
   older page, as rc1 wrote it.

   This module is the switch and a door: the drain itself (state/brainOutbox,
   with the page codec and the ledger) loads on first use, so first paint
   carries none of it. */

import type { BrainPort } from '../adapters/brain/types'
import type { KeptRule, OutboxLedger } from '../adapters/brain/syncStore'
import { META_SLUG } from '../adapters/brain/senseNames'
import type { StateRef } from '../domain/memorySync'
import type { MemoryEvent } from '../domain/types'
import { trackOutboxWrite } from './pendingWrites'

/* The switch, set from the setting (brainRecordsWanted) on every store
   change. */
let recordsOn = false
export function brainRecordsOn(): boolean {
  return recordsOn
}
export function setBrainRecords(on: boolean): void {
  recordsOn = on
}

/** What one slice of the store's memory (a day's events, a week's summaries)
    becomes after a merged read: only the slice's own rows, and none that
    reuses the id of a row kept elsewhere (a rule, a forget, another day's
    event), since storage keeps one row per id. Undefined when the slice is
    as it was. PERF 9: a day's slice the outbox grouped from this very memory
    gives the rows before and the rows elsewhere without reading it all. */
export function mergedSlice(
  current: readonly MemoryEvent[],
  inSlice: (event: MemoryEvent) => boolean,
  merged: readonly MemoryEvent[],
  slice?: DaySlice
): { events: MemoryEvent[]; before: readonly MemoryEvent[] } | undefined {
  const read = slice?.of === current ? slice : undefined
  let elsewhere = read?.elsewhere
  if (!elsewhere) {
    const ids = new Set(current.filter((event) => !inSlice(event)).map((event) => event.id))
    elsewhere = (id) => ids.has(id)
  }
  const events = merged.filter((event) => inSlice(event) && !elsewhere(event.id))
  const before = read?.rows ?? current.filter(inSlice)
  if (
    before.length === events.length &&
    before.every((event, i) => JSON.stringify(event) === JSON.stringify(events[i]))
  )
    return undefined
  return { events, before }
}

/** Whether the brain keeps MEW's memory: the setting, or when it is unset,
    on with the desktop's built-in brain (your own gbrain is asked once, and
    stays off until you say yes; the web build keeps memory on the device). */
export function brainRecordsWanted(
  s: { brainRecords?: boolean; brainEnabled: boolean },
  desktop: boolean
): boolean {
  return s.brainRecords ?? (desktop && !s.brainEnabled)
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
  /** Apply the production merged read for one day to the store's local copy.
      PERF 9: the outbox hands in the day's slice of the memory it read. An
      array result is the pending memory, used to patch the day's index. */
  mergeEvents?: (
    day: string,
    events: MemoryEvent[],
    slice?: DaySlice
  ) => Promise<boolean | readonly MemoryEvent[]>
  /** Commit one turn of pending day merges. */
  flushDays?: () => Promise<void>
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
  /** MEMORY S6: keep the local copy as it is now, before the move sends
      anything. true once it is kept (now or before), false when it could not
      be written (the move waits), null where there is no disk for it (the
      web build: the local copy itself stays complete) */
  safetyBackup?: () => Promise<boolean | null>
  /** MEMORY S6: the move is done; mew/meta is written */
  movedIn?: (move: BrainMove) => void
  /** DS-1: this device is about to read a brain moved in elsewhere for the
      first time; what it lets go of here is never sent there */
  joining?: () => Promise<void>
  /** MEMORY S6: what Settings shows, after every change to it */
  status?: (status: BrainRecordsStatus) => void
  /** Task 111: `write` if this device's copy is still the one numbered
      `copy` (the write keeper's replaced()): a memory write read before a
      restore, a put-back, a wipe or a start that landed since is dropped
      (false). Task 277: the write starts in the turn of the answer, and a
      replace that begins while it runs waits for it (keeper.writeIn).
      Task 302: `change` false for a fold (keeper.mark counts none) */
  writeInCopy?: (copy: number, write: () => Promise<void>, change?: boolean) => Promise<boolean>
}

/** PERF 9: one day of the store's memory, as the outbox's pass grouped it
    (once per pass, not once per day): read only while the store still holds
    the very array it was grouped from */
export interface DaySlice {
  of: readonly MemoryEvent[]
  /** the day's own events, in memory's order */
  rows: readonly MemoryEvent[]
  /** whether a row with this id is held anywhere but this day: another
      day, or a row of another kind */
  elsewhere: (id: string) => boolean
}

/** What the move sent, for its one receipt line. */
export interface BrainMove {
  /** rules, live or let go */
  rules: number
  /** days and weeks of history */
  days: number
}

/** Where memory stands with the effective brain. */
export interface BrainRecordsStatus {
  /** changes saved here that the brain has not taken yet */
  waiting: number
  /** moving: the first sync is moving memory in (mew/meta not written yet);
      kept: the brain is where memory is kept; read-only: a newer MEW moved
      this brain on */
  phase: 'moving' | 'kept' | 'read-only'
}

/** What a reconcile took from the brain, for the store to show. */
export interface BrainAdoption {
  /** rows to hold (new, or in place of the row with the same id) */
  put: MemoryEvent[]
  /** ids of rows to let go */
  del: string[]
  /** rows from before origins that carry this device's id from now on
      (MEMORY S6): only a row still held takes it; a row let go meanwhile
      stays gone */
  stamp?: { by: string; ids: string[] }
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
  /** Write memory rows and mark their pages, in one transaction. `copy`:
      the copy the rows belong to (task 111, deps.writeInCopy); a copy
      replaced since drops the write. `landed`: called once the rows are on
      this device, before the outbox's own work after it (task 137). */
  save(events: MemoryEvent[], copy?: number, landed?: () => void): Promise<void>
  /** Delete memory rows and mark their pages, in one transaction (`copy`
      and `landed` as for save). */
  remove(ids: string[], copy?: number, landed?: () => void): Promise<void>
  /** Fold summaries and remove raw/absorbed rows in one local transaction
      (`copy` and `landed` as for save). */
  fold(
    events: MemoryEvent[],
    removeIds: string[],
    copy?: number,
    landed?: () => void
  ): Promise<void>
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
  /** Task 151: a restore's import is next. The pass running stops, and none
      starts until restored() or resume(). */
  quiesce(): Promise<void>
  /** the import that quiesce() waited for did not land: passes start again */
  resume(): Promise<void>
  /** Take what the brain changed since the last time (MEMORY S4). */
  reconcile(): Promise<void>
  /** MEMORY S6: the rules a delete in the brain let go here, each with the
      rows it had (S4 keeps them), for Settings to offer back; none while the
      switch is off. */
  kept(): Promise<KeptRule[]>
  /** MEMORY S6 fix (task 72): rules changed while the switch is off, for the
      brain they changed with. A brain MEW has moved into (it holds mew/meta)
      takes each rule's record, rendered as the outbox renders it, at its
      record's page; with `ifChanged`, only where that page does not already
      read as it. `rows` are rules this device writes back for the brain
      (an undo's copy of what only the brain held), rendered as this device's.
      `sent` hears each ref as its page goes, before the brain answers (task
      114: a restore's replay notes what it sent, for its put-back; task 279:
      a page can land with its answer lost), and `stop`, asked before each
      page goes, ends the writes there (a put-back stops that replay).
      Resolves to how many pages went (0 when a newer MEW keeps the brain), or
      null for a brain MEW has not moved into: the caller writes the older
      pages there, as before. Rejects when the brain does not answer. */
  offWrite(
    refs: StateRef[],
    opts?: {
      ifChanged?: boolean
      rows?: readonly MemoryEvent[]
      sent?: (ref: StateRef) => void
      stop?: () => boolean
    }
  ): Promise<number | null>
  /** MEMORY S6b: the ledger's retire and change times now, kept with a
      restore's snapshot (empty while the switch is off). */
  times(): Promise<LedgerTimes>
  /** Task 197: a later restore keeps the way back to snapshot `id`, so the
      pages it brings are let go too when that one is put back. */
  keepBrought(id: string): Promise<void>
  /** MEMORY S6b: plan putting back snapshot `id`, whose local copy is
      `before` and whose ledger times are `times`; kept until it is done. */
  planPutBack(id: string, before: readonly MemoryEvent[], times: LedgerTimes): Promise<void>
  /** the snapshot is imported: only the ledger's part is left */
  putBackImported(): Promise<void>
  /** a planned put-back whose snapshot is gone (a reload on the web): true,
      and marked imported, when local memory is the snapshot's, so its import
      landed before the reload */
  putBackLanded(): Promise<boolean>
  /** the put-back under way, or null */
  putBackState(): Promise<{ id: string; stage: 'planned' | 'imported' } | null>
  /** finish a put-back whose snapshot is imported, then send */
  finishPutBack(): Promise<void>
  /** let go of a put-back that cannot be finished (its snapshot is gone) */
  dropPutBack(): Promise<void>
}

/** The ledger's retire and change times (MEMORY S6b), by refId. */
export interface LedgerTimes {
  changed: Record<string, number>
  retired: Record<string, number>
}

/* MEMORY S6: where memory stands, for Settings; null until the outbox has
   reported, or while the switch is off */
let recordsState: BrainRecordsStatus | null = null
const recordsListeners = new Set<() => void>()
export function brainRecordsStatus(): BrainRecordsStatus | null {
  return recordsOn ? recordsState : null
}
export function onBrainRecordsStatus(listener: () => void): () => void {
  recordsListeners.add(listener)
  return () => recordsListeners.delete(listener)
}
function setRecordsState(next: BrainRecordsStatus | null) {
  if (next?.waiting === recordsState?.waiting && next?.phase === recordsState?.phase) return
  recordsState = next
  for (const l of recordsListeners) l()
}

/** The outbox, loaded on first use. Until it has loaded, calls wait for it;
    after, observe runs in step with the store. */
export function createBrainSync(deps: BrainSyncDeps): BrainSync {
  let outbox: BrainSync | null = null
  let loading: Promise<BrainSync> | null = null
  const reporting: BrainSyncDeps = {
    ...deps,
    status(next) {
      setRecordsState(next)
      deps.status?.(next)
    },
  }
  /* a load that failed (a chunk missing after a partial update) is tried
     again on the next call, never kept */
  const load = () =>
    (loading ??= import('./brainOutbox').then(
      (m) => (outbox = m.createBrainOutbox(reporting)),
      (err: unknown) => {
        loading = null
        throw err
      }
    ))
  /* task 137: a memory write an import waits for, with the chunk load it
     waits for (pendingWrites.outboxWritesSettled), until its rows are on
     this device: the outbox's work after that (the drain's timer, the
     Settings count) is no part of it (review m2) */
  const write = (change: boolean, run: (o: BrainSync, landed: () => void) => Promise<void>) => {
    let landed!: () => void
    const onDevice = new Promise<void>((resolve) => (landed = resolve))
    const call = load().then((o) => run(o, landed))
    void trackOutboxWrite(Promise.race([onDevice, call]), change)
    return call
  }
  return {
    origin: () => (recordsOn && outbox ? outbox.origin() : {}),
    save: (events, copy) => write(true, (o, landed) => o.save(events, copy, landed)),
    remove: (ids, copy) => write(true, (o, landed) => o.remove(ids, copy, landed)),
    fold: (events, ids, copy) => write(false, (o, landed) => o.fold(events, ids, copy, landed)),
    canFold: (event) => outbox?.canFold(event) ?? false,
    drain: async (all) => (await load()).drain(all),
    restored: async () => (await load()).restored(),
    quiesce: async () => (await load()).quiesce(),
    resume: async () => (await load()).resume(),
    reconcile: async () => (await load()).reconcile(),
    kept: async () => (recordsOn ? (await load()).kept() : []),
    /* a brain never moved is answered here, so with the switch off the
       outbox loads only for a brain MEW keeps its memory in (a port with no
       page read is one MEW cannot have moved into) */
    async offWrite(refs, opts) {
      if (typeof deps.brain.getPage !== 'function') return null
      if (!(await deps.brain.getPage(META_SLUG))?.body) return null
      return (await load()).offWrite(refs, opts)
    },
    times: async () => (recordsOn ? (await load()).times() : { changed: {}, retired: {} }),
    keepBrought: async (id) => (await load()).keepBrought(id),
    planPutBack: async (id, before, times) => (await load()).planPutBack(id, before, times),
    putBackImported: async () => (await load()).putBackImported(),
    putBackLanded: async () => (await load()).putBackLanded(),
    putBackState: async () => (recordsOn ? (await load()).putBackState() : null),
    finishPutBack: async () => (await load()).finishPutBack(),
    dropPutBack: async () => (await load()).dropPutBack(),
    observe() {
      /* off, a loaded outbox still hears it, so switching on boots afresh */
      if (!recordsOn) return outbox?.observe()
      if (outbox) outbox.observe()
      /* a failed load waits for the next store change, which tries again */ else
        void load().then(
          (o) => o.observe(),
          () => {}
        )
    },
  }
}
