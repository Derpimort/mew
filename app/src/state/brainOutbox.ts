/* The brain outbox (MEMORY S3) and its reconcile (S4), loaded on first use
   by state/brainSync.ts, so none of it is on first paint and none of it
   loads while the switch is off. What it does is described there. */

import {
  canonicalJson,
  recordHash,
  recordSlug,
  renderRecord,
  retiredRecord,
  slugOfRef,
  stateRecord,
  stateSlug,
} from '../adapters/brain/recordRender'
import {
  LET_GO,
  META_SLUG,
  RECORD_V,
  letGoPref,
  mergedEvents,
  parseRecord,
  prefFromBody,
  readFence,
  ruleDims,
  slugify,
  type EventMark,
  type MemRecord,
  type RecordWarning,
  type StateRecord,
} from '../adapters/brain/records'
import {
  NO_SYNC_STATE,
  createDexieOutboxLedger,
  mintDeviceId,
  type BaseRow,
  type DirtyRow,
  type KeptRule,
  type MarksFor,
  type OutboxLedger,
  type SyncState,
} from '../adapters/brain/syncStore'
import {
  BACKOFF_MAX_MS,
  PAGE_OF,
  RECONCILE_EVERY_MS,
  backoffMs,
  datedId,
  debounceFor,
  drainPlan,
  isStateRef,
  isoWeekKey,
  planMigrate,
  planReconcile,
  refId,
  refsOf,
  rowsFor,
  stateKeyOf,
  stateRefOfId,
  type MigrateRemote,
  type PageRef,
  type RemoteSide,
  type StateRef,
  type StateSide,
} from '../domain/memorySync'
import { prefKey } from '../domain/prefMerge'
import { isDayEvent } from '../domain/memory'
import { dayKey } from '../domain/time'
import type { LearnedRule } from '../domain/prefs'
import type { MemoryEvent } from '../domain/types'
import { isSeedRow, onNoPage } from '../domain/seedRow'
import { BrainRejected, BrainToolError } from '../adapters/brain/types'
import { logger } from '../adapters/logger'
import {
  brainRecordsOn,
  type BrainSync,
  type BrainSyncDeps,
  type DaySlice,
  type LedgerTimes,
} from './brainSync'

/** storage, or the store before a brain call, refused because another tab
    holds the writer seat (task 77, adapters/storage SeatMoved) */
const isSeatMoved = (err: unknown) => err instanceof Error && err.name === 'SeatMoved'

/** `event` is a row the local copy holds as it is: its id, its time and
    what it says (an edit by hand changes what it says) */
function heldAsIs(memory: readonly MemoryEvent[], event: MemoryEvent | null): boolean {
  if (!event) return false
  const says = (e: MemoryEvent) => canonicalJson(e.pref ?? e.rule ?? null)
  return memory.some((e) => e.id === event.id && e.ts === event.ts && says(e) === says(event))
}

const log = logger.withContext('brain-outbox')

/* ── what the owner reads (MEMORY S4) ──────────────────────────────── */

const isLive = (e: MemoryEvent | null | undefined) =>
  e?.kind === 'preference' || e?.kind === 'learned_rule'

/** A rule's name as the owner said it. */
function ruleName(ref: StateRef, ...rows: (MemoryEvent | null | undefined)[]): string {
  for (const e of rows) {
    if (e?.pref?.match) return e.pref.match
    if (e?.rule?.match) return e.rule.match
  }
  return ref.rec === 'preference' ? ref.key.slice(ref.key.indexOf(':') + 1) : ref.key
}

/** What one adoption changes for the owner, in a few words; null when what
    applies stays the same (a reworded "stated", a retire of a rule this
    device never had). */
function changeWords(
  ref: StateRef,
  before: MemoryEvent | null,
  after: MemoryEvent | null
): string | null {
  const name = ruleName(ref, after, before)
  const value = (e: MemoryEvent) => (e.pref ? e.pref.value : e.rule ? ruleDims(e.rule) : '')
  if (isLive(after)) {
    if (isLive(before) && value(before!) === value(after!)) return null
    return `${name} → ${value(after!) || 'as I picked it up'}`
  }
  return isLive(before) ? `let go of ${name}` : null
}

const joinWords = (xs: string[]) =>
  xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`

/** The one receipt line an adoption posts; its chip says "keep what I had". */
function receiptLine(items: string[]): string {
  const list =
    items.length <= 3
      ? joinWords(items)
      : `${items.slice(0, 2).join(', ')} and ${items.length - 2} more`
  return `From your brain: ${list}. I plan with ${items.length === 1 ? 'that' : 'these'} from now on, and one tap keeps what I had.`
}

/** The note for a page left exactly as the brain holds it. */
function holdNote(slug: string, code: RecordWarning): string {
  switch (code) {
    case 'record/key-changed':
      return `I'm leaving your brain's page ${slug} as it is, since its "match" now names another rule, and I keep planning with the rule I know. To rename a rule, tell me here.`
    case 'record/newer-version':
      return `I'm leaving your brain's page ${slug} as a newer MEW wrote it, and I keep planning with my own copy of that rule.`
    case 'record/no-envelope':
      return `I'm leaving your brain's page ${slug} as an older MEW wrote it, and I keep planning with my own copy of that rule.`
    default:
      return `I'm leaving your brain's page ${slug} exactly as it is and planning with my own copy of that rule; once its JSON block reads cleanly, I'll pick the page up again.`
  }
}

const READ_ONLY_NOTE =
  "Your brain keeps MEW's memory in a newer format than mine, so I'm keeping changes on this device and leaving the brain as it is until I'm updated."

/** A sweep from the start re-reads a page changed within this much of the
    cursor (the feed's own lookback), so nothing at the edge is missed. */
const FEED_SLACK_MS = 60_000

const withoutHeld = ({ held: _held, ...rest }: BaseRow): BaseRow => rest

/* ── the move (MEMORY S6) ──────────────────────────────────────────── */

/** A page an older MEW wrote, read as the row it means, dated `at` (when the
    brain stored it): its rule, from the payload in its fence, or null for its
    "let go" page. Null when the page is neither. */
function olderPage(
  slug: string,
  body: string,
  at: number,
  device: string
): { ref: StateRef; event: MemoryEvent | null } | null {
  const row = { id: `${slug}@${at.toString(36)}`, ts: at, dayKey: dayKey(new Date(at)), by: device }
  if (slug.startsWith('pref/')) {
    const pref = prefFromBody(body)
    if (pref)
      return {
        ref: { rec: 'preference', key: prefKey(pref) },
        event: { ...row, kind: 'preference', pref },
      }
    /* the "let go" page names the rule; its kind is what the slug holds
       before the match (pref/<kind>-<slug of the match>, and for a match
       whose slug is cut, the 6 hex of its key after it: task 242) */
    const gone = letGoPref(slug, body)
    return gone ? { ref: { rec: 'preference', key: prefKey(gone) }, event: null } : null
  }
  if (!slug.startsWith('rule/')) return null
  /* the "let go" page an undo with the switch off writes (forgottenRulePage):
     the rule it names, let go */
  const name = LET_GO.exec(body.trim())?.[1]
  if (name !== undefined)
    return slug === `rule/${slugify(name)}`
      ? { ref: { rec: 'learned_rule', key: name }, event: null }
      : null
  const f = readFence(body)
  const v = f.ok ? (f.value as Record<string, unknown> | null) : null
  if (!v || typeof v !== 'object' || v._mew !== undefined || typeof v.match !== 'string')
    return null
  const rule = v as unknown as LearnedRule
  return {
    ref: { rec: 'learned_rule', key: rule.match },
    event: { ...row, kind: 'learned_rule', rule },
  }
}

/** A brain's id, minted by the device that moves it in: `b-` and 12 hex. */
function mintBrainId(): string {
  const bytes = new Uint8Array(6)
  globalThis.crypto.getRandomValues(bytes)
  return `b-${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`
}

/** What a pass of the move asks for next. */
type MoveStep = 'drain' | 'done' | 'wait'

/** A row without `by` was made on this device (EVENT ORIGIN). */
const stamped = (e: MemoryEvent, device: string): MemoryEvent => (e.by ? e : { ...e, by: device })
const nextRevision = (marks: EventMark[], id: string) =>
  Math.max(0, ...marks.filter((mark) => mark.id === id).map((mark) => mark.revision)) + 1
const removedAtTop = (marks: EventMark[], id: string) => {
  const revision = nextRevision(marks, id) - 1
  const top = marks.filter((mark) => mark.id === id && mark.revision === revision)
  return revision > 0 && top.length > 0 && top.every((mark) => mark.state === 'removed')
}

/** A local copy's memory ids, printed (FNV-1a over the sorted ids): what a
    put-back keeps to know its snapshot's import landed (MEMORY S6b). */
function idsPrint(events: readonly MemoryEvent[]): string {
  let h = 0x811c9dc5
  for (const id of events.map((e) => e.id).sort()) {
    for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193)
    h = Math.imul(h ^ 10, 0x01000193)
  }
  return `${events.length}:${(h >>> 0).toString(36)}`
}

/** PERF 9: one memory array grouped by day once, instead of read whole for
    each day of a pass: each day's events in memory's order, and where each
    id is held (its day, or null for a row of another kind; `many` holds the
    ids rows share across places). Neither mark is a string, so no day key
    can pass for one (review nit). */
interface DayIndex {
  of: readonly MemoryEvent[]
  slice: (day: string) => DaySlice
  patch: (
    day: string,
    before: DaySlice,
    after: readonly MemoryEvent[],
    of: readonly MemoryEvent[]
  ) => DayIndex
}
export function indexDays(memory: readonly MemoryEvent[]): DayIndex {
  const days = new Map<string, MemoryEvent[]>()
  const ids = new Map<string, Set<string>>()
  const count = new Map<string, number>()
  const nonDay = new Set<string>()
  for (const event of memory) {
    if (!isDayEvent(event)) {
      nonDay.add(event.id)
      continue
    }
    const rows = days.get(event.dayKey)
    if (rows) rows.push(event)
    else days.set(event.dayKey, [event])
    const dayIds = ids.get(event.dayKey)
    const had = dayIds?.has(event.id) ?? false
    if (dayIds) dayIds.add(event.id)
    else ids.set(event.dayKey, new Set([event.id]))
    if (!had) count.set(event.id, (count.get(event.id) ?? 0) + 1)
  }
  const make = (of: readonly MemoryEvent[]): DayIndex => ({
    of,
    slice: (day) => ({
      of,
      rows: days.get(day) ?? [],
      elsewhere: (id) =>
        nonDay.has(id) || (count.get(id) ?? 0) - (ids.get(day)?.has(id) ? 1 : 0) > 0,
    }),
    patch: (day, before, after, nextOf) => {
      for (const id of new Set(before.rows.map((event) => event.id))) {
        const left = (count.get(id) ?? 0) - 1
        if (left > 0) count.set(id, left)
        else count.delete(id)
      }
      if (after.length) {
        days.set(day, [...after])
        ids.set(day, new Set(after.map((event) => event.id)))
      } else {
        days.delete(day)
        ids.delete(day)
      }
      for (const id of new Set(after.map((event) => event.id)))
        count.set(id, (count.get(id) ?? 0) + 1)
      return make(nextOf)
    },
  })
  return make(memory)
}

/** PERF 9: a long pass gives the page a turn every so many days, so a year
    of days is no one long task. The turn is a message, not a timer: a hidden
    window's timers are slowed, its messages are not. */
const DAYS_PER_TURN = 32
const TURN_BUDGET_MS = 30
function aTurn(): Promise<void> {
  if (typeof MessageChannel !== 'function') return new Promise((resolve) => setTimeout(resolve, 0))
  return new Promise((resolve) => {
    const channel = new MessageChannel()
    channel.port1.onmessage = () => {
      channel.port1.close()
      resolve()
    }
    channel.port2.postMessage(null)
  })
}

/** What one pass merges for the day pages (MERGED DAY RULES). */
export interface DayPass {
  /** the store's memory, read again at each day: a merge changes it */
  memory: () => readonly MemoryEvent[]
  /** every page read from the brain, and the same as this device reads them */
  remote: readonly MemRecord[]
  readable: readonly MemRecord[]
  marks: readonly EventMark[]
  device: string
  /** the slugs already waiting to be sent */
  queued: ReadonlySet<string>
  merge?: BrainSyncDeps['mergeEvents']
  /** a day page of this device's that its page lacks a row of: send it */
  mark: (slug: string, ref: PageRef) => Promise<void>
  /** Commit this turn's pending day merges to the store and storage once,
      before their marks and before the next turn. */
  flush?: () => Promise<void>
  /** A monotonic clock for the turn's time budget; the real clock by default. */
  now?: () => number
  /** whether the pass is still the outbox's own (the same generation, the
      same brain, the switch on): a restore or a put-back restarts the
      outbox, and the pass then merges and marks nothing more (task 151) */
  live: () => boolean
}

/** Each day with a page, an event or a mark: the merged read goes to the
    store, and a day whose own page lacks a row of this device's is marked to
    send. PERF 9: marks, pages and memory are grouped by day once per pass;
    a merge's own array patches its day in the index. PERF 19: with `flush`,
    a turn of at most DAYS_PER_TURN days and TURN_BUDGET_MS commits once before
    its marks and yields.
    The outbox's lane holds every other pass back meanwhile, and a restart
    (a restore, a put-back) waits for this one to leave it: a tap can land
    during a turn or a merge's write, so the pass asks `live()` at each day
    and before each mark, and once the outbox has restarted it stops there,
    merging and marking nothing more (task 151). Same days, merged content
    and marks as reading everything per day (brain-day-index.test.ts). */
export async function mergeDays(pass: DayPass): Promise<boolean> {
  const { remote, marks, device, queued } = pass
  const now = pass.now ?? (() => performance.now())
  let changed = false
  const days = new Set<string>([
    ...remote.flatMap((record) => (record.rec === 'events' ? [record.period] : [])),
    ...pass
      .memory()
      .filter(isDayEvent)
      .map((event) => event.dayKey),
    ...marks.map((mark) => mark.day),
  ])
  const marksOf = new Map<string, EventMark[]>()
  for (const mark of marks) {
    const list = marksOf.get(mark.day)
    if (list) list.push(mark)
    else marksOf.set(mark.day, [mark])
  }
  const pagesOf = new Map<string, MemRecord[]>()
  for (const record of pass.readable) {
    if (record.rec !== 'events') continue
    const list = pagesOf.get(record.period)
    if (list) list.push(record)
    else pagesOf.set(record.period, [record])
  }
  const ownOf = new Map<string, MemRecord>()
  for (const record of remote)
    if (record.rec === 'events' && record.by === device && !ownOf.has(record.period))
      ownOf.set(record.period, record)
  let index: DayIndex | undefined
  let inTurn = 0
  let turnStart = now()
  let finished = false
  let turnMarks: { slug: string; ref: PageRef }[] = []
  const commit = async () => {
    await pass.flush?.()
    for (const next of turnMarks) {
      if (!pass.live()) return
      await pass.mark(next.slug, next.ref)
    }
    turnMarks = []
  }
  /* INVARIANT with flushMergedDays: a deferred turn awaits no I/O before its
     commit; marks happen after it, so no owner write can land in that window */
  try {
    for (const day of days) {
      if (inTurn > 0 && (inTurn >= DAYS_PER_TURN || now() - turnStart > TURN_BUDGET_MS)) {
        await commit()
        await aTurn()
        inTurn = 0
        turnStart = now()
      }
      if (!pass.live()) return changed
      inTurn++
      const memory = pass.memory()
      if (index?.of !== memory) index = indexDays(memory)
      const slice = index.slice(day)
      const local: MemRecord = {
        rec: 'events',
        period: day,
        by: device,
        events: [...slice.rows],
        marks: marksOf.get(day) ?? [],
      }
      const events = mergedEvents([...(pagesOf.get(day) ?? []), local])
      const merged = await pass.merge?.(day, events, slice)
      if (merged) {
        changed = true
        if (merged !== true && index && pass.memory() === merged)
          index = index.patch(
            day,
            slice,
            events.filter(
              (event) => isDayEvent(event) && event.dayKey === day && !slice.elsewhere(event.id)
            ),
            merged
          )
        else index = undefined
      }
      const own = ownOf.get(day)
      const ownIds = new Set(own?.rec === 'events' ? own.events.map((event) => event.id) : [])
      const ref: PageRef = { rec: 'events', day }
      const slug = slugOfRef(ref, device)
      /* a row of this device's that its page lacks; the demo week's history
         is on no page (DS-1), nor is the sample history (task 185), so they
         mark none */
      if (
        !queued.has(slug) &&
        events.some((event) => event.by === device && !ownIds.has(event.id) && !onNoPage(event))
      ) {
        if (pass.flush) turnMarks.push({ slug, ref })
        else {
          if (!pass.live()) return changed
          await pass.mark(slug, ref)
        }
      }
    }
    await commit()
    finished = true
    return changed
  } finally {
    if (!finished) await pass.flush?.()
  }
}

export function createBrainOutbox(deps: BrainSyncDeps): BrainSync {
  let store: OutboxLedger | null = null
  const st = () => (store ??= (deps.openLedger ?? createDexieOutboxLedger)())
  let device: string | null = null
  let knownOriginPages: ReadonlySet<string> | undefined
  let originReadsComplete = false
  const by = async () => (device ??= await st().deviceId())

  /* a boot is a new generation: a drain from an earlier one (a quit
     mid-send) stops at its next step instead of holding up this one */
  let generation = 0
  let draining: Promise<void> | null = null
  let rerun: { all: boolean } | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let timerAt = Infinity
  /* after a failed send the whole pass waits, not just that page */
  let holdUntil = 0
  let failures = 0
  let wasReady = false
  let lastBrain = ''
  let marks = 0
  let closeHooked = false
  /* the drain and the reconcile take turns: neither reads the ledger while
     the other is halfway through writing it */
  let lane: Promise<unknown> = Promise.resolve()
  const inLane = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = lane.then(fn, fn)
    lane = run.catch(() => {})
    return run
  }
  let reconciling: Promise<void> | null = null
  let reconcileAgain = false
  /* task 151: an import is replacing the tables (a restore, a put-back):
     no pass starts until the import is told (restored, a put-back finished
     or let go) or let go (resume) */
  let importing = false
  /* the brains whose deletes this boot has looked for */
  const swept = new Set<string>()
  let tick: ReturnType<typeof setInterval> | null = null
  let focusHooked = false
  /* the move: pages the brain refused as written this launch, which stay
     here, and how many times this launch sent again what did not read back */
  const refused = new Set<string>()
  let checks = 0

  const seq = () =>
    `${deps.now().toString(36)}-${(++marks).toString(36)}-${Math.random().toString(36).slice(2, 8)}`

  const dirtyRow = (brainKey: string, slug: string, ref: PageRef, now: number, dueAt: number) =>
    ({ brainKey, slug, ref, markedAt: now, dueAt, attempts: 0, seq: seq() }) satisfies DirtyRow

  const marksFor =
    (brainKey: string, device: string, now: number): MarksFor =>
    (touched) =>
      refsOf(touched).map((ref) =>
        dirtyRow(brainKey, slugOfRef(ref, device), ref, now, now + debounceFor(ref))
      )

  /** The page a ref names, rendered from the local copy. A rule with no row
      left renders retired, dated by when its rows were removed (kept in the
      ledger), so it renders the same bytes every time. A log page holds this
      device's own rows and rows it adopted for an origin with no page for that
      period. A row without `by` is this device's, and the page says so: an
      event logged before the device id was known reaches the brain with it all
      the same. */
  function recordFor(
    ref: PageRef,
    device: string,
    markedAt: number,
    retired: Record<string, number> = {},
    memory: readonly MemoryEvent[] = deps.memory(),
    eventMarks: EventMark[] = [],
    originPages?: ReadonlySet<string>
  ): MemRecord {
    const rows = rowsFor(ref, memory, device, originPages).map((e) => stamped(e, device))
    if (isStateRef(ref))
      return rows[0]
        ? stateRecord(rows[0], device)!
        : retiredRecord(ref.rec, ref.key, retired[refId(ref)] ?? markedAt, device)
    if (ref.rec === 'weekly_summary')
      return { rec: ref.rec, period: ref.week, by: device, events: rows }
    /* A restored mark carries the event onto this install's page even when
       its origin has already dropped its own copy. A demo row (DS-1) never
       reaches a page, as a row or as a mark: an undo or a restore on the demo
       week marks it here, and those marks stay on this device. A sample row
       (task 185) restored by an undo stays here the same way. */
    const marks = eventMarks.filter(
      (mark) => mark.day === ref.day && !isSeedRow(mark) && !mark.event?.sample
    )
    for (const mark of marks) {
      if (
        mark.by === device &&
        mark.state === 'restored' &&
        mark.event &&
        !removedAtTop(eventMarks, mark.id) &&
        !rows.some((event) => event.id === mark.id)
      )
        rows.push(stamped(mark.event, device))
    }
    return {
      rec: ref.rec,
      period: ref.day,
      by: device,
      events: rows,
      marks,
    }
  }

  /** A rulebook page as the local copy renders it, or null when this device
      never held the rule. */
  function localSide(
    ref: StateRef,
    device: string,
    retired: Record<string, number>,
    memory: readonly MemoryEvent[]
  ): StateSide | null {
    if (!rowsFor(ref, memory, device)[0] && retired[refId(ref)] === undefined) return null
    const rec = recordFor(ref, device, 0, retired, memory) as StateRecord
    return { hash: renderRecord(rec).hash, ts: rec.ts, status: rec.status, event: rec.event }
  }

  /** This device's side of a rulebook page, dated by its newest change here
      (`changed`, from the ledger): an undo or a restore puts back older rows,
      and is still the newest change. */
  function datedSide(side: StateSide | null, changed: number | undefined): StateSide | null {
    return side && changed !== undefined && changed > side.ts ? { ...side, ts: changed } : side
  }

  /** A rulebook page as a removal dated `at` renders it. */
  function removedSide(ref: StateRef, device: string, at: number): StateSide {
    const rec = retiredRecord(ref.rec, ref.key, at, device)
    return { hash: renderRecord(rec).hash, ts: at, status: rec.status, event: null }
  }

  function arm(at: number) {
    if (timer && timerAt <= at) return
    if (timer) clearTimeout(timer)
    timerAt = at
    timer = setTimeout(
      () => {
        timer = null
        timerAt = Infinity
        void drain()
      },
      Math.max(0, at - deps.now())
    )
  }

  /** Whether pages go to this brain now: not to one a newer MEW moved on
      (the marks wait here), and not before the move has read and merged
      what a brain with no mew/meta holds (MEMORY S6). */
  const sends = (state: SyncState) => !state.readOnly && (state.brainId !== null || !!state.moving)

  async function schedule() {
    if (!brainRecordsOn() || !deps.ready() || !deps.brainOn()) return
    const s = st()
    const key = deps.brainKey()
    if (!sends(await s.syncState(key))) return
    const rows = await s.dirty(key)
    if (!rows.length) return
    arm(Math.max(holdUntil, Math.min(...rows.map((r) => r.dueAt))))
  }

  async function syncRemote(
    key: string,
    device: string,
    gen: number
  ): Promise<ReadonlySet<string> | undefined> {
    if (!deps.brain.listChanged || !deps.brain.getPage) return undefined
    const s = st()
    /* task 151: a restart (a restore, a put-back) under this pass stops it
       at its next read, day or week: what it read is from before, so from
       there it reads, merges and marks nothing more */
    const live = () =>
      brainRecordsOn() && gen === generation && deps.brainKey() === key && deps.brainOn()
    const previous = await s.remoteLogs(key)
    const listed = await deps.brain.listChanged(previous.cursor ?? undefined, {
      tag: 'mew-record',
    })
    const cached = new Map(previous.records.map((record) => [recordSlug(record), record]))
    const present = new Set(cached.keys())
    let readFailed = false
    const landed = new Map((await s.base(key)).map((b) => [b.slug, b]))
    const waiting = new Set((await s.dirty(key)).map((row) => row.slug))
    /* MERGED DAY RULES f: another install writes under the same id when this
       install's own page changed since it last landed there, or when a
       listing it follows shows a page under its id that it never put, with
       nothing of its own on the way. The second tells a copied profile used
       on separate days apart weeks before either copy folds a week, so each
       folds only its own blocks. A first listing (a fresh install, a restore,
       a reset brain) only learns what is there, and a page already read is
       no news. */
    const following = previous.cursor !== null
    let shared = false

    for (const change of listed.pages) {
      if (!live()) return knownOriginPages
      const day = /^mew\/log\/(\d{4}-\d{2}-\d{2})-(.+)$/.exec(change.slug)
      const week = /^mew\/log\/(\d{4}-w\d{2})-(.+)$/.exec(change.slug)
      const match = day ?? week
      if (!match) continue
      try {
        const page = await deps.brain.getPage(change.slug)
        if (!page) {
          cached.delete(change.slug)
          present.delete(change.slug)
          continue
        }
        const record = parseRecord(page.body ?? '', (code) => {
          if (code === 'record/set-aside')
            log.warn('brain-outbox/read', {
              note: 'one log page read as the rows that belong to it; the rest stayed aside',
            })
        })
        const expected = day ? 'events' : 'weekly_summary'
        if (
          record?.rec === expected &&
          record.period === match[1] &&
          recordSlug(record) === change.slug
        ) {
          const news = following && !cached.has(change.slug)
          cached.set(change.slug, record)
          present.add(change.slug)
          const was = landed.get(change.slug)
          if (
            match[2] === device &&
            !waiting.has(change.slug) &&
            (was
              ? !!was.hash &&
                !was.deleted &&
                was.held === undefined &&
                renderRecord(record).hash !== was.hash
              : news)
          )
            shared = true
        } else {
          present.add(change.slug)
          log.warn('brain-outbox/read', { note: 'one unreadable log page stayed unchanged' })
        }
      } catch (err) {
        readFailed = true
        present.add(change.slug)
        log.warn(
          'brain-outbox/read',
          { note: 'one log page will be read again on the next sync' },
          err
        )
      }
    }

    const remote = [...cached.values()].sort((a, b) => recordSlug(a).localeCompare(recordSlug(b)))
    /* A failed body read keeps the old cursor, so the next pass asks for that
       page again. Successful reads still join the cache and puts proceed. */
    await s.putRemoteLogs(key, {
      cursor: readFailed ? previous.cursor : listed.cursor,
      records: remote,
    })
    const originPages = new Set<string>()
    for (const slug of present) {
      const day = /^mew\/log\/(\d{4}-\d{2}-\d{2})-(.+)$/.exec(slug)
      const week = /^mew\/log\/(\d{4}-w\d{2})-(.+)$/.exec(slug)
      const match = day ?? week
      if (match) originPages.add(`${match[2]}\u0000${match[1]}`)
    }
    knownOriginPages = originPages
    originReadsComplete = !readFailed

    /* Remote marks join the durable local set before the merge, so a later
       offline action gets the highest revision this install has seen. */
    const remoteMarks = remote.flatMap((record) =>
      record.rec === 'events' ? (record.marks ?? []) : []
    )
    if (remoteMarks.length) await s.putMemory([], () => [], remoteMarks)
    if (shared) {
      await takeNewId(key, device, remote)
      return undefined
    }
    /* EVENT ORIGIN 3': a row is this device's own because it was made
       here, never because another device's page names this device in its
       `by`. Such a row joins only when this device holds it already; an own
       event that this device dropped comes back through a restored mark,
       which carries it (MERGED DAY RULES d). A week's summary also joins
       while this device has no weekly page of its own for that week: an
       adopter folded that week for it (FOLD RULES i). */
    const held = new Set(
      deps
        .memory()
        .filter((event) => isDayEvent(event) || event.kind === 'weekly_summary')
        .map((event) => event.id)
    )
    const ownWeeks = new Set(
      remote.flatMap((record) =>
        record.rec === 'weekly_summary' && record.by === device ? [record.period] : []
      )
    )
    /* MEMORY S6b: an event of another origin a put-back dropped here comes
       back through a page of another device, never from this device's own
       page as the restore left it */
    const putBackDropped = await s.dropped()
    const droppedHere = new Set(
      putBackDropped?.brainKey === key && putBackDropped.by === device ? putBackDropped.ids : []
    )
    const readable = remote.map((record): MemRecord => {
      if (record.rec !== 'events' && record.rec !== 'weekly_summary') return record
      if (record.by === device) {
        if (record.rec !== 'events' || !droppedHere.size) return record
        const events = record.events.filter(
          (event) => !droppedHere.has(event.id) || held.has(event.id)
        )
        return events.length === record.events.length ? record : { ...record, events }
      }
      if (record.rec === 'weekly_summary' && !ownWeeks.has(record.period)) return record
      const events = record.events.filter((event) => event.by !== device || held.has(event.id))
      return events.length === record.events.length ? record : { ...record, events }
    })
    const marks = await s.eventMarks()
    const queued = new Set((await s.dirty(key)).map((row) => row.slug))
    let changed = await mergeDays({
      memory: deps.memory,
      remote,
      readable,
      marks,
      device,
      queued,
      merge: deps.mergeEvents,
      flush: deps.flushDays,
      mark: (slug, ref) => {
        const now = deps.now()
        return s.mark([dirtyRow(key, slug, ref, now, now + debounceFor(ref))])
      },
      live,
    })

    const weeks = new Set<string>([
      ...remote.flatMap((record) => (record.rec === 'weekly_summary' ? [record.period] : [])),
      ...deps
        .memory()
        .filter((event) => event.kind === 'weekly_summary')
        .map((event) => isoWeekKey(event.dayKey)),
    ])
    for (const week of weeks) {
      if (!live()) return originPages
      const local: MemRecord = {
        rec: 'weekly_summary',
        period: week,
        by: device,
        events: deps
          .memory()
          .filter((event) => event.kind === 'weekly_summary' && isoWeekKey(event.dayKey) === week),
      }
      const summaries = mergedEvents([
        ...readable.filter((record) => record.rec === 'weekly_summary' && record.period === week),
        local,
      ])
      changed = (await deps.mergeSummaries?.(week, summaries)) === true || changed
      const own = remote.find(
        (record) =>
          record.rec === 'weekly_summary' && record.period === week && record.by === device
      )
      const ownIds = new Set(
        own?.rec === 'weekly_summary' ? own.events.map((event) => event.id) : []
      )
      const ref: PageRef = { rec: 'weekly_summary', week }
      const slug = slugOfRef(ref, device)
      if (
        !queued.has(slug) &&
        summaries.some((event) => event.by === device && !ownIds.has(event.id))
      ) {
        if (!live()) return originPages
        const now = deps.now()
        await s.mark([dirtyRow(key, slug, ref, now, now + debounceFor(ref))])
      }
    }
    if (changed && live()) await deps.reconciled?.()
    return originPages
  }

  /** MERGED DAY RULES f: two installs share this device id (a cloned disk
      or a copied profile), and the other one writes its pages. This install
      takes a new id. Its rows under the old id that the brain's pages for
      that id do not hold, and that no mark removed, were made here since the
      copy: they carry the new id onto this install's own pages. Rows those
      pages hold stay the shared id's, read from its pages like any other
      device's. */
  async function takeNewId(key: string, old: string, remote: MemRecord[]) {
    const s = st()
    const id = mintDeviceId()
    const marks = await s.eventMarks()
    const onShared = new Set(
      remote.flatMap((r) => (r.rec === 'events' && r.by === old ? r.events.map((e) => e.id) : []))
    )
    const put: MemoryEvent[] = []
    for (const e of deps.memory()) {
      if (!isDayEvent(e) || (e.by ?? old) !== old) continue
      const mine = !onShared.has(e.id) && !removedAtTop(marks, e.id)
      /* a row from before origins says which id it is under */
      if (mine || !e.by) put.push({ ...e, by: mine ? id : old })
    }
    const now = deps.now()
    const ownLog = (row: DirtyRow) => !isStateRef(row.ref) && row.slug === slugOfRef(row.ref, old)
    const drop = (await s.dirty(key)).filter(ownLog)
    const refs = new Map<string, PageRef>()
    for (const row of drop) refs.set(slugOfRef(row.ref, id), row.ref)
    for (const e of put)
      if (e.by === id) {
        const ref: PageRef = { rec: 'events', day: e.dayKey }
        refs.set(slugOfRef(ref, id), ref)
      }
    await s.takeDeviceId({
      id,
      brainKey: key,
      put,
      drop: drop.map((row) => row.slug),
      marks: [...refs].map(([slug, ref]) => dirtyRow(key, slug, ref, now, now)),
    })
    device = id
    log.warn('brain-outbox/device', {
      note: 'another install writes under this device id; this one takes a new id',
    })
    if (put.length) deps.adopt?.({ put, del: [] })
  }

  /** Whether this device writes the row (FOLD RULES g): its own, or one it
      adopts because a complete read shows its origin has no page for that
      period (MERGED DAY RULES e). Another device's row stays that device's. */
  function writesHere(event: MemoryEvent): boolean {
    if (!device) return false
    const origin = event.by ?? device
    if (origin === device) return true
    const period = isDayEvent(event)
      ? event.dayKey
      : event.kind === 'weekly_summary'
        ? isoWeekKey(event.dayKey)
        : null
    return (
      originReadsComplete &&
      period !== null &&
      knownOriginPages?.has(`${origin}\u0000${period}`) === false
    )
  }

  async function refresh(key: string, device: string, gen: number) {
    try {
      return await syncRemote(key, device, gen)
    } catch (err) {
      /* Render with the last complete adoption map so a list outage cannot
         empty an adopted page, but leave foreign folds until a read succeeds. */
      originReadsComplete = false
      log.warn('brain-outbox/read', { note: 'dirty pages still go to the brain' }, err)
      return knownOriginPages
    }
  }

  async function drainOnce(all: boolean, gen: number) {
    if (importing || !brainRecordsOn() || !deps.ready() || !deps.brainOn()) return
    const key = deps.brainKey()
    const s = st()
    if (!sends(await s.syncState(key))) return
    /* a put-back under way (MEMORY S6b) sends once its marks are in */
    if (await s.putBack()) return
    const device = await by()
    const originPages = await refresh(key, device, gen)
    /* the read found another install under this id, and this one took a
       new id: the next pass sends under it */
    if ((await by()) !== device) {
      rerun = { all: all || (rerun?.all ?? false) }
      return
    }
    const eventMarks = await s.eventMarks()
    const rows = drainPlan(await s.dirty(key), deps.now(), all)
    if (!rows.length) return
    const bases = new Map((await s.base(key)).map((b) => [b.slug, b]))
    const retired = await s.retiredAt()
    for (const row of rows) {
      /* the switch, the brain, the boot or the seat changed under us: stop here */
      if (
        !brainRecordsOn() ||
        !deps.ready() ||
        gen !== generation ||
        deps.brainKey() !== key ||
        !deps.brainOn()
      )
        return
      const base = bases.get(row.slug)
      /* the brain's page does not read: it stays exactly as it is, and the
         change waits here (looked at again on the longest backoff) */
      if (base?.held !== undefined) {
        await s.retry(row, deps.now() + BACKOFF_MAX_MS)
        continue
      }
      const rec = recordFor(
        row.ref,
        device,
        row.markedAt,
        retired,
        deps.memory(),
        eventMarks,
        originPages
      )
      const page = renderRecord(rec)
      const state = rec.rec === 'preference' || rec.rec === 'learned_rule' ? rec : null
      const ts = state ? { ts: state.ts } : undefined
      /* the brain deleted the page and the rule is let go here too: there is
         nothing to bring back (a day's log is always brought back) */
      if (base?.deleted && state && state.status !== 'active') {
        await s.settle(row, page.hash, { ...ts, deleted: base.deleted })
        continue
      }
      if (base?.hash !== page.hash || base?.deleted) {
        try {
          /* a put alone lands in a deleted page and leaves it deleted */
          if (base?.deleted) await deps.brain.restorePage(row.slug)
          await deps.brain.putRecord(page)
        } catch (err) {
          /* the seat moved before the put went (task 77): this tab follows,
             and the writer sends; nothing here waits a backoff for it */
          if (isSeatMoved(err)) return
          if (err instanceof BrainRejected) {
            /* the brain refuses this page as written, and asking again soon
               changes nothing: it waits the longest backoff, the rest go on */
            log.warn('brain-outbox/rejected', { rec: row.ref.rec, code: err.code }, err)
            refused.add(row.slug)
            await s.retry(row, deps.now() + BACKOFF_MAX_MS)
            continue
          }
          failures++
          holdUntil = deps.now() + backoffMs(failures)
          await s.retry(row, deps.now() + backoffMs(row.attempts + 1))
          return
        }
        /* the brain changed while the page was in flight: it may have landed
           on either, so the mark stays and its own brain gets it again (the
           same bytes, so a second landing changes nothing) */
        if (deps.brainKey() !== key) return
        bases.set(row.slug, { brainKey: key, slug: row.slug, hash: page.hash, ...ts })
      }
      await s.settle(row, page.hash, ts)
      refused.delete(row.slug)
      /* a pass counts as clear once the device has recorded the landing */
      failures = 0
    }
  }

  function drain(all = false): Promise<void> {
    if (draining) {
      rerun = { all: all || (rerun?.all ?? false) }
      return draining
    }
    const gen = generation
    draining = (async () => {
      try {
        await inLane(() => drainOnce(all, gen))
      } catch (err) {
        /* the device's own side failed (the ledger, or a render): the marks
           stay, and the next pass waits its backoff like a failed send. A
           ledger write refused because the seat moved is no failure: this
           tab follows (task 77) */
        if (!isSeatMoved(err)) {
          failures++
          holdUntil = deps.now() + backoffMs(failures)
          log.warn('brain-outbox/local', { note: 'the outbox tries again after a pause' }, err)
        }
      } finally {
        if (gen === generation) draining = null
      }
      if (gen !== generation) return
      const next = rerun
      rerun = null
      if (next) await drain(next.all)
      else await schedule().catch(() => {})
      await report().catch(() => {})
    })()
    return draining
  }

  /** Forget what landed on a brain and mark every page the local copy holds:
      a reset brain, or a restore, starts from an empty base. */
  async function reseed(key: string, device: string, keep: BaseRow[] = []) {
    const now = deps.now()
    const own = refsOf(deps.memory()).map((ref) =>
      dirtyRow(key, slugOfRef(ref, device), ref, now, now)
    )
    await st().reseed(key, own, keep)
  }

  /** Every rulebook page this device keeps: its rules, and the rules it let
      go whose retire time the ledger keeps. */
  function stateRefs(memory: readonly MemoryEvent[], retired: Record<string, number>) {
    const refs = new Map<string, StateRef>()
    for (const ref of refsOf(memory)) if (isStateRef(ref)) refs.set(refId(ref), ref)
    for (const id of Object.keys(retired)) {
      const ref = stateRefOfId(id)
      if (ref && !refs.has(id)) refs.set(id, ref)
    }
    return refs
  }

  /** Every page the local copy sends: its rulebook pages and its own logs. */
  function allRefs(memory: readonly MemoryEvent[], retired: Record<string, number>): PageRef[] {
    return [...stateRefs(memory, retired).values(), ...refsOf(memory).filter((r) => !isStateRef(r))]
  }

  /** Tell Settings where memory stands with the effective brain. */
  async function report() {
    if (!deps.status || !brainRecordsOn()) return
    const s = st()
    const key = deps.brainKey()
    const [rows, state] = await Promise.all([s.dirty(key), s.syncState(key)])
    deps.status({
      waiting: rows.length,
      phase: state.readOnly ? 'read-only' : state.brainId === null ? 'moving' : 'kept',
    })
  }

  /** The move (MEMORY S6): the brain has no mew/meta, so MEW's memory moves
      in. Until mew/meta is written the local copy stays the authority:
      nothing is read as a delete, and a pass that stops anywhere is picked
      up by the next one.
      First pass: keep the safety backup, take what the brain already holds
      (pages in this format from a move that stopped halfway, pages an older
      MEW wrote, which upgrade in place), stamp rows from before origins with
      this device, and mark every page. Pages an older MEW left under an
      older slug go retired, so no older build reads them as live.
      Later passes: once every page that can go has gone, read each one back,
      and write mew/meta last. */
  async function moveIn(
    key: string,
    device: string,
    state: SyncState,
    moved: () => boolean
  ): Promise<MoveStep> {
    const s = st()
    if (state.moving) return finishMove(key, device, moved)

    /* the way back, first */
    const kept = deps.safetyBackup ? await deps.safetyBackup() : null
    if (kept === false) {
      log.warn('brain-outbox/move', { note: 'the move waits until its safety backup is kept' })
      return 'wait'
    }
    if (moved()) return 'wait'
    /* every record, and the rulebook an older MEW wrote: its pages are
       tagged mew and not mew-record, so the record feed alone never lists
       them. A slug in both is the record's. */
    const records = await deps.brain.listChanged(undefined, { includeDeleted: true })
    if (moved()) return 'wait'
    /* another device moved this brain in since mew/meta read empty here:
       this device joins it on the next sync, where JOIN weighs each page by
       date, and a delete made there since is no page to restore */
    if (records.pages.some((c) => c.slug === META_SLUG && !c.deletedAt)) return 'wait'
    const older = await deps.brain.listChanged(undefined, { includeDeleted: true, tag: 'mew' })
    if (moved()) return 'wait'
    const listed = new Map(records.pages.map((c) => [c.slug, c]))
    for (const c of older.pages)
      if ((c.slug.startsWith('pref/') || c.slug.startsWith('rule/')) && !listed.has(c.slug))
        listed.set(c.slug, c)
    const feed = { pages: [...listed.values()] }
    type Found = { slug: string; ref: StateRef; remote: MigrateRemote; mine: boolean }
    const found: Found[] = []
    const unread: { slug: string; updatedAt: string; code: RecordWarning }[] = []
    /* a page deleted there is no delete here before the move is done: a
       rule this device holds is restored there and sent (a put alone would
       leave it deleted), and one let go here too stays as it is */
    const deletedThere: { slug: string; deletedAt: string }[] = []
    for (const c of feed.pages) {
      if (c.deletedAt) {
        if (c.slug !== META_SLUG) deletedThere.push({ slug: c.slug, deletedAt: c.deletedAt })
        continue
      }
      if (!c.slug.startsWith('pref/') && !c.slug.startsWith('rule/')) continue
      const page = await deps.brain.getPage(c.slug)
      if (moved()) return 'wait'
      if (!page?.body) continue
      const updatedAt = page.updatedAt ?? c.updatedAt
      const read: { code?: RecordWarning } = {}
      const rec = parseRecord(page.body, (code) => (read.code ??= code))
      const hash = recordHash(page.body)
      const rule = rec?.rec === 'preference' || rec?.rec === 'learned_rule' ? rec : null
      if (rule && hash !== null) {
        if (stateSlug(rule.rec, rule.key) === c.slug)
          found.push({
            slug: c.slug,
            ref: { rec: rule.rec, key: rule.key },
            remote: {
              page: { hash, ts: rule.ts, status: rule.status, event: rule.event },
              updatedAt,
            },
            mine: true,
          })
        /* a rule copied onto another rule's page is left as it is; a page
           an earlier move let go under an older slug is done with */ else if (
          rule.status === 'active'
        )
          unread.push({ slug: c.slug, updatedAt, code: 'record/key-changed' })
        continue
      }
      const older =
        read.code === 'record/no-envelope' || read.code === 'record/no-fence'
          ? olderPage(c.slug, page.body, Date.parse(updatedAt), device)
          : null
      if (older) {
        found.push({
          slug: c.slug,
          ref: older.ref,
          remote: { older: older.event, at: Date.parse(updatedAt) },
          mine: stateSlug(older.ref.rec, older.ref.key) === c.slug,
        })
        continue
      }
      unread.push({ slug: c.slug, updatedAt, code: read.code ?? 'record/bad-shape' })
    }
    const bases = new Map((await s.base(key)).map((b) => [b.slug, b]))
    const retired = await s.retiredAt()
    const changed = await s.changedAt()
    if (moved()) return 'wait'

    /* from here to the ledger write nothing waits */
    const memory = deps.memory()
    const now = deps.now()
    /* the brain's side of each rule: its own page first, else a page an
       older MEW left under the rule's older slug */
    const remotes = new Map<string, { ref: StateRef; remote: MigrateRemote; mine: boolean }>()
    const leftBehind: { slug: string; ref: StateRef }[] = []
    for (const f of found) {
      const id = refId(f.ref)
      const had = remotes.get(id)
      if (f.mine || !had)
        remotes.set(id, { ref: f.ref, remote: f.remote, mine: f.mine || !!had?.mine })
      if (!f.mine) leftBehind.push({ slug: f.slug, ref: f.ref })
    }
    const put: MemoryEvent[] = []
    const del = new Set<string>()
    const retiredSet: Record<string, number | null> = {}
    const baseRows: BaseRow[] = []
    const items: string[] = []
    const notes: string[] = []
    for (const u of unread) {
      const b = bases.get(u.slug)
      if (b?.held === u.updatedAt) continue
      notes.push(holdNote(u.slug, u.code))
      baseRows.push({ ...(b ?? { brainKey: key, slug: u.slug, hash: '' }), held: u.updatedAt })
    }
    for (const d of deletedThere)
      baseRows.push({
        ...(bases.get(d.slug) ?? { brainKey: key, slug: d.slug, hash: '' }),
        deleted: d.deletedAt,
      })
    const rowsOf = (ref: StateRef) =>
      memory.filter((e) => PAGE_OF[e.kind] === ref.rec && stateKeyOf(e) === ref.key)
    for (const { ref, remote } of remotes.values()) {
      const local = datedSide(localSide(ref, device, retired, memory), changed[refId(ref)])
      const step = planMigrate(local, remote)
      if (step.do === 'settle' && 'page' in remote)
        baseRows.push({
          brainKey: key,
          slug: slugOfRef(ref, device),
          hash: remote.page.hash,
          ts: remote.page.ts,
        })
      if (step.do !== 'adopt') continue
      if (step.event) {
        put.push(step.event)
        if (step.event.kind === 'dismissed_rule')
          for (const e of rowsOf(ref)) if (e.kind === 'learned_rule') del.add(e.id)
        retiredSet[refId(ref)] = null
      } else {
        for (const e of rowsOf(ref)) del.add(e.id)
        retiredSet[refId(ref)] = step.at
      }
      const words = changeWords(ref, local?.event ?? null, step.event)
      if (words) items.push(words)
      if ('page' in remote)
        baseRows.push({
          brainKey: key,
          slug: slugOfRef(ref, device),
          hash: remote.page.hash,
          ts: remote.page.ts,
        })
    }
    /* rows from before origins carry this device's id from now on */
    const taken = new Set(put.map((e) => e.id))
    const stamped: MemoryEvent[] = []
    for (const e of memory)
      if (!e.by && !del.has(e.id) && !taken.has(e.id)) stamped.push({ ...e, by: device })

    const gone = new Set([...del, ...put.map((e) => e.id), ...stamped.map((e) => e.id)])
    const memoryAfter = [...memory.filter((e) => !gone.has(e.id)), ...put, ...stamped]
    const retiredAfter = { ...retired }
    for (const [k, t] of Object.entries(retiredSet)) {
      if (t === null) delete retiredAfter[k]
      else retiredAfter[k] = t
    }
    const marks = allRefs(memoryAfter, retiredAfter).map((ref) =>
      dirtyRow(key, slugOfRef(ref, device), ref, now, now)
    )
    await s.adopt({
      put: [...put, ...stamped],
      del: [...del],
      retired: retiredSet,
      base: baseRows,
      marks,
      kept: [],
    })
    /* the store shows it at once, before anything waits on the brain. A row
       the owner let go while the ledger wrote stays gone: the stamp only
       touches rows still held (the ledger write came first, so the owner's
       delete is the later one there too) */
    if (put.length || del.size || stamped.length || notes.length)
      deps.adopt?.({
        put,
        del: [...del],
        ...(stamped.length ? { stamp: { by: device, ids: stamped.map((e) => e.id) } } : {}),
        ...(items.length ? { receipt: receiptLine(items) } : {}),
        notes,
      })
    /* what an older MEW left under an older slug goes retired there */
    for (const { slug, ref } of leftBehind) {
      if (moved()) return 'wait'
      await deps.brain.putRecord({
        ...renderRecord(retiredRecord(ref.rec, ref.key, now, device)),
        slug,
      })
    }
    await s.setSyncState(key, { ...state, moving: true })
    return 'drain'
  }

  /** The move's later passes: every page that can go has gone, each reads
      back as sent, then mew/meta, last. */
  async function finishMove(key: string, device: string, moved: () => boolean): Promise<MoveStep> {
    const s = st()
    const bases = new Map((await s.base(key)).map((b) => [b.slug, b]))
    /* a page the brain holds in a form MEW leaves alone, or refuses, stays
       here; everything else must have gone */
    const stays = (slug: string) =>
      bases.get(slug)?.held !== undefined ||
      bases.get(slug)?.deleted !== undefined ||
      refused.has(slug)
    /* pages still waiting: send them and look again, a few times a launch
       (a brain that stays away leaves the rest to the next sync) */
    if ((await s.dirty(key)).some((r) => !stays(r.slug))) return ++checks > 2 ? 'wait' : 'drain'
    const retired = await s.retiredAt()
    if (moved()) return 'wait'
    const memory = deps.memory()
    const now = deps.now()
    const refs = allRefs(memory, retired)
    const again: DirtyRow[] = []
    for (const ref of refs) {
      const slug = slugOfRef(ref, device)
      if (stays(slug)) continue
      const want = renderRecord(recordFor(ref, device, now, retired, memory)).hash
      const page = await deps.brain.getPage(slug)
      if (moved()) return 'wait'
      if (!page?.body || recordHash(page.body) !== want)
        again.push(dirtyRow(key, slug, ref, now, now))
    }
    if (again.length) {
      /* sent, yet not there as sent: send again, a few times a launch */
      if (++checks > 2) return 'wait'
      await s.mark(again)
      return 'drain'
    }
    /* the commit marker, last: from here the brain is where memory is kept */
    const brainId = mintBrainId()
    await deps.brain.putRecord(
      renderRecord({ rec: 'meta', format: RECORD_V, brainId, migratedAt: now })
    )
    /* moved in only once mew/meta reads back as written; until then the
       move stays where it is, and the next sync looks again */
    const meta = await deps.brain.getPage(META_SLUG)
    const back = meta?.body ? parseRecord(meta.body) : null
    if (moved() || back?.rec !== 'meta' || back.brainId !== brainId) return 'wait'
    await s.setSyncState(key, { ...NO_SYNC_STATE, brainId })
    const days = refs.filter((r) => !isStateRef(r)).length
    deps.movedIn?.({ rules: refs.length - days, days })
    return 'done'
  }

  /** Mark each page this device holds that never landed on a brain MEW has
      moved into: one made while the switch was off, or before this device
      joined. The reconcile reads the brain's copy first (the sweep reads
      every such page), so the newer side wins; a page the brain lacks goes. */
  async function markUnlanded(key: string, device: string) {
    const s = st()
    const landed = new Set((await s.base(key)).map((b) => b.slug))
    const queued = new Set((await s.dirty(key)).map((r) => r.slug))
    const now = deps.now()
    const rows = refsOf(deps.memory()).flatMap((ref) => {
      const slug = slugOfRef(ref, device)
      return landed.has(slug) || queued.has(slug) ? [] : [dirtyRow(key, slug, ref, now, now)]
    })
    if (rows.length) await s.mark(rows)
  }

  /** One reconcile of the rulebook pages with the effective brain. */
  async function reconcileOnce(gen: number): Promise<MoveStep | void> {
    if (importing || !brainRecordsOn() || !deps.ready() || !deps.brainOn()) return
    const key = deps.brainKey()
    const s = st()
    /* a put-back under way (MEMORY S6b) reads the brain once it is done: a
       rule it is taking back would read here as the brain's to adopt */
    if (await s.putBack()) return
    const device = await by()
    const moved = () =>
      !brainRecordsOn() ||
      !deps.ready() ||
      gen !== generation ||
      deps.brainKey() !== key ||
      !deps.brainOn()
    let state = await s.syncState(key)
    const metaPage = await deps.brain.getPage(META_SLUG)
    if (moved()) return
    if (!metaPage?.body) {
      /* no mew/meta: a brain MEW has not moved into yet, or one wiped since
         this device last read it, which starts over from an empty base;
         either way the move brings memory in (MEMORY S6) */
      if (state.brainId !== null) {
        await reseed(key, device)
        state = { ...NO_SYNC_STATE }
        await s.setSyncState(key, state)
      }
      return moveIn(key, device, state, moved)
    }
    const metaRead: { code?: RecordWarning } = {}
    const meta = parseRecord(metaPage.body, (code) => (metaRead.code ??= code))
    if (
      metaRead.code === 'record/newer-version' ||
      (meta?.rec === 'meta' && meta.format > RECORD_V)
    ) {
      /* a newer MEW moved this brain on: this build leaves it as it is */
      if (!state.readOnly) {
        await s.setSyncState(key, { ...state, readOnly: true })
        deps.adopt?.({ put: [], del: [], notes: [READ_ONLY_NOTE] })
      }
      return
    }
    if (meta?.rec !== 'meta') return
    if (state.brainId !== null && state.brainId !== meta.brainId) {
      /* a reset brain: what landed on the one before says nothing about
         this one, so nothing is read as a delete and every page goes again */
      await reseed(key, device)
      state = { ...NO_SYNC_STATE }
    }
    /* DS-1: a first read of a brain moved in elsewhere, not this device's
       own move picked up again (that one may have sent its rows already) */
    const joiningElsewhere = state.brainId === null && !state.moving
    if (state.moving) {
      /* the move wrote mew/meta and stopped before it read it back, or
         another device moved this brain in meanwhile: either way it is done.
         What the move sent is no agreed base: another device moving at the
         same time may have put its older copy over it. So what landed goes,
         and this first reconcile weighs every page by date, as a device
         joining a brain moved in elsewhere does (a page that matches
         settles without a send). A page the move holds as it is, or found
         deleted there and is to restore, keeps that: the hold is named once,
         and the restore still goes before the put */
      await reseed(
        key,
        device,
        (await s.base(key)).filter((b) => b.held !== undefined || b.deleted !== undefined)
      )
      const { moving: _, ...rest } = state
      state = rest
      await s.setSyncState(key, { ...state, brainId: meta.brainId, readOnly: false })
      const refs = allRefs(deps.memory(), await s.retiredAt())
      const days = refs.filter((r) => !isStateRef(r)).length
      deps.movedIn?.({ rules: refs.length - days, days })
    }
    /* this device's first read of a brain moved in elsewhere: what it
       holds joins what the brain holds (a seed's demo history let go first) */
    if (state.brainId === null) {
      if (joiningElsewhere) {
        await deps.joining?.()
        if (moved()) return
      }
      await markUnlanded(key, device)
    }
    state = { ...state, brainId: meta.brainId, readOnly: false }

    /* the change feed from the cursor; once a boot, from the start with the
       deleted pages too (a delete moves no updated_at, so only this finds it) */
    const sweep = !swept.has(key)
    const feed = sweep
      ? await deps.brain.listChanged(undefined, { includeDeleted: true })
      : await deps.brain.listChanged(state.cursor ?? undefined)
    if (moved()) return
    const since =
      sweep && state.cursor ? Date.parse(state.cursor) - FEED_SLACK_MS : Number.NEGATIVE_INFINITY
    const bases = new Map((await s.base(key)).map((b) => [b.slug, b]))
    const retired = await s.retiredAt()
    const changed = await s.changedAt()
    if (moved()) return
    /* the sweep also reads, whatever its date, each page this device landed
       and now holds no row or retire time for: its rows went without a mark,
       and only a read of the page can send that removal */
    const held = new Set(refsOf(deps.memory()).map((ref) => slugOfRef(ref, device)))
    for (const id of Object.keys(retired)) {
      const ref = stateRefOfId(id)
      if (ref) held.add(slugOfRef(ref, device))
    }
    const unmarked = (slug: string) => {
      const b = bases.get(slug)
      return sweep && b !== undefined && !b.deleted && !held.has(slug)
    }
    /* and each page this device holds that never landed there: the brain's
       copy, if it has one, is weighed before this device's goes */
    const unlanded = (slug: string) => sweep && !bases.has(slug) && held.has(slug)
    /* and each page held as it was: a build before task 72 held the pages an
       older MEW wrote, which now read as older copies of their rules */
    const wasHeld = (slug: string) => sweep && bases.get(slug)?.held !== undefined
    type Seen = {
      remote: RemoteSide
      ref: StateRef | null
      updatedAt: string
      code: RecordWarning
      /** the device that rendered the page */
      by?: string
    }
    const seen = new Map<string, Seen>()
    /* pages an older MEW wrote again under a slug the move let go */
    const elsewhere: { slug: string; ref: StateRef; remote: RemoteSide }[] = []
    /** A page an older MEW wrote (an rc1 device, or a MEW with the switch off
        before task 72): read as the move reads it, an older copy of the rule
        dated when the brain stored it, and weighed like any edit, never held.
        False when the page is not one. */
    const readOlder = (
      slug: string,
      body: string,
      updatedAt: string,
      code: RecordWarning | undefined,
      rule: StateRecord | null
    ) => {
      if (rule || (code !== 'record/no-envelope' && code !== 'record/no-fence')) return false
      const at = Date.parse(updatedAt)
      const copy = olderPage(slug, body, at, device)
      if (!copy) return false
      const remote = { older: copy.event, at }
      if (stateSlug(copy.ref.rec, copy.ref.key) === slug)
        seen.set(slug, { remote, ref: copy.ref, updatedAt, code: 'record/bad-shape' })
      else elsewhere.push({ slug, ref: copy.ref, remote })
      return true
    }
    for (const c of feed.pages) {
      if (!c.slug.startsWith('pref/') && !c.slug.startsWith('rule/')) continue
      if (c.deletedAt) {
        seen.set(c.slug, {
          remote: { deletedAt: c.deletedAt },
          ref: null,
          updatedAt: c.updatedAt,
          code: 'record/bad-shape',
        })
        continue
      }
      if (
        Date.parse(c.updatedAt) < since &&
        !unmarked(c.slug) &&
        !unlanded(c.slug) &&
        !wasHeld(c.slug)
      )
        continue
      const page = await deps.brain.getPage(c.slug)
      if (moved()) return
      if (!page?.body) continue
      const read: { code?: RecordWarning } = {}
      const rec = parseRecord(page.body, (code) => (read.code ??= code))
      const updatedAt = page.updatedAt ?? c.updatedAt
      const hash = recordHash(page.body)
      const rule = rec?.rec === 'preference' || rec?.rec === 'learned_rule' ? rec : null
      if (rule && hash !== null && stateSlug(rule.rec, rule.key) === c.slug) {
        seen.set(c.slug, {
          remote: {
            page: { hash, ts: rule.ts, status: rule.status, event: rule.event },
            updatedAt,
          },
          ref: { rec: rule.rec, key: rule.key },
          updatedAt,
          code: 'record/bad-shape',
          by: rule.by,
        })
      } else if (rule && hash !== null && rule.status !== 'active') {
        /* a rule the move let go under an older slug: nothing to read */
        continue
      } else if (readOlder(c.slug, page.body, updatedAt, read.code, rule)) {
        continue
      } else {
        /* a page that does not read, or a rule copied to another rule's page */
        seen.set(c.slug, {
          remote: { unreadable: true },
          ref: null,
          updatedAt,
          code: read.code ?? (rule ? 'record/key-changed' : 'record/bad-shape'),
        })
      }
    }

    /* from here to the ledger write nothing waits, so the plan is made
       against the local copy as it is */
    const memory = deps.memory()
    const now = deps.now()
    const localRefs = new Map<string, StateRef>()
    for (const ref of refsOf(memory))
      if (isStateRef(ref)) localRefs.set(slugOfRef(ref, device), ref)
    for (const id of Object.keys(retired)) {
      const ref = stateRefOfId(id)
      if (ref && !localRefs.has(slugOfRef(ref, device))) localRefs.set(slugOfRef(ref, device), ref)
    }
    const rowsOf = (ref: StateRef) =>
      memory.filter((e) => PAGE_OF[e.kind] === ref.rec && stateKeyOf(e) === ref.key)

    const put: MemoryEvent[] = []
    const del = new Set<string>()
    const retiredSet: Record<string, number | null> = {}
    const baseRows: BaseRow[] = []
    const remark: DirtyRow[] = []
    const kept: KeptRule[] = []
    const items: string[] = []
    const notes: string[] = []
    type Taken =
      | { ref: StateRef; slug: string; kind: 'adopt'; hash: string; ts: number }
      | { ref: StateRef; slug: string; kind: 'forget'; at: number; deletedAt: string }
    const taken: Taken[] = []
    /** What the brain's side won becomes the local copy: its row, or the
        rule let go at `at`, with its words for the receipt. */
    const take = (
      ref: StateRef,
      before: MemoryEvent | null,
      event: MemoryEvent | null,
      at: number
    ) => {
      if (event) {
        put.push(event)
        /* a dismissal from the brain retires the rule here as a forget
           does: its learned rows go (the undo brings them back) */
        if (event.kind === 'dismissed_rule')
          for (const e of rowsOf(ref)) if (e.kind === 'learned_rule') del.add(e.id)
        retiredSet[refId(ref)] = null
      } else {
        for (const e of rowsOf(ref)) del.add(e.id)
        retiredSet[refId(ref)] = at
      }
      const words = changeWords(ref, before, event)
      if (words) items.push(words)
    }

    for (const [slug, got] of seen) {
      const b = bases.get(slug)
      if ('unreadable' in got.remote) {
        /* left exactly as it is, and named once per edit */
        if (b?.held !== got.updatedAt) {
          notes.push(holdNote(slug, got.code))
          baseRows.push({ ...(b ?? { brainKey: key, slug, hash: '' }), held: got.updatedAt })
        }
        continue
      }
      /* the page reads (again): any hold lifts */
      const unheld = b && b.held !== undefined ? withoutHeld(b) : null
      const ref = got.ref ?? localRefs.get(slug) ?? null
      if (!ref) {
        if ('deletedAt' in got.remote && b && !b.deleted)
          baseRows.push({ ...b, deleted: got.remote.deletedAt })
        continue
      }
      /* the brain has the rule as it landed, and this device has no row and
         no retire time for it: its rows went without a mark (the plain-way
         save when the ledger failed). That is a removal, dated when the page
         landed and no later, so any edit made since, here or elsewhere, wins */
      const undated =
        !rowsFor(ref, memory, device)[0] &&
        retired[refId(ref)] === undefined &&
        b !== undefined &&
        b.held === undefined &&
        !b.deleted
      const rendered = undated
        ? removedSide(ref, device, b.ts ?? 0)
        : localSide(ref, device, retired, memory)
      const local = datedSide(rendered, changed[refId(ref)])
      /* an older MEW's page over what this device landed: what landed is
         the base, also where a build before task 72 held the page */
      const isOlder = 'older' in got.remote
      /* this device's own page of a row it holds as it is: a late landing
         (task 77), not an edit */
      const late =
        'page' in got.remote && got.by === device && heldAsIs(memory, got.remote.page.event)
      const remote = late ? { ...got.remote, late } : got.remote
      const step = planReconcile(
        b && (b.held === undefined || isOlder)
          ? { hash: b.hash, ts: b.ts, deleted: b.deleted }
          : undefined,
        local,
        remote
      )
      switch (step.do) {
        case 'settle': {
          const r = 'page' in got.remote ? got.remote.page : null
          if (r) baseRows.push({ brainKey: key, slug, hash: r.hash, ts: r.ts })
          break
        }
        case 'push':
          remark.push(dirtyRow(key, slug, ref, now, now))
          /* the page goes retired with that date, not with today's */
          if (undated) retiredSet[refId(ref)] = b.ts ?? 0
          /* newer than a delete there: the send restores the page before its
             put, which alone would leave it deleted */
          if (b && 'deletedAt' in got.remote)
            baseRows.push({ ...withoutHeld(b), deleted: got.remote.deletedAt })
          else if ((isOlder || late) && b) {
            /* an older MEW's page, or a late one of this device's: what
               landed is no longer there, so the send goes even where the
               render matches it */
            baseRows.push({ ...withoutHeld(b), hash: '' })
          } else if (unheld) baseRows.push(unheld)
          break
        case 'nothing':
          if (unheld) baseRows.push(unheld)
          break
        case 'restore':
          /* landed as deleted: the send restores the page before its put */
          if ('deletedAt' in got.remote)
            baseRows.push({ brainKey: key, slug, hash: '', deleted: got.remote.deletedAt })
          remark.push(dirtyRow(key, slug, ref, now, now))
          break
        case 'deleted':
          /* a join lands it as deleted, so the send settles it unput */
          if ('deletedAt' in got.remote)
            baseRows.push({
              ...(b ? withoutHeld(b) : { brainKey: key, slug, hash: '' }),
              deleted: got.remote.deletedAt,
            })
          break
        case 'adopt': {
          if ('page' in got.remote) {
            take(ref, local?.event ?? null, step.event, step.at)
            const r = got.remote.page
            taken.push({ ref, slug, kind: 'adopt', hash: r.hash, ts: r.ts })
          } else if (isOlder) {
            /* taken, then written back in this build's format */
            take(ref, local?.event ?? null, step.event, step.at)
            remark.push(dirtyRow(key, slug, ref, now, now))
            if (b) baseRows.push({ ...withoutHeld(b), hash: '' })
          }
          break
        }
        case 'forget': {
          if (!('deletedAt' in got.remote) || !local?.event) break
          const before = local.event
          const rows = rowsOf(ref)
          /* dated when the brain let it go, and after the copy it let go: the
             page held this device's copy when it was deleted, so a brain
             clock behind this one never leaves the rule live under a line
             that says it went */
          const at = Math.max(step.at, before.ts + 1)
          kept.push({ ref: refId(ref), slug, at, rows })
          const id = datedId(before.id, at)
          const day = dayKey(new Date(at))
          if (ref.rec === 'preference' && before.pref) {
            put.push({
              id,
              ts: at,
              kind: 'forgotten_pref',
              dayKey: day,
              by: device,
              pref: { kind: before.pref.kind, match: before.pref.match, value: '', stated: '' },
            })
          } else {
            for (const e of rows) if (e.kind === 'learned_rule') del.add(e.id)
            put.push({
              id,
              ts: at,
              kind: 'dismissed_rule',
              dayKey: day,
              by: device,
              rule: { match: ref.key },
              letGo: true,
            })
          }
          retiredSet[refId(ref)] = null
          items.push(`let go of ${ruleName(ref, before)}, whose page was deleted there`)
          taken.push({ ref, slug, kind: 'forget', at, deletedAt: got.remote.deletedAt })
          break
        }
        case 'hold':
          break
      }
    }

    /* a page the move let go under an older slug, which an older MEW wrote
       again: weighed by date against the rule here (unless the rule's own
       page changed too, and was weighed above), then let go there again */
    const weighed = new Set(seen.keys())
    for (const e of elsewhere) {
      const own = slugOfRef(e.ref, device)
      if (weighed.has(own)) continue
      weighed.add(own)
      const local = datedSide(localSide(e.ref, device, retired, memory), changed[refId(e.ref)])
      const step = planReconcile(undefined, local, e.remote)
      if (step.do === 'adopt') take(e.ref, local?.event ?? null, step.event, step.at)
      if (step.do === 'adopt' || step.do === 'push')
        remark.push(dirtyRow(key, own, e.ref, now, now))
    }

    /* what this device holds once the adoption is in: a page that matches
       the brain's is landed; one that does not (a hand edit, dated and given
       its own id here) goes back with its time */
    const gone = new Set(del)
    const memoryAfter = [...memory.filter((e) => !gone.has(e.id)), ...put]
    const retiredAfter = { ...retired }
    for (const [k, t] of Object.entries(retiredSet)) {
      if (t === null) delete retiredAfter[k]
      else retiredAfter[k] = t
    }
    for (const t of taken) {
      const mine = localSide(t.ref, device, retiredAfter, memoryAfter)
      if (t.kind === 'adopt') {
        baseRows.push({ brainKey: key, slug: t.slug, hash: t.hash, ts: t.ts })
        if (mine?.hash !== t.hash) remark.push(dirtyRow(key, t.slug, t.ref, now, now))
      } else if (mine) {
        baseRows.push({
          brainKey: key,
          slug: t.slug,
          hash: mine.hash,
          ts: t.at,
          deleted: t.deletedAt,
        })
      }
    }
    await s.adopt({
      put,
      del: [...del],
      retired: retiredSet,
      base: baseRows,
      marks: remark,
      kept,
    })
    /* the rows are on the device now; the store shows them, with the one
       receipt line and its undo, and any note */
    if (put.length || del.size || notes.length)
      deps.adopt?.({
        put,
        del: [...del],
        ...(items.length ? { receipt: receiptLine(items) } : {}),
        notes,
      })
    /* what an older MEW wrote under an older slug goes retired there again */
    for (const { slug, ref } of elsewhere) {
      if (moved()) return
      await deps.brain.putRecord({
        ...renderRecord(retiredRecord(ref.rec, ref.key, now, device)),
        slug,
      })
    }
    await s.setSyncState(key, { ...state, cursor: feed.cursor ?? state.cursor })
    swept.add(key)
  }

  /** Reconcile with the effective brain: single-flight, and once more if
      asked while it ran. */
  function reconcile(): Promise<void> {
    if (reconciling) {
      reconcileAgain = true
      return reconciling
    }
    const gen = generation
    reconciling = (async () => {
      try {
        const move = await inLane(() => reconcileOnce(gen))
        /* the move marked pages: send them, then come back to check them */
        if (move === 'drain' && gen === generation) {
          await drain(true)
          reconcileAgain = true
        }
        /* moved in: the first reconcile with the brain as the record */
        if (move === 'done') reconcileAgain = true
      } catch (err) {
        /* the brain did not answer, or the ledger failed: the next
           connect, focus or tick tries again */
        log.warn('brain-outbox/reconcile', { note: 'tries again on the next sync' }, err)
      } finally {
        if (gen === generation) reconciling = null
      }
      if (gen !== generation) return
      if (reconcileAgain) {
        reconcileAgain = false
        await reconcile()
      } else await schedule().catch(() => {})
      await report().catch(() => {})
    })()
    return reconciling
  }

  /** A new generation: a drain, a reconcile or a pass from the one before
      stops at its next step (task 151: a pass reads, merges and marks
      nothing more). A restore or a put-back (`wait`) keeps the lane, so
      what the new generation runs waits for the old run to leave it, and the
      promise is that leaving. They restart before their import replaces the
      tables (quiesce, planPutBack), and no pass starts while `importing`
      holds: until a restore's ledger step has dated the backup's pages, or
      a put-back is let go. So nothing read before the import lands after it.
      A boot follows a quit or a switch, where the run before may be a send
      that never answers: it takes a fresh lane, as before. */
  function restart(wait = false): Promise<void> {
    generation++
    draining = null
    rerun = null
    reconciling = null
    reconcileAgain = false
    swept.clear()
    refused.clear()
    checks = 0
    holdUntil = 0
    failures = 0
    if (timer) clearTimeout(timer)
    timer = null
    timerAt = Infinity
    if (!wait) lane = Promise.resolve()
    return inLane(async () => {})
  }

  /** Mark again any page whose render no longer matches what last landed,
      take what the brain changed, then send what waited. */
  /* A restore replaced the local copy. What landed before is no guide to
     it: an older backup would read as rules let go, and a mark for a page
     the backup lacks would render retired. So the brain is treated as
     holding nothing, and every page the restored copy holds is marked and
     dated by the restore: that is the newest change, so each of those
     pages is written to match the backup, also where the brain's is
     newer. The reconcile takes from the brain only what the backup lacks
     (nothing is read as a delete), and then what is left goes. */
  async function afterRestore() {
    const gen = generation
    const key = deps.brainKey()
    const device = await by()
    const now = deps.now()
    const backup = deps.memory()
    await st().restored(
      refsOf(backup).map((ref) => dirtyRow(key, slugOfRef(ref, device), ref, now, now)),
      [],
      backup.filter(isDayEvent).map((e) => e.id)
    )
    /* task 151: passes go once the backup's pages carry the restore's date;
       a ledger step that fails keeps them held, and the next start finishes
       the restore first (boot) */
    importing = false
    await reconcile()
    /* A removal known only to the brain still needs a higher restored mark. */
    knownOriginPages = undefined
    originReadsComplete = false
    await refresh(key, device, gen)
    const known = await st().eventMarks()
    const restoredMarks = backup
      .filter((event) => isDayEvent(event) && removedAtTop(known, event.id))
      .map((event): EventMark => ({
        id: event.id,
        day: event.dayKey,
        by: device,
        revision: nextRevision(known, event.id),
        state: 'restored',
        event: stamped(event, device),
      }))
    if (restoredMarks.length) await st().putMemory([], () => [], restoredMarks)
    await drain(true)
  }

  async function boot() {
    if (!closeHooked && deps.onClose) {
      closeHooked = true
      deps.onClose(
        () => brainRecordsOn() && deps.brainOn(),
        () => drain(true)
      )
    }
    restart()
    /* reconcile on focus and on the tick, as well as on every connect */
    if (tick) clearInterval(tick)
    tick = setInterval(() => void reconcile(), RECONCILE_EVERY_MS)
    if (!focusHooked && typeof window !== 'undefined') {
      focusHooked = true
      window.addEventListener('focus', () => void reconcile())
    }
    /* a restore imported while the switch was off, whose restored() failed,
       or that was cut off before it ran: what landed went with the import,
       and the rest of the restore happens now, before anything is read */
    let pending: number | null = null
    try {
      pending = await st().restorePending()
    } catch {
      /* a ledger that does not open is the safety net's to meet below */
    }
    if (pending !== null) {
      try {
        await afterRestore()
      } catch (err) {
        log.warn('brain-outbox/restore', { note: 'the restore finishes on the next start' }, err)
      }
      return
    }
    try {
      const key = deps.brainKey()
      const s = st()
      const device = await by()
      const landed = new Map((await s.base(key)).map((b) => [b.slug, b.hash]))
      if (landed.size) {
        const queued = new Set((await s.dirty(key)).map((r) => r.slug))
        const now = deps.now()
        const again: DirtyRow[] = []
        for (const ref of refsOf(deps.memory())) {
          const slug = slugOfRef(ref, device)
          const hash = landed.get(slug)
          if (hash === undefined || queued.has(slug)) continue
          if (renderRecord(recordFor(ref, device, now)).hash !== hash)
            again.push(dirtyRow(key, slug, ref, now, now))
        }
        if (again.length) await s.mark(again)
      }
      if ((await s.syncState(key)).brainId !== null) await markUnlanded(key, device)
    } catch {
      /* the safety net is a second chance, never a blocker */
    }
    await reconcile()
    await drain(true)
  }

  /** MEMORY S6b: the put-back's plan (see planPutBack) */
  async function plan(id: string, before: readonly MemoryEvent[], was: LedgerTimes) {
    const s = st()
    /* the brain the restore wrote to, whichever is on now; for a way back a
       later restore kept, what every restore since brought (task 197) */
    const restoredTo = await s.brought(id)
    const key = restoredTo.brainKey ?? deps.brainKey()
    const device = await by()
    const now = deps.now()
    const after = deps.memory()
    const landed = new Set((await s.base(key)).map((b) => b.slug))
    const brought = new Set(restoredTo.refs)
    const retiredNow = await s.retiredAt()
    const retired = { ...was.retired }
    const changed = { ...was.changed }
    const marks: DirtyRow[] = []
    const unmark: { brainKey: string; slug: string }[] = []
    const unbase: { brainKey: string; slug: string }[] = []
    const seen = new Set<string>()
    for (const ref of [...refsOf(before), ...refsOf(after)]) {
      const slug = slugOfRef(ref, device)
      if (seen.has(slug)) continue
      seen.add(slug)
      const rid = refId(ref)
      const held =
        rowsFor(ref, before, device).length > 0 ||
        (isStateRef(ref) && was.retired[rid] !== undefined)
      if (!held && (!brought.has(rid) || !landed.has(slug))) {
        unmark.push({ brainKey: key, slug })
        if (!brought.has(rid) && landed.has(slug)) unbase.push({ brainKey: key, slug })
        continue
      }
      if (isStateRef(ref)) {
        if (!held) retired[rid] = now
        const then = renderRecord(recordFor(ref, device, now, retired, before)).hash
        const since = renderRecord(recordFor(ref, device, now, retiredNow, after)).hash
        if (then !== since) changed[rid] = now
      }
      marks.push(dirtyRow(key, slug, ref, now, now))
    }
    /* a day event the backup brought that the snapshot lacks goes with a
       removal mark, so no merged read brings it back (MERGED DAY RULES c),
       where this device made it and no other device's page holds it. An
       event of another origin is dropped here without a mark, adopted or
       not: its origin decides, also while its page has not landed yet (an
       owner's own delete still marks, rule c, through remove). One the
       restore's sync took from the brain stays the brain's */
    const had = new Set(before.map((e) => e.id))
    const fromBackup = new Set(restoredTo.events ?? [])
    const elsewhere = new Set(
      (await s.remoteLogs(key)).records.flatMap((r) =>
        r.rec === 'events' && r.by !== device ? r.events.map((e) => e.id) : []
      )
    )
    const known = await s.eventMarks()
    const removed = after
      .filter(
        (e) =>
          isDayEvent(e) &&
          fromBackup.has(e.id) &&
          !had.has(e.id) &&
          (e.by ?? device) === device &&
          !elsewhere.has(e.id)
      )
      .map((e): EventMark => ({
        id: e.id,
        day: e.dayKey,
        by: device,
        revision: nextRevision(known, e.id),
        state: 'removed',
      }))
    const dropped = after
      .filter(
        (e) =>
          isDayEvent(e) && fromBackup.has(e.id) && !had.has(e.id) && (e.by ?? device) !== device
      )
      .map((e) => e.id)
    await s.setPutBack({
      id,
      stage: 'planned',
      marks,
      unmark,
      unbase,
      retired,
      changed,
      removed,
      ...(dropped.length ? { dropped: { brainKey: key, by: device, ids: dropped } } : {}),
      memory: idsPrint(before),
    })
  }

  /* Task 111: whether the copy the rows were read from is still this
     device's, asked after the write's awaits: a restore, a put-back, a wipe
     or a start that landed meanwhile took that copy, and the rows go with
     it. Task 277: the write starts in the turn of the answer, and a replace
     that begins while it runs waits for it (deps.writeInCopy). true: the
     rows were written. Task 302: `change` false for a fold, which only
     tidies: the restore's line names an owner's change alone */
  const inCopy = async (copy: number | undefined, write: () => Promise<void>, change = true) => {
    if (copy !== undefined && deps.writeInCopy) return deps.writeInCopy(copy, write, change)
    await write()
    return true
  }

  return {
    origin: () => (device ? { by: device } : {}),
    /* an event logged before the device id was known is stored with it */
    async save(events, copy, landed) {
      if (!events.length) return
      const now = deps.now()
      const device = await by()
      const stampedEvents = events.map((e) => stamped(e, device))
      const known = await st().eventMarks()
      const restored: EventMark[] = []
      for (const event of stampedEvents) {
        if (!removedAtTop(known, event.id)) continue
        restored.push({
          id: event.id,
          day: event.dayKey,
          by: device,
          revision: nextRevision(known, event.id),
          state: 'restored',
          event,
        })
      }
      const write = () =>
        st().putMemory(stampedEvents, marksFor(deps.brainKey(), device, now), restored)
      if (!(await inCopy(copy, write))) return
      landed?.()
      await schedule()
      await report().catch(() => {})
    },
    async remove(ids, copy, landed) {
      if (!ids.length) return
      const now = deps.now()
      const device = await by()
      const wanted = new Set(ids)
      const known = await st().eventMarks()
      const removed = (await st().getEvents(ids))
        .filter((event) => isDayEvent(event) && wanted.has(event.id))
        .map((event): EventMark => ({
          id: event.id,
          day: event.dayKey,
          by: device,
          revision: nextRevision(known, event.id),
          state: 'removed',
        }))
      const write = () => st().deleteMemory(ids, marksFor(deps.brainKey(), device, now), removed)
      if (!(await inCopy(copy, write))) return
      landed?.()
      await schedule()
      await report().catch(() => {})
    },
    async fold(events, ids, copy, landed) {
      const now = deps.now()
      const device = await by()
      const known = await st().eventMarks()
      /* a demo row let go at the horizon (task 147) was on no page, so it
         leaves no mark either */
      const removed = (await st().getEvents(ids))
        .filter((event) => isDayEvent(event) && !isSeedRow(event))
        .map((event): EventMark => ({
          id: event.id,
          day: event.dayKey,
          by: device,
          revision: nextRevision(known, event.id),
          state: 'removed',
        }))
      const write = () =>
        st().foldMemory(events, ids, marksFor(deps.brainKey(), device, now), removed)
      if (!(await inCopy(copy, write, false))) return
      landed?.()
      await schedule()
    },
    canFold: writesHere,
    drain,
    reconcile,
    kept: () => st().kept(),
    /* task 72: brainSync's door found mew/meta, so MEW has moved into this
       brain, and a rule changed with the switch off goes as its record,
       rendered as the drain renders it. The ledger is not touched: what
       landed stays what the next reconcile weighs, and a page this wrote
       reads as the local copy, so it settles there */
    async offWrite(refs, opts = {}) {
      const metaPage = await deps.brain.getPage(META_SLUG)
      const meta = metaPage?.body ? parseRecord(metaPage.body) : null
      /* a newer MEW keeps this brain, or its mew/meta does not read */
      if (meta?.rec !== 'meta' || meta.format > RECORD_V) return 0
      const device = await by()
      const retired = await st().retiredAt()
      const memory = opts.rows?.length ? [...deps.memory(), ...opts.rows] : deps.memory()
      let sent = 0
      for (const ref of refs) {
        const page = renderRecord(recordFor(ref, device, deps.now(), retired, memory))
        if (opts.ifChanged) {
          /* task 108 (4548): a brain that answers, with neither a page nor
             page_not_found, never reads as holding the page, so it goes;
             one that does not answer keeps the rule here, as before */
          const there = await deps.brain
            .getPage(page.slug)
            .catch((err: unknown) => (err instanceof BrainToolError ? null : Promise.reject(err)))
          if (there?.body && recordHash(there.body) === page.hash) continue
        }
        if (opts.stop?.()) break
        /* task 279 (b): heard as it goes, since a write can land with its
           answer lost (a putRecord that throws) */
        opts.sent?.(ref)
        await deps.brain.putRecord(page)
        sent++
      }
      return sent
    },
    times: async () => ({ changed: await st().changedAt(), retired: await st().retiredAt() }),
    /* task 197: a later restore keeps way back `id`: what the last restore
       brought is kept for it, so its plan lets go of that too */
    async keepBrought(id) {
      await st().keepBrought(id)
    },
    /* MEMORY S6b: plan putting back the copy from before a restore. Every
       page the restore or the snapshot touches goes again as the snapshot
       renders it. A page the backup brought that the snapshot lacks goes
       retired where it landed, and its mark goes where it never did. A rule
       the restore's sync took from the brain that the snapshot lacks was the
       brain's all along: what landed of it goes, so the next sync takes it
       again. The retire and change times go back to the snapshot's, and a
       rule the restore changed is dated by the put-back, the newest change.
       A day event the backup brought that the snapshot lacks is removed with
       a mark, as a removal here is (S5b), where this device made it; another
       device's history stays whole, its events decided by their origin.
       Until it is done, nothing is sent or read. */
    async planPutBack(id, before, was) {
      /* task 151: the pass running stops before the import replaces the
         tables, and none starts until the put-back is finished or let go */
      importing = true
      await restart(true)
      try {
        await plan(id, before, was)
      } catch (err) {
        importing = false
        throw err
      }
    },
    async quiesce() {
      importing = true
      await restart(true)
    },
    resume() {
      importing = false
      return drain(true)
    },
    async putBackImported() {
      const s = st()
      const p = await s.putBack()
      if (p?.stage === 'planned') await s.setPutBack({ ...p, stage: 'imported' })
    },
    async putBackLanded() {
      const s = st()
      const p = await s.putBack()
      if (p?.stage !== 'planned' || p.memory === undefined || p.memory !== idsPrint(deps.memory()))
        return false
      await s.setPutBack({ ...p, stage: 'imported' })
      return true
    },
    async putBackState() {
      const p = await st().putBack()
      return p ? { id: p.id, stage: p.stage } : null
    },
    /* the snapshot is in: the ledger's part in one transaction, then send */
    async finishPutBack() {
      importing = false
      const s = st()
      const p = await s.putBack()
      if (p?.stage !== 'imported') return
      await restart(true)
      await s.applyPutBack(p)
      await drain(true)
    },
    /* a put-back whose snapshot is gone: the restore stays, and what waited goes */
    async dropPutBack() {
      importing = false
      await st().setPutBack(null)
      await reconcile()
      await drain(true)
    },
    /* A restore replaced the local copy (afterRestore). */
    async restored() {
      await restart(true)
      await afterRestore()
    },
    observe() {
      /* switched off: the next switch-on is a boot of its own */
      if (!brainRecordsOn()) {
        wasReady = false
        return
      }
      const ready = deps.ready()
      const brain = `${deps.brainKey()}|${deps.brainOn()}|${deps.link()}`
      if (ready !== wasReady) {
        wasReady = ready
        if (ready) {
          lastBrain = brain
          void boot()
          return
        }
      }
      if (brain !== lastBrain) {
        lastBrain = brain
        if (ready && deps.brainOn()) {
          holdUntil = 0
          failures = 0
          void reconcile().then(() => drain(true))
        }
      }
    },
  }
}
