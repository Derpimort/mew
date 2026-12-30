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
   - A restore or a wipe that lands replaces the copy the journal was written
     for: the journal goes with it, as the write keeper's held rows do.
   - One writer per profile (task 77): a journal carries the writer seat its
     tab held. The tab that takes the next seat makes it its own at the claim
     (adoptJournal), and only the seat a journal carries lays it or adds to
     it. A journal written by a tab whose seat had moved holds writes the
     seat refused, so it goes, as those writes did.
   - A storage that refuses, or no localStorage at all, never stops a close. */

import { SCHEMA_VERSION, blankSecrets } from '../adapters/storage-port'
import type { Settings } from '../domain/types'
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
    its seat moved, so what it held is the seat's to refuse (review r3-m1). */
export function writeJournal(rows: Pending, ask: CloseAsk | null, seat?: number): void {
  if (!Object.keys(rows).length && !ask) return
  const [text, read] = readJournal()
  if (seat !== undefined && read?.seat !== undefined && read.seat > seat) return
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
    for (const t of Object.keys(rows) as KeptTable[]) next.rows[t] = { ...next.rows[t], ...rows[t] }
    const s = next.rows.settings?.settings
    if (s) next.rows.settings = { settings: blankSecrets(s as Settings) }
    localStorage.setItem(JOURNAL_KEY, JSON.stringify(next))
    waits = true
  } catch {
    /* a storage that refuses: the close goes on */
  }
}

/** Whether a journal waits (any text under the key: a start's own, or one
    another tab's close just wrote); this page's writes outdate its rows
    from now on. */
export function journalWaits(): boolean {
  return (waits = readJournal()[0] !== null)
}

/** A restore or a wipe replaced the copy: a journal waiting goes. */
export function journalReplaced(): void {
  if (!journalWaits()) return
  waits = false
  try {
    localStorage.removeItem(JOURNAL_KEY)
  } catch {
    /* a storage that refuses: the import goes on */
  }
}

/** A write went out for these rows: while a journal waits, they leave it.
    The last row leaving takes the journal with it, unless a command waits. */
export function journalSent(table: KeptTable, ids: string[]): void {
  if (!waits) return
  const [, j] = readJournal()
  const rows = j?.rows[table]
  waits = !!j
  if (!j || !rows || !ids.some((id) => id in rows)) return
  for (const id of ids) delete rows[id]
  if (!Object.keys(rows).length) delete j.rows[table]
  try {
    if (Object.keys(j.rows).length || j.ask) localStorage.setItem(JOURNAL_KEY, JSON.stringify(j))
    else localStorage.removeItem(JOURNAL_KEY)
  } catch {
    /* a storage that refuses: the write goes on */
  }
}
