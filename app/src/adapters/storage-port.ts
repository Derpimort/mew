/* StoragePort — the persistence contract, decoupled from any implementation.
   Dexie (browser) and SQLite (MEW Core) both satisfy it; neither leaks into
   this file, so Core can import the contract without pulling in Dexie. This
   is the seam ARCHITECTURE.md §2 names ("StoragePort ← Dexie/IndexedDB
   (Tauri: SQLite)"). */
import { DEFAULT_SETTINGS } from '../domain/types'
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

/** Task 195: what this device alone decides, which no backup carries: whether its
    Claude Code runs on the plan with the key or token in MEW's environment set aside. A
    backup restored on another machine never makes that choice there. */
export const DEVICE_ONLY_KEYS = ['claudeKeysAside'] as const

/** The Dexie schema version this app ships. A bump adds a `.version(n)`
    block in storage.ts and is recorded in the audit log on the load that
    first sees it; a close's journal is written under it (task 139). */
export const SCHEMA_VERSION = 4

/** Return a copy of `settings` with every secret field blanked to '', and with
    what this device alone decides (DEVICE_ONLY_KEYS) left out: what may leave
    this device. Null passes through. Pure + Dexie-free so both storage
    vehicles share it and a backup can never carry a key. */
export function stripSecrets(settings: Settings | null): Settings | null {
  const out = blankSecrets(settings)
  if (out) for (const k of DEVICE_ONLY_KEYS) delete out[k]
  return out
}

/** Return a copy of `settings` with every secret field blanked to '', and
    what this device alone decides kept: what may sit in this device's own
    storage and come back to it, as a close's journal does (task 139). Null
    passes through. */
export function blankSecrets(settings: Settings | null): Settings | null {
  if (!settings) return settings
  const out = { ...settings }
  for (const k of SECRET_SETTING_KEYS) out[k] = ''
  return out
}

/** What a restore left with this device rather than take from the backup,
    named in the restore line so the owner knows where Settings stands. */
export interface RestoreAside {
  /** the backup's brain address (host:port), where this device kept its own */
  brain?: string
  /** the backup's brain address, taken by a device with no brain of its own:
      it waits in Settings for its token, switched off */
  brainReady?: string
  /** the backup's Ollama address (host:port), where this device kept its own */
  ollama?: string
  /** the backup's capture shortcut, which has no Ctrl, Alt or Cmd key */
  hotkey?: string
  /** task 184: the names of this device's own switches that a restore left
      as they were, where the backup would have set them otherwise */
  device?: string[]
}

/** Task 184: this device's own switches, each with the name the restore's
    line gives it */
const DEVICE_OWN = [
  ['model access', 'modelAccess', 'claudePlanModel', 'chatgptPlanModel', 'claudeKeysAside'],
  ['web research setting', 'webResearch'],
  ['tool server', 'mcpServer'],
] as const

/* A system-wide shortcut holds one of these, so it never takes a key other
   apps type with (Shift alone is a capital letter). The names are the ones
   the shell's accelerator parser reads. */
const HOTKEY_MODIFIERS = new Set([
  'ctrl',
  'control',
  'alt',
  'option',
  'cmd',
  'command',
  'super',
  'meta',
  'cmdorctrl',
  'cmdorcontrol',
  'commandorctrl',
  'commandorcontrol',
])

/** "CmdOrCtrl+Shift+C" has one; "C", "Space" and "Shift+A" do not. */
export function hotkeyHasModifier(accel: string): boolean {
  const parts = accel.split('+').map((part) => part.trim().toLowerCase())
  return parts.length > 1 && parts.slice(0, -1).some((part) => HOTKEY_MODIFIERS.has(part))
}

function hostOf(url: string): string {
  try {
    return new URL(url).host || url.trim()
  } catch {
    return url.trim()
  }
}

/** Task 113: the settings that describe THIS device, not the owner's data:
    DS-1's print of the seed this profile started as, the hold and offer on
    its own Documents/MEW backup, the copy it kept of one, the dated copy
    it writes while one is owed (backupDated, #291) and the day of its last
    dated copy (backupDatedDay, PERF 22), and the debrief pages and block
    events it still owes its brains (tasks 108 and 88), and the tags of the
    way-back copies on its disk (wayBackTags, task 305). A restore, a bring-back and
    the start-up offer's accept never take them from a backup: a backup's
    hold would let a backup be written over one still owed a copy. A
    put-back's copy was taken on this device, so it brings back what it held
    of DS-1's where the disk still matches it (putBackDisk). The backfill
    ledger follows the brain it names instead (restoredBackfill). */
export const MACHINE_KEYS = [
  'seedPrint',
  'backupHold',
  'backupOffer',
  'backupKept',
  'backupDated',
  'backupDatedDay',
  'brainDebriefOwed',
  'brainEventsOwed',
  'wayBackTags',
] as const
export type MachineKey = (typeof MACHINE_KEYS)[number]

/** The file every backup writes, and the one DS-1's hold keeps */
const LATEST_BACKUP = 'mew-backup.json'

/** Task 113, by the ruling on the browser check (R1): a put-back's copy was
    taken on this device just before the restore it undoes, so the hold and
    offer it holds are this device's own from then. They come back with it
    while the disk still holds what they name:
    - an offer on a kept copy (a dated file, which no backup writes over);
    - a hold or an offer on mew-backup.json while this device's hold is
      still 'keep', so nothing has been written over that file since;
    - once that file has been kept since (backupKept), the offer points at
      the kept copy, and the hold stays lifted.
    Otherwise this device's own stay: mew-backup.json may hold other data by
    then. A hold this device has on now is never lifted, and the dated copy
    this device writes while one is owed (backupDated) goes with the hold:
    this device's own while the hold stays, none once it is lifted. The
    seed's print
    comes back with the copy it describes, so a put-back to the untouched
    seed is known as the seed again (task 108's gate, backups waiting). */
export function putBackDisk(
  own: Partial<Settings>,
  then: Partial<Settings>
): Pick<Settings, 'seedPrint' | 'backupHold' | 'backupOffer' | 'backupDated'> {
  const owed = own.backupHold === 'keep' ? ('keep' as const) : undefined
  const named = then.backupOffer
  const disk =
    named && named !== LATEST_BACKUP
      ? { backupHold: owed, backupOffer: named }
      : owed && (named === LATEST_BACKUP || then.backupHold === 'keep')
        ? { backupHold: owed, backupOffer: named }
        : then.backupHold === 'keep' && named === LATEST_BACKUP && own.backupKept
          ? { backupHold: undefined, backupOffer: own.backupKept }
          : { backupHold: own.backupHold, backupOffer: own.backupOffer }
  const dated = disk.backupHold === 'keep' ? own.backupDated : undefined
  return { seedPrint: then.seedPrint, ...disk, backupDated: dated }
}

/** Task 113, by the ruling on review M1: the backfill ledger
    (brainBackfillAt) is each brain's, keyed by the brain it names, and a
    restore never lowers a mark this profile holds (an older mark re-sends
    the window, and the pinned brain drops its repeated entries).
    - An endpoint ('endpoint:<url>') is the same brain from any profile: it
      keeps the higher of this profile's mark and the backup's, so a new or
      reinstalled profile on that brain offers it nothing again.
    - 'sidecar' is this machine's own brain: storage keeps this profile's
      mark alone, and none when it holds none. At the restore's landing the
      store may take the backup's mark after this sidecar proves it holds a
      page in that window; an empty or unanswered sidecar gets the backfill. */
export function restoredBackfill(
  own: Record<string, number> | undefined,
  backup: Record<string, number> | undefined
): Record<string, number> | undefined {
  const marks: Record<string, number> = { ...(own ?? {}) }
  for (const [key, at] of Object.entries(backup ?? {}))
    if (key.startsWith('endpoint:') && typeof at === 'number' && !(marks[key] >= at))
      marks[key] = at
  return Object.keys(marks).length ? marks : undefined
}

/** SEC 2: the settings a restore lands. A backup brings the owner's data and
    choices; what points this device somewhere stays this device's own, in
    both storage vehicles:
    - its model keys and brain token, always;
    - whether its brain is connected (brainEnabled), always, so a backup never
      connects a brain by itself;
    - its brain address (brainUrl, brainMode) while its brain is on or holds a
      token; a device with neither takes the backup's address, ready for its
      token in Settings;
    - its answer to whether its brain keeps MEW's memory (brainRecords,
      brainRecordsAsked), always: that is asked on this device and confirmed
      here, and an older backup without it would switch memory off;
    - its Ollama address, always;
    - its capture shortcut, when the backup's has no Ctrl, Alt or Cmd key;
    - its machine keys (MACHINE_KEYS), always, and none when it holds none;
      a put-back (`putBack`) brings back DS-1's where the disk matches
      (putBackDisk);
    - its backfill marks by the brain each names (restoredBackfill).
    `aside` names what the backup held that this device kept its own of. */
export function restoredSettings(
  backup: Settings,
  here: Partial<Settings> | null | undefined,
  opts: { putBack?: boolean } = {}
): { settings: Settings; aside: RestoreAside } {
  const own = { ...DEFAULT_SETTINGS, ...(here ?? {}) }
  const keepsBrain = own.brainEnabled || own.brainToken !== ''
  const brain = keepsBrain
    ? { brainUrl: own.brainUrl, brainMode: own.brainMode }
    : { brainUrl: backup.brainUrl ?? own.brainUrl, brainMode: backup.brainMode ?? own.brainMode }
  const theirs = backup.globalCaptureHotkey
  const hotkey =
    theirs === null || (typeof theirs === 'string' && hotkeyHasModifier(theirs))
      ? theirs
      : own.globalCaptureHotkey
  const aside: RestoreAside = {}
  const backupBrain = backup.brainEnabled && backup.brainUrl ? hostOf(backup.brainUrl) : null
  if (backupBrain && keepsBrain && backupBrain !== hostOf(own.brainUrl)) aside.brain = backupBrain
  if (backupBrain && !keepsBrain) aside.brainReady = backupBrain
  if (backup.ollamaUrl && hostOf(backup.ollamaUrl) !== hostOf(own.ollamaUrl))
    aside.ollama = hostOf(backup.ollamaUrl)
  if (typeof theirs === 'string' && hotkey !== theirs) aside.hotkey = theirs
  const settings: Settings = {
    ...backup,
    anthropicKey: own.anthropicKey,
    openaiKey: own.openaiKey,
    brainToken: own.brainToken,
    brainEnabled: own.brainEnabled,
    brainRecords: own.brainRecords,
    brainRecordsAsked: own.brainRecordsAsked,
    ...brain,
    ollamaUrl: own.ollamaUrl,
    globalCaptureHotkey: hotkey,
  }
  const mine: Partial<Pick<Settings, MachineKey>> = {
    ...own,
    ...(opts.putBack ? putBackDisk(own, backup) : {}),
  }
  for (const key of MACHINE_KEYS) {
    if (mine[key] === undefined) delete settings[key]
    else (settings as Record<MachineKey, unknown>)[key] = mine[key]
  }
  /* task 184: how this device reaches its models and its tool server are
     its own, whatever a backup says; web research is the profile's choice
     when the backup carries it. A switch a backup's MEW did not have yet
     stays as this device has it. A put-back's copy is this device's own,
     so it brings them back as they were. Keys that describe the backup's
     own tables (its series marks) ride with the tables. */
  const device: string[] = []
  for (const [name, ...keys] of DEVICE_OWN) {
    let stayed = false
    for (const k of keys) {
      if (backup[k] === undefined || (!opts.putBack && k !== 'webResearch'))
        (settings as unknown as Record<string, unknown>)[k] = own[k]
      stayed ||= (backup[k] ?? DEFAULT_SETTINGS[k]) !== settings[k]
    }
    if (stayed) device.push(name)
  }
  if (device.length) aside.device = device
  const backfill = restoredBackfill(own.brainBackfillAt, backup.brainBackfillAt)
  if (backfill) settings.brainBackfillAt = backfill
  else delete settings.brainBackfillAt
  return { settings, aside }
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
  /** `load()` only: how many saved rows this load kept aside because they
      miss a field MEW reads (see `usableRow`). Absent when none. */
  setAside?: number
  /** `load()` only (PERF 10): whether chat rows older than the boot window
      are stored, from the load's own read. Absent from a load that does not
      say (the desktop's core store), which the start then counts. */
  chatHasEarlier?: boolean
  /** `load()` only: this profile has brought something in
      (`BROUGHT_IN_KEY`). Absent when it never has, and in a vehicle that
      keeps no such row. */
  broughtIn?: true
}

/** The four tables whose rows a load and a restore check one by one. */
export type RowTable = 'blocks' | 'captures' | 'chat' | 'memory'
export const ROW_TABLES: readonly RowTable[] = ['blocks', 'captures', 'chat', 'memory']

const filled = (v: unknown): v is string => typeof v === 'string' && v.length > 0

/** Whether MEW can read a saved row: the fields each table is keyed and
    ordered by, the same ones `validateSchema` names as required. A row that
    misses one is kept aside, never the table around it. */
export function usableRow(table: RowTable, row: unknown): boolean {
  if (typeof row !== 'object' || row === null) return false
  const r = row as Record<string, unknown>
  if (!filled(r.id)) return false
  switch (table) {
    case 'blocks':
      return filled(r.dayKey) && filled(r.status)
    case 'captures':
      return true
    case 'chat':
      return typeof r.ts === 'number'
    case 'memory':
      return typeof r.ts === 'number' && filled(r.kind)
  }
}

/** A restore's file read as a MEW backup: an object holding the `blocks` and
    `memory` arrays every backup MEW writes carries, with each other table an
    array and settings an object when present. Anything else is null, and a
    restore of it changes nothing. */
export function backupOf(json: string): PersistedState | null {
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const v = value as Record<string, unknown>
  const list = (key: string) => v[key] === undefined || Array.isArray(v[key])
  if (!Array.isArray(v.blocks) || !Array.isArray(v.memory)) return null
  if (!list('captures') || !list('chat') || !list('chatDigests')) return null
  const settings = v.settings
  if (
    settings !== undefined &&
    settings !== null &&
    (typeof settings !== 'object' || Array.isArray(settings))
  )
    return null
  return value as PersistedState
}

/** What an import did, for the restore line. */
export interface ImportReport {
  /** rows of the backup kept aside (see `usableRow`) rather than restored */
  setAside: number
}

/** The kv key that marks the legacy chat-digest import done for one brain is
    this prefix plus the brain's key. A restore clears every such mark, so the
    import runs again on the next connect and brings back any digest the
    restored copy lacks. */
export const LEGACY_DIGESTS_MARKER = 'legacyChatDigests:'

/** The kv key a restore sets in its own transaction, with the restore's
    time: the brain outbox has yet to treat the new copy as a restore
    (`restored()`), which clears it. Set whatever the brain switch, so a
    restore made while it is off, one whose `restored()` failed, or one cut off
    before it ran is finished the next time the outbox starts. */
export const RESTORE_PENDING_KEY = 'brainRestorePending'

/** The kv key naming the put-back these tables are (task 110): a put-back's
    import writes its restore's id in the import's own transaction, and every
    other import clears it in its own. So it is set exactly when the last
    import that committed was that put-back's, whatever was cut off after. */
export const PUT_BACK_LANDED_KEY = 'putBackLanded'

/** The kv key saying this profile has brought something in (task 199): a
    restore, a put-back, the start-up offer's accept. Every import writes it
    in its own transaction, and nothing clears it but a wipe of the whole
    copy. A start seeds the sample week only where it is absent, so empty
    tables a profile brought in stay the owner's. It is this device's row:
    a backup holds the tables and the settings row, so none carries it, and
    each import writes its own. */
export const BROUGHT_IN_KEY = 'broughtIn'

/** The kv key holding rows a load or a restore kept aside (`usableRow`):
    `{ table, row, at, from }`, newest last. They stay on this device. */
export const SET_ASIDE_KEY = 'setAsideRows'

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
  /** Commit a folded summary, or one turn's merged day rows, with every row they
      replace together. Older vehicles may omit it; the store's fallback preserves
      their behavior. */
  foldMemory?(put: MemoryEvent[], removeIds: string[]): Promise<void>
  putMemory(events: MemoryEvent[]): Promise<void>
  deleteMemory(ids: string[]): Promise<void>
  putSettings(s: Settings): Promise<void>
  loadSyncMap(): Promise<SyncEntry[]>
  saveSyncMap(put: SyncEntry[], removeIds: string[]): Promise<void>
  deleteSyncForCalendar(calId: string): Promise<void>
  exportJson(): Promise<string>
  /** Replace the local copy with a backup (`backupOf`; anything else throws
      and changes nothing). Rows MEW cannot read are kept aside, not written.
      `restore`: the copy is a restore, so in the same transaction the brain
      ledger forgets what landed and a restore waits for the outbox
      (`RESTORE_PENDING_KEY`). A put-back leaves it off: it brings the
      ledger's own state back. `putBack`: the copy is a put-back of that
      restore, and the same transaction names it (`PUT_BACK_LANDED_KEY`);
      every other import clears the name in its own. Every import marks the
      profile as having brought something in (`BROUGHT_IN_KEY`). */
  importJson(
    json: string,
    opts?: { restore?: boolean; putBack?: string }
  ): Promise<ImportReport | void>
  /** The restore whose put-back these tables are (`PUT_BACK_LANDED_KEY`),
      or null. Older vehicles may omit it: then no put-back reads as landed. */
  putBackLanded?(): Promise<string | null>
  /** The put-back of restore `id` is finished and its line said: the name
      goes (task 118), and a name of another restore stays. */
  putBackSaid?(id: string): Promise<void>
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
