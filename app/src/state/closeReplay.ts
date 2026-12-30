/* Task 139: a close's journal laid over this device's copy at the next start,
   before the week is read (store.ts, hydrate). Its own chunk, loaded only
   when a journal waits. Each row the journal holds is written as it was on
   its way (a delete as a delete); settings keep this device's keys, which
   the journal never holds. Once the writes have gone (a failed one is held
   by the write keeper, which retries it), the journal's job is done. A
   journal of another version, or one that does not read, is kept aside
   under its own key and never laid over: its line offers to bring it in or
   let it go (review m1), and either ends the copy. Left unanswered, it goes
   after 7 days, so no row of the owner's sits in localStorage without an end.

   Bringing it in writes the rows this version reads, and that this device
   has kept as they were when the line was said, as a journal of this
   version, and reloads: the start lays it, as it lays any journal, before
   the week is read. A row changed since stays as it was changed. */

import {
  SCHEMA_VERSION,
  SECRET_SETTING_KEYS,
  stripSecrets,
  usableRow,
  type PersistedState,
  type StoragePort,
} from '../adapters/storage-port'
import { DEFAULT_SETTINGS, type ChatChoice, type ChatMessage, type Settings } from '../domain/types'
import { noChangePreview, previewOf } from '../domain/preview'
import { dayKey } from '../domain/time'
import {
  CLOSE_ASIDE,
  CLOSE_ASK_GO,
  JOURNAL_ASIDE_KEY,
  JOURNAL_KEY,
  asides,
  journalFits,
  journalWaits,
  readJournal,
  type Aside,
  type Journal,
} from './closeJournal'
import { reloadMew } from './reloadMew'
import type { Pending } from './writeKeeper'

type Row = { id: string; ts?: number }
const ROWS = {
  blocks: ['putBlocks', 'deleteBlocks'],
  captures: ['putCaptures', 'deleteCaptures'],
  chat: ['putChat', 'deleteChat'],
  memory: ['putMemory', 'deleteMemory'],
} as const

/** the line a start says for the command asked just before a close */
export const closeAskLine = (text: string) => `You asked "${text}" just before MEW closed.`
/** ... and for one whose tools had changed something or put an ask on
    screen (review m2, M2): what they were doing, and never [ask it again],
    since what went through stays. The words hold for a chat-only act too
    (choices offered, a day proposed), which leaves the week as it was
    (review r3-m2) */
export const closeRanLine = (text: string, ran: string[]) =>
  `You asked "${text}" just before MEW closed${
    ran.length ? `, while I was ${ran.map((r) => r.replace(/…$/, '')).join(', then ')}` : ''
  }. What went through stays as it is.`
/** the line a start says when the journal was written by another version */
export const ASIDE_LINE =
  'Your last edits before MEW closed were saved by another version of MEW, so I kept them aside for 7 days and your week is as stored.'
/** what [bring them in] says before MEW reloads to lay them */
export const BRINGING_LINE = 'Bringing them in: MEW reloads, and your week has them.'
/** ... of rows changed since the line was said (review m3: by the owner or
    by MEW, so the line names no one) */
export const CHANGED_SINCE = 'The ones changed since stay as they are now.'
/** ... when every one of them changed since: nothing comes in */
export const ALL_CHANGED =
  'Each of those edits has changed since, so your week stays as it is now and the copy is let go.'
/** ... when this device holds every one of them already */
export const ASIDE_HELD = 'Your week holds those edits already, so it stays as it is.'
/** ... when the copy has gone (answered in another tab, or 7 days on) */
export const ASIDE_GONE = 'Those edits are let go already, so your week stays as it is.'
/** ... when none of its rows reads in this version */
export const ASIDE_UNREAD =
  'Those edits are in a shape only another version of MEW reads, so your week stays as it is.'
/** how long a journal kept aside waits for its answer */
export const ASIDE_KEPT_MS = 7 * 24 * 60 * 60 * 1000

/** The store's storage: it says whether the writer seat refused a write,
    which it answers as written (store.ts, writerOnly) */
type Port = StoragePort & { refused?(row: object): boolean }

/** Write the journal's rows to the copy; answer the state as it now reads,
    or null when the seat refused a write (task 77: this tab follows now,
    and the journal is the writer's to lay). */
export async function replay(
  port: Port,
  loaded: PersistedState,
  journal: Journal
): Promise<PersistedState | null> {
  const out: PersistedState = { ...loaded }
  const writes: Promise<unknown>[] = []
  const sent: object[] = []
  const call = (method: string, arg: object) => {
    sent.push(arg)
    return (port as unknown as Record<string, (a: unknown) => Promise<unknown>>)[method](arg)
  }
  for (const [table, [put, del]] of Object.entries(ROWS) as [
    keyof typeof ROWS,
    readonly string[],
  ][]) {
    const rows = journal.rows[table]
    if (!rows) continue
    const puts = Object.values(rows).filter((r): r is Row => !!r && typeof r === 'object')
    const dels = Object.keys(rows).filter((id) => rows[id] === null)
    if (puts.length) writes.push(call(put, puts))
    if (dels.length) writes.push(call(del, dels))
    const laid = new Set(Object.keys(rows))
    const list = [...(out[table] as Row[]).filter((r) => !laid.has(r.id)), ...puts]
    if (table === 'chat' || table === 'memory') list.sort((a, b) => (a.ts ?? 0) - (b.ts ?? 0))
    ;(out as unknown as Record<string, Row[]>)[table] = list
  }
  const kept = journal.rows.settings?.settings as Settings | undefined
  if (kept) {
    const settings = { ...kept }
    for (const k of SECRET_SETTING_KEYS) settings[k] = loaded.settings?.[k] ?? ''
    writes.push(call('putSettings', settings))
    out.settings = settings
  }
  await Promise.allSettled(writes)
  return sent.some((arg) => port.refused?.(arg)) ? null : out
}

/** Lay the journal waiting over the copy, let it go, and answer what the
    start says of it once the week is in: only of an ask with no reply (its
    two chips, or what its tools were doing), or of a journal kept aside (its
    two chips, once). A journal kept aside 7 days goes. A storage that
    refuses keeps the journal where it is; the start goes on. `seat`: the
    writer seat this tab took (task 77). A journal of another seat goes
    unlaid; one whose writes the seat refused stays whole for the writer. */
export async function lay(
  port: Port,
  loaded: PersistedState,
  say: (body: string) => ChatMessage,
  offer: (body: string, choices: ChatChoice[]) => ChatMessage,
  seat?: number
): Promise<{ loaded: PersistedState; lines: ChatMessage[] }> {
  const [text, read] = readJournal()
  const journal = read && journalFits(read, seat) ? read : null
  const now = Date.now()
  const list = asides()
  if (text && !read) list.push({ at: now, text })
  const laid = journal ? await replay(port, loaded, journal) : loaded
  if (!laid) return { loaded, lines: [] }
  const lines: ChatMessage[] = []
  /* a journal set aside here, or by a close since the last start, gets its
     line and the print of what its rows hold here now */
  /* task 228: a chip whose tap changes nothing carries a picture that says
     so, as a stay reply's does; read as a reply, it would be marked as
     worked out at the pick, and its hover would say MEW works something out */
  const stays = noChangePreview(dayKey(new Date(now)))
  const kept = list
    .filter((a) => a.at + ASIDE_KEPT_MS > now)
    .map((a): Aside => {
      if (a.base) return a
      /* lasting: the chips stay live through the chat, for its 7 days */
      lines.push(
        offer(ASIDE_LINE, [
          {
            id: `${CLOSE_ASIDE}in-${a.at}`,
            label: 'bring them in',
            reply: 'bring them in',
            lasting: true,
          },
          {
            id: `${CLOSE_ASIDE}go-${a.at}`,
            label: 'let them go',
            reply: 'let them go',
            lasting: true,
            preview: stays,
          },
        ])
      )
      return { ...a, base: baseOf(laid, a.text) }
    })
  try {
    keepAsides(kept)
    if (text) localStorage.removeItem(JOURNAL_KEY)
  } catch {
    /* kept where it is: it is still never laid over */
  }
  goLater(kept)
  const ask = journal?.ask
  if (ask)
    lines.push(
      ask.ran
        ? say(closeRanLine(ask.text, ask.ran))
        : offer(closeAskLine(ask.text), [
            /* the owner's ask of a model: its own picture is "worked out at
               the pick", so the tap asks the model again. Read as a reply,
               an ask the floor can draw would be drawn, and VIEW 5 sends a
               drawn chip to the rules floor (pickChoice), which would act
               on the sentence in the model's place */
            {
              id: `close-ask-${ask.id}`,
              label: 'ask it again',
              reply: ask.text,
              preview: previewOf(dayKey(new Date(now)), [], [], { unresolved: true }),
            },
            { id: CLOSE_ASK_GO, label: 'let it go', reply: 'let it go', preview: stays },
          ])
    )
  return { loaded: laid, lines }
}

/** A journal still waiting when a restore or a put-back is tapped (the
    start's chunk was out, or another tab closed since) is laid on the copy
    now, as a start lays it, so the way back the tap keeps holds the owner's
    last edits (browser rows 5b, 5c). Its ask goes with the copy the import
    replaces. Answers the copy as it now reads, or null with no journal of
    this version and this tab's seat waiting (one of another seat goes), or
    when the seat refused a write (the journal stays for the writer). */
export async function layNow(
  port: Port,
  copy: PersistedState,
  seat?: number
): Promise<PersistedState | null> {
  const [, journal] = readJournal()
  if (!journal) return null
  const laid = journalFits(journal, seat) ? await replay(port, copy, journal) : undefined
  if (laid === null) return null
  try {
    localStorage.removeItem(JOURNAL_KEY)
  } catch {
    /* a storage that refuses: the import's drop takes it (journalReplaced) */
  }
  return laid ?? null
}

const keepAsides = (list: Aside[]) =>
  list.length
    ? localStorage.setItem(JOURNAL_ASIDE_KEY, JSON.stringify(list))
    : localStorage.removeItem(JOURNAL_ASIDE_KEY)

/* an open MEW lets a copy go at its 7 days too, without a start */
let goTimer: ReturnType<typeof setTimeout> | undefined
function goLater(list: Aside[]) {
  clearTimeout(goTimer)
  if (!list.length) return
  const wait = Math.min(...list.map((a) => a.at)) + ASIDE_KEPT_MS - Date.now()
  goTimer = setTimeout(
    () => {
      const kept = asides().filter((a) => a.at + ASIDE_KEPT_MS > Date.now())
      try {
        keepAsides(kept)
      } catch {
        /* a storage that refuses: the next start tries again */
      }
      goLater(kept)
    },
    Math.min(Math.max(wait, 0), 2 ** 31 - 1)
  )
}

type Copy = Pick<PersistedState, 'blocks' | 'captures' | 'chat' | 'memory' | 'settings'>

/** a row as text, keys in order, so the same row reads the same */
const sorted = (v: unknown) =>
  JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
      : x
  )
/** a short print of a row or a value (never the row: no personal text in it) */
function printOf(row: unknown): string {
  if (row === undefined || row === null) return ''
  const text = sorted(row)
  let h = 5381
  for (let i = 0; i < text.length; i++) h = (h * 33) ^ text.charCodeAt(i)
  return (h >>> 0).toString(36)
}
/** A row as this device holds it, printed; a setting by its key (review m3:
    MEW writes settings of its own, so the copy's settings are compared key
    by key), with the defaults a start fills in */
const print = (copy: Copy, table: string, id: string) =>
  printOf(
    table === 'settings'
      ? { ...DEFAULT_SETTINGS, ...copy.settings }[id as keyof Settings]
      : (copy[table as keyof typeof ROWS] as Row[]).find((r) => r.id === id)
  )

/** The rows of a journal kept aside that this version reads: each table's
    rows (a delete as null) by id, and each setting by its key (this
    device's keys stay its own). */
function rowsOf(text: string): [string, string, unknown][] {
  let rows: Record<string, Record<string, unknown>> | undefined
  try {
    rows = (JSON.parse(text) as { rows?: typeof rows })?.rows
  } catch {
    return []
  }
  if (!rows || typeof rows !== 'object') return []
  const out: [string, string, unknown][] = []
  for (const table of Object.keys(ROWS)) {
    const t = rows[table]
    if (!t || typeof t !== 'object') continue
    for (const [id, row] of Object.entries(t))
      if (row === null || (usableRow(table as keyof typeof ROWS, row) && (row as Row).id === id))
        out.push([table, id, row])
  }
  const settings = rows.settings?.settings
  if (settings && typeof settings === 'object')
    for (const [key, value] of Object.entries(settings))
      if (!(SECRET_SETTING_KEYS as readonly string[]).includes(key))
        out.push(['settings', key, value])
  return out
}

const baseOf = (copy: Copy, text: string) =>
  Object.fromEntries(rowsOf(text).map(([t, id]) => [`${t}:${id}`, print(copy, t, id)]))

/** The aside line's chips. Either ends the copy. [bring them in] writes the
    rows this version reads, and this device has kept as they were when the
    line was said, as a journal of this version (a journal of this version
    still waiting is later, so its rows go over them), then reloads: the
    start lays it before the week is read. */
export async function answerAside(
  choiceId: string,
  copy: Copy,
  say: (body: string) => void,
  settled: () => Promise<void>,
  reload?: () => void
): Promise<void> {
  const at = Number(choiceId.slice(choiceId.lastIndexOf('-') + 1))
  const list = asides()
  const aside = list.find((a) => a.at === at)
  try {
    keepAsides(list.filter((a) => a !== aside))
  } catch {
    /* a storage that refuses: the next start tries again */
  }
  if (!choiceId.startsWith(`${CLOSE_ASIDE}in-`)) return
  if (!aside) return say(ASIDE_GONE)
  const rows: Pending = {}
  const keys: Record<string, unknown> = {}
  let changed = 0
  let held = 0
  for (const [table, id, row] of rowsOf(aside.text)) {
    const base = aside.base?.[`${table}:${id}`]
    /* a setting the copy holds just as this device held it at the line is
       one its tab left as it was (review m3) */
    if (table === 'settings' && printOf(row) === base) held++
    else if (base !== print(copy, table, id)) changed++
    else if (table === 'settings') keys[id] = row
    else (rows[table as keyof Pending] ??= {})[id] = row as never
  }
  if (Object.keys(keys).length)
    rows.settings = { settings: { ...stripSecrets(copy.settings), ...keys } }
  if (!Object.keys(rows).length)
    return say(changed ? ALL_CHANGED : held ? ASIDE_HELD : ASIDE_UNREAD)
  const [, waiting] = readJournal()
  for (const [t, r] of Object.entries(waiting?.rows ?? {}))
    rows[t as keyof Pending] = { ...rows[t as keyof Pending], ...r }
  try {
    const next: Journal = { v: SCHEMA_VERSION, rows, ask: waiting?.ask }
    localStorage.setItem(JOURNAL_KEY, JSON.stringify(next))
  } catch {
    return say(ASIDE_GONE)
  }
  journalWaits() // this page's writes from now on outdate its rows
  say(changed ? `${BRINGING_LINE} ${CHANGED_SINCE}` : BRINGING_LINE)
  await reloadMew(settled, reload)
}
