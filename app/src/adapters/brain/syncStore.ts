/* OutboxLedger: the outbox's local ledger (MEMORY S3). Behind its own
   port, not StoragePort, so the Core vehicle keeps compiling untouched.

   Two tables, both keyed by brain (effectiveBrainKey) and slug, so a brain
   switch never mixes two brains' queues:
   - brainDirty: the pages that changed here and have not reached that brain.
     A mark is written in the SAME transaction as the memory row it covers,
     so a crash can lose neither without the other.
   - brainBase: the hash of what this device last landed on that brain, page
     by page. The drain skips a page whose render matches it. Reconcile (S4)
     keeps beside it the record's ts, a delete in the brain taken as a
     forget, and a page held because it does not read.
   Reconcile also keeps, per brain in kv: the change feed's cursor, the
   brainId it last read, and whether the brain is read-only to this build.

   Two implementations: Dexie, on its own connection to MewDb (the
   transaction has to span the memory table), and one that keeps everything
   in Maps, for tests. This module loads with the outbox, never on first
   paint. */

import type { DexieOptions } from 'dexie'
import type { MemoryEvent } from '../../domain/types'
import type { EventMark, LogRecord } from './records'
import { isStateRef, refId, remark, type PageRef } from '../../domain/memorySync'
import { MewDb } from '../storage'
import { RESTORE_PENDING_KEY } from '../storage-port'

export interface DirtyRow {
  brainKey: string
  slug: string
  /** what the page is, enough to render it again from the local copy */
  ref: PageRef
  /** when the newest change was marked; a retire with no row left takes it
      as its time, so the page renders the same bytes until the next change */
  markedAt: number
  /** not before this: the debounce at first, then the backoff */
  dueAt: number
  /** failed sends since the newest mark */
  attempts: number
  /** new on every mark, so a send only clears the mark it rendered */
  seq: string
}

export interface BaseRow {
  brainKey: string
  slug: string
  hash: string
  /** a rulebook page: the ts of the record that landed, which a hand edit of
      the page keeps (MEMORY S4 dates such an edit by the brain's clock) */
  ts?: number
  /** the brain deleted the page (a soft delete, its deleted_at) and this
      device took it as a forget: a page sent there again is restored first */
  deleted?: string
  /** the brain's page does not read as a record, so the drain leaves it
      exactly as it is; the page's updated_at when it was reported, so each
      edit is reported once */
  held?: string
}

/** What this device keeps about one brain beside its pages (MEMORY S4). */
export interface SyncState {
  /** the change feed's cursor (listChanged) */
  cursor: string | null
  /** mew/meta's brainId as this device last read it: a different one means
      the brain was reset */
  brainId: string | null
  /** the brain holds a newer record format: this build leaves it as it is */
  readOnly: boolean
  /** MEMORY S6: the move into this brain has taken what the brain held and
      marked every page; what is left is to send, check, and write mew/meta */
  moving?: true
}

export const NO_SYNC_STATE: SyncState = { cursor: null, brainId: null, readOnly: false }

/** What the brain held, made local in one transaction (MEMORY S4). */
export interface Adoption {
  put: MemoryEvent[]
  del: string[]
  /** retire times by refId: a time sets it, null clears it */
  retired: Record<string, number | null>
  base: BaseRow[]
  /** pages that still differ from the brain afterwards (a hand edit, dated
      and sent back with its time) */
  marks: DirtyRow[]
  /** rules a delete in the brain retired here, kept so they can come back */
  kept: KeptRule[]
}

/** A rule retired because its page was deleted in the brain, with the rows
    it had here, so it can be brought back (S6 lists these for 30 days). */
export interface KeptRule {
  /** refId of the rule */
  ref: string
  slug: string
  /** when the brain deleted the page */
  at: number
  rows: MemoryEvent[]
}

/** Marks for the rows a write touched: the new rows, plus the stored
    versions they replace or remove (an edit that moves a row to another day
    dirties both days). */
export type MarksFor = (touched: MemoryEvent[]) => DirtyRow[]

export interface RemoteLogs {
  cursor: string | null
  records: LogRecord[]
}

export interface OutboxLedger {
  /** The last feed cursor and every log page read through it, per brain. */
  remoteLogs(brainKey: string): Promise<RemoteLogs>
  putRemoteLogs(brainKey: string, logs: RemoteLogs): Promise<void>
  /** Write memory rows and their marks in one transaction. */
  putMemory(events: MemoryEvent[], marksFor: MarksFor, eventMarks?: EventMark[]): Promise<void>
  /** Rows being removed; the caller's state has often already dropped them. */
  getEvents(ids: string[]): Promise<MemoryEvent[]>
  /** Delete memory rows and mark their pages in one transaction. */
  deleteMemory(ids: string[], marksFor: MarksFor, eventMarks?: EventMark[]): Promise<void>
  /** Fold summaries, delete every raw/absorbed row and write removal marks in
      one transaction. */
  foldMemory(
    events: MemoryEvent[],
    removeIds: string[],
    marksFor: MarksFor,
    eventMarks?: EventMark[]
  ): Promise<void>
  /** Mark pages with no memory write (the boot safety net). */
  mark(rows: DirtyRow[]): Promise<void>
  dirty(brainKey: string): Promise<DirtyRow[]>
  /** The send landed: record what the brain now holds, and clear the mark
      unless a newer one came in while it was in flight. */
  settle(row: DirtyRow, hash: string, extra?: Pick<BaseRow, 'ts' | 'deleted'>): Promise<void>
  /** The send failed: try again at `dueAt`, unless a newer mark came in. */
  retry(row: DirtyRow, dueAt: number): Promise<void>
  base(brainKey: string): Promise<BaseRow[]>
  /** When each rule whose rows a delete removed was let go, by refId: a
      retired page with no row left renders with this time, every time. */
  retiredAt(): Promise<Record<string, number>>
  /** Every revisioned removal/restoration this install has seen. */
  eventMarks(): Promise<EventMark[]>
  /** When each rule last changed on this device, by refId, whichever brain
      was on (MEMORY S4): an edit, a forget, an undo, a restore. A reconcile
      dates the page by it, since an undo or a restore puts back older rows
      and is still the newest change. */
  changedAt(): Promise<Record<string, number>>
  /** This device's id, minted once and kept. */
  deviceId(): Promise<string>
  /** Another install writes this device's pages under the same id (a cloned
      disk or a copied profile; MERGED DAY RULES f). In one transaction this
      install keeps `id` from now on, holds `put` (its rows, now under that
      id), lets go of the marks queued for `drop` (its log pages under the old
      id) and marks `marks` (the same days under the new one). */
  takeDeviceId(a: {
    id: string
    brainKey: string
    put: MemoryEvent[]
    drop: string[]
    marks: DirtyRow[]
  }): Promise<void>
  /** The local copy was replaced (a restore): what landed on any brain is
      no guide to it any more, so every base row, cached remote log and retire
      time goes, every brain's change feed starts over, and `marks` (every page
      the restored copy holds) are set in their place. `events` are the ids of
      the day events the backup held (MEMORY S6b keeps them, with the pages,
      as what the restore brought). A restore waiting here
      (`restorePending`) is done. */
  restored(marks: DirtyRow[], eventMarks?: EventMark[], events?: string[]): Promise<void>
  /** When the last restore was imported, while the outbox has yet to treat
      it as one (`restored`); null otherwise. The import sets it in its own
      transaction (storage-port `RESTORE_PENDING_KEY`). */
  restorePending(): Promise<number | null>
  /** Make what the brain held local: memory rows, retire times, what landed
      and any page to send back, in one transaction. */
  adopt(a: Adoption): Promise<void>
  /** A reset brain: forget what landed on it and mark every page again.
      `keep` are rows written back in the same transaction (a move that met a
      mew/meta keeps its held and deleted pages, MEMORY S6). */
  reseed(brainKey: string, marks: DirtyRow[], keep?: BaseRow[]): Promise<void>
  syncState(brainKey: string): Promise<SyncState>
  setSyncState(brainKey: string, state: SyncState): Promise<void>
  /** The rules a delete in the brain retired here, newest copy per rule. */
  kept(): Promise<KeptRule[]>
  /** MEMORY S6b: the put-back under way, or null. It is kept across the
      snapshot's import, so a put-back cut off anywhere is finished by the
      next tap or the next start. */
  putBack(): Promise<PutBack | null>
  setPutBack(p: PutBack | null): Promise<void>
  /** The brain the last restore marked, and the pages it brought (refIds
      of its marks). With `id`, the way back kept for (task 197): what every
      restore since that one brought, so its put-back lets all of it go. */
  brought(id?: string): Promise<Brought>
  /** Task 197: a later restore keeps way back `id`: what the last restore
      brought is kept for it, added to what it kept already. */
  keepBrought(id: string): Promise<void>
  /** Finish a put-back in one transaction: its marks in, the marks it drops
      out, the retire and change times it sets, what it dropped without a
      mark, and the put-back done. */
  applyPutBack(p: PutBack): Promise<void>
  /** The events the last put-back dropped without a mark, or null. */
  dropped(): Promise<Dropped | null>
}

/** MEMORY S6b: the day events of another origin the last put-back dropped
    here, for which brain and under which device's pages. */
export interface Dropped {
  brainKey: string
  by: string
  ids: string[]
}

/** MEMORY S6b: what the last restore brought, and for which brain. */
export interface Brought {
  brainKey: string | null
  refs: string[]
  /** ids of the day events the backup held */
  events?: string[]
}

/** What a restore's marks and backup record as brought. */
const broughtBy = (marks: DirtyRow[], events: string[]): Brought => ({
  brainKey: marks[0]?.brainKey ?? null,
  refs: marks.map((m) => refId(m.ref)),
  events,
})

const NONE_BROUGHT: Brought = { brainKey: null, refs: [] }
/** task 197: what the restores since way back `id` brought, as kept */
type KeptBrought = Brought & { id: string }
/** What the last restore brought (`last`), with what was kept for way back
    `id` added when it is that one's, on the same brain. */
function broughtSince(last: Brought, kept: KeptBrought | null | undefined, id: string): Brought {
  if (kept?.id !== id) return last
  if (kept.brainKey && last.brainKey && kept.brainKey !== last.brainKey) return last
  return {
    brainKey: last.brainKey ?? kept.brainKey,
    refs: [...new Set([...kept.refs, ...last.refs])],
    events: [...new Set([...(kept.events ?? []), ...(last.events ?? [])])],
  }
}

/** MEMORY S6b: putting back the copy from before a restore, as the ledger
    keeps it until it is done. */
export interface PutBack {
  /** the snapshot it puts back (its restore's id) */
  id: string
  /** planned: the snapshot is still to be imported; imported: only this
      ledger's part is left */
  stage: 'planned' | 'imported'
  /** every page the restore or the snapshot touches, to send as the
      snapshot renders it */
  marks: DirtyRow[]
  /** pages the restore marked that never reached the brain: their marks go */
  unmark: { brainKey: string; slug: string }[]
  /** pages the brain held that the restore's sync took here and the
      snapshot lacks: what landed goes, so the next sync takes them again */
  unbase: { brainKey: string; slug: string }[]
  /** the retire and change times as they stood before the restore, plus
      what the put-back itself retires and changes */
  retired: Record<string, number>
  changed: Record<string, number>
  /** removal marks for the day events this device made that the backup
      brought and the snapshot lacks, so no merged read brings them back
      (MERGED DAY RULES c) */
  removed?: EventMark[]
  /** the day events of another origin the backup brought and the snapshot
      lacks: dropped here without a mark, so only a page of another device
      brings them back, never this device's own as the restore left it */
  dropped?: Dropped
  /** the snapshot's memory ids, printed: after a reload on the web (the
      snapshot is gone), local memory that matches says its import landed */
  memory?: string
}

/** A device id: `d-` and 8 hex, from the platform's random source. */
export function mintDeviceId(): string {
  const bytes = new Uint8Array(4)
  globalThis.crypto.getRandomValues(bytes)
  return `d-${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`
}

const rowKey = (brainKey: string, slug: string) => `${brainKey}\u0000${slug}`

/** kv key of the retire times (MEMORY S3), one map for the device */
const RETIRED_KEY = 'brainRetired'
const EVENT_MARKS_KEY = 'brainEventMarks'
const REMOTE_LOGS_KEY = 'brainRemoteLogs'
const EMPTY_REMOTE: RemoteLogs = { cursor: null, records: [] }

function eventMarksAfter(previous: EventMark[], marks: EventMark[]): EventMark[] {
  const all = new Map(
    previous.map((mark) => [`${mark.id}\u0000${mark.by}\u0000${mark.revision}`, mark])
  )
  for (const mark of marks) all.set(`${mark.id}\u0000${mark.by}\u0000${mark.revision}`, mark)
  return [...all.values()].sort(
    (a, b) => a.id.localeCompare(b.id) || a.revision - b.revision || a.by.localeCompare(b.by)
  )
}

/** kv key of when each rule last changed here (MEMORY S4), one map for the
    device */
const CHANGED_KEY = 'brainChanged'
/** kv key of each brain's SyncState (MEMORY S4), by brainKey */
const SYNC_STATE_KEY = 'brainSyncState'
/** kv key of the rules a delete in the brain retired, by refId (MEMORY S4) */
const KEPT_KEY = 'brainKept'
/** kv key of the put-back under way (MEMORY S6b) */
const PUT_BACK_KEY = 'brainPutBack'
/** kv key of what the last put-back dropped without a mark (MEMORY S6b) */
const DROPPED_KEY = 'brainPutBackDropped'
/** kv key of the pages the last restore brought, by refId (MEMORY S6b) */
const BROUGHT_KEY = 'brainRestoreBrought'
/** kv key of what the restores since a kept way back brought (task 197) */
const BROUGHT_SINCE_KEY = 'brainRestoreBroughtSince'

const keptAfter = (prev: unknown, add: KeptRule[]): Record<string, KeptRule> => ({
  ...((prev ?? {}) as Record<string, KeptRule>),
  ...Object.fromEntries(add.map((k) => [k.ref, k])),
})

/** Every brain's change feed from the start (a restore: the reconcile reads
    every page against an empty base), keeping which brain it is. */
function fromTheStart(all: unknown): Record<string, SyncState> {
  const prev = (all ?? {}) as Record<string, SyncState>
  return Object.fromEntries(Object.entries(prev).map(([k, st]) => [k, { ...st, cursor: null }]))
}

/** The retire times after an adoption sets or clears some. */
function retiresSet(
  prev: Record<string, number>,
  set: Record<string, number | null>
): Record<string, number> {
  const next = { ...prev }
  for (const [k, t] of Object.entries(set)) {
    if (t === null) delete next[k]
    else next[k] = t
  }
  return next
}

/** The retire times after a write: a delete records its time for every rule
    it touched; a put clears it for every rule that has a row again. */
function retiresAfter(
  prev: Record<string, number>,
  marks: DirtyRow[],
  deleted: boolean
): Record<string, number> {
  const next = { ...prev }
  for (const m of marks) {
    if (!isStateRef(m.ref)) continue
    if (deleted) next[refId(m.ref)] = m.markedAt
    else delete next[refId(m.ref)]
  }
  return next
}

/** The change times after a write: every rule it touched changed when it
    was marked. */
function changesAfter(prev: Record<string, number>, marks: DirtyRow[]): Record<string, number> {
  const next = { ...prev }
  for (const m of marks)
    if (isStateRef(m.ref)) next[refId(m.ref)] = Math.max(next[refId(m.ref)] ?? 0, m.markedAt)
  return next
}

export interface OutboxTables {
  memory: Map<string, MemoryEvent>
  dirty?: Map<string, DirtyRow>
  base?: Map<string, BaseRow>
  kv?: Map<string, unknown>
}

/** The Map-backed store. Each method runs without an await between its
    reads and writes, which is what a transaction buys in IndexedDB. */
export function createMemoryOutboxLedger(t: OutboxTables): OutboxLedger & {
  tables: Required<OutboxTables>
} {
  const tables = {
    memory: t.memory,
    dirty: t.dirty ?? new Map<string, DirtyRow>(),
    base: t.base ?? new Map<string, BaseRow>(),
    kv: t.kv ?? new Map<string, unknown>(),
  }
  const putMarks = (rows: DirtyRow[]) => {
    for (const r of rows) {
      const k = rowKey(r.brainKey, r.slug)
      tables.dirty.set(k, remark(tables.dirty.get(k), r))
    }
  }
  const retired = () => (tables.kv.get(RETIRED_KEY) ?? {}) as Record<string, number>
  const eventMarks = () => (tables.kv.get(EVENT_MARKS_KEY) ?? []) as EventMark[]
  const remoteLogs = () => (tables.kv.get(REMOTE_LOGS_KEY) ?? {}) as Record<string, RemoteLogs>
  const writeEventMarks = (marks: EventMark[]) => {
    if (marks.length) tables.kv.set(EVENT_MARKS_KEY, eventMarksAfter(eventMarks(), marks))
  }
  const changed = () => (tables.kv.get(CHANGED_KEY) ?? {}) as Record<string, number>
  return {
    tables,
    async remoteLogs(brainKey) {
      return remoteLogs()[brainKey] ?? EMPTY_REMOTE
    },
    async putRemoteLogs(brainKey, logs) {
      tables.kv.set(REMOTE_LOGS_KEY, { ...remoteLogs(), [brainKey]: logs })
    },
    async getEvents(ids) {
      return ids.map((id) => tables.memory.get(id)).filter((e) => e !== undefined)
    },
    async putMemory(events, marksFor, eventMarks = []) {
      const before = events.map((e) => tables.memory.get(e.id)).filter((e) => e !== undefined)
      const marks = marksFor([...events, ...before])
      for (const e of events) tables.memory.set(e.id, e)
      putMarks(marks)
      writeEventMarks(eventMarks)
      tables.kv.set(RETIRED_KEY, retiresAfter(retired(), marks, false))
      tables.kv.set(CHANGED_KEY, changesAfter(changed(), marks))
    },
    async deleteMemory(ids, marksFor, eventMarks = []) {
      const gone = ids.map((id) => tables.memory.get(id)).filter((e) => e !== undefined)
      const marks = marksFor(gone)
      for (const id of ids) tables.memory.delete(id)
      putMarks(marks)
      writeEventMarks(eventMarks)
      tables.kv.set(RETIRED_KEY, retiresAfter(retired(), marks, true))
      tables.kv.set(CHANGED_KEY, changesAfter(changed(), marks))
    },
    async foldMemory(events, removeIds, marksFor, eventMarks = []) {
      const before = events.map((e) => tables.memory.get(e.id)).filter((e) => e !== undefined)
      const gone = removeIds.map((id) => tables.memory.get(id)).filter((e) => e !== undefined)
      const marks = marksFor([...events, ...before, ...gone])
      for (const id of removeIds) tables.memory.delete(id)
      for (const e of events) tables.memory.set(e.id, e)
      putMarks(marks)
      writeEventMarks(eventMarks)
    },
    async mark(rows) {
      putMarks(rows)
    },
    async restored(marks, eventMarks = [], events = []) {
      tables.base.clear()
      tables.dirty.clear()
      tables.kv.delete(RETIRED_KEY)
      tables.kv.delete(REMOTE_LOGS_KEY)
      tables.kv.delete(RESTORE_PENDING_KEY)
      tables.kv.set(CHANGED_KEY, changesAfter({}, marks))
      tables.kv.set(SYNC_STATE_KEY, fromTheStart(tables.kv.get(SYNC_STATE_KEY)))
      tables.kv.set(BROUGHT_KEY, broughtBy(marks, events))
      putMarks(marks)
      writeEventMarks(eventMarks)
    },
    async dirty(brainKey) {
      return [...tables.dirty.values()].filter((r) => r.brainKey === brainKey)
    },
    async settle(row, hash, extra) {
      const k = rowKey(row.brainKey, row.slug)
      tables.base.set(k, { brainKey: row.brainKey, slug: row.slug, hash, ...extra })
      if (tables.dirty.get(k)?.seq === row.seq) tables.dirty.delete(k)
    },
    async retry(row, dueAt) {
      const k = rowKey(row.brainKey, row.slug)
      const now = tables.dirty.get(k)
      if (now?.seq === row.seq) tables.dirty.set(k, { ...now, dueAt, attempts: now.attempts + 1 })
    },
    async base(brainKey) {
      return [...tables.base.values()].filter((r) => r.brainKey === brainKey)
    },
    async retiredAt() {
      return { ...retired() }
    },
    async eventMarks() {
      return [...eventMarks()]
    },
    async changedAt() {
      return { ...changed() }
    },
    async deviceId() {
      let id = tables.kv.get('deviceId') as string | undefined
      if (!id) {
        id = mintDeviceId()
        tables.kv.set('deviceId', id)
      }
      return id
    },
    async takeDeviceId(a) {
      tables.kv.set('deviceId', a.id)
      for (const e of a.put) tables.memory.set(e.id, e)
      for (const slug of a.drop) tables.dirty.delete(rowKey(a.brainKey, slug))
      putMarks(a.marks)
    },
    async adopt(a) {
      for (const id of a.del) tables.memory.delete(id)
      for (const e of a.put) tables.memory.set(e.id, e)
      tables.kv.set(RETIRED_KEY, retiresSet(retired(), a.retired))
      for (const r of a.base) tables.base.set(rowKey(r.brainKey, r.slug), r)
      putMarks(a.marks)
      if (a.kept.length) tables.kv.set(KEPT_KEY, keptAfter(tables.kv.get(KEPT_KEY), a.kept))
    },
    async reseed(brainKey, marks, keep = []) {
      for (const [k, r] of tables.base) if (r.brainKey === brainKey) tables.base.delete(k)
      for (const r of keep) tables.base.set(rowKey(r.brainKey, r.slug), { ...r })
      const logs = remoteLogs()
      delete logs[brainKey]
      tables.kv.set(REMOTE_LOGS_KEY, logs)
      putMarks(marks)
    },
    async syncState(brainKey) {
      const all = (tables.kv.get(SYNC_STATE_KEY) ?? {}) as Record<string, SyncState>
      return { ...NO_SYNC_STATE, ...all[brainKey] }
    },
    async setSyncState(brainKey, state) {
      const all = (tables.kv.get(SYNC_STATE_KEY) ?? {}) as Record<string, SyncState>
      tables.kv.set(SYNC_STATE_KEY, { ...all, [brainKey]: state })
    },
    async kept() {
      return Object.values(keptAfter(tables.kv.get(KEPT_KEY), []))
    },
    async putBack() {
      return (tables.kv.get(PUT_BACK_KEY) as PutBack | undefined) ?? null
    },
    async setPutBack(p) {
      if (p) tables.kv.set(PUT_BACK_KEY, p)
      else tables.kv.delete(PUT_BACK_KEY)
    },
    async brought(id) {
      const last = (tables.kv.get(BROUGHT_KEY) as Brought | undefined) ?? NONE_BROUGHT
      if (id === undefined) return last
      return broughtSince(last, tables.kv.get(BROUGHT_SINCE_KEY) as KeptBrought | undefined, id)
    },
    async keepBrought(id) {
      const last = (tables.kv.get(BROUGHT_KEY) as Brought | undefined) ?? NONE_BROUGHT
      const kept = tables.kv.get(BROUGHT_SINCE_KEY) as KeptBrought | undefined
      tables.kv.set(BROUGHT_SINCE_KEY, { ...broughtSince(last, kept, id), id })
    },
    async restorePending() {
      const at = tables.kv.get(RESTORE_PENDING_KEY)
      return typeof at === 'number' ? at : null
    },
    async dropped() {
      return (tables.kv.get(DROPPED_KEY) as Dropped | null | undefined) ?? null
    },
    async applyPutBack(p) {
      for (const u of p.unmark) tables.dirty.delete(rowKey(u.brainKey, u.slug))
      for (const u of p.unbase) tables.base.delete(rowKey(u.brainKey, u.slug))
      putMarks(p.marks)
      writeEventMarks(p.removed ?? [])
      tables.kv.set(DROPPED_KEY, p.dropped ?? null)
      tables.kv.set(RETIRED_KEY, { ...p.retired })
      tables.kv.set(CHANGED_KEY, { ...p.changed })
      tables.kv.delete(PUT_BACK_KEY)
    },
  }
}

/** How the outbox opens its connection: every transaction commits only once
    it is on disk, so a memory row and its dirty mark survive a crash
    together or not at all. */
export const OUTBOX_DB_OPTIONS: DexieOptions = { chromeTransactionDurability: 'strict' }

/** The outbox's ledger on IndexedDB (MEMORY S3). Its own connection, so the
    strict durability covers exactly the writes that need it and the week's
    other writes keep today's. A memory write and its dirty marks share one
    transaction. */
export function createDexieOutboxLedger(): OutboxLedger {
  const db = new MewDb(OUTBOX_DB_OPTIONS)
  const stored = async (ids: string[]) =>
    (await db.memory.bulkGet(ids)).filter((e): e is MemoryEvent => e !== undefined)
  /* inside a transaction that holds kv */
  const putRetires = async (marks: DirtyRow[], deleted: boolean) => {
    const prev = ((await db.kv.get(RETIRED_KEY))?.value ?? {}) as Record<string, number>
    await db.kv.put({ key: RETIRED_KEY, value: retiresAfter(prev, marks, deleted) })
    const was = ((await db.kv.get(CHANGED_KEY))?.value ?? {}) as Record<string, number>
    await db.kv.put({ key: CHANGED_KEY, value: changesAfter(was, marks) })
  }
  /* inside a transaction that holds brainDirty: a page marked again keeps
     its earlier due time (remark) */
  const putMarks = async (rows: DirtyRow[]) => {
    const prev = await db.brainDirty.bulkGet(
      rows.map((r): [string, string] => [r.brainKey, r.slug])
    )
    await db.brainDirty.bulkPut(rows.map((r, i) => remark(prev[i], r)))
  }
  /* inside a transaction that holds kv */
  const writeEventMarks = async (marks: EventMark[]) => {
    if (!marks.length) return
    const previous = ((await db.kv.get(EVENT_MARKS_KEY))?.value ?? []) as EventMark[]
    await db.kv.put({ key: EVENT_MARKS_KEY, value: eventMarksAfter(previous, marks) })
  }
  const readRemoteLogs = async () =>
    ((await db.kv.get(REMOTE_LOGS_KEY))?.value ?? {}) as Record<string, RemoteLogs>
  return {
    async remoteLogs(brainKey) {
      return (await readRemoteLogs())[brainKey] ?? EMPTY_REMOTE
    },
    async putRemoteLogs(brainKey, logs) {
      await db.kv.put({
        key: REMOTE_LOGS_KEY,
        value: { ...(await readRemoteLogs()), [brainKey]: logs },
      })
    },
    async getEvents(ids) {
      return stored(ids)
    },
    async putMemory(events, marksFor, eventMarks = []) {
      await db.transaction('rw', [db.memory, db.brainDirty, db.kv], async () => {
        const marks = marksFor([...events, ...(await stored(events.map((e) => e.id)))])
        await db.memory.bulkPut(events)
        await putMarks(marks)
        await writeEventMarks(eventMarks)
        await putRetires(marks, false)
      })
    },
    async deleteMemory(ids, marksFor, eventMarks = []) {
      await db.transaction('rw', [db.memory, db.brainDirty, db.kv], async () => {
        const marks = marksFor(await stored(ids))
        await db.memory.bulkDelete(ids)
        await putMarks(marks)
        await writeEventMarks(eventMarks)
        await putRetires(marks, true)
      })
    },
    async foldMemory(events, removeIds, marksFor, eventMarks = []) {
      await db.transaction('rw', [db.memory, db.brainDirty, db.kv], async () => {
        const before = await stored(events.map((e) => e.id))
        const gone = await stored(removeIds)
        const marks = marksFor([...events, ...before, ...gone])
        await db.memory.bulkDelete(removeIds)
        await db.memory.bulkPut(events)
        await putMarks(marks)
        await writeEventMarks(eventMarks)
      })
    },
    async mark(rows) {
      await db.transaction('rw', [db.brainDirty], () => putMarks(rows))
    },
    async restored(marks, eventMarks = [], events = []) {
      await db.transaction('rw', [db.brainDirty, db.brainBase, db.kv], async () => {
        await db.brainBase.clear()
        await db.brainDirty.clear()
        await db.kv.delete(RETIRED_KEY)
        await db.kv.delete(REMOTE_LOGS_KEY)
        await db.kv.delete(RESTORE_PENDING_KEY)
        await db.kv.put({ key: CHANGED_KEY, value: changesAfter({}, marks) })
        const feeds = fromTheStart((await db.kv.get(SYNC_STATE_KEY))?.value)
        await db.kv.put({ key: SYNC_STATE_KEY, value: feeds })
        await db.kv.put({ key: BROUGHT_KEY, value: broughtBy(marks, events) })
        await putMarks(marks)
        await writeEventMarks(eventMarks)
      })
    },
    async dirty(brainKey) {
      return db.brainDirty.where('brainKey').equals(brainKey).toArray()
    },
    async settle(row, hash, extra) {
      await db.transaction('rw', [db.brainDirty, db.brainBase], async () => {
        await db.brainBase.put({ brainKey: row.brainKey, slug: row.slug, hash, ...extra })
        const now = await db.brainDirty.get([row.brainKey, row.slug])
        if (now?.seq === row.seq) await db.brainDirty.delete([row.brainKey, row.slug])
      })
    },
    async retry(row, dueAt) {
      await db.transaction('rw', [db.brainDirty], async () => {
        const now = await db.brainDirty.get([row.brainKey, row.slug])
        if (now?.seq === row.seq)
          await db.brainDirty.put({ ...now, dueAt, attempts: now.attempts + 1 })
      })
    },
    async base(brainKey) {
      return db.brainBase.where('brainKey').equals(brainKey).toArray()
    },
    async retiredAt() {
      return ((await db.kv.get(RETIRED_KEY))?.value ?? {}) as Record<string, number>
    },
    async eventMarks() {
      return ((await db.kv.get(EVENT_MARKS_KEY))?.value ?? []) as EventMark[]
    },
    async changedAt() {
      return ((await db.kv.get(CHANGED_KEY))?.value ?? {}) as Record<string, number>
    },
    async deviceId() {
      return db.transaction('rw', [db.kv], async () => {
        const have = (await db.kv.get('brainDeviceId'))?.value
        if (typeof have === 'string') return have
        const id = mintDeviceId()
        await db.kv.put({ key: 'brainDeviceId', value: id })
        return id
      })
    },
    async takeDeviceId(a) {
      await db.transaction('rw', [db.memory, db.brainDirty, db.kv], async () => {
        await db.kv.put({ key: 'brainDeviceId', value: a.id })
        await db.memory.bulkPut(a.put)
        await db.brainDirty.bulkDelete(a.drop.map((slug): [string, string] => [a.brainKey, slug]))
        await putMarks(a.marks)
      })
    },
    async adopt(a) {
      await db.transaction('rw', [db.memory, db.brainDirty, db.brainBase, db.kv], async () => {
        await db.memory.bulkDelete(a.del)
        await db.memory.bulkPut(a.put)
        const prev = ((await db.kv.get(RETIRED_KEY))?.value ?? {}) as Record<string, number>
        await db.kv.put({ key: RETIRED_KEY, value: retiresSet(prev, a.retired) })
        await db.brainBase.bulkPut(a.base)
        await putMarks(a.marks)
        if (a.kept.length) {
          const kept = keptAfter((await db.kv.get(KEPT_KEY))?.value, a.kept)
          await db.kv.put({ key: KEPT_KEY, value: kept })
        }
      })
    },
    async reseed(brainKey, marks, keep = []) {
      await db.transaction('rw', [db.brainDirty, db.brainBase, db.kv], async () => {
        await db.brainBase.where('brainKey').equals(brainKey).delete()
        if (keep.length) await db.brainBase.bulkPut(keep.map((r) => ({ ...r })))
        const logs = await readRemoteLogs()
        delete logs[brainKey]
        await db.kv.put({ key: REMOTE_LOGS_KEY, value: logs })
        await putMarks(marks)
      })
    },
    async syncState(brainKey) {
      const all = ((await db.kv.get(SYNC_STATE_KEY))?.value ?? {}) as Record<string, SyncState>
      return { ...NO_SYNC_STATE, ...all[brainKey] }
    },
    async setSyncState(brainKey, state) {
      await db.transaction('rw', [db.kv], async () => {
        const all = ((await db.kv.get(SYNC_STATE_KEY))?.value ?? {}) as Record<string, SyncState>
        await db.kv.put({ key: SYNC_STATE_KEY, value: { ...all, [brainKey]: state } })
      })
    },
    async kept() {
      return Object.values(keptAfter((await db.kv.get(KEPT_KEY))?.value, []))
    },
    async putBack() {
      return ((await db.kv.get(PUT_BACK_KEY))?.value as PutBack | undefined) ?? null
    },
    async setPutBack(p) {
      if (p) await db.kv.put({ key: PUT_BACK_KEY, value: p })
      else await db.kv.delete(PUT_BACK_KEY)
    },
    async brought(id) {
      const last = ((await db.kv.get(BROUGHT_KEY))?.value as Brought | undefined) ?? NONE_BROUGHT
      if (id === undefined) return last
      const kept = (await db.kv.get(BROUGHT_SINCE_KEY))?.value as KeptBrought | undefined
      return broughtSince(last, kept, id)
    },
    async keepBrought(id) {
      await db.transaction('rw', [db.kv], async () => {
        const last = ((await db.kv.get(BROUGHT_KEY))?.value as Brought | undefined) ?? NONE_BROUGHT
        const kept = (await db.kv.get(BROUGHT_SINCE_KEY))?.value as KeptBrought | undefined
        await db.kv.put({ key: BROUGHT_SINCE_KEY, value: { ...broughtSince(last, kept, id), id } })
      })
    },
    async restorePending() {
      const at = (await db.kv.get(RESTORE_PENDING_KEY))?.value
      return typeof at === 'number' ? at : null
    },
    async dropped() {
      return ((await db.kv.get(DROPPED_KEY))?.value as Dropped | null | undefined) ?? null
    },
    async applyPutBack(p) {
      await db.transaction('rw', [db.brainDirty, db.brainBase, db.kv], async () => {
        await db.brainDirty.bulkDelete(p.unmark.map((u): [string, string] => [u.brainKey, u.slug]))
        await db.brainBase.bulkDelete(p.unbase.map((u): [string, string] => [u.brainKey, u.slug]))
        await putMarks(p.marks)
        await writeEventMarks(p.removed ?? [])
        await db.kv.put({ key: DROPPED_KEY, value: p.dropped ?? null })
        await db.kv.put({ key: RETIRED_KEY, value: { ...p.retired } })
        await db.kv.put({ key: CHANGED_KEY, value: { ...p.changed } })
        await db.kv.delete(PUT_BACK_KEY)
      })
    },
  }
}

/* ── chat digests and sync values (MEMORY S0) ───────────────────────── */

export interface ChatDigest {
  dayKey: string
  lines: string[]
  ts: number
}

/** Local tables that support brain sync. This stays separate from StoragePort
    so the unused Core vehicle keeps its existing contract. */
export interface BrainSyncStore {
  putChatDigest(digest: ChatDigest): Promise<void>
  loadChatDigest(dayKey: string): Promise<ChatDigest | null>
  loadChatDigests(): Promise<ChatDigest[]>
  getSyncValue(key: string): Promise<unknown>
  putSyncValue(key: string, value: unknown): Promise<void>
}

export function createMemoryBrainSyncStore(): BrainSyncStore {
  const digests = new Map<string, ChatDigest>()
  const kv = new Map<string, unknown>()
  return {
    async putChatDigest(digest) {
      digests.set(digest.dayKey, digest)
    },
    async loadChatDigest(dayKey) {
      return digests.get(dayKey) ?? null
    },
    async loadChatDigests() {
      return [...digests.values()].sort((a, b) => a.dayKey.localeCompare(b.dayKey))
    },
    async getSyncValue(key) {
      return kv.get(key)
    },
    async putSyncValue(key, value) {
      kv.set(key, value)
    },
  }
}
