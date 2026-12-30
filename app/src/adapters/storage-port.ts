/* StoragePort — the persistence contract, decoupled from any implementation.
   Dexie (browser) and SQLite (MEW Core) both satisfy it; neither leaks into
   this file, so Core can import the contract without pulling in Dexie. This
   is the seam ARCHITECTURE.md §2 names ("StoragePort ← Dexie/IndexedDB
   (Tauri: SQLite)"). */
import type { Block, Capture, ChatMessage, MemoryEvent, Settings } from '../domain/types'
import type { SyncEntry } from './calendar/types'
import type { ChatDigest } from './brain/syncStore'

/* The on-device secrets, named in ONE place so every exit path agrees on what
   a secret is. A backup travels (downloads folder, cloud drives, a synced
   Documents dir); these never ride along — each device keeps its own keys and
   a restore re-enters them in Settings (PRODUCT LAW: keys never leave the
   device). Both vehicles (Dexie in the browser, SQLite in MEW Core) strip the
   same set via stripSecrets, and the key-audit suite asserts against this
   constant so the list can't drift out from under the redaction. */
export const SECRET_SETTING_KEYS = ['anthropicKey', 'openaiKey', 'brainToken'] as const

/** Return a copy of `settings` with every secret field blanked to ''. Null
    passes through. Pure + Dexie-free so both storage vehicles share it and a
    backup can never carry a key. */
export function stripSecrets(settings: Settings | null): Settings | null {
  if (!settings) return settings
  const out = { ...settings }
  for (const k of SECRET_SETTING_KEYS) out[k] = ''
  return out
}

export interface PersistedState {
  blocks: Block[]
  captures: Capture[]
  /** The BOOT WINDOW, not the table: `load()` hydrates only the newest
      `CHAT_BOOT_PAGE` messages so startup stays flat on a years-old profile
      (#250 phase 2). Older pages arrive on demand via `loadChatBefore`;
      `exportJson` reads the whole table and is never windowed. */
  chat: ChatMessage[]
  memory: MemoryEvent[]
  settings: Settings | null
  /** Whole condensed days. Absent in a backup from before Dexie v4, and a
      restore of one keeps the digests this device holds. */
  chatDigests?: ChatDigest[]
}

/** The kv key that marks the legacy chat-digest import done for one brain is
    this prefix plus the brain's key. A restore clears every such mark, so the
    import runs again on the next connect and brings back any digest the
    restored copy lacks. */
export const LEGACY_DIGESTS_MARKER = 'legacyChatDigests:'

/** How many chat messages `load()` hydrates at boot — the newest window.
    One constant so every vehicle (Dexie, SQLite, fakes) pages identically. */
export const CHAT_BOOT_PAGE = 200

/** Chat is ordered by (ts, id): ts ascending, id as the tiebreak within one
    millisecond — the exact order `load()` returns and `loadChatBefore` pages
    by, so a cursor at the window's head never skips or doubles a tied row. */
export function chatOrder(a: ChatMessage, b: ChatMessage): number {
  return a.ts - b.ts || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

/** One thing that's wrong with loaded state — emitted by `validateSchema`, never
    thrown. Each carries enough context to log honestly and to suggest a repair,
    so a version bump that lands old data missing a now-required field surfaces as
    a named problem (with a fix), not silent undefined behavior downstream. */
export interface ValidationError {
  /** Which table the bad row lives in — also the unit of clear-and-recover. */
  table: 'blocks' | 'captures' | 'chat' | 'memory'
  /** Stable row id when we have one, so the log points at a specific record. */
  id?: string
  /** What's wrong, in plain words (e.g. "block is missing required `dayKey`"). */
  message: string
  /** A positive next step — how to make this row valid again. */
  repair: string
}

/** Append-only migration/validation audit trail (the v3 `auditLog` table). Every
    schema upgrade, validation failure, and table fallback writes one row, so a
    user (or we) can read in the console exactly what happened on load — the
    Flyway/Liquibase audit-trail discipline, kept local-first. */
export interface AuditEntry {
  id: string
  /** Dexie schema version in effect when this happened. */
  version: number
  timestamp: number
  action: 'migrate' | 'validate' | 'fallback'
  details: string
}

export interface StoragePort {
  /** Boot state. `chat` is the newest `CHAT_BOOT_PAGE` window (see
      `PersistedState.chat`); every other table loads whole. */
  load(): Promise<PersistedState>
  putBlocks(blocks: Block[]): Promise<void>
  deleteBlocks(ids: string[]): Promise<void>
  putCaptures(captures: Capture[]): Promise<void>
  /** Drop captures by id — the undo path (#162) needs to take back a capture a
      tool jotted down this turn; nothing else removes one (a placed capture is
      updated in place, not deleted). */
  deleteCaptures(ids: string[]): Promise<void>
  putChat(msgs: ChatMessage[]): Promise<void>
  /** How many chat messages the table holds — with the boot window's length
      this answers "is there an earlier page?" without loading one. */
  countChat(): Promise<number>
  /** The page of chat strictly before the (ts, id) cursor in `chatOrder` —
      the newest `limit` of what's older, ascending. The id tiebreak keeps a
      cursor inside a burst of same-millisecond messages exact: no row is
      skipped or returned twice across pages. */
  loadChatBefore(ts: number, id: string, limit: number): Promise<ChatMessage[]>
  /** Every chat message with ts strictly below the horizon, ascending — the
      condensation pass reads the TABLE (the boot window can't see this far
      back) to distill old chat into brain facts (#250 phase 2). */
  loadChatOlderThan(ts: number): Promise<ChatMessage[]>
  /** Prune chat by id — only the condensation pass removes messages, and only
      after their day's digest provably landed in a connected brain. */
  deleteChat(ids: string[]): Promise<void>
  /** Commit a folded summary and every raw/absorbed row it replaces together.
      Older vehicles may omit it; the store's fallback preserves their behavior. */
  foldMemory?(put: MemoryEvent[], removeIds: string[]): Promise<void>
  putMemory(events: MemoryEvent[]): Promise<void>
  deleteMemory(ids: string[]): Promise<void>
  putSettings(s: Settings): Promise<void>
  loadSyncMap(): Promise<SyncEntry[]>
  saveSyncMap(put: SyncEntry[], removeIds: string[]): Promise<void>
  deleteSyncForCalendar(calId: string): Promise<void>
  exportJson(): Promise<string>
  importJson(json: string): Promise<void>
  /** Read the migration/validation audit trail, newest first. */
  getAuditLog(): Promise<AuditEntry[]>
  wipe(): Promise<void>
  /** DATA-SAFETY M6: called when this copy was cleared while the app runs
      (deleted, evicted); the store is open again, empty. Vehicles that
      cannot tell omit it. */
  onLost?(handler: () => void): void
  /** DATA-SAFETY M5: ask this copy to open again when it is closed (a failed
      open is kept until it is asked again). Resolves once it is open, and
      rejects while it stays out of reach. Vehicles that never close omit it. */
  reopen?(): Promise<void>
}

/** DATA-SAFETY M5: the waits before each try at a write (or an open) that
    did not go through, then the wait between the ones after. The write
    keeper and the reopen after a close share them. */
export const RETRY_MS = [1_000, 5_000, 15_000] as const
export const RETRY_EVERY_MS = 30_000
