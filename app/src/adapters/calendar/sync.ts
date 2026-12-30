/* Two-way sync engine. The planning functions are pure (and unit-tested);
   only runSync touches the network. Rules (PRD §4):
   — inbound events land tagged by the source calendar's default tag
   — MEW blocks flow out per the routing matrix (details / "Busy" / nothing)
   — MEW's own pushed events are never pulled back in (mewBlockId marker)
   — external blocks are never pushed back out, and no all-day entry ever is. */

import type { Block, ConnectedCalendar, RoutingMatrix, Tag } from '../../domain/types'
import { project } from '../../domain/project'
import { addDaysKey, dayKey, mondayOf, uid } from '../../domain/time'
import { isAllDay } from '../../domain/week'
import { linkKeys, linksOf } from '../../domain/calendarLinks'
import type { CalendarAccount, PushEventBody, RemoteEvent, SyncEntry } from './types'

/* ── sync window: this week (Mon) through +14 days ───────────────────── */
export function syncWindow(now: Date): { startKey: string; endKey: string } {
  const startKey = dayKey(mondayOf(now))
  return { startKey, endKey: addDaysKey(startKey, 21) }
}

/* ── all-day entries (#27) ───────────────────────────────────────────────
   Tag-neutral: a holiday is not "work" because it arrived on a work calendar,
   so it never takes the calendar's default tag — one fixed tag, which every
   all-day reader ignores anyway. On the week model an all-day entry is a zero
   clock span, whatever the wire carried. */
const ALL_DAY_TAG: Tag = 'private'
const FULL_DAY_END = 23 * 60 + 59

/** The legacy shape a pre-#27 pull minted from an all-day event: 0:00–23:59. */
function isFullDaySpan(startMin: number, endMin: number): boolean {
  return startMin === 0 && endMin === FULL_DAY_END
}

/** The kind fields a pull writes for one event. All-day → the flag (+ its
    inclusive last day). A timed event in the legacy full-day shape carries
    allDay: false — the calendar itself says timed, so the load heal must never
    reclassify it. Every other timed event carries neither field. */
function kindFields(e: RemoteEvent): Pick<Block, 'allDay' | 'endDayKey'> {
  if (e.allDay)
    return e.endDayKey && e.endDayKey > e.dayKey
      ? { allDay: true, endDayKey: e.endDayKey }
      : { allDay: true }
  return isFullDaySpan(e.startMin, e.endMin) ? { allDay: false } : {}
}

/* ── meetings: one block per meeting, whichever calendars carry it (#80) ──
   A meeting invited onto two connected calendars arrives as two events. They
   are one meeting when both copies carry the provider's iCalUID and it
   matches, or, where either lacks one, when the span and the title match.
   The span is part of every match (a recurring series shares one iCalUID
   across its instances), and two events on the SAME calendar are always two
   meetings. Members keep the calendars' Settings order: a new block follows
   the first copy, and the rest ride along in `external.alsoOn`. */
interface Meeting {
  members: RemoteEvent[]
}

const spanKey = (e: RemoteEvent): string =>
  `${e.dayKey}|${e.allDay ? 'all-day' : `${e.startMin}-${e.endMin}`}|${e.endDayKey ?? ''}`
const titleKey = (title: string): string => title.trim().toLowerCase()

function sameMeeting(a: RemoteEvent, b: RemoteEvent): boolean {
  if (a.iCalUID && b.iCalUID) return a.iCalUID === b.iCalUID
  return titleKey(a.title) === titleKey(b.title)
}

function groupMeetings(events: RemoteEvent[], calendars: ConnectedCalendar[]): Meeting[] {
  const rank = new Map(calendars.map((c, i) => [c.id, i]))
  /* stable: each calendar's own listing order survives inside its rank */
  const ordered = [...events].sort(
    (a, b) => (rank.get(a.calId) ?? calendars.length) - (rank.get(b.calId) ?? calendars.length)
  )
  const bySpan = new Map<string, Meeting[]>()
  const out: Meeting[] = []
  for (const e of ordered) {
    const span = spanKey(e)
    const same = bySpan.get(span) ?? []
    const meeting = same.find(
      (m) => !m.members.some((o) => o.calId === e.calId) && sameMeeting(m.members[0], e)
    )
    if (meeting) {
      meeting.members.push(e)
      continue
    }
    const fresh: Meeting = { members: [e] }
    same.push(fresh)
    bySpan.set(span, same)
    out.push(fresh)
  }
  return out
}

/** The link a block keeps for a meeting, following `followed`. */
function linkFor(followed: RemoteEvent, m: Meeting): NonNullable<Block['external']> {
  const alsoOn = m.members
    .filter((e) => e !== followed)
    .map((e) => ({ calId: e.calId, eventId: e.eventId }))
  return {
    calId: followed.calId,
    eventId: followed.eventId,
    ...(alsoOn.length ? { alsoOn } : {}),
  }
}

const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((x, i) => x === b[i])

/* ── inbound: merge remote events into the week ──────────────────────── */
export interface PullResult {
  blocks: Block[]
  added: number
  updated: number
  removed: number
}

export function mergePull(
  blocks: Block[],
  events: RemoteEvent[],
  calendars: ConnectedCalendar[],
  window: { startKey: string; endKey: string },
  /** `calId:eventId` the user deleted or took ownership of — neither
      re-added nor matched, so any lingering local copy is also cleared. */
  dismissed?: ReadonlySet<string>
): PullResult {
  const calIds = new Set(calendars.map((c) => c.id))
  const tagFor = new Map(calendars.map((c) => [c.id, c.defaultTag ?? 'work']))
  /* one entry per calId:eventId, the last listing of it winning */
  const listed = new Map<string, RemoteEvent>()
  for (const e of events) {
    if (e.mewBlockId) continue // ours — already in the week as the source block
    const key = `${e.calId}:${e.eventId}`
    if (dismissed?.has(key)) continue // user deleted or took ownership — don't resurrect
    listed.set(key, e)
  }
  const meetings = groupMeetings([...listed.values()], calendars)
  const meetingOf = new Map<string, Meeting>()
  for (const m of meetings) for (const e of m.members) meetingOf.set(`${e.calId}:${e.eventId}`, m)
  /* which block holds which meeting. A block matches by any copy it knows,
     the followed one first. A second block for a meeting another block holds
     (an earlier pull made one per calendar) folds into it, and a block marked
     done claims first, so the fold keeps the one the owner finished */
  const held = new Set<Meeting>()
  const claim = new Map<string, Meeting>()
  const folded = new Set<string>()
  const mine = blocks.filter((b) => b.external && calIds.has(b.external.calId))
  const doneFirst = [
    ...mine.filter((b) => b.status === 'done'),
    ...mine.filter((b) => b.status !== 'done'),
  ]
  for (const b of doneFirst) {
    const found = linkKeys(b.external)
      .map((k) => meetingOf.get(k))
      .filter((m): m is Meeting => m != null)
    const m = found.find((x) => !held.has(x))
    if (m) {
      held.add(m)
      claim.set(b.id, m)
    } else if (found.length) folded.add(b.id)
  }

  let added = 0
  let updated = 0
  let removed = 0
  const out: Block[] = []

  for (const b of blocks) {
    if (!b.external || !calIds.has(b.external.calId)) {
      out.push(b)
      continue
    }
    const m = claim.get(b.id)
    if (!m) {
      if (folded.has(b.id)) {
        removed++
        continue
      }
      /* inside the window and absent remotely → the event was deleted. A
         multi-day span that began before the window still reaches into it */
      if ((b.endDayKey ?? b.dayKey) >= window.startKey && b.dayKey < window.endKey) {
        removed++
        continue
      }
      out.push(b)
      continue
    }
    /* the copy this block follows: its own while that is listed, else the first */
    const own = b.external
    const e =
      m.members.find((x) => x.calId === own.calId && x.eventId === own.eventId) ?? m.members[0]
    const external = linkFor(e, m)
    const calendarRefs = m.members.map((x) => x.calId)
    const relinked =
      !sameList(linkKeys(b.external), linkKeys(external)) || !sameList(b.calendarRefs, calendarRefs)
    const startMin = e.allDay ? 0 : e.startMin
    const endMin = e.allDay ? 0 : e.endMin
    const kind = kindFields(e)
    const kindChanged = isAllDay(b) !== !!e.allDay
    if (
      b.title !== e.title ||
      b.dayKey !== e.dayKey ||
      b.startMin !== startMin ||
      b.endMin !== endMin ||
      (b.optional ?? false) !== (e.optional ?? false) ||
      kindChanged ||
      b.endDayKey !== kind.endDayKey ||
      relinked
    ) {
      updated++
      const { allDay: _kind, endDayKey: _last, ...rest } = b
      out.push({
        ...rest,
        title: e.title,
        dayKey: e.dayKey,
        startMin,
        endMin,
        optional: e.optional,
        calendarRefs,
        external,
        /* the kind flipped: all-day turns tag-neutral, timed takes the
           calendar's default back */
        ...(kindChanged ? { tag: e.allDay ? ALL_DAY_TAG : (tagFor.get(e.calId) ?? 'work') } : {}),
        /* a block that was ever classified keeps an explicit verdict, so a
           healed block the calendar calls timed is never healed again */
        ...(b.allDay != null && !e.allDay ? { allDay: false } : kind),
      })
    } else {
      out.push(b)
    }
  }

  for (const m of meetings) {
    if (held.has(m)) continue
    const e = m.members[0]
    added++
    out.push({
      id: uid(),
      title: e.title,
      tag: e.allDay ? ALL_DAY_TAG : (tagFor.get(e.calId) ?? 'work'),
      dayKey: e.dayKey,
      startMin: e.allDay ? 0 : e.startMin,
      endMin: e.allDay ? 0 : e.endMin,
      protected: false,
      status: 'open',
      calendarRefs: m.members.map((x) => x.calId),
      estimateSource: 'user',
      external: linkFor(e, m),
      ...(e.optional ? { optional: true } : {}),
      ...kindFields(e),
    })
  }

  return { blocks: out, added, updated, removed }
}

/* ── repair: adopt blocks orphaned by a vanished source calendar ───────
   A block pulled in from a calendar carries `external` so the push NEVER
   exports it back — it already lives there. If that source calendar is later
   removed WITHOUT the full disconnect cleanup (a restored backup, a dev-hook
   settings wipe), the marker dangles: the block still projects in previews,
   but planPush skips it forever — present in MEW, invisible to sync, and
   nothing on screen says why. Ownership follows the source: source gone ⇒
   the block becomes MEW's own and flows out per the routing matrix again. */
export function adoptOrphanedExternals(
  blocks: Block[],
  calendars: ConnectedCalendar[]
): { blocks: Block[]; adopted: number; relinked: number } {
  const live = new Set(calendars.map((c) => c.id))
  let adopted = 0
  let relinked = 0
  const out = blocks.map((b) => {
    if (!b.external || live.has(b.external.calId)) return b
    /* a meeting another connected calendar still carries follows that copy */
    const kept = keepLinks(b, (calId) => live.has(calId))
    if (kept) {
      relinked++
      return kept
    }
    adopted++
    const { external: _dangling, ...rest } = b
    return { ...rest, calendarRefs: b.calendarRefs.filter((id) => live.has(id)) }
  })
  return adopted || relinked
    ? { blocks: out, adopted, relinked }
    : { blocks, adopted: 0, relinked: 0 }
}

/** The block keeping only the links `keep` accepts, following the first of
    them; null when none is left (the block then leaves the calendar). */
function keepLinks(b: Block, keep: (calId: string) => boolean): Block | null {
  const [first, ...rest] = linksOf(b.external).filter((l) => keep(l.calId))
  if (!first) return null
  return {
    ...b,
    external: { ...first, ...(rest.length ? { alsoOn: rest } : {}) },
    calendarRefs: b.calendarRefs.filter(keep),
  }
}

/** A calendar disconnected: its own events leave the week, and a meeting
    another connected calendar also carries stays, following that copy. */
export function dropCalendar(
  blocks: Block[],
  calId: string
): { blocks: Block[]; removedIds: string[] } {
  const removedIds: string[] = []
  const out: Block[] = []
  for (const b of blocks) {
    if (!b.external || !linksOf(b.external).some((l) => l.calId === calId)) {
      out.push(b)
      continue
    }
    const kept = keepLinks(b, (id) => id !== calId)
    if (kept) out.push(kept)
    else removedIds.push(b.id)
  }
  return {
    blocks: removedIds.length || out.some((b, i) => b !== blocks[i]) ? out : blocks,
    removedIds,
  }
}

/* ── repair: heal all-day entries a pre-#27 pull stored as 0:00–23:59 ──
   Before #27 an all-day event arrived clamped into a timed full-day block —
   it hijacked the dial's countdown, inflated the day's hours and fired false
   conflict nudges. Every stored external block of that shape becomes the
   all-day label it always was, on load, with no re-sync. Once: only a block
   never classified (allDay undefined) qualifies; a later pull that finds one
   really timed writes allDay: false, so the heal never re-applies to it. Runs
   BEFORE the orphan sweep — a healed label adopted as native must still never
   be pushed. Same array back when nothing heals. */
export function healAllDayBlocks(blocks: Block[]): { blocks: Block[]; healed: number } {
  let healed = 0
  const out = blocks.map((b) => {
    if (!b.external || b.allDay !== undefined || !isFullDaySpan(b.startMin, b.endMin)) return b
    healed++
    return { ...b, tag: ALL_DAY_TAG, startMin: 0, endMin: 0, allDay: true }
  })
  return healed ? { blocks: out, healed } : { blocks, healed: 0 }
}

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
   in MEW means the calendar drifted, and MEW's week is the source of truth. */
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
    /* a gone/external/out-of-window block is planPush's delete sweep to
       settle (delete-on-gone is already 404-tolerant); only entries the plan
       would otherwise trust as "still pushed" need the existence check */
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

/* ── outbound: diff what each calendar should see vs what we pushed ──── */
export type PushOp =
  | { kind: 'create'; calId: string; blockId: string; body: PushEventBody }
  | { kind: 'update'; calId: string; blockId: string; eventId: string; body: PushEventBody }
  | { kind: 'delete'; calId: string; blockId: string; eventId: string }

function hashOf(b: PushEventBody): string {
  return `${b.title}|${b.dayKey}|${b.startMin}|${b.endMin}`
}

export function planPush(
  blocks: Block[],
  matrix: RoutingMatrix,
  calendars: ConnectedCalendar[],
  window: { startKey: string; endKey: string },
  syncMap: SyncEntry[]
): { ops: PushOp[]; nextMap: (op: PushOp, eventId?: string) => SyncEntry | null } {
  const ops: PushOp[] = []
  const byId = new Map(blocks.map((b) => [b.id, b]))
  const mapByKey = new Map(syncMap.map((s) => [s.id, s]))
  const desired = new Map<string, PushEventBody & { calId: string; blockId: string }>()

  for (const cal of calendars) {
    if (cal.readOnly) continue
    for (const ev of project(blocks, matrix, cal.id)) {
      const block = byId.get(ev.blockId)
      if (!block || block.external) continue // never push external events back
      if (isAllDay(block)) continue // nor an all-day label — even one adopted as native (#27)
      if (ev.dayKey < window.startKey || ev.dayKey >= window.endKey) continue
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
    if (!desired.has(have.id)) {
      ops.push({ kind: 'delete', calId: have.calId, blockId: have.blockId, eventId: have.eventId })
    }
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

  return { ops, nextMap }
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
       so the plan re-CREATES those blocks instead of trusting a ghost. */
  const rawMap = await deps.loadSyncMap()
  const claimed = adoptRemoteLedger(rawMap, allRemote, deps.getBlocks())
  /* a claim takes its slot's place: one row per id, the claim's event */
  const claimedIds = new Set(claimed.map((c) => c.id))
  const fullMap = claimed.length
    ? [...rawMap.filter((s) => !claimedIds.has(s.id)), ...claimed]
    : rawMap
  const stale = staleSyncEntries(fullMap, allRemote, deps.getBlocks(), window, deps.calendars)
  const staleIds = new Set(stale.map((s) => s.id))
  const syncMap = staleIds.size ? fullMap.filter((s) => !staleIds.has(s.id)) : fullMap
  const { ops, nextMap } = planPush(deps.getBlocks(), deps.matrix, deps.calendars, window, syncMap)
  const put: SyncEntry[] = [...claimed] // claims persist even when they plan no op
  const removeIds: string[] = [...staleIds]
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
