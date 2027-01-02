/* DATA-SAFETY M5: a write to this device's copy is kept until it lands.

   Every put and delete of the owner's data (blocks, captures, chat, memory,
   settings) goes to the store at once and in order, as before. One that
   fails is not dropped: what it meant for each row (this version, or gone)
   is held and written again after 1 s, 5 s and 15 s, then every 30 s while
   MEW runs. Each round first asks a closed copy to open again (an open that
   failed is kept until it is asked again). A later write to the same row
   takes over from the held one, so a retry never puts an older version back. When the retries keep failing, MEW
   says so once (hooks.trouble); once nothing is on its way, every row held
   and every write sent having landed, it says so (hooks.recovered, task
   281). An export, and so every backup, carries what is on
   its way, held or sent and not landed yet (task 276: a copy taken
   mid-round, or while a write outlasts the exit's wait), so a copy taken
   meanwhile is the week on screen. A restore or a wipe replaces the copy:
   while it runs nothing held is retried over it, once it lands what was
   held for the copy before goes with it, and when it fails the copy is as
   it was, so what is held stays held and is tried again.

   Task 111: a write that awaits before it reaches the store (the brain
   ledger's save, and the plain save the store falls back to) reads which
   copy it belongs to first (replaced) and asks before it writes whether
   that copy is still the one here (writeIn). A restore, a put-back or a
   wipe that landed meanwhile, or a start that read the copy again, means
   no, and the write is dropped with the copy it belonged to. Task 277: a
   yes starts the write in the same turn, so its transaction opens before
   any later replace's, and a replace that begins while it runs lets it land
   first (up to ADMITTED_WAIT_MS from its start). Task 302: such a write
   lands in the copy the replace clears, after the copy of the way back was
   read, so it is in neither; a mark taken at that read says, as the replace
   begins, whether one was let in (mark), and the import's line names it. */

import { RETRY_EVERY_MS, RETRY_MS, stripSecrets, type StoragePort } from '../adapters/storage-port'
import type { Settings } from '../domain/types'

export { RETRY_EVERY_MS, RETRY_MS }

/** Task 277: the longest a replace waits for a write past its copy check,
    from the write's start (as an import waits for the outbox, task 137) */
const ADMITTED_WAIT_MS = 3_000

export type KeptTable = 'blocks' | 'captures' | 'chat' | 'memory' | 'settings'
const TABLES: readonly KeptTable[] = ['blocks', 'captures', 'chat', 'memory', 'settings']
/** each row table's put and delete on the port (settings is one row, put
    whole and never deleted) */
const ROWS = {
  blocks: ['putBlocks', 'deleteBlocks'],
  captures: ['putCaptures', 'deleteCaptures'],
  chat: ['putChat', 'deleteChat'],
  memory: ['putMemory', 'deleteMemory'],
} as const
type RowTable = keyof typeof ROWS
/** a port's put or delete, by name */
const call = (port: object, method: string, arg: unknown): Promise<void> =>
  (port as Record<string, (arg: unknown) => Promise<void>>)[method](arg)

export interface WriteHooks {
  /** the retries keep failing: said once, until the writes land again */
  trouble(err: unknown): void
  /** after `trouble`: nothing is on its way, held or sent (task 281: an
      edit of a held row is sent outside the round, and may still be out
      when the round lands the rest) */
  recovered(): void
  /** a write of the owner's data went to the store (the backup queue).
      `settings`: the row a settings write puts */
  wrote(table: KeptTable, settings?: Settings): void
  /** a write went out for these rows (task 139: a later write outdates the
      row a close's journal holds). `rows`: what it put for each, by id (the
      settings, for settings; null for a delete), task 239 */
  sent?(table: KeptTable, ids: string[], rows: Record<string, unknown>): void
  /** a restore or a wipe replaced the copy (task 139: a close's journal of
      the copy before goes with it, as what was held does) */
  replaced?(): void
}

/** What is on its way, per table: each row's newest version, or null for a
    delete. Settings travel as the settings, under the id 'settings'. */
export type Pending = Partial<Record<KeptTable, Record<string, unknown>>>

export interface WriteKeeper {
  /** rows held for a retry */
  held(): number
  /** a start reads the screen from this device's copy: what was held for
      the screen before it goes, and so does a line about it. The copy it
      reads counts as a new one (task 111: see `replaced`) */
  reset(): void
  /** a tab that starts to follow lets go of what was held for its screen
      (#291 M5), as a start does. It replaces no copy, so it counts none
      (task 111 review m1): a save on its way meets the seat, which refuses
      it, and the tab says the change is not in the week. */
  forget(): void
  /** while closed (the copy has not been read), nothing is written: a write
      then would land over a copy MEW has not seen */
  close(closed: boolean): void
  /** what is on its way (sent and not landed, or held for a retry), for
      the journal a close writes (task 139) */
  pending(): Pending
  /** Task 111: how many times this device's copy was replaced (a restore,
      a put-back or a wipe landed) or read again (a start). A write that
      awaits before it lands reads this first. */
  replaced(): number
  /** Task 111: `write`, if the copy is still the one `replaced()` counted
      as `copy`; false, and nothing written, when it is not. While a replace
      runs the answer waits for it: one that fails leaves the copy as it
      was. Task 277: the write starts in the turn of the answer, and a
      replace that begins while it runs lets it land first. Task 302:
      `change` false for a write that only tidies (the outbox's fold),
      which a mark does not count. */
  writeIn(copy: number, write: () => Promise<void>, change?: boolean): Promise<boolean>
  /** Task 302: a mark taken once a copy of the way back is read, asked as
      the replace begins: whether a write past its copy check lands in the
      copy being replaced and not in that one (on its way at the mark and
      not laid over the export, or let in since). The replace then clears
      it, so it is in neither copy. */
  mark(): () => boolean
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
  const sent = Object.fromEntries(TABLES.map((t) => [t, new Map<string, Intent>()])) as Record<
    KeptTable,
    Map<string, Intent>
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
  /* task 111: replaces landed and starts, and the replace under way (it
     settles once the replace has, either way) */
  let copies = 0
  let underway: Promise<void> | null = null
  /* task 277: writes past their copy check, until each settles, with when
     each started */
  const admitted = new Map<Promise<void>, number>()
  /* task 302: of those, the ones no export lays over its copy (a write
     that goes past send: the brain ledger's), and how many were let in */
  const unlaid = new Set<Promise<void>>()
  let letIn = 0
  let lastErr: unknown = null

  const heldCount = () => TABLES.reduce((n, t) => n + held[t].size, 0)
  /** Task 281: after the trouble line, once nothing is held or sent, the
      writes have landed: said once */
  function recoveredIfDone() {
    if (!said || heldCount() || TABLES.some((t) => sent[t].size)) return
    said = false
    hooks.recovered()
  }

  /** Send one write now. Its promise settles as the store's does, so a caller
      that waits sees the failure as before; the keeper holds it either way. */
  function send(table: KeptTable, puts: Row[], dels: string[], op: () => Promise<void>) {
    if (closed) return Promise.resolve()
    const n = ++seq
    const intents: [string, Row | null][] = [
      ...puts.map((r): [string, Row] => [r.id, r]),
      ...dels.map((id): [string, null] => [id, null]),
    ]
    for (const [id, row] of intents) {
      sent[table].set(id, { seq: n, row })
      held[table].delete(id) // this write carries the newer intent
    }
    if (table === 'settings') hooks.wrote(table, settingsOf(puts[0]))
    else if (intents.length) hooks.wrote(table)
    if (intents.length)
      hooks.sent?.(
        table,
        intents.map(([id]) => id),
        Object.fromEntries(
          intents.map(([id, row]) => [id, row && table === 'settings' ? settingsOf(row) : row])
        )
      )
    let p: Promise<void>
    try {
      p = op()
    } catch (err) {
      p = Promise.reject(err)
    }
    return p.then(
      () => {
        for (const [id] of intents) if (sent[table].get(id)?.seq === n) sent[table].delete(id)
        if (!retrying) recoveredIfDone() // a round's own writes: the round's end asks
      },
      (err: unknown) => {
        for (const [id, row] of intents) {
          if (sent[table].get(id)?.seq !== n) continue // a later write took over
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
    return table === 'settings'
      ? wrapped.putSettings(settingsOf(rows[rows.length - 1]))
      : call(wrapped, ROWS[table][0], rows)
  }

  /* settings is never deleted, so a held delete is a row table's */
  const delsOf = (table: KeptTable, ids: string[]) => call(wrapped, ROWS[table as RowTable][1], ids)

  async function retry() {
    if (closed || replacing) return
    const copy = copies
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
    /* task 303: reopen awaited: look again. A replace that began or landed
       meanwhile owns the held rows now; its end schedules after a failure.
       A start's new held rows get a round of their own. */
    if (replacing || copies !== copy) {
      retrying = false
      if (heldCount() && !timer) schedule()
      return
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
      /* a write sent outside the round may still be out: its landing asks
         again, and its failure holds it and schedules the next round */
      recoveredIfDone()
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
  function replace<T>(op: () => Promise<T>): Promise<T> {
    if (timer) clearTimeout(timer)
    timer = null
    replacing = true
    const landing = (async () => {
      try {
        if (admitted.size) await admittedLanded()
        const out = await op()
        forget()
        copies++
        hooks.replaced?.()
        return out
      } finally {
        replacing = false
        if (heldCount() && !timer && !retrying) schedule()
      }
    })()
    const settled = landing.then(
      () => {},
      () => {}
    )
    underway = settled
    void settled.then(() => {
      if (underway === settled) underway = null
    })
    return landing
  }

  /** A start reads the screen from the copy (task 111: a new copy). */
  function reset() {
    forget()
    copies++
  }

  /** Task 111: once no replace runs, `write` if the copy is still `copy`.
      Task 277: started in the turn the answer is read. */
  async function writeIn(
    copy: number,
    write: () => Promise<void>,
    change = true
  ): Promise<boolean> {
    while (underway) await underway
    if (copies !== copy) return false
    const sends = seq
    const going = write()
    const settled = going.then(
      () => {},
      () => {}
    )
    admitted.set(settled, Date.now())
    /* task 302: an owner's change, counted; a write through send is in
       every export until it lands */
    if (change) letIn++
    if (change && seq === sends) unlaid.add(settled)
    void settled.then(() => {
      admitted.delete(settled)
      unlaid.delete(settled)
    })
    await going
    return true
  }

  /** Task 302: see WriteKeeper.mark */
  function mark(): () => boolean {
    const out = unlaid.size > 0
    const at = letIn
    return () => out || letIn !== at
  }

  /** Task 277: a replace's wait for the writes past their copy check: until
      they land, or ADMITTED_WAIT_MS from the last one's start. Past that it
      goes on; on IndexedDB such a write's transaction, opened in the turn
      of its check, still runs before the replace's. None is admitted while
      a replace runs (writeIn waits for it). */
  async function admittedLanded() {
    const ms = Math.max(...admitted.values()) + ADMITTED_WAIT_MS - Date.now()
    if (ms <= 0) return
    let t: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      Promise.all(admitted.keys()),
      new Promise((done) => (t = setTimeout(done, ms))),
    ])
    clearTimeout(t)
  }

  /** The export with what is on its way laid over it: each row's one
      intent, held or sent (a row is in one of the two, never both). */
  function overlay(json: string): string {
    const over = (t: KeptTable) => new Map([...held[t], ...sent[t]])
    if (TABLES.every((t) => !held[t].size && !sent[t].size)) return json
    const state = JSON.parse(json) as Record<string, unknown>
    for (const table of ['blocks', 'captures', 'chat', 'memory'] as const) {
      const rows = over(table)
      if (!rows.size) continue
      const list = Array.isArray(state[table]) ? (state[table] as Row[]) : []
      const next = list.filter((r) => !rows.has(r.id))
      for (const intent of rows.values()) if (intent.row) next.push(intent.row)
      if (table === 'chat' || table === 'memory') next.sort((a, b) => (a.ts ?? 0) - (b.ts ?? 0))
      state[table] = next
    }
    const settings = over('settings').get(SETTINGS)?.row
    if (settings) state.settings = stripSecrets(settingsOf(settings))
    return JSON.stringify(state) // compact, as the export is (PERF 11)
  }

  /** What is on its way: each row's one intent, held or sent (a send takes
      its row out of held, and a failure moves it back: never both) */
  function pending(): Pending {
    const out: Pending = {}
    for (const t of TABLES)
      for (const [id, i] of [...held[t], ...sent[t]])
        (out[t] ??= {})[id] = i.row && t === 'settings' ? settingsOf(i.row) : i.row
    return out
  }

  const fold = inner.foldMemory
  const wrapped: S & { keeper: WriteKeeper } = {
    ...inner,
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
      reset,
      forget,
      close(c: boolean) {
        closed = c
      },
      pending,
      replaced: () => copies,
      writeIn,
      mark,
    },
  }
  /* every row table's puts and deletes go through send */
  for (const [table, [put, del]] of Object.entries(ROWS) as [RowTable, readonly string[]][]) {
    const port = wrapped as unknown as Record<string, (arg: unknown) => Promise<void>>
    port[put] = (rows) => send(table, rows as Row[], [], () => call(inner, put, rows))
    port[del] = (ids) => send(table, [], ids as string[], () => call(inner, del, ids))
  }
  return wrapped
}
