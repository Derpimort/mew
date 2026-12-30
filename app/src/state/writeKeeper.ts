/* DATA-SAFETY M5: a write to this device's copy is kept until it lands.

   Every put and delete of the owner's data (blocks, captures, chat, memory,
   settings) goes to the store at once and in order, as before. One that
   fails is not dropped: what it meant for each row (this version, or gone)
   is held and written again after 1 s, 5 s and 15 s, then every 30 s while
   MEW runs. Each round first asks a closed copy to open again (an open that
   failed is kept until it is asked again). A later write to the same row
   takes over from the held one, so a retry never puts an older version back. When the retries keep failing, MEW
   says so once (hooks.trouble); when everything held has landed, it says so
   (hooks.recovered). An export, and so every backup, carries what is held,
   so a copy taken meanwhile is the week on screen. A restore or a wipe
   replaces the copy: while it runs nothing held is retried over it, once it
   lands what was held for the copy before goes with it, and when it fails
   the copy is as it was, so what is held stays held and is tried again. */

import { RETRY_EVERY_MS, RETRY_MS, stripSecrets, type StoragePort } from '../adapters/storage-port'
import type { Settings } from '../domain/types'

export { RETRY_EVERY_MS, RETRY_MS }

export type KeptTable = 'blocks' | 'captures' | 'chat' | 'memory' | 'settings'
const TABLES: readonly KeptTable[] = ['blocks', 'captures', 'chat', 'memory', 'settings']

export interface WriteHooks {
  /** the retries keep failing: said once, until the writes land again */
  trouble(err: unknown): void
  /** everything held has landed */
  recovered(): void
  /** a write of the owner's data went to the store (the backup queue) */
  wrote(table: KeptTable): void
}

export interface WriteKeeper {
  /** rows held for a retry */
  held(): number
  /** a start reads the screen from this device's copy: what was held for
      the screen before it goes, and so does a line about it */
  reset(): void
  /** while closed (the copy has not been read), nothing is written: a write
      then would land over a copy MEW has not seen */
  close(closed: boolean): void
}

type Row = { id: string; ts?: number }
/** what a write meant for one row: this version, or gone (null) */
type Intent = { seq: number; row: Row | null }

/** settings is one row; it travels under this id */
const SETTINGS = 'settings'
const settingsRow = (settings: Settings): Row => ({ id: SETTINGS, settings }) as Row
const settingsOf = (row: Row) => (row as unknown as { settings: Settings }).settings

export function keepWrites<S extends StoragePort>(
  inner: S,
  hooks: WriteHooks
): S & { keeper: WriteKeeper } {
  let seq = 0
  /* the newest write sent for each row, while it is on its way */
  const sent = Object.fromEntries(TABLES.map((t) => [t, new Map<string, number>()])) as Record<
    KeptTable,
    Map<string, number>
  >
  /* what failed and waits for a retry */
  const held = Object.fromEntries(TABLES.map((t) => [t, new Map<string, Intent>()])) as Record<
    KeptTable,
    Map<string, Intent>
  >
  let timer: ReturnType<typeof setTimeout> | null = null
  let retrying = false
  let failedRounds = 0
  let said = false
  let closed = false
  /* a restore or a wipe is replacing the copy */
  let replacing = false
  let lastErr: unknown = null

  const heldCount = () => TABLES.reduce((n, t) => n + held[t].size, 0)

  /** Send one write now. Its promise settles as the store's does, so a caller
      that waits sees the failure as before; the keeper holds it either way. */
  function send(table: KeptTable, puts: Row[], dels: string[], op: () => Promise<void>) {
    if (closed) return Promise.resolve()
    const n = ++seq
    const intents: [string, Row | null][] = [
      ...puts.map((r): [string, Row] => [r.id, r]),
      ...dels.map((id): [string, null] => [id, null]),
    ]
    for (const [id] of intents) {
      sent[table].set(id, n)
      held[table].delete(id) // this write carries the newer intent
    }
    hooks.wrote(table)
    let p: Promise<void>
    try {
      p = op()
    } catch (err) {
      p = Promise.reject(err)
    }
    return p.then(
      () => {
        for (const [id] of intents) if (sent[table].get(id) === n) sent[table].delete(id)
      },
      (err: unknown) => {
        for (const [id, row] of intents) {
          if (sent[table].get(id) !== n) continue // a later write took over
          sent[table].delete(id)
          held[table].set(id, { seq: n, row })
        }
        lastErr = err
        if (!timer && !retrying) schedule()
        throw err
      }
    )
  }

  function schedule() {
    if (replacing) return // the replace schedules again if it fails
    const wait = RETRY_MS[failedRounds] ?? RETRY_EVERY_MS
    timer = setTimeout(() => {
      timer = null
      void retry()
    }, wait)
  }

  function putsOf(table: KeptTable, rows: Row[]): Promise<void> {
    switch (table) {
      case 'blocks':
        return wrapped.putBlocks(rows as never)
      case 'captures':
        return wrapped.putCaptures(rows as never)
      case 'chat':
        return wrapped.putChat(rows as never)
      case 'memory':
        return wrapped.putMemory(rows as never)
      case 'settings':
        return wrapped.putSettings(settingsOf(rows[rows.length - 1]))
    }
  }

  function delsOf(table: KeptTable, ids: string[]): Promise<void> {
    switch (table) {
      case 'blocks':
        return wrapped.deleteBlocks(ids)
      case 'captures':
        return wrapped.deleteCaptures(ids)
      case 'chat':
        return wrapped.deleteChat(ids)
      case 'memory':
        return wrapped.deleteMemory(ids)
      case 'settings':
        return Promise.resolve() // settings is never deleted
    }
  }

  async function retry() {
    if (closed || replacing) return
    retrying = true
    const writes: Promise<void>[] = []
    /* a copy that closed (cleared, evicted, an open that failed) is asked to
       open again before every round: an open that failed is kept until it
       is asked again (Dexie 4), so a round without it never reaches the copy */
    let open = true
    try {
      await inner.reopen?.()
    } catch (err) {
      open = false
      lastErr = err
    }
    for (const table of open ? TABLES : []) {
      const intents = [...held[table].entries()]
      if (!intents.length) continue
      const puts = intents.flatMap(([, i]) => (i.row ? [i.row] : []))
      const dels = intents.flatMap(([id, i]) => (i.row ? [] : [id]))
      /* a held fold goes again as one transaction, so a store that takes
         deletes and refuses puts keeps the originals (one intent per id, so
         the order inside it is free) */
      if (table === 'memory' && puts.length && dels.length && wrapped.foldMemory)
        writes.push(wrapped.foldMemory(puts as never, dels))
      else {
        if (puts.length) writes.push(putsOf(table, puts))
        if (dels.length) writes.push(delsOf(table, dels))
      }
    }
    const results = await Promise.allSettled(writes)
    retrying = false
    if (open && results.every((r) => r.status === 'fulfilled')) failedRounds = 0
    else failedRounds++
    if (heldCount() === 0) {
      failedRounds = 0
      if (said) {
        said = false
        hooks.recovered()
      }
      return
    }
    if (failedRounds >= RETRY_MS.length && !said) {
      said = true
      hooks.trouble(lastErr)
    }
    if (!timer) schedule()
  }

  /** What was held for the copy before goes, and so does a line about it. */
  function forget() {
    for (const t of TABLES) {
      held[t].clear()
      sent[t].clear()
    }
    if (timer) clearTimeout(timer)
    timer = null
    failedRounds = 0
    said = false
  }

  /** A restore or a wipe replaces the copy. While it runs, nothing held is
      retried over it. Once it lands, what was held for the copy before goes;
      when it fails, the copy is as it was, so what is held stays held and is
      tried again (DATA-SAFETY M5, review M1). */
  async function replace<T>(op: () => Promise<T>): Promise<T> {
    if (timer) clearTimeout(timer)
    timer = null
    replacing = true
    try {
      const out = await op()
      forget()
      return out
    } finally {
      replacing = false
      if (heldCount() && !timer && !retrying) schedule()
    }
  }

  /** The export with what is held laid over it. */
  function overlay(json: string): string {
    if (heldCount() === 0) return json
    const state = JSON.parse(json) as Record<string, unknown>
    for (const table of ['blocks', 'captures', 'chat', 'memory'] as const) {
      const rows = held[table]
      if (!rows.size) continue
      const list = Array.isArray(state[table]) ? (state[table] as Row[]) : []
      const next = list.filter((r) => !rows.has(r.id))
      for (const intent of rows.values()) if (intent.row) next.push(intent.row)
      if (table === 'chat' || table === 'memory') next.sort((a, b) => (a.ts ?? 0) - (b.ts ?? 0))
      state[table] = next
    }
    const settings = held.settings.get(SETTINGS)?.row
    if (settings) state.settings = stripSecrets(settingsOf(settings))
    return JSON.stringify(state, null, 2)
  }

  const fold = inner.foldMemory
  const wrapped: S & { keeper: WriteKeeper } = {
    ...inner,
    putBlocks: (blocks) => send('blocks', blocks, [], () => inner.putBlocks(blocks)),
    deleteBlocks: (ids) => send('blocks', [], ids, () => inner.deleteBlocks(ids)),
    putCaptures: (captures) => send('captures', captures, [], () => inner.putCaptures(captures)),
    deleteCaptures: (ids) => send('captures', [], ids, () => inner.deleteCaptures(ids)),
    putChat: (msgs) => send('chat', msgs, [], () => inner.putChat(msgs)),
    deleteChat: (ids) => send('chat', [], ids, () => inner.deleteChat(ids)),
    putMemory: (events) => send('memory', events, [], () => inner.putMemory(events)),
    deleteMemory: (ids) => send('memory', [], ids, () => inner.deleteMemory(ids)),
    ...(fold
      ? {
          foldMemory: (put: Parameters<typeof fold>[0], removeIds: string[]) =>
            send('memory', put, removeIds, () => fold.call(inner, put, removeIds)),
        }
      : {}),
    putSettings: (settings) =>
      send('settings', [settingsRow(settings)], [], () => inner.putSettings(settings)),
    exportJson: async () => overlay(await inner.exportJson()),
    /* the options cross too: a restore's import ({restore:true}) forgets
       what landed on the brain in its own transaction (#285 M1) */
    importJson: (json, opts) => replace(() => inner.importJson(json, opts)),
    wipe: () => replace(() => inner.wipe()),
    keeper: {
      held: heldCount,
      reset: forget,
      close(c: boolean) {
        closed = c
      },
    },
  }
  return wrapped
}
