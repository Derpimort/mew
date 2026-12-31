/* StoragePort + Dexie implementation. Local-first: everything lives in
   IndexedDB on this device. The Tauri vehicle swaps this file for SQLite. */

import Dexie, {
  type DBCore,
  type DBCoreMutateRequest,
  type DexieOptions,
  type EntityTable,
  type Table,
} from 'dexie'
import type { Block, Capture, ChatMessage, MemoryEvent, Settings } from '../domain/types'
import type { SyncEntry } from './calendar/types'
import type { BaseRow, BrainSyncStore, ChatDigest, DirtyRow } from './brain/syncStore'

/* The contract now lives in storage-port.ts (Dexie-free, so MEW Core can
   import it). Re-exported here so existing callers are unchanged. */
import {
  BROUGHT_IN_KEY,
  CHAT_BOOT_PAGE,
  LEGACY_DIGESTS_MARKER,
  PUT_BACK_LANDED_KEY,
  RESTORE_PENDING_KEY,
  RETRY_EVERY_MS,
  RETRY_MS,
  ROW_TABLES,
  SET_ASIDE_KEY,
  backupOf,
  restoredSettings,
  stripSecrets,
  usableRow,
} from './storage-port'
import type {
  AuditEntry,
  PersistedState,
  RowTable,
  StoragePort,
  ValidationError,
} from './storage-port'
import { SCHEMA_VERSION } from './storage-port'
import { askToKeep } from './persistAnswer'
export type { AuditEntry, PersistedState, StoragePort, ValidationError } from './storage-port'
export { CHAT_BOOT_PAGE } from './storage-port'

/* The Dexie schema version (storage-port.ts, where a close's journal reads
   it too without this file): a bump adds a `.version(n)` block below */
export { SCHEMA_VERSION }

/* ── Schema validation ─────────────────────────────────────────────────────
   A pure check over already-loaded state. Industry migration tools (Flyway,
   Liquibase, Alembic) validate after a version bump rather than trusting that
   old rows match the new shape; we do the same. Returns a list (never throws),
   so the caller decides whether to repair, warn, or fall back. Each finding
   names the row and a positive next step — MEW's voice, even in a failure. */

const REPAIR_DROP = 'drop this record and re-derive it from the rest of the week'

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0
}

/** Validate one decoded `PersistedState` against the fields the engine relies on.
    Catches old data that loaded without a now-required field (the exact silent
    failure a schema bump can introduce) before it reaches the store. */
export function validateSchema(state: PersistedState): ValidationError[] {
  const errors: ValidationError[] = []

  /* Blocks: id/dayKey/status are load-bearing — the week is keyed by them. */
  for (const b of state.blocks ?? []) {
    const id = isNonEmptyString(b?.id) ? b.id : undefined
    if (!id) {
      errors.push({
        table: 'blocks',
        message: 'block is missing required `id`',
        repair: REPAIR_DROP,
      })
    }
    if (!isNonEmptyString(b?.dayKey)) {
      errors.push({
        table: 'blocks',
        id,
        message: 'block is missing required `dayKey` (which day it lives on)',
        repair: 'set `dayKey` to a YYYY-MM-DD day, or drop the block',
      })
    }
    if (!isNonEmptyString(b?.status)) {
      errors.push({
        table: 'blocks',
        id,
        message: 'block is missing required `status` (open · done · rolled)',
        repair: "set `status` to 'open' so it returns to the week",
      })
    }
  }

  /* Captures: an id is the minimum to place or complete one later. */
  for (const c of state.captures ?? []) {
    if (!isNonEmptyString(c?.id)) {
      errors.push({
        table: 'captures',
        message: 'capture is missing required `id`',
        repair: REPAIR_DROP,
      })
    }
  }

  /* Chat: ordered by `ts`; a row without it can't take its place in the thread. */
  for (const m of state.chat ?? []) {
    const id = isNonEmptyString(m?.id) ? m.id : undefined
    if (!id) {
      errors.push({
        table: 'chat',
        message: 'chat message is missing required `id`',
        repair: REPAIR_DROP,
      })
    }
    if (typeof m?.ts !== 'number') {
      errors.push({
        table: 'chat',
        id,
        message: 'chat message is missing required `ts` (its place in the thread)',
        repair: REPAIR_DROP,
      })
    }
  }

  /* Memory is the append-only pattern log — id/ts/kind are each load-bearing. */
  const blockIds = new Set((state.blocks ?? []).map((b) => b?.id).filter(isNonEmptyString))
  for (const e of state.memory ?? []) {
    const id = isNonEmptyString(e?.id) ? e.id : undefined
    if (!id) {
      errors.push({
        table: 'memory',
        message: 'memory event is missing required `id`',
        repair: REPAIR_DROP,
      })
    }
    if (typeof e?.ts !== 'number') {
      errors.push({
        table: 'memory',
        id,
        message: 'memory event is missing required `ts` (when it happened)',
        repair: REPAIR_DROP,
      })
    }
    if (!isNonEmptyString(e?.kind)) {
      errors.push({
        table: 'memory',
        id,
        message: 'memory event is missing required `kind`',
        repair: REPAIR_DROP,
      })
    }
    /* Orphaned reference: a memory event can name a block by id; a dangling one
       is a soft problem (history is allowed to outlive its block), so it's noted
       as a repair-in-place, never a reason to clear the table. */
    const ref = (e as { blockId?: unknown })?.blockId
    if (isNonEmptyString(ref) && !blockIds.has(ref)) {
      errors.push({
        table: 'memory',
        id,
        message: `memory event references a block (\`${ref}\`) that is no longer in the week`,
        repair: 'leave it (history may outlive its block) or clear its `blockId`',
      })
    }
  }

  return errors
}

/** A row kept aside by a load or a restore, with where it came from. */
type AsideRow = { table: RowTable; row: unknown }

/** Split each table into the rows MEW reads (`usableRow`) and the rest. A
    missing id/dayKey/status/ts/kind makes a row unusable; an orphaned
    reference does not. The table around a bad row is always kept. */
function splitUsable(state: PersistedState): AsideRow[] {
  const aside: AsideRow[] = []
  for (const table of ROW_TABLES) {
    const rows = (state[table] ?? []) as unknown[]
    const kept = rows.filter((row) => usableRow(table, row))
    if (kept.length === rows.length) continue
    for (const row of rows) if (!usableRow(table, row)) aside.push({ table, row })
    ;(state as unknown as Record<RowTable, unknown[]>)[table] = kept
  }
  return aside
}

/* ── the writer seat (task 77): one writing tab per profile ──────────────

   The seat is a row in kv, `{ n, tab }`: a number every claim moves on, and
   the tab that holds it (the pair, so a copy whose row was cleared and
   claimed again never matches a seat held from before). A claim is a
   compare-and-swap of that row in one transaction, so of two tabs claiming
   at once exactly one wins.

   Every write checks the seat inside its own transaction: every read-write
   transaction takes kv into its scope, and each write reads the row on that
   same transaction before it goes down (IndexedDB runs read-write
   transactions that share a store one after another, across connections).
   A tab whose seat has moved writes nothing, on any connection to this
   database: the store's, the brain outbox's ledger, a load's heal. The
   write is refused with SeatMoved, and the tab follows and reads again.

   Exempt: the seat row itself (written only by a claim, which compares and
   swaps on its own transaction). Not covered: `wipe()` deletes the whole
   database (the dev helper __mewReset only). Until this tab claims or
   follows (`seatGuard.on`), writes pass as before: tests and tools that open
   the database without a seat. */

export interface SeatRow {
  n: number
  tab: string
}
export const SEAT_KEY = 'writerSeat'
/** this tab's seat, per page: `held` is null while it follows */
const seatGuard: { on: boolean; held: SeatRow | null } = { on: false, held: null }

/** A write refused because this tab does not hold the seat. */
export class SeatMoved extends Error {
  constructor() {
    super('the writer seat is held by another tab')
    this.name = 'SeatMoved'
  }
}
export const isSeatMoved = (err: unknown): boolean =>
  err instanceof Error && err.name === 'SeatMoved'

const sameSeat = (a: SeatRow | null | undefined, b: SeatRow | null | undefined) =>
  !!a && !!b && a.n === b.n && a.tab === b.tab

/** the one write that never checks the seat: the claim's own */
function seatRowOnly(table: string, req: DBCoreMutateRequest): boolean {
  if (table !== 'kv') return false
  if (req.type === 'put' || req.type === 'add')
    return req.values.every((v) => (v as { key?: unknown } | null)?.key === SEAT_KEY)
  if (req.type === 'delete') return req.keys.every((k) => k === SEAT_KEY)
  return false
}

function seatCheck(down: DBCore): Partial<DBCore> {
  return {
    ...down,
    transaction(stores, mode, options) {
      const scope = mode === 'readwrite' && !stores.includes('kv') ? [...stores, 'kv'] : stores
      return down.transaction(scope, mode, options)
    },
    table(name) {
      const table = down.table(name)
      return {
        ...table,
        async mutate(req) {
          if (seatGuard.on && !seatRowOnly(name, req)) {
            const held = seatGuard.held
            const row = held
              ? ((await down.table('kv').get({ trans: req.trans, key: SEAT_KEY })) as
                  { value?: SeatRow } | undefined)
              : undefined
            /* #291 M6 x task 77: a copy cleared under the app comes back with
               no seat at all. The tab that wrote it still writes: its seat
               goes back in this same transaction, so a claim made meanwhile
               (one transaction on kv as well) either came first and holds the
               row, which refuses this write, or comes after and finds it */
            if (held && row === undefined) {
              await down
                .table('kv')
                .mutate({ type: 'put', trans: req.trans, values: [{ key: SEAT_KEY, value: held }] })
              return table.mutate(req)
            }
            if (!held || !sameSeat(row?.value, held)) throw new SeatMoved()
          }
          return table.mutate(req)
        },
      }
    },
  }
}

/** The seat's side of storage, for the writer seat (state/writer.ts). */
export interface SeatStore {
  /** the seat as storage holds it */
  read(): Promise<SeatRow | null>
  /** In one transaction: when storage holds `expected` (or whatever it
      holds, for 'any', the claim of a tab that has the Web Lock or the
      owner's "use MEW here"), this tab takes the next seat and holds it;
      null when another tab took it first. */
  claim(expected: SeatRow | null | 'any', tab: string): Promise<SeatRow | null>
  /** this tab holds no seat: every write it makes is refused */
  drop(): void
  /** Whether this tab still holds the seat storage records (true while no
      seat is in play, and while a cleared copy holds none): for what no
      transaction checks, a call to the brain or the calendar, a file. A read: the seat can move right after it, so
      it guards what cannot be taken back, and the writes stay checked. */
  holds(): Promise<boolean>
}

export function createSeatStore(): SeatStore {
  const db = new MewDb()
  const read = async () => ((await db.kv.get(SEAT_KEY))?.value as SeatRow | undefined) ?? null
  return {
    read,
    async claim(expected, tab) {
      const won = await db.transaction('rw', db.kv, async () => {
        const now = await read()
        if (expected !== 'any' && !(now === null ? expected === null : sameSeat(now, expected)))
          return null
        const next: SeatRow = { n: (now?.n ?? 0) + 1, tab }
        await db.kv.put({ key: SEAT_KEY, value: next })
        return next
      })
      if (won) Object.assign(seatGuard, { on: true, held: won })
      return won
    },
    drop() {
      Object.assign(seatGuard, { on: true, held: null })
    },
    async holds() {
      if (!seatGuard.on) return true
      const held = seatGuard.held
      if (!held) return false
      /* a copy cleared under the app holds no seat: no other tab claimed
         it, so it is still this tab's, and its next write puts it back */
      const now = await read()
      return now === null || sameSeat(now, held)
    },
  }
}

/** The one IndexedDB schema. Exported for the brain outbox's ledger
    (adapters/brain/syncStore.ts), which opens its own connection to it.
    Every connection checks the writer seat on each write (seatCheck). */
export class MewDb extends Dexie {
  blocks!: EntityTable<Block, 'id'>
  captures!: EntityTable<Capture, 'id'>
  chat!: EntityTable<ChatMessage, 'id'>
  memory!: EntityTable<MemoryEvent, 'id'>
  kv!: EntityTable<{ key: string; value: unknown }, 'key'>
  sync!: EntityTable<SyncEntry, 'id'>
  auditLog!: EntityTable<AuditEntry, 'id'>
  chatDigests!: EntityTable<ChatDigest, 'dayKey'>
  brainDirty!: Table<DirtyRow, [string, string]>
  brainBase!: Table<BaseRow, [string, string]>

  constructor(options?: DexieOptions) {
    super('mew', options)
    this.version(1).stores({
      blocks: 'id, dayKey, status',
      captures: 'id, status',
      chat: 'id, ts',
      memory: 'id, ts, kind, dayKey',
      kv: 'key',
    })
    this.version(2).stores({
      sync: 'id, calId, blockId', // outbound ledger: what MEW pushed where
    })
    /* v3: an append-only migration/validation audit trail. No existing table
       changes shape, so old rows carry forward untouched; this version only
       adds the ledger that records what each future load did to recover. */
    this.version(3).stores({
      auditLog: 'id, version, timestamp, action',
    })
    /* v4 (the MEMORY lane): three new tables, no existing one changes shape.
       chatDigests holds each pruned day's chat digest on the device (S0).
       brainDirty and brainBase are the brain outbox's ledger (S3), keyed by
       brain and slug: what changed here and has not reached that brain, and
       the hash of what last landed there. */
    this.version(4).stores({
      chatDigests: 'dayKey',
      brainDirty: '[brainKey+slug], brainKey',
      brainBase: '[brainKey+slug], brainKey',
    })
    this.use({ stack: 'dbcore', name: 'writerSeat', create: seatCheck })
  }
}

/** a write a follower's read makes (a heal, the trail): refused, it is the
    writer's to make */
const unlessSeatMoved = (err: unknown) => {
  if (!isSeatMoved(err)) throw err
}

export function createDexieStorage(): StoragePort & BrainSyncStore {
  const db = new MewDb()

  /* Ask the browser to keep the owner's week under storage pressure. */
  askToKeep()

  /* DATA-SAFETY M6: the database closed under a running app. That is a
     delete (devtools, a site-data clear), an eviction, or a newer MEW in
     another window upgrading it; MEW closes it itself only to wipe it, and
     that close is its own. A deleted one comes back new and empty when it
     opens again (Dexie 4.4, checked). A copy that opens without its settings
     row is a lost one: the app is told, and puts back what it holds. One a
     newer MEW upgraded opens again at the version it has (Dexie 4.4 reopens
     on a VersionError) with its settings row, so nothing is said.

     The open after a close can fail: a site-data clear closes the connection
     while its deletion still runs, and an open asked then aborts. Dexie keeps
     an open that failed (complete, with no connection) and rejects every
     later call until open() is asked again, so the check asks it again on the
     write keeper's schedule until the copy opens; until then nothing reaches
     it, and the keeper holds what the app writes. */
  const lostHandlers: (() => void)[] = []
  let wiping = false
  /* a close asked for with auto-open off (db.close(), the wipe's delete) is
     on purpose: the copy stays closed until it is opened on purpose. Dexie
     4.4's hasBeenClosed() never reports one (it looks for 'DatabaseClosed';
     the error is named 'DatabaseClosedError'), so the adapter keeps it. */
  let closedOnPurpose = false
  const closeDb = db.close.bind(db)
  db.close = (options?: { disableAutoOpen: boolean }) => {
    if (options?.disableAutoOpen !== false) closedOnPurpose = true
    closeDb(options)
  }
  /* a copy that opened once: a start whose open fails is load's to tell */
  let opened = false
  db.on('ready', () => void (opened = true), true)
  /* closed under the app, and not yet seen open again */
  let unchecked = false
  let round = 0
  let checkTimer: ReturnType<typeof setTimeout> | null = null
  let checking: Promise<void> | null = null

  /** Ask a closed copy to open (Dexie keeps a failed open until asked). A
      copy closed on purpose (db.close(): its auto-open off) stays closed. */
  async function openAgain(): Promise<void> {
    if (db.isOpen()) return
    if (closedOnPurpose) throw new Dexie.DatabaseClosedError('closed on purpose')
    await db.open()
  }

  /** The copy after a close: open it, and tell the app when it came back
      empty. One check at a time; it rejects while the copy is out of reach. */
  function checkCopy(): Promise<void> {
    checking ??= (async () => {
      try {
        await openAgain()
        const row = await db.kv.get('settings')
        unchecked = false
        round = 0
        if (row) return
        console.warn('[mew/storage] this copy was cleared while MEW ran')
        for (const handler of lostHandlers) handler()
      } finally {
        checking = null
      }
    })()
    return checking
  }

  function checkLater(wait: number) {
    if (checkTimer) return
    checkTimer = setTimeout(() => {
      checkTimer = null
      if (!unchecked || wiping) return
      checkCopy().catch(() => {
        checkLater(RETRY_MS[round] ?? RETRY_EVERY_MS)
        round++
      })
    }, wait)
  }

  db.on('close', () => {
    /* MEW's own wipe or a close on purpose; a start whose open failed; a
       check already under way (its own failed open closes again) */
    if (wiping || closedOnPurpose || !opened || unchecked) return
    unchecked = true
    round = 0
    checkLater(0)
  })

  /* Best-effort audit write: the trail must never be the thing that breaks a
     load, so a failure to record is swallowed (and surfaced to the console). */
  async function audit(action: AuditEntry['action'], details: string): Promise<void> {
    try {
      await db.auditLog.put({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        version: SCHEMA_VERSION,
        timestamp: Date.now(),
        action,
        details,
      })
    } catch (err) {
      /* a follower's read leaves the trail to the writer (task 77) */
      if (!isSeatMoved(err)) console.warn('[mew/storage] could not write audit entry', err)
    }
  }

  /* inside a transaction that holds kv: the rows kept aside stay on this
     device, newest last */
  async function keepAside(rows: AsideRow[], from: 'load' | 'restore'): Promise<void> {
    const at = Date.now()
    const was = ((await db.kv.get(SET_ASIDE_KEY))?.value ?? []) as unknown[]
    await db.kv.put({
      key: SET_ASIDE_KEY,
      value: [...was, ...rows.map(({ table, row }) => ({ table, row, at, from }))],
    })
  }

  return {
    async load() {
      /* a start, or "try again now" after one whose open failed: ask the copy
         to open again (a failed open is kept until it is asked) */
      await (unchecked ? checkCopy() : openAgain())
      /* A bump can leave the DB at a higher version than this build last saw.
         Note it once per load so the trail shows which schema served the data.
         The note is the trail's, never the load's (DATA-SAFETY M5): a store
         that refuses it (a full disk) is still read, and noted next time.
         PERF 10: it is noted while the tables are read, and done before
         anything else is written to the trail */
      const noted = (async () => {
        try {
          const seen = (await db.kv.get('schemaVersion'))?.value
          if (seen !== SCHEMA_VERSION) {
            await db.kv.put({ key: 'schemaVersion', value: SCHEMA_VERSION })
            await audit(
              'migrate',
              `schema now at v${SCHEMA_VERSION}${typeof seen === 'number' ? ` (was v${seen})` : ' (first run on this version)'}`
            )
          }
        } catch (err) {
          /* a follower's read leaves the note to the writer (task 77) */
          if (!isSeatMoved(err))
            console.warn('[mew/storage] could not note the schema version', err)
        }
      })()

      /* Chat hydrates as the newest window only (#250 phase 2): boot stays
         flat however long the profile has lived. `reverse().limit(n)` walks
         the (ts, id) index from the newest end; re-reversing restores the
         ascending order the full `orderBy('ts')` scan used to return. Older
         pages come through loadChatBefore on demand; exportJson still reads
         the whole table. PERF 10: one row past the window says whether older
         rows wait, in the same read (a count after it was a round trip). */
      const [blocks, captures, chatWindow, memory, settingsRow, broughtIn] = await Promise.all([
        db.blocks.toArray(),
        db.captures.toArray(),
        db.chat
          .orderBy('ts')
          .reverse()
          .limit(CHAT_BOOT_PAGE + 1)
          .toArray(),
        db.memory.orderBy('ts').toArray(),
        db.kv.get('settings'),
        db.kv.get(BROUGHT_IN_KEY),
      ])
      await noted
      const state: PersistedState = {
        blocks,
        captures,
        chat: chatWindow.slice(0, CHAT_BOOT_PAGE).reverse(),
        memory,
        settings: (settingsRow?.value as Settings) ?? null,
        ...(broughtIn ? { broughtIn: true as const } : {}),
        chatHasEarlier: chatWindow.length > CHAT_BOOT_PAGE,
      }

      /* Validate the loaded state (chat: the hydrated window — rows outside
         it are validated when a page loads them in). Old data that survived a
         version bump without a now-required field is caught here — logged
         with context, never left to cause undefined behavior downstream. */
      const errors = validateSchema(state)
      if (errors.length) {
        console.warn(
          `[mew/storage] schema validation found ${errors.length} issue(s) after loading at v${SCHEMA_VERSION}:`
        )
        for (const e of errors) {
          console.warn(`  · ${e.table}${e.id ? ` (${e.id})` : ''}: ${e.message} — try: ${e.repair}`)
        }
        await audit(
          'validate',
          `${errors.length} issue(s): ${errors.map((e) => `${e.table}${e.id ? `#${e.id}` : ''} — ${e.message}`).join('; ')}`
        )

        /* No data loss: a row MEW cannot read is kept aside (SET_ASIDE_KEY)
           and every other row of its table loads. Emptying a table would
           read, with brain records on, as every rule in it let go. */
        const aside = splitUsable(state)
        if (aside.length) {
          /* a tab that follows keeps nothing aside and says nothing of it:
             the writer's own load does (task 77); it shows what it can read */
          const kept = await db
            .transaction('rw', [db.blocks, db.captures, db.chat, db.memory, db.kv], async () => {
              await keepAside(aside, 'load')
              for (const table of ROW_TABLES) {
                const ids = aside.flatMap((a) =>
                  a.table === table ? [(a.row as { id?: unknown }).id] : []
                )
                const keys = ids.filter((id): id is string | number =>
                  ['string', 'number'].includes(typeof id)
                )
                if (keys.length) await db[table].bulkDelete(keys as string[])
              }
            })
            .then(
              () => true,
              (err: unknown) => (unlessSeatMoved(err), false)
            )
          if (!kept) return state
          state.setAside = aside.length
          await audit(
            'fallback',
            `kept ${aside.length} unreadable row(s) aside (${[...new Set(aside.map((a) => a.table))].join(', ')}); every other row loaded`
          )
          console.warn(
            `[mew/storage] kept ${aside.length} unreadable row(s) aside under kv ${SET_ASIDE_KEY}; every other row loaded`
          )
        }
      }

      return state
    },
    async putBlocks(blocks) {
      await db.blocks.bulkPut(blocks)
    },
    async deleteBlocks(ids) {
      await db.blocks.bulkDelete(ids)
    },
    async putCaptures(captures) {
      await db.captures.bulkPut(captures)
    },
    async deleteCaptures(ids) {
      await db.captures.bulkDelete(ids)
    },
    async putChat(msgs) {
      await db.chat.bulkPut(msgs)
    },
    async countChat() {
      return db.chat.count()
    },
    async loadChatBefore(ts, id, limit) {
      /* the (ts, id) cursor, exactly: walk the ts index downward from the
         cursor's millisecond; the filter drops the cursor row and any tied
         sibling at/after it in chat order, so a burst of same-ms messages
         pages without a skip or a double. Ties are a handful of rows at most
         — the index bound (`belowOrEqual`) keeps the scan tight. */
      const page = await db.chat
        .where('ts')
        .belowOrEqual(ts)
        .reverse()
        .filter((m) => m.ts < ts || m.id < id)
        .limit(limit)
        .toArray()
      return page.reverse() // walked newest-first; hand back ascending
    },
    async loadChatOlderThan(ts) {
      return db.chat.where('ts').below(ts).toArray() // index order: ascending
    },
    async deleteChat(ids) {
      await db.chat.bulkDelete(ids)
    },
    async putChatDigest(digest) {
      await db.chatDigests.put(digest)
    },
    async loadChatDigest(day) {
      return (await db.chatDigests.get(day)) ?? null
    },
    async loadChatDigests() {
      return db.chatDigests.orderBy('dayKey').toArray()
    },
    async getSyncValue(key) {
      return (await db.kv.get(key))?.value
    },
    async putSyncValue(key, value) {
      await db.kv.put({ key, value })
    },
    async foldMemory(events, removeIds) {
      await db.transaction('rw', db.memory, async () => {
        await db.memory.bulkDelete(removeIds)
        await db.memory.bulkPut(events)
      })
    },
    async putMemory(events) {
      await db.memory.bulkPut(events)
    },
    async deleteMemory(ids) {
      await db.memory.bulkDelete(ids)
    },
    async putSettings(s) {
      await db.kv.put({ key: 'settings', value: s })
    },
    async loadSyncMap() {
      return db.sync.toArray()
    },
    async saveSyncMap(put, removeIds) {
      await db.transaction('rw', db.sync, async () => {
        if (put.length) await db.sync.bulkPut(put)
        if (removeIds.length) await db.sync.bulkDelete(removeIds)
      })
    },
    async deleteSyncForCalendar(calId) {
      await db.sync.where('calId').equals(calId).delete()
    },
    async exportJson() {
      /* a backup is EVERYTHING: read the tables directly, never load() —
         load() windows chat to the boot page (#250 phase 2), and a backup
         that silently dropped old messages would betray the export promise. */
      /* every table in one read transaction (DATA-SAFETY m4): a write that
         lands while the export reads is in it whole, or not at all */
      const [blocks, captures, chat, memory, chatDigests, settingsRow] = await db.transaction(
        'r',
        [db.blocks, db.captures, db.chat, db.memory, db.chatDigests, db.kv],
        () =>
          Promise.all([
            db.blocks.toArray(),
            db.captures.toArray(),
            db.chat.orderBy('ts').toArray(),
            db.memory.orderBy('ts').toArray(),
            db.chatDigests.orderBy('dayKey').toArray(),
            db.kv.get('settings'),
          ])
      )
      /* a backup travels (downloads folder, cloud drives) — API keys don't.
         stripSecrets owns the redaction (storage-port.ts) so the SQLite vehicle
         and the key-audit suite share one source of truth; restore re-enters
         this device's keys in Settings. Compact (PERF 11): a restore reads it
         with JSON.parse, which reads an older indented backup the same, and a
         year of history is a third smaller and quicker to write. */
      return JSON.stringify({
        blocks,
        captures,
        chat,
        memory,
        chatDigests,
        settings: stripSecrets((settingsRow?.value as Settings) ?? null),
      })
    },
    async importJson(json, opts = {}) {
      const state = backupOf(json)
      if (!state) throw new Error('this file holds no MEW backup: blocks and memory arrays')
      /* a row MEW cannot read is kept aside, never written: on the next
         load it would cost its whole table */
      const aside = splitUsable(state)
      await db.transaction(
        'rw',
        [
          db.blocks,
          db.captures,
          db.chat,
          db.memory,
          db.chatDigests,
          db.kv,
          db.brainBase,
          db.brainDirty,
        ],
        async () => {
          const current = (await db.kv.get('settings'))?.value as Partial<Settings> | undefined
          /* a backup from before v4 has no chatDigests: the digests then lived
             only in the brain, so the ones on this device stay as they are */
          const digests = Array.isArray(state.chatDigests) ? state.chatDigests : null
          await Promise.all([
            db.blocks.clear(),
            db.captures.clear(),
            db.chat.clear(),
            db.memory.clear(),
            digests && db.chatDigests.clear(),
            db.kv.where('key').startsWith(LEGACY_DIGESTS_MARKER).delete(),
          ])
          await db.blocks.bulkPut(state.blocks ?? [])
          await db.captures.bulkPut(state.captures ?? [])
          await db.chat.bulkPut(state.chat ?? [])
          await db.memory.bulkPut(state.memory ?? [])
          if (digests) await db.chatDigests.bulkPut(digests)
          if (state.settings) {
            /* SEC 2: the backup's data and choices; this device's keys and connections */
            await db.kv.put({
              key: 'settings',
              value: restoredSettings(state.settings, current, { putBack: !!opts.putBack })
                .settings,
            })
          }
          if (aside.length) await keepAside(aside, 'restore')
          /* task 199: this profile has brought something in, so its empty
             tables are the owner's and no start seeds them */
          await db.kv.put({ key: BROUGHT_IN_KEY, value: true })
          /* MEMORY restore safety (M1): what landed on any brain is no guide
             to the restored copy, so it goes with the import, and the outbox
             finishes the restore whenever it next runs, whatever the switch */
          if (opts.restore) {
            await db.brainBase.clear()
            await db.brainDirty.clear()
            await db.kv.put({ key: RESTORE_PENDING_KEY, value: Date.now() })
          }
          /* task 110: which put-back these tables are commits with them, so
             a tap after a cut reads it true exactly when this import landed */
          if (opts.putBack) await db.kv.put({ key: PUT_BACK_LANDED_KEY, value: opts.putBack })
          else await db.kv.delete(PUT_BACK_LANDED_KEY)
        }
      )
      return { setAside: aside.length }
    },
    onLost(handler) {
      lostHandlers.push(handler)
    },
    reopen() {
      return unchecked ? checkCopy() : openAgain()
    },
    async putBackLanded() {
      const value = (await db.kv.get(PUT_BACK_LANDED_KEY))?.value
      return typeof value === 'string' ? value : null
    },
    async putBackSaid(id) {
      await db.transaction('rw', db.kv, async () => {
        if ((await db.kv.get(PUT_BACK_LANDED_KEY))?.value === id)
          await db.kv.delete(PUT_BACK_LANDED_KEY)
      })
    },
    async getAuditLog() {
      /* newest first — the most recent load's story reads at the top */
      return db.auditLog.orderBy('timestamp').reverse().toArray()
    },
    async wipe() {
      wiping = true // this close is MEW's own (M6)
      try {
        await db.delete()
        closedOnPurpose = false // the wipe opens it again
        await db.open()
      } finally {
        wiping = false
        closedOnPurpose = false
      }
    },
  }
}
