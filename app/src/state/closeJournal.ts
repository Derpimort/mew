/* Task 139: the journal a close writes. At pagehide, what the write keeper
   still has on its way (a transaction the close cuts off, or a write held
   for a retry) goes to localStorage, synchronously: 61 of the tester's 91
   losses were tab closes, which sessionStorage does not survive. The next
   start lays it over this device's copy before the week is read (the replay
   and its lines ride their own chunk, closeReplay.ts), then lets it go.
   What stays in main is what a close and a write need, and no more.

   - Keys and tokens never go in: settings travel with them blanked
     (blankSecrets). What this device alone decides (DEVICE_ONLY_KEYS) stays:
     the journal comes back to this device and to no other.
   - A journal is written under the schema version: one of another version
     is kept aside (its own key, with when), never laid over or mixed in. Its
     line offers to bring it in or let it go, and either ends the copy; one
     left unanswered goes after 7 days (closeReplay.ts).
   - A close over a journal still waiting lays its rows over it: the later
     version of a row wins.
   - A later write outdates its row: while a journal waits (this page wrote
     it, or heard of it), a write sent for a row drops that row, so a replay
     never puts an older version back.
   - Task 239: a journal a start could not lay (its chunk was out) waits for
     the reload its line offers, and every write until then was read from
     the copy it was not laid over. Such a write outdates only the fields it
     changed: the journal keeps its row with the write's fields and its own
     elsewhere, so the reload lays both. A field that is an object (a map,
     as the meal plans) merges field by field too; a list is one field. The
     copy's settings are read with the defaults a start fills in. A delete
     on either side still wins whole, and keys and tokens stay out.
   - A restore or a wipe that lands replaces the copy the journal was written
     for: the journal goes with it, as the write keeper's held rows do.
   - One writer per profile (task 77): a journal carries the writer seat its
     tab held. The tab that takes the next seat makes it its own at the claim
     (adoptJournal), and only the seat a journal carries lays it or adds to
     it. A journal written by a tab whose seat had moved holds writes the
     seat refused, so it goes, as those writes did.
   - A storage that refuses, or no localStorage at all, never stops a close. */

import { SCHEMA_VERSION, blankSecrets, type PersistedState } from '../adapters/storage-port'
import { DEFAULT_SETTINGS, type Settings } from '../domain/types'
import type { KeptTable, Pending } from './writeKeeper'

export const JOURNAL_KEY = 'mew-close-journal'
export const JOURNAL_ASIDE_KEY = 'mew-close-journal-aside'
/** the aside line's two chips, each with its aside's time:
    `close-aside-in-<at>` and `close-aside-go-<at>` */
export const CLOSE_ASIDE = 'close-aside-'
/** the chip that lets an ask from before a close go (its other chip asks it
    again, as any reply chip does) */
export const CLOSE_ASK_GO = 'close-ask-go'

/** a command asked of a model with no reply yet: kept as its text */
export interface CloseAsk {
  id: string
  text: string
  ts: number
  /** set once a tool changed something (the executor's onAct, review M2),
      with the working labels of the tools that did: a turn whose tools ran
      is told, never offered again. An offer of a change marks nothing: it
      changes nothing, and a close takes it with the page (review F1) */
  ran?: string[]
}

export interface Journal {
  v: number
  rows: Pending
  ask?: CloseAsk
  /** the writer seat its tab held, or took it over at (task 77) */
  seat?: number
}

/** Whether `j` is the journal of seat `seat` (this tab's): written or
    adopted under it, or with no seat in play on either side. */
export const journalFits = (j: Journal, seat: number | undefined): boolean =>
  seat === undefined || j.seat === undefined || j.seat === seat

/** This tab took seat `n`: the journal the seat before it left (its close,
    or one that seat took over) is this tab's now. One of an older seat is
    left as it is, and goes where it is next read. */
export function adoptJournal(n: number): void {
  const [, j] = readJournal()
  if (!j || (j.seat !== undefined && j.seat !== n - 1)) return
  try {
    localStorage.setItem(JOURNAL_KEY, JSON.stringify({ ...j, seat: n }))
  } catch {
    /* a storage that refuses: the next start reads what is there */
  }
}

/** A journal kept aside, with when. `base`: a print of each of its rows as
    this device's copy held it when its line was said, so bringing it in
    leaves a row changed since as it was changed (closeReplay.ts). */
export interface Aside {
  at: number
  text: string
  base?: Record<string, string>
}

/** The journals kept aside (none, for a storage that refuses). */
export function asides(): Aside[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(JOURNAL_ASIDE_KEY)!)
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

/** this page wrote the journal, or heard of one */
let waits = false
/** Task 239: the rows of a journal this start could not lay, as this page
    last read or wrote each (null while every journal it knows is laid) */
let unlaid: Pending | null = null

/** The start could not lay the journal waiting (its chunk was out): each
    row it holds, as the copy just read holds it, is what a later write is
    compared with until the journal is laid. */
export function journalUnlaid(copy: PersistedState, seat?: number): void {
  const [, j] = readJournal()
  if (!j || !journalFits(j, seat)) return
  unlaid = {}
  for (const t of Object.keys(j.rows) as KeptTable[]) {
    const base: Record<string, unknown> = (unlaid[t] = {})
    for (const id of Object.keys(j.rows[t] ?? {}))
      base[id] =
        t === 'settings'
          ? /* with the defaults a start fills in, as the store holds them
               (review m1), so a write that carries a default changed nothing */
            { ...DEFAULT_SETTINGS, ...copy.settings }
          : (copy[t] as unknown as { id: string }[]).find((r) => r.id === id)
  }
}

/** a value as text, keys in order, so the same value reads the same */
const print = (v: unknown) =>
  JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
      : x
  )
type Fields = Record<string, unknown>
/** a value whose fields merge one by one: an object, not a list */
const isPlain = (v: unknown): v is Fields => !!v && typeof v === 'object' && !Array.isArray(v)
/** `row`, written over `base`: its fields, with the journal's (`kept`)
    wherever it left the base's as they were. A field that is an object on
    both sides merges the same way, field by field, at any depth (review
    m2: a map, as the meal plans, keeps each entry the write left); a list
    is one field. */
function merged(kept: Fields, row: Fields, base: Fields): Fields {
  const out = { ...row }
  for (const k of new Set([...Object.keys(kept), ...Object.keys(base)])) {
    if (print(row[k]) === print(base[k])) {
      if (k in kept) out[k] = kept[k]
      else delete out[k]
    } else if (isPlain(kept[k]) && isPlain(row[k]))
      out[k] = merged(kept[k], row[k], isPlain(base[k]) ? base[k] : {})
  }
  return out
}
const isRow = (v: unknown): v is Fields => !!v && typeof v === 'object'

/** Task 239: a write of `row` meets the journal's row `id`: the version the
    journal keeps of it, or undefined when it goes (a journal laid, a delete
    on either side, a row the copy did not hold) */
function outdate(table: KeptTable, id: string, kept: unknown, row: unknown): unknown {
  const base = unlaid?.[table]
  const was = base?.[id]
  if (!base || !isRow(kept) || !isRow(row) || !isRow(was)) return undefined
  base[id] = row
  const out = merged(kept, row, was)
  return table === 'settings' ? blankSecrets(out as unknown as Settings) : out
}

/** What waits under the key: its text, and the journal it is when it is of
    this version (null for another version, or a text that does not read).
    A storage that refuses, or none, reads as nothing waiting. */
export function readJournal(): [string | null, Journal | null] {
  let text: string | null = null
  try {
    text = localStorage.getItem(JOURNAL_KEY)
    const j = JSON.parse(text!) as Journal | null
    return [text, j?.v === SCHEMA_VERSION && j.rows ? j : null]
  } catch {
    return [text, null]
  }
}

/** Write what is on its way, and the command asked with no reply yet, over
    any journal of this version and this tab's seat still waiting (one of
    another version goes aside first; one of an older seat goes). With
    neither, nothing is written. `seat`: the writer seat this tab holds.
    A journal of a newer seat stays as it is, and this tab writes nothing:
    its seat moved, so what it held is the seat's to refuse (review r3-m1).
    Answers false when localStorage refused the journal (task 109: a reload
    then waits), true otherwise. */
export function writeJournal(rows: Pending, ask: CloseAsk | null, seat?: number): boolean {
  if (!Object.keys(rows).length && !ask) return true
  const [text, read] = readJournal()
  if (seat !== undefined && read?.seat !== undefined && read.seat > seat) return true
  const was = read && journalFits(read, seat) ? read : null
  try {
    if (text && !read)
      localStorage.setItem(
        JOURNAL_ASIDE_KEY,
        JSON.stringify([...asides(), { at: Date.now(), text }])
      )
    const next: Journal = {
      v: SCHEMA_VERSION,
      rows: { ...was?.rows },
      ask: ask ?? was?.ask,
      seat,
    }
    for (const t of Object.keys(rows) as KeptTable[]) {
      const into: Record<string, unknown> = (next.rows[t] = { ...next.rows[t] })
      for (const [id, row] of Object.entries(rows[t] ?? {}))
        into[id] = id in into ? (outdate(t, id, into[id], row) ?? row) : row
    }
    const s = next.rows.settings?.settings
    if (s) next.rows.settings = { settings: blankSecrets(s as Settings) }
    localStorage.setItem(JOURNAL_KEY, JSON.stringify(next))
    waits = true
    return true
  } catch {
    /* a storage that refuses: the close goes on */
    return false
  }
}

/** Whether a journal waits (any text under the key: a start's own, or one
    another tab's close just wrote); this page's writes outdate its rows
    from now on. */
export function journalWaits(): boolean {
  waits = readJournal()[0] !== null
  if (!waits) unlaid = null
  return waits
}

/** A restore or a wipe replaced the copy: a journal waiting goes. */
export function journalReplaced(): void {
  if (!journalWaits()) return
  waits = false
  unlaid = null
  try {
    localStorage.removeItem(JOURNAL_KEY)
  } catch {
    /* a storage that refuses: the import goes on */
  }
}

/** A write went out for these rows: while a journal waits, they leave it.
    The last row leaving takes the journal with it, unless a command waits.
    `written`: what the write put for each row (the settings, for settings),
    so a journal this start could not lay keeps the fields it left (task 239). */
export function journalSent(
  table: KeptTable,
  ids: string[],
  written?: Record<string, unknown>
): void {
  if (!waits) return
  const [, j] = readJournal()
  const rows = j?.rows[table]
  waits = !!j
  if (!j) unlaid = null
  if (!j || !rows || !ids.some((id) => id in rows)) return
  for (const id of ids) {
    if (!(id in rows)) continue
    const kept = outdate(table, id, rows[id], written?.[id])
    if (kept === undefined) delete rows[id]
    else rows[id] = kept
  }
  if (!Object.keys(rows).length) delete j.rows[table]
  try {
    if (Object.keys(j.rows).length || j.ask) localStorage.setItem(JOURNAL_KEY, JSON.stringify(j))
    else localStorage.removeItem(JOURNAL_KEY)
  } catch {
    /* a storage that refuses: the write goes on */
  }
}
