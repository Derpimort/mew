/* OutboxLedger: the outbox's local ledger (MEMORY S3). Behind its own
   port, not StoragePort, so the Core vehicle keeps compiling untouched.

   Two tables, both keyed by brain (effectiveBrainKey) and slug, so a brain
   switch never mixes two brains' queues:
   - brainDirty: the pages that changed here and have not reached that brain.
     A mark is written in the SAME transaction as the memory row it covers,
     so a crash can lose neither without the other.
   - brainBase: the hash of what this device last landed on that brain, page
     by page. The drain skips a page whose render matches it.

   Two implementations: Dexie, on its own connection to MewDb (the
   transaction has to span the memory table), and one that keeps everything
   in Maps, for tests. This module loads with the outbox, never on first
   paint. */

import type { DexieOptions } from 'dexie'
import type { MemoryEvent } from '../../domain/types'
import type { EventMark, LogRecord } from './records'
import { isStateRef, refId, remark, type PageRef } from '../../domain/memorySync'
import { MewDb } from '../storage'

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
  settle(row: DirtyRow, hash: string): Promise<void>
  /** The send failed: try again at `dueAt`, unless a newer mark came in. */
  retry(row: DirtyRow, dueAt: number): Promise<void>
  base(brainKey: string): Promise<BaseRow[]>
  /** When each rule whose rows a delete removed was let go, by refId: a
      retired page with no row left renders with this time, every time. */
  retiredAt(): Promise<Record<string, number>>
  /** Every revisioned removal/restoration this install has seen. */
  eventMarks(): Promise<EventMark[]>
  /** This device's id, minted once and kept. */
  deviceId(): Promise<string>
  /** The local copy was replaced (a restore): what landed on any brain is
      no guide to it any more, so every base row, cached remote log and retire
      time goes, and `marks` (every page the restored copy holds) are set in
      their place. */
  restored(marks: DirtyRow[], eventMarks?: EventMark[]): Promise<void>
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
    },
    async deleteMemory(ids, marksFor, eventMarks = []) {
      const gone = ids.map((id) => tables.memory.get(id)).filter((e) => e !== undefined)
      const marks = marksFor(gone)
      for (const id of ids) tables.memory.delete(id)
      putMarks(marks)
      writeEventMarks(eventMarks)
      tables.kv.set(RETIRED_KEY, retiresAfter(retired(), marks, true))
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
    async restored(marks, eventMarks = []) {
      tables.base.clear()
      tables.dirty.clear()
      tables.kv.delete(RETIRED_KEY)
      tables.kv.delete(REMOTE_LOGS_KEY)
      putMarks(marks)
      writeEventMarks(eventMarks)
    },
    async dirty(brainKey) {
      return [...tables.dirty.values()].filter((r) => r.brainKey === brainKey)
    },
    async settle(row, hash) {
      const k = rowKey(row.brainKey, row.slug)
      tables.base.set(k, { brainKey: row.brainKey, slug: row.slug, hash })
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
    async deviceId() {
      let id = tables.kv.get('deviceId') as string | undefined
      if (!id) {
        id = mintDeviceId()
        tables.kv.set('deviceId', id)
      }
      return id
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
    async restored(marks, eventMarks = []) {
      await db.transaction('rw', [db.brainDirty, db.brainBase, db.kv], async () => {
        await db.brainBase.clear()
        await db.brainDirty.clear()
        await db.kv.delete(RETIRED_KEY)
        await db.kv.delete(REMOTE_LOGS_KEY)
        await putMarks(marks)
        await writeEventMarks(eventMarks)
      })
    },
    async dirty(brainKey) {
      return db.brainDirty.where('brainKey').equals(brainKey).toArray()
    },
    async settle(row, hash) {
      await db.transaction('rw', [db.brainDirty, db.brainBase], async () => {
        await db.brainBase.put({ brainKey: row.brainKey, slug: row.slug, hash })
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
    async deviceId() {
      return db.transaction('rw', [db.kv], async () => {
        const have = (await db.kv.get('brainDeviceId'))?.value
        if (typeof have === 'string') return have
        const id = mintDeviceId()
        await db.kv.put({ key: 'brainDeviceId', value: id })
        return id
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
