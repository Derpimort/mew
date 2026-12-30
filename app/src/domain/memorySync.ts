/* Memory sync planning (MEMORY S3): pure. Which page each memory row lives on,
   which rows a page holds right now, when a changed page is due, and in what
   order a drain sends. The page format itself (slugs, rendering) is the
   brain adapter's (adapters/brain/records.ts, recordRender.ts); the I/O is
   state/brainOutbox.ts, behind the switch in state/brainSync.ts.

   The rule this serves: every change is saved on the device first and
   reaches the brain as soon as it answers, as one page per thing, however
   many times it changed in between. */

import { prefKey } from './prefMerge'
import { isoWeekKey, PAGE_OF, type PageKind } from './memory'
import { onNoPage } from './seedRow'
import type { MemoryEvent } from './types'

export { isoWeekKey, PAGE_OF, type PageKind }

/** A page, named by what it holds: enough to render it again from the
    local copy at any time. */
export type PageRef =
  | { rec: 'preference' | 'learned_rule'; key: string }
  | { rec: 'events'; day: string }
  | { rec: 'weekly_summary'; week: string }

/** A rulebook row's identity (prefKey for a pref, the exact match for a
    learned rule), or null for any other kind or a row with no payload. */
export function stateKeyOf(ev: MemoryEvent): string | null {
  const page = PAGE_OF[ev.kind]
  if (page === 'preference') return ev.pref ? prefKey(ev.pref) : null
  if (page === 'learned_rule') return ev.rule ? ev.rule.match : null
  return null
}

/** The page a row lives on; null for a rulebook row with nothing to key it
    by, a kind this build does not know, or the demo week's history (DS-1: it
    lives on no page, so a day only the demo filled marks none), or the sample
    history an earlier MEW's seed wrote (task 185, the same rule). */
export function refOf(ev: MemoryEvent): PageRef | null {
  if (onNoPage(ev)) return null
  const page = PAGE_OF[ev.kind]
  if (page === 'preference' || page === 'learned_rule') {
    const key = stateKeyOf(ev)
    return key === null ? null : { rec: page, key }
  }
  if (page === 'weekly_summary') return { rec: page, week: isoWeekKey(ev.dayKey) }
  if (page === 'events') return { rec: page, day: ev.dayKey }
  return null
}

export type StateRef = Extract<PageRef, { key: string }>

/** A rulebook page (one rule), as opposed to a log page (a day or a week). */
export function isStateRef(ref: PageRef): ref is StateRef {
  return ref.rec === 'preference' || ref.rec === 'learned_rule'
}

/** One string per page, for deduping refs. */
export function refId(ref: PageRef): string {
  if (isStateRef(ref)) return `${ref.rec}:${ref.key}`
  return ref.rec === 'events' ? `events:${ref.day}` : `weekly_summary:${ref.week}`
}

/** The distinct pages a set of rows touches, in first-seen order. */
export function refsOf(events: readonly MemoryEvent[]): PageRef[] {
  const out = new Map<string, PageRef>()
  for (const e of events) {
    const r = refOf(e)
    if (r && !out.has(refId(r))) out.set(refId(r), r)
  }
  return [...out.values()]
}

/** The rows a page holds now. A rulebook page holds the newest row for its
    key (the same "newest decides" as localPrefState), or none, which renders
    as retired: undoing the only remember must retire the brain's copy, or the
    next reconcile would bring it back. A log page holds every row of its day
   or week that was created here (`by` is this device, or absent on a row from
   before origins were stamped), plus rows adopted because their origin has no
   page for that period. The demo week's history is nobody's, so no page holds
   it (DS-1), and the sample history stays on this device (task 185). */
export function rowsFor(
  ref: PageRef,
  memory: readonly MemoryEvent[],
  device: string,
  originPages?: ReadonlySet<string>
): MemoryEvent[] {
  if (isStateRef(ref)) {
    for (let i = memory.length - 1; i >= 0; i--) {
      const e = memory[i]
      if (PAGE_OF[e.kind] === ref.rec && stateKeyOf(e) === ref.key) return [e]
    }
    return []
  }
  const owned = (e: MemoryEvent, period: string) => {
    if (onNoPage(e)) return false
    const origin = e.by ?? device
    return (
      origin === device ||
      (e.by !== undefined && originPages?.has(`${origin}\u0000${period}`) === false)
    )
  }
  if (ref.rec === 'events') {
    const day = ref.day
    return memory.filter((e) => PAGE_OF[e.kind] === 'events' && e.dayKey === day && owned(e, day))
  }
  const week = ref.week
  return memory.filter(
    (e) => e.kind === 'weekly_summary' && isoWeekKey(e.dayKey) === week && owned(e, week)
  )
}

/** A rulebook edit lands within seconds; a day's log coalesces for a minute
    (the chat batcher's cadence), so a busy day rewrites its page rarely. */
export const STATE_DEBOUNCE_MS = 2_000
export const LOG_DEBOUNCE_MS = 60_000

export function debounceFor(ref: PageRef): number {
  return isStateRef(ref) ? STATE_DEBOUNCE_MS : LOG_DEBOUNCE_MS
}

/** A page marked again while its window is still open keeps the earlier due
    time, so the first change starts the clock and the rest ride along (the
    chat batcher's shape): a page that keeps changing still goes once per
    window. A mark whose due time has passed (its page is already going)
    starts a new window. Either way it is a new change, so its failed-send
    count starts over. */
export function remark<T extends { markedAt: number; dueAt: number; attempts: number }>(
  prev: T | undefined,
  next: T
): T {
  const open = prev !== undefined && prev.dueAt > next.markedAt
  return { ...next, dueAt: open ? Math.min(prev.dueAt, next.dueAt) : next.dueAt, attempts: 0 }
}

export const BACKOFF_MIN_MS = 1_000
export const BACKOFF_MAX_MS = 5 * 60_000

/** After the nth failed send in a row: 1 s, 2 s, 4 s, … up to 5 min. */
export function backoffMs(attempts: number): number {
  return Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * 2 ** Math.max(0, attempts - 1))
}

/* Send order: a week's summary before the day pages it empties (so the brain
   never holds a week with neither), then the rulebook, then the days. */
const ORDER: Record<PageRef['rec'], number> = {
  weekly_summary: 0,
  preference: 1,
  learned_rule: 1,
  events: 2,
}

/** The rows a drain sends now, in order. `all` (the window closing, or the
    brain coming back) sends every waiting row, debounce or backoff. */
export function drainPlan<T extends { ref: PageRef; dueAt: number }>(
  rows: readonly T[],
  now: number,
  all = false
): T[] {
  return rows
    .filter((r) => all || r.dueAt <= now)
    .sort((a, b) => ORDER[a.ref.rec] - ORDER[b.ref.rec] || a.dueAt - b.dueAt)
}

/* ── reconcile (MEMORY S4) ─────────────────────────────────────────────
   gbrain is where memory is kept on desktop, so an edit made in the brain (by
   the owner or another agent) reaches placement, and a forget made here
   reaches the brain. Per rulebook page, three sides: what this device last
   landed on or took from the page (base), the local copy, and the brain's
   page. The last edit wins; a tie goes to this device. */

/** One side of a rulebook page, as reconcile compares them. */
export interface StateSide {
  /** the fence hash, which leaves out the device that rendered the page */
  hash: string
  /** when MEW decided this: the row's ts, or the forget's */
  ts: number
  status: 'active' | 'retired' | 'dismissed'
  /** the row the page holds; null for a retire that left no row */
  event: MemoryEvent | null
}

/** What this device last landed on, or took from, a page. */
export interface BaseSide {
  hash: string
  ts?: number
  /** the brain deleted the page and this device took it as a forget */
  deleted?: string
}

/** The brain's side: its page, a page that does not read, or a delete.
    `late`: the page is this device's own render of a row it still holds as
    it is, stored after a newer one (task 77: a tab whose seat moved sent it
    before it heard, or a put the device gave up on landed after all). */
export type RemoteSide =
  | { page: StateSide; updatedAt: string; late?: boolean }
  | { unreadable: true }
  | { deletedAt: string }
  /** a page an older MEW wrote (task 72): read as the row it means (null:
      its "let go" page), dated `at`, when the brain stored it */
  | { older: MemoryEvent | null; at: number }

export type ReconcileStep =
  /** in step, or this device's change is already on its way */
  | { do: 'nothing' }
  /** both sides hold the same: record it as landed */
  | { do: 'settle' }
  /** this device's edit is the newer: send it */
  | { do: 'push' }
  /** the brain's edit is the newer: keep `event` as a local row (null: a
      retire that left no row, dated `at`). It is the brain's row as it is,
      unless the page was edited by hand: then it carries the edit's own time
      and a new id, and goes back to the brain with them */
  | { do: 'adopt'; event: MemoryEvent | null; at: number }
  /** the brain deleted the page: a forget here, dated by the delete */
  | { do: 'forget'; at: number }
  /** the brain deleted a page this device never landed, and this device's
      change is the newer: bring the page back there, then send it */
  | { do: 'restore' }
  /** the brain deleted a page whose rule this device has already let go */
  | { do: 'deleted' }
  /** the brain's page does not read as a record: leave it exactly as it is */
  | { do: 'hold' }

/** The id of a row taken from the brain at `at` (a hand edit, a delete):
    the row it came from, dated, and never that row's own id, so it never
    replaces the row this device holds. A row taken that way before keeps
    one date, the newest. */
export function datedId(id: string, at: number): string {
  const stamp = `~${at.toString(36)}`
  return id.endsWith(stamp) ? `${id}${stamp}` : `${id.replace(/~[0-9a-z]+$/, '')}${stamp}`
}

const msOf = (iso: string, otherwise: number) => {
  const t = Date.parse(iso)
  return Number.isFinite(t) ? t : otherwise
}

/** What to do with one rulebook page. Pure: the same three sides always
    decide the same step.
    - Only one side changed since base: that side's edit stands.
    - Both changed: the newer edit wins and a tie goes to this device. An
      edit's time is its record's ts when MEW wrote it; a fence edited by
      hand keeps the ts it had, so its edit is dated by when the brain stored
      it (and never before the edit it replaced).
    - A delete in the brain counts as a forget of a page this device knew,
      unless the rule was edited here after it. A delete is never inferred
      from a page that is simply not there (a reset brain re-seeds).
    - A page an older MEW wrote is an older copy of the rule (planOlder),
      never held.
    - A page that does not read is held, whatever else changed. */
export function planReconcile(
  base: BaseSide | undefined,
  local: StateSide | null,
  remote: RemoteSide
): ReconcileStep {
  if ('unreadable' in remote) return { do: 'hold' }
  if ('older' in remote) return planOlder(base, local, remote)
  if ('deletedAt' in remote) {
    /* a delete this device has already taken */
    if (base?.deleted) return { do: 'nothing' }
    if (!base) {
      /* JOIN: a page this device never landed (a device joining a brain
         moved in elsewhere, or after a restore) is weighed by date like
         every state record: the delete newer than this device's last change
         is a forget here; this device's change newer brings the page back.
         Never a put into the deleted page, then a forget. A rule let go here
         too only notes the delete: nothing is put onto it */
      if (!local) return { do: 'nothing' }
      if (local.status !== 'active') return { do: 'deleted' }
      const at = msOf(remote.deletedAt, 0)
      return local.ts >= at ? { do: 'restore' } : { do: 'forget', at }
    }
    if (!local || local.status !== 'active') return { do: 'deleted' }
    const at = msOf(remote.deletedAt, base.ts ?? 0)
    if (local.hash !== base.hash && local.ts > at) return { do: 'push' }
    return { do: 'forget', at }
  }
  const r = remote.page
  if (local && r.hash === local.hash) return { do: 'settle' }
  if (local && base && r.hash === base.hash) return { do: 'push' }
  /* a late landing of this device's own, older than what it holds now: no
     one edited the page, so the newer row goes again (task 77, H5). An
     edit by hand changes the row, and another device's page (its undo, a
     change it made) is weighed below as before */
  if (remote.late && local && local.ts > r.ts) return { do: 'push' }
  const handEdit = base?.ts !== undefined && r.ts <= base.ts
  const at = handEdit ? Math.max(msOf(remote.updatedAt, 0), base!.ts! + 1) : r.ts
  const localChanged = local !== null && (!base || local.hash !== base.hash)
  if (localChanged && at <= local.ts) return { do: 'push' }
  const ev = r.event
  if (!ev) return { do: 'adopt', event: null, at }
  /* never overwrite the row this device holds: an undo puts that one back */
  const asIs = ev.ts === at && ev.id !== local?.event?.id
  return {
    do: 'adopt',
    event: asIs ? ev : { ...ev, id: datedId(ev.id, at), ts: at },
    at,
  }
}

/* ── the move (MEMORY S6) ──────────────────────────────────────────────
   The first sync with a brain that has no mew/meta moves MEW's memory in.
   Nothing has landed yet, so there is no base: each rulebook page the brain
   already holds is weighed against the local copy, which stays the
   authority until mew/meta is written. */

/** The brain's side of a rulebook page before MEW moved in. */
export type MigrateRemote =
  /** a page in this build's format: an earlier move that stopped halfway,
      or a device that moved first */
  | { page: StateSide; updatedAt: string }
  /** a page an older MEW wrote, read as the row it means (null: its "let go"
      page), dated by when the brain stored it */
  | { older: MemoryEvent | null; at: number }
  /** a page that does not read */
  | { unreadable: true }

/** A page an older MEW wrote over a rule's page (an rc1 device, or a MEW
    with the switch off before task 72): an older copy of the rule. Pure.
    - Holding the rule this device holds, it is the same rule: rewritten in
      this build's format, and nothing is taken.
    - A "let go" page for a rule let go here too (or never held) changes
      nothing here; the page is rewritten as this format's let-go record.
    - CAUSE BEFORE CLOCK: the page held what this device landed, and the rule
      has not changed here since, so the older MEW wrote after it. Its copy
      is taken, dated after the row it replaces whatever the clocks say.
    - Otherwise (a change here since, or a page this device never landed)
      the newer wins, by the local change against when the brain stored the
      page, and a tie stays here. */
function planOlder(
  base: BaseSide | undefined,
  local: StateSide | null,
  remote: { older: MemoryEvent | null; at: number }
): ReconcileStep {
  const { older, at } = remote
  const payload = (e: MemoryEvent) => e.pref ?? e.rule
  if (
    older &&
    local?.status === 'active' &&
    local.event &&
    sameJson(payload(local.event), payload(older))
  )
    return { do: 'push' }
  if (!older && (!local || local.status !== 'active'))
    return local ? { do: 'push' } : { do: 'nothing' }
  const take = (when: number): ReconcileStep => ({
    do: 'adopt',
    event: older && older.ts !== when ? { ...older, id: datedId(older.id, when), ts: when } : older,
    at: when,
  })
  const localChanged = local !== null && (!base || local.hash !== base.hash)
  if (base && !base.deleted && !localChanged) return take(Math.max(at, (local?.ts ?? 0) + 1))
  if (local && local.ts >= at) return { do: 'push' }
  return take(at)
}

/** Key order never makes two payloads differ. */
function sameJson(a: unknown, b: unknown): boolean {
  const canon = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(canon)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, canon((v as Record<string, unknown>)[k])])
          )
        : v
  return JSON.stringify(canon(a)) === JSON.stringify(canon(b))
}

/** What the move does with one rulebook page. Pure.
    - A page this build reads is decided as a reconcile with no base.
    - A page an older MEW wrote holding the rule this device holds is the
      same rule: it is rewritten in place, and nothing is taken.
    - Otherwise the newer wins, by the local row's ts against when the brain
      stored the page, and a tie goes to this device; so a forget made here
      after the page was written still wins.
    - A rule only the brain holds is taken; a "let go" page for a rule this
      device does not hold changes nothing here.
    - A page that does not read is held.
    Nothing has landed before the move, so each is the reconcile's rule with
    no base (an older page: planOlder's dates). */
export function planMigrate(local: StateSide | null, remote: MigrateRemote): ReconcileStep {
  return planReconcile(undefined, local, remote)
}

/** Reconcile runs when the brain connects, when the window gains focus, and
    on this tick. */
export const RECONCILE_EVERY_MS = 5 * 60_000

/** The rulebook page a refId names, back from its string. */
export function stateRefOfId(id: string): StateRef | null {
  const at = id.indexOf(':')
  const rec = id.slice(0, at)
  return rec === 'preference' || rec === 'learned_rule' ? { rec, key: id.slice(at + 1) } : null
}
