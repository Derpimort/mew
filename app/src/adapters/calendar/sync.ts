/* Two-way sync engine. The planning functions are pure (and unit-tested);
   only runSync touches the network. Rules (PRD §4):
   — inbound events land tagged by the source calendar's default tag
   — MEW blocks flow out per the routing matrix (details / "Busy" / nothing)
   — MEW's own pushed events are never pulled back in (mewBlockId marker)
   — external blocks are never pushed back out, and no all-day entry ever is,
     nor a block of the sample week a first run seeds (task 233).
   The pull diff and the load-time repairs live in merge.ts (eager); this file
   loads on first calendar use, through live.ts (PERF 1). */

import type { Block, ConnectedCalendar, RoutingMatrix } from '../../domain/types'
import { project } from '../../domain/project'
import { isAllDay } from '../../domain/week'
import { sampleIds } from '../../domain/sampleWeek'
import { mergePull, syncWindow } from './merge'
import type { CalendarAccount, PushEventBody, RemoteEvent, SyncEntry } from './types'

/* ── repair: forget ledger entries whose remote copy was deleted ───────
   The push ledger (syncMap) records "this block already lives on that
   calendar as event E". If the user deletes E on the calendar ITSELF, the
   ledger goes stale two ways, both silent:
     · hash still matches ⇒ planPush plans nothing — the block never returns;
     · hash differs ⇒ an update PATCHes a dead eventId, 404s, and aborts the
       whole run before later ops.
   The pull's listing is ground truth inside the window, so any entry whose
   event is absent there (for a block we'd still push) is forgotten — and
   planPush regenerates a clean CREATE in the same run. User intent isn't
   guessed: deleting MEW's copy on the calendar while the block still stands
   in MEW means the calendar drifted, and MEW's week is the source of truth.
   A sample block's is the exception (task 233): it was never the owner's to
   send, so with its row forgotten the plan sends it nowhere. */
export function staleSyncEntries(
  syncMap: SyncEntry[],
  listed: RemoteEvent[],
  blocks: Block[],
  window: { startKey: string; endKey: string },
  calendars: ConnectedCalendar[]
): SyncEntry[] {
  const seen = new Set(listed.map((e) => `${e.calId}:${e.eventId}`))
  const listedCals = new Set(calendars.map((c) => c.id))
  const byId = new Map(blocks.map((b) => [b.id, b]))
  return syncMap.filter((s) => {
    if (!listedCals.has(s.calId)) return false // that calendar wasn't listed — no verdict
    const b = byId.get(s.blockId)
    /* a gone/external block is planPush's delete sweep to settle
       (delete-on-gone is already 404-tolerant), and an out-of-window block is
       the plan's to forget (task 198); only entries the plan would otherwise
       trust as "still pushed" need the existence check */
    if (!b || b.external) return false
    if (b.dayKey < window.startKey || b.dayKey >= window.endKey) return false
    return !seen.has(`${s.calId}:${s.eventId}`)
  })
}

/* ── repair: claim remote events that are already OURS into the ledger ─
   Every event MEW pushes carries its block id (extendedProperties.private
   .mewBlockId). A fresh ledger — new device, restored backup, cleared site
   data — doesn't know about them, so planPush would push the same blocks
   AGAIN and the calendar doubles. The marker is the proof of ownership: a
   listed event naming a native local block joins the ledger with the
   REMOTE state's hash, so an unchanged block plans nothing and an edited
   one plans an update — never a duplicate create. */
export function adoptRemoteLedger(
  syncMap: SyncEntry[],
  listed: RemoteEvent[],
  blocks: Block[]
): SyncEntry[] {
  /* a slot holds only while its event is listed. One naming an event that is
     gone (deleted on the calendar, and a run that re-created it was cut off
     before its ledger write, #80 m10) yields to the listed event that names
     the block, so the next plan updates that event instead of creating a
     second one */
  const seen = new Set(listed.map((e) => `${e.calId}:${e.eventId}`))
  const have = new Set(syncMap.filter((s) => seen.has(`${s.calId}:${s.eventId}`)).map((s) => s.id))
  const native = new Map(blocks.filter((b) => !b.external).map((b) => [b.id, b]))
  const claimed: SyncEntry[] = []
  for (const e of listed) {
    if (!e.mewBlockId || !native.has(e.mewBlockId)) continue
    const id = `${e.mewBlockId}:${e.calId}`
    if (have.has(id)) continue
    have.add(id) // first sighting claims the slot; ledger ids stay unique
    claimed.push({
      id,
      blockId: e.mewBlockId,
      calId: e.calId,
      eventId: e.eventId,
      hash: `${e.title}|${e.dayKey}|${e.startMin}|${e.endMin}`,
    })
  }
  return claimed
}

/** Listed events that name a block whose slot on that calendar holds another
    listed event: a second copy of a push (task 77: a tab whose seat moved
    created it just before the writer did; or two runs at once). The slot
    keeps its event, and these go, so one block is one event there. Only
    MEW's own pushes (a mewBlockId naming a block of the week) are ever one. */
export function twinEvents(
  syncMap: SyncEntry[],
  listed: RemoteEvent[],
  blocks: Block[]
): { calId: string; eventId: string }[] {
  const slots = new Map(syncMap.map((s) => [s.id, s.eventId]))
  const listedIds = new Set(listed.map((e) => `${e.calId}:${e.eventId}`))
  const native = new Set(blocks.filter((b) => !b.external).map((b) => b.id))
  return listed
    .filter((e) => {
      if (!e.mewBlockId || !native.has(e.mewBlockId)) return false
      const kept = slots.get(`${e.mewBlockId}:${e.calId}`)
      return kept !== undefined && kept !== e.eventId && listedIds.has(`${e.calId}:${kept}`)
    })
    .map((e) => ({ calId: e.calId, eventId: e.eventId }))
}

/* ── outbound: diff what each calendar should see vs what we pushed ──── */
export type PushOp =
  | { kind: 'create'; calId: string; blockId: string; body: PushEventBody }
  | { kind: 'update'; calId: string; blockId: string; eventId: string; body: PushEventBody }
  | { kind: 'delete'; calId: string; blockId: string; eventId: string }

/** the ledger row's hash. slotOf and ledgerDay (below, and the disconnect in
    calendarActions.ts) read its last three fields as day, start and end:
    a change here keeps those three at the right */
function hashOf(b: PushEventBody): string {
  return `${b.title}|${b.dayKey}|${b.startMin}|${b.endMin}`
}

/** where a ledger row's event sits: its day and times, read from the right
    of the hash (a title may hold a '|') */
const slotOf = (hash: string): string => hash.split('|').slice(-3).join('|')

/** the day a ledger row's event sits on, read the same way */
export const ledgerDay = (hash: string): string => hash.split('|').slice(-3)[0]

/** The push plan: what each calendar should see against what was pushed.
    `forget` names the ledger rows whose block would be seen there on a day
    outside the window and still sits where its event is (task 198, decision
    59): time passing removes nothing from the owner's calendar, so the
    event stays as it is and the row is forgotten. A block moved from where
    its event is to a day outside the window takes its event off, since an
    event where nothing is planned is a false entry, and its new day gets one
    when it enters the window. A row whose block the owner removed, or that
    the routing no longer shows there, plans its DELETE as before. */
export function planPush(
  blocks: Block[],
  matrix: RoutingMatrix,
  calendars: ConnectedCalendar[],
  window: { startKey: string; endKey: string },
  syncMap: SyncEntry[]
): {
  ops: PushOp[]
  forget: string[]
  nextMap: (op: PushOp, eventId?: string) => SyncEntry | null
} {
  const ops: PushOp[] = []
  const forget: string[] = []
  const byId = new Map(blocks.map((b) => [b.id, b]))
  const mapByKey = new Map(syncMap.map((s) => [s.id, s]))
  const desired = new Map<string, PushEventBody & { calId: string; blockId: string }>()
  /* the rows' keys outside the window, each with the slot it would be seen at */
  const outside = new Map<string, string>()
  /* task 233: the sample week's blocks, which stay on this device */
  const sample = sampleIds(blocks, window.startKey)

  for (const cal of calendars) {
    if (cal.readOnly) continue
    for (const ev of project(blocks, matrix, cal.id)) {
      const block = byId.get(ev.blockId)
      if (!block || block.external) continue // never push external events back
      if (isAllDay(block)) continue // nor an all-day label — even one adopted as native (#27)
      /* nor a sample block. One an earlier build already sent keeps its
         event (its ledger row stays wanted, so nothing comes off a calendar
         by itself); one the owner took off the calendar stays off */
      if (sample.has(ev.blockId) && !mapByKey.has(`${ev.blockId}:${cal.id}`)) continue
      if (ev.dayKey < window.startKey || ev.dayKey >= window.endKey) {
        outside.set(`${ev.blockId}:${cal.id}`, `${ev.dayKey}|${ev.startMin}|${ev.endMin}`)
        continue
      }
      desired.set(`${ev.blockId}:${cal.id}`, {
        calId: cal.id,
        blockId: ev.blockId,
        title: ev.title,
        dayKey: ev.dayKey,
        startMin: ev.startMin,
        endMin: ev.endMin,
        mewBlockId: ev.blockId,
      })
    }
  }

  for (const [key, want] of desired) {
    const have = mapByKey.get(key)
    if (!have) {
      ops.push({ kind: 'create', calId: want.calId, blockId: want.blockId, body: want })
    } else if (have.hash !== hashOf(want)) {
      ops.push({
        kind: 'update',
        calId: want.calId,
        blockId: want.blockId,
        eventId: have.eventId,
        body: want,
      })
    }
  }
  for (const have of syncMap) {
    if (desired.has(have.id)) continue
    if (outside.get(have.id) === slotOf(have.hash)) forget.push(have.id)
    else
      ops.push({ kind: 'delete', calId: have.calId, blockId: have.blockId, eventId: have.eventId })
  }

  const nextMap = (op: PushOp, eventId?: string): SyncEntry | null => {
    if (op.kind === 'delete') return null
    return {
      id: `${op.blockId}:${op.calId}`,
      blockId: op.blockId,
      calId: op.calId,
      eventId: op.kind === 'create' ? eventId! : op.eventId,
      hash: hashOf(op.body),
    }
  }

  return { ops, forget, nextMap }
}

/* ── orchestration ───────────────────────────────────────────────────── */
export interface SyncDeps {
  account: CalendarAccount
  calendars: ConnectedCalendar[] // live ones only
  matrix: RoutingMatrix
  now: Date
  /** `calId:eventId` of imported events the user dismissed/took over. Read
      once the listing is in (#80 m11): an event the owner takes over while
      the fetch is in flight stays taken over. */
  dismissed?: () => ReadonlySet<string>
  getBlocks(): Block[]
  setBlocks(blocks: Block[], removedIds: string[]): void
  loadSyncMap(): Promise<SyncEntry[]>
  saveSyncMap(put: SyncEntry[], removeIds: string[]): Promise<void>
}

export interface SyncReport {
  pulled: { added: number; updated: number; removed: number }
  pushed: { created: number; updated: number; deleted: number }
}

export async function runSync(deps: SyncDeps): Promise<SyncReport> {
  await deps.account.authorize(false)
  const window = syncWindow(deps.now)
  const timeMin = new Date(deps.now)
  timeMin.setDate(timeMin.getDate() - ((timeMin.getDay() + 6) % 7))
  timeMin.setHours(0, 0, 0, 0)
  const timeMax = new Date(timeMin)
  timeMax.setDate(timeMax.getDate() + 21)

  /* pull */
  const eventLists = await Promise.all(
    deps.calendars.map((c) =>
      deps.account.listEvents(c.id, timeMin.toISOString(), timeMax.toISOString())
    )
  )
  const allRemote = eventLists.flat()
  const before = deps.getBlocks()
  const pulled = mergePull(before, allRemote, deps.calendars, window, deps.dismissed?.())
  if (pulled.added || pulled.updated || pulled.removed) {
    const kept = new Set(pulled.blocks.map((b) => b.id))
    const removedIds = before.filter((b) => !kept.has(b.id)).map((b) => b.id)
    deps.setBlocks(pulled.blocks, removedIds)
  }

  /* push — reconcile the ledger against the listing first, both ways:
     · claim remote events that carry our own mewBlockId but are missing from
       the ledger (fresh device / restored backup) — never duplicate a push;
     · drop entries whose remote copy the user deleted on the calendar itself,
       so the plan re-CREATES those blocks instead of trusting a ghost.
     The run reads the ledger rows of the calendars it syncs alone. A calendar
     disconnected meanwhile is its disconnect's to clean up: that deletes
     MEW's events there (the window's), then forgets the rows. A run that
     planned those rows too sent each event a second DELETE. */
  const synced = new Set(deps.calendars.map((c) => c.id))
  const rawMap = (await deps.loadSyncMap()).filter((s) => synced.has(s.calId))
  const claimed = adoptRemoteLedger(rawMap, allRemote, deps.getBlocks())
  /* a claim takes its slot's place: one row per id, the claim's event */
  const claimedIds = new Set(claimed.map((c) => c.id))
  const fullMap = claimed.length
    ? [...rawMap.filter((s) => !claimedIds.has(s.id)), ...claimed]
    : rawMap
  const stale = staleSyncEntries(fullMap, allRemote, deps.getBlocks(), window, deps.calendars)
  const staleIds = new Set(stale.map((s) => s.id))
  const syncMap = staleIds.size ? fullMap.filter((s) => !staleIds.has(s.id)) : fullMap
  const twins = twinEvents(syncMap, allRemote, deps.getBlocks())
  const { ops, forget, nextMap } = planPush(
    deps.getBlocks(),
    deps.matrix,
    deps.calendars,
    window,
    syncMap
  )
  /* claims persist even when they plan no op, but a row the plan forgets
     (its block outside the window, task 198) is dropped, a claim of this run
     included: the ledger keeps the window's rows. A block brought back while
     its event is listed is claimed again, so it is updated, never doubled */
  const forgotten = new Set(forget)
  const put: SyncEntry[] = claimed.filter((c) => !forgotten.has(c.id))
  const removeIds: string[] = [...staleIds, ...forget]
  const pushed = { created: 0, updated: 0, deleted: 0 }
  /* a PATCH/DELETE hitting an event that vanished mid-flight (deleted between
     our listing and this op) must not kill the whole run — recreate instead */
  const gone = (e: unknown) => e instanceof Error && /^google (404|410)/.test(e.message)
  for (const op of ops) {
    if (op.kind === 'create') {
      const eventId = await deps.account.createEvent(op.calId, op.body)
      put.push(nextMap(op, eventId)!)
      pushed.created++
    } else if (op.kind === 'update') {
      try {
        await deps.account.updateEvent(op.calId, op.eventId, op.body)
        put.push(nextMap(op)!)
        pushed.updated++
      } catch (e) {
        if (!gone(e)) throw e
        const eventId = await deps.account.createEvent(op.calId, op.body)
        put.push({ ...nextMap(op)!, eventId })
        pushed.created++
      }
    } else {
      await deps.account.deleteEvent(op.calId, op.eventId)
      const id = `${op.blockId}:${op.calId}`
      /* a claim adopted THIS run that the plan then deleted (visibility went
         hidden) must not persist — drop it from the puts, not just add a removal */
      const claimIdx = put.findIndex((p) => p.id === id)
      if (claimIdx >= 0) put.splice(claimIdx, 1)
      removeIds.push(id)
      pushed.deleted++
    }
  }
  /* a second copy of a push goes; one already gone changes nothing */
  for (const t of twins) {
    try {
      await deps.account.deleteEvent(t.calId, t.eventId)
      pushed.deleted++
    } catch (e) {
      if (!gone(e)) throw e
    }
  }
  /* a re-created block reuses its ledger id — storage puts THEN deletes, so a
     stale id that was just re-put must not ride along in the removals */
  const putIds = new Set(put.map((p) => p.id))
  await deps.saveSyncMap(
    put,
    removeIds.filter((id) => !putIds.has(id))
  )

  return {
    pulled: { added: pulled.added, updated: pulled.updated, removed: pulled.removed },
    pushed,
  }
}
