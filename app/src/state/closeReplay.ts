/* Task 139: a close's journal laid over this device's copy at the next start,
   before the week is read (store.ts, hydrate). Its own chunk, loaded only
   when a journal waits. Each row the journal holds is written as it was on
   its way (a delete as a delete); settings keep this device's keys, which
   the journal never holds. Once the writes have gone (a failed one is held
   by the write keeper, which retries it), the journal's job is done. A
   journal of another version, or one that does not read, is kept aside
   under its own key and never laid over. */

import {
  SECRET_SETTING_KEYS,
  type PersistedState,
  type StoragePort,
} from '../adapters/storage-port'
import type { ChatChoice, ChatMessage, Settings } from '../domain/types'
import {
  CLOSE_ASK_GO,
  JOURNAL_ASIDE_KEY,
  JOURNAL_KEY,
  readJournal,
  type Journal,
} from './closeJournal'

type Row = { id: string; ts?: number }
const ROWS = {
  blocks: ['putBlocks', 'deleteBlocks'],
  captures: ['putCaptures', 'deleteCaptures'],
  chat: ['putChat', 'deleteChat'],
  memory: ['putMemory', 'deleteMemory'],
} as const

/** the line a start says for the command asked just before a close */
export const closeAskLine = (text: string) => `You asked "${text}" just before MEW closed.`
/** the line a start says when the journal was written by another version */
export const ASIDE_LINE =
  'Your last edits before MEW closed were saved by another version of MEW, so I kept them aside and your week is as stored.'

/** Write the journal's rows to the copy; answer the state as it now reads. */
export async function replay(
  port: StoragePort,
  loaded: PersistedState,
  journal: Journal
): Promise<PersistedState> {
  const out: PersistedState = { ...loaded }
  const writes: Promise<unknown>[] = []
  const call = (method: string, arg: unknown) =>
    (port as unknown as Record<string, (a: unknown) => Promise<unknown>>)[method](arg)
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
    writes.push(port.putSettings(settings))
    out.settings = settings
  }
  await Promise.allSettled(writes)
  return out
}

/** Lay the journal waiting over the copy, let it go, and answer what the
    start says of it once the week is in: only of an ask with no reply (its
    two chips), or of a journal kept aside. A storage that refuses keeps the
    journal where it is; the start goes on. */
export async function lay(
  port: StoragePort,
  loaded: PersistedState,
  say: (body: string) => ChatMessage,
  offer: (body: string, choices: ChatChoice[]) => ChatMessage
): Promise<{ loaded: PersistedState; lines: ChatMessage[] }> {
  const [text, journal] = readJournal()
  const done = () => {
    try {
      if (!journal && text) localStorage.setItem(JOURNAL_ASIDE_KEY, text)
      localStorage.removeItem(JOURNAL_KEY)
    } catch {
      /* kept where it is: it is still never laid over */
    }
  }
  if (!journal) {
    done()
    return { loaded, lines: text ? [say(ASIDE_LINE)] : [] }
  }
  const laid = await replay(port, loaded, journal)
  done()
  const ask = journal.ask
  return {
    loaded: laid,
    lines: ask
      ? [
          offer(closeAskLine(ask.text), [
            { id: `close-ask-${ask.id}`, label: 'ask it again', reply: ask.text },
            { id: CLOSE_ASK_GO, label: 'let it go', reply: 'let it go' },
          ]),
        ]
      : [],
  }
}
