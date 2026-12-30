/* SQLite StoragePort for MEW Core (Bun's built-in bun:sqlite — no native dep).
   Entities are stored as JSON blobs keyed by id: load returns whole objects,
   exactly as the Dexie vehicle does, so the engine above the seam is unchanged.
   ARCHITECTURE.md §2: "the core never changes; B/C just swap the adapter." */
import { Database } from 'bun:sqlite'
import {
  CHAT_BOOT_PAGE,
  backupOf,
  chatOrder,
  restoredSettings,
  stripSecrets,
  usableRow,
} from '../../../app/src/adapters/storage-port'
import type { AuditEntry, PersistedState, StoragePort } from '../../../app/src/adapters/storage-port'
import type { Block, Capture, ChatMessage, MemoryEvent, Settings } from '../../../app/src/domain/types'
import type { SyncEntry } from '../../../app/src/adapters/calendar/types'

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS blocks   (id TEXT PRIMARY KEY, json TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS captures (id TEXT PRIMARY KEY, json TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS chat     (id TEXT PRIMARY KEY, json TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS memory   (id TEXT PRIMARY KEY, json TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS kv       (key TEXT PRIMARY KEY, json TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS sync     (id TEXT PRIMARY KEY, calId TEXT NOT NULL, json TEXT NOT NULL)',
  /* migration/validation audit trail — parity with the Dexie v3 `auditLog` */
  'CREATE TABLE IF NOT EXISTS auditLog (id TEXT PRIMARY KEY, ts INTEGER NOT NULL, json TEXT NOT NULL)',
]

export function createSqliteStorage(path = ':memory:'): StoragePort {
  const db = new Database(path)
  for (const stmt of SCHEMA) db.run(stmt)

  const allOf = <T>(table: string): T[] =>
    (db.query(`SELECT json FROM ${table}`).all() as { json: string }[]).map((r) => JSON.parse(r.json) as T)

  /* raw insert (no transaction) so it composes inside importJson's own tx */
  const putRows = <T extends { id: string }>(table: string, rows: T[]) => {
    const stmt = db.prepare(`INSERT OR REPLACE INTO ${table} (id, json) VALUES (?, ?)`)
    for (const it of rows) stmt.run(it.id, JSON.stringify(it))
  }
  const upsert = <T extends { id: string }>(table: string, rows: T[]) => db.transaction(() => putRows(table, rows))()

  const delByIds = (table: string, ids: string[]) => {
    if (!ids.length) return
    const stmt = db.prepare(`DELETE FROM ${table} WHERE id = ?`)
    db.transaction(() => {
      for (const id of ids) stmt.run(id)
    })()
  }

  /* rows are opaque JSON blobs, so chat ordering/paging happens in JS over
     the parsed rows — same (ts, id) order the Dexie index walks, one shared
     comparator (storage-port.chatOrder) so the vehicles cannot drift */
  const chatAsc = (): ChatMessage[] => allOf<ChatMessage>('chat').sort(chatOrder)

  const getSettings = (): Settings | null => {
    const row = db.query("SELECT json FROM kv WHERE key = 'settings'").get() as { json: string } | null
    return row ? (JSON.parse(row.json) as Settings) : null
  }
  const putSettingsRow = (s: Settings) =>
    db.prepare("INSERT OR REPLACE INTO kv (key, json) VALUES ('settings', ?)").run(JSON.stringify(s))

  return {
    async load(): Promise<PersistedState> {
      return {
        blocks: allOf<Block>('blocks'),
        captures: allOf<Capture>('captures'),
        /* the boot window, same contract as the Dexie vehicle (#250 phase 2) */
        chat: chatAsc().slice(-CHAT_BOOT_PAGE),
        memory: allOf<MemoryEvent>('memory'),
        settings: getSettings(),
      }
    },
    async putBlocks(blocks) {
      upsert('blocks', blocks)
    },
    async deleteBlocks(ids) {
      delByIds('blocks', ids)
    },
    async putCaptures(captures) {
      upsert('captures', captures)
    },
    async deleteCaptures(ids) {
      delByIds('captures', ids)
    },
    async putChat(msgs) {
      upsert('chat', msgs)
    },
    async countChat(): Promise<number> {
      return (db.query('SELECT COUNT(*) AS n FROM chat').get() as { n: number }).n
    },
    async loadChatBefore(ts, id, limit) {
      /* strictly before the (ts, id) cursor — the newest `limit`, ascending */
      const older = chatAsc().filter((m) => m.ts < ts || (m.ts === ts && m.id < id))
      return older.slice(-limit)
    },
    async loadChatOlderThan(ts) {
      return chatAsc().filter((m) => m.ts < ts)
    },
    async deleteChat(ids) {
      delByIds('chat', ids)
    },
    async putMemory(events) {
      upsert('memory', events)
    },
    async deleteMemory(ids) {
      delByIds('memory', ids)
    },
    async putSettings(s) {
      putSettingsRow(s)
    },
    async loadSyncMap(): Promise<SyncEntry[]> {
      return (db.query('SELECT json FROM sync').all() as { json: string }[]).map((r) => JSON.parse(r.json) as SyncEntry)
    },
    async saveSyncMap(put, removeIds) {
      const ins = db.prepare('INSERT OR REPLACE INTO sync (id, calId, json) VALUES (?, ?, ?)')
      const del = db.prepare('DELETE FROM sync WHERE id = ?')
      db.transaction(() => {
        for (const e of put) ins.run(e.id, e.calId, JSON.stringify(e))
        for (const id of removeIds) del.run(id)
      })()
    },
    async deleteSyncForCalendar(calId) {
      db.prepare('DELETE FROM sync WHERE calId = ?').run(calId)
    },
    async exportJson(): Promise<string> {
      /* a backup is EVERYTHING: whole tables, never load() — load() windows
         chat to the boot page (#250 phase 2). Keys still don't travel:
         stripSecrets owns the redaction (app storage-port.ts), shared with the
         Dexie vehicle so both strip the same set; restore re-enters this
         device's keys in Settings. */
      const state: PersistedState = {
        blocks: allOf<Block>('blocks'),
        captures: allOf<Capture>('captures'),
        chat: chatAsc(),
        memory: allOf<MemoryEvent>('memory'),
        settings: getSettings(),
      }
      return JSON.stringify({ ...state, settings: stripSecrets(state.settings) }, null, 2)
    },
    async importJson(json) {
      /* the Dexie vehicle's rules: a file that holds no MEW backup changes
         nothing, and a row MEW cannot read is left out, counted */
      const state = backupOf(json)
      if (!state) throw new Error('this file holds no MEW backup: blocks and memory arrays')
      const current = getSettings()
      let setAside = 0
      const usable = <T>(table: 'blocks' | 'captures' | 'chat' | 'memory', rows: T[]): T[] => {
        const kept = rows.filter((row) => usableRow(table, row))
        setAside += rows.length - kept.length
        return kept
      }
      db.transaction(() => {
        for (const t of ['blocks', 'captures', 'chat', 'memory']) db.run(`DELETE FROM ${t}`)
        putRows('blocks', usable('blocks', state.blocks ?? []))
        putRows('captures', usable('captures', state.captures ?? []))
        putRows('chat', usable('chat', state.chat ?? []))
        putRows('memory', usable('memory', state.memory ?? []))
        if (state.settings) {
          /* SEC 2: the backup's data and choices; this device's keys and connections */
          putSettingsRow(restoredSettings(state.settings, current).settings)
        }
      })()
      return { setAside }
    },
    async getAuditLog(): Promise<AuditEntry[]> {
      /* newest first — the most recent load's story reads at the top */
      return (db.query('SELECT json FROM auditLog ORDER BY ts DESC').all() as { json: string }[]).map(
        (r) => JSON.parse(r.json) as AuditEntry,
      )
    },
    async wipe() {
      db.transaction(() => {
        for (const t of ['blocks', 'captures', 'chat', 'memory', 'kv', 'sync', 'auditLog']) db.run(`DELETE FROM ${t}`)
      })()
    },
  }
}
