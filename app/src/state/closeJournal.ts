/* Task 139: the journal a close writes. At pagehide, what the write keeper
   still has on its way (a transaction the close cuts off, or a write held
   for a retry) goes to localStorage, synchronously: 61 of the tester's 91
   losses were tab closes, which sessionStorage does not survive. The next
   start lays it over this device's copy before the week is read (replay,
   in its own chunk), then lets it go.

   - Keys and tokens never go in: settings travel stripped (stripSecrets).
   - A journal is written under the schema version: one of another version
     is kept aside (its own key), never laid over or mixed in.
   - A close over a journal still waiting lays its rows over it: the later
     version of a row wins.
   - A later write outdates its row: while a journal waits (this page wrote
     it, or heard of it at start), a write sent for a row drops that row, so
     a replay never puts an older version back.
   - A storage that refuses, or no localStorage at all, never stops a close. */

import { SCHEMA_VERSION, stripSecrets } from '../adapters/storage-port'
import type { Settings } from '../domain/types'
import type { KeptTable, Pending } from './writeKeeper'

export const JOURNAL_KEY = 'mew-close-journal'
export const JOURNAL_ASIDE_KEY = 'mew-close-journal-aside'

/** a command asked of a model with no reply yet: kept as its text */
export interface CloseAsk {
  id: string
  text: string
  ts: number
}

export interface Journal {
  v: number
  rows: Pending
  ask?: CloseAsk
}

/** this page wrote the journal, or heard of one at start */
let waits = false

const store = (): Storage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function raw(): string | null {
  try {
    return store()?.getItem(JOURNAL_KEY) ?? null
  } catch {
    return null
  }
}

function parse(text: string | null): Journal | null {
  if (!text) return null
  try {
    const j = JSON.parse(text) as Journal
    return j && typeof j === 'object' && typeof j.v === 'number' && j.rows ? j : null
  } catch {
    return null
  }
}

function put(j: Journal | null) {
  const ls = store()
  if (!ls) return
  try {
    if (j) ls.setItem(JOURNAL_KEY, JSON.stringify(j))
    else ls.removeItem(JOURNAL_KEY)
  } catch {
    /* a storage that refuses: the close goes on */
  }
}

/** The journal waiting, of this version; null when there is none (one of
    another version is not this app's to read). */
export function readJournal(): Journal | null {
  const j = parse(raw())
  return j && j.v === SCHEMA_VERSION ? j : null
}

/** What a start finds: the journal of this version, 'aside' for one of
    another version or one that does not read (moved to its own key first,
    never laid over), or null. */
export function takeJournal(): Journal | 'aside' | null {
  const text = raw()
  if (!text) return null
  const j = readJournal()
  if (j) return j
  try {
    store()?.setItem(JOURNAL_ASIDE_KEY, text)
  } catch {
    /* kept where it is: it is still never laid over */
  }
  put(null)
  return 'aside'
}

/** Write what is on its way, and the command asked with no reply yet, over
    any journal still waiting. With neither, nothing is written. */
export function writeJournal(rows: Pending, ask: CloseAsk | null): void {
  const tables = Object.keys(rows) as KeptTable[]
  if (!tables.length && !ask) return
  const text = raw()
  const was = parse(text)
  if (text && (!was || was.v !== SCHEMA_VERSION)) {
    try {
      store()?.setItem(JOURNAL_ASIDE_KEY, text)
    } catch {
      /* kept where it is: the new journal still goes */
    }
  }
  const next: Journal = {
    v: SCHEMA_VERSION,
    rows: was && was.v === SCHEMA_VERSION ? { ...was.rows } : {},
  }
  for (const t of tables) {
    const add = { ...rows[t] }
    if (t === 'settings' && add.settings) add.settings = stripSecrets(add.settings as Settings)
    next.rows[t] = { ...next.rows[t], ...add }
  }
  const keep = ask ?? (was && was.v === SCHEMA_VERSION ? was.ask : undefined)
  if (keep) next.ask = keep
  put(next)
  waits = true
}

/** A journal another page wrote is outdated by this page's writes from now
    on (called at start, when one is found). */
export function journalWaits(): void {
  waits = true
}

/** A write went out for these rows: while a journal waits, they leave it.
    The last row leaving takes the journal with it, unless a command waits. */
export function journalSent(table: KeptTable, ids: string[]): void {
  if (!waits) return
  const j = readJournal()
  if (!j) {
    waits = false
    return
  }
  const rows = j.rows[table]
  if (!rows || !ids.some((id) => id in rows)) return
  const left = { ...rows }
  for (const id of ids) delete left[id]
  if (Object.keys(left).length) j.rows[table] = left
  else delete j.rows[table]
  if (!Object.keys(j.rows).length && !j.ask) {
    put(null)
    waits = false
  } else put(j)
}

/** The journal is laid over the copy (or the owner let its ask go): it goes. */
export function journalDone(): void {
  put(null)
  waits = false
}
