/* The brain outbox (MEMORY S3) and its reconcile (S4), loaded on first use
   by state/brainSync.ts, so none of it is on first paint and none of it
   loads while the switch is off. What it does is described there. */

import {
  recordHash,
  recordSlug,
  renderRecord,
  retiredRecord,
  slugOfRef,
  stateRecord,
  stateSlug,
} from '../adapters/brain/recordRender'
import {
  META_SLUG,
  RECORD_V,
  mergedEvents,
  parseRecord,
  ruleDims,
  type EventMark,
  type MemRecord,
  type RecordWarning,
  type StateRecord,
} from '../adapters/brain/records'
import {
  NO_SYNC_STATE,
  createDexieOutboxLedger,
  type BaseRow,
  type DirtyRow,
  type KeptRule,
  type MarksFor,
  type OutboxLedger,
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
  planReconcile,
  refId,
  refsOf,
  rowsFor,
  stateKeyOf,
  stateRefOfId,
  type PageRef,
  type RemoteSide,
  type StateRef,
  type StateSide,
} from '../domain/memorySync'
import { isDayEvent } from '../domain/memory'
import { dayKey } from '../domain/time'
import type { MemoryEvent } from '../domain/types'
import { BrainRejected } from '../adapters/brain/types'
import { logger } from '../adapters/logger'
import { brainRecordsOn, type BrainSync, type BrainSyncDeps } from './brainSync'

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

/** The one receipt line an adoption posts; its chip says "undo that". */
function receiptLine(items: string[]): string {
  const list =
    items.length <= 3
      ? joinWords(items)
      : `${items.slice(0, 2).join(', ')} and ${items.length - 2} more`
  return `From your brain: ${list}. I plan with ${items.length === 1 ? 'that' : 'these'} from now on; say "undo that" to keep what I had.`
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

/** A row without `by` was made on this device (EVENT ORIGIN). */
const stamped = (e: MemoryEvent, device: string): MemoryEvent => (e.by ? e : { ...e, by: device })
const nextRevision = (marks: EventMark[], id: string) =>
  Math.max(0, ...marks.filter((mark) => mark.id === id).map((mark) => mark.revision)) + 1
const removedAtTop = (marks: EventMark[], id: string) => {
  const revision = nextRevision(marks, id) - 1
  const top = marks.filter((mark) => mark.id === id && mark.revision === revision)
  return revision > 0 && top.length > 0 && top.every((mark) => mark.state === 'removed')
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
  /* the brains whose deletes this boot has looked for */
  const swept = new Set<string>()
  let tick: ReturnType<typeof setInterval> | null = null
  let focusHooked = false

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
       its origin has already dropped its own copy. */
    for (const mark of eventMarks) {
      if (
        mark.day === ref.day &&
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
      marks: eventMarks.filter((mark) => mark.day === ref.day),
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

  async function schedule() {
    if (!brainRecordsOn() || !deps.ready() || !deps.brainOn()) return
    const s = st()
    const key = deps.brainKey()
    if ((await s.syncState(key)).readOnly) return
    const rows = await s.dirty(key)
    if (!rows.length) return
    arm(Math.max(holdUntil, Math.min(...rows.map((r) => r.dueAt))))
  }

  async function syncRemote(key: string, device: string): Promise<ReadonlySet<string> | undefined> {
    if (!deps.brain.listChanged || !deps.brain.getPage) return undefined
    const s = st()
    const previous = await s.remoteLogs(key)
    const listed = await deps.brain.listChanged(previous.cursor ?? undefined, {
      tag: 'mew-record',
    })
    const cached = new Map(previous.records.map((record) => [recordSlug(record), record]))
    const present = new Set(cached.keys())
    let readFailed = false

    for (const change of listed.pages) {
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
        const record = parseRecord(page.body ?? '')
        const expected = day ? 'events' : 'weekly_summary'
        if (
          record?.rec === expected &&
          record.period === match[1] &&
          recordSlug(record) === change.slug
        ) {
          cached.set(change.slug, record)
          present.add(change.slug)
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
    const marks = await s.eventMarks()
    const queued = new Set((await s.dirty(key)).map((row) => row.slug))
    let changed = false
    const days = new Set<string>([
      ...remote.flatMap((record) => (record.rec === 'events' ? [record.period] : [])),
      ...deps
        .memory()
        .filter(isDayEvent)
        .map((event) => event.dayKey),
      ...marks.map((mark) => mark.day),
    ])
    for (const day of days) {
      const local: MemRecord = {
        rec: 'events',
        period: day,
        by: device,
        events: deps.memory().filter((event) => isDayEvent(event) && event.dayKey === day),
        marks: marks.filter((mark) => mark.day === day),
      }
      const events = mergedEvents([
        ...remote.filter((record) => record.rec === 'events' && record.period === day),
        local,
      ])
      changed = (await deps.mergeEvents?.(day, events)) === true || changed
      const own = remote.find(
        (record) => record.rec === 'events' && record.period === day && record.by === device
      )
      const ownIds = new Set(own?.rec === 'events' ? own.events.map((event) => event.id) : [])
      const ref: PageRef = { rec: 'events', day }
      const slug = slugOfRef(ref, device)
      if (
        !queued.has(slug) &&
        events.some((event) => event.by === device && !ownIds.has(event.id))
      ) {
        const now = deps.now()
        await s.mark([dirtyRow(key, slug, ref, now, now + debounceFor(ref))])
      }
    }

    const weeks = new Set<string>([
      ...remote.flatMap((record) => (record.rec === 'weekly_summary' ? [record.period] : [])),
      ...deps
        .memory()
        .filter((event) => event.kind === 'weekly_summary')
        .map((event) => isoWeekKey(event.dayKey)),
    ])
    for (const week of weeks) {
      const local: MemRecord = {
        rec: 'weekly_summary',
        period: week,
        by: device,
        events: deps
          .memory()
          .filter((event) => event.kind === 'weekly_summary' && isoWeekKey(event.dayKey) === week),
      }
      const summaries = mergedEvents([
        ...remote.filter((record) => record.rec === 'weekly_summary' && record.period === week),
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
        const now = deps.now()
        await s.mark([dirtyRow(key, slug, ref, now, now + debounceFor(ref))])
      }
    }
    if (changed) await deps.reconciled?.()
    return originPages
  }

  async function refresh(key: string, device: string) {
    try {
      return await syncRemote(key, device)
    } catch (err) {
      /* Render with the last complete adoption map so a list outage cannot
         empty an adopted page, but leave foreign folds until a read succeeds. */
      originReadsComplete = false
      log.warn('brain-outbox/read', { note: 'dirty pages still go to the brain' }, err)
      return knownOriginPages
    }
  }

  async function drainOnce(all: boolean, gen: number) {
    if (!brainRecordsOn() || !deps.ready() || !deps.brainOn()) return
    const key = deps.brainKey()
    const s = st()
    /* a brain in a newer format is left as it is: the marks wait here */
    if ((await s.syncState(key)).readOnly) return
    const device = await by()
    const originPages = await refresh(key, device)
    const eventMarks = await s.eventMarks()
    const rows = drainPlan(await s.dirty(key), deps.now(), all)
    if (!rows.length) return
    const bases = new Map((await s.base(key)).map((b) => [b.slug, b]))
    const retired = await s.retiredAt()
    for (const row of rows) {
      /* the switch, the brain or the boot changed under us: stop here */
      if (!brainRecordsOn() || gen !== generation || deps.brainKey() !== key || !deps.brainOn())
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
         nothing to bring back */
      if (base?.deleted && state?.status !== 'active') {
        await s.settle(row, page.hash, { ...ts, deleted: base.deleted })
        continue
      }
      if (base?.hash !== page.hash || base?.deleted) {
        try {
          /* a put alone lands in a deleted page and leaves it deleted */
          if (base?.deleted) await deps.brain.restorePage(row.slug)
          await deps.brain.putRecord(page)
        } catch (err) {
          if (err instanceof BrainRejected) {
            /* the brain refuses this page as written, and asking again soon
               changes nothing: it waits the longest backoff, the rest go on */
            log.warn('brain-outbox/rejected', { rec: row.ref.rec, code: err.code }, err)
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
           stay, and the next pass waits its backoff like a failed send */
        failures++
        holdUntil = deps.now() + backoffMs(failures)
        log.warn('brain-outbox/local', { note: 'the outbox tries again after a pause' }, err)
      } finally {
        if (gen === generation) draining = null
      }
      if (gen !== generation) return
      const next = rerun
      rerun = null
      if (next) await drain(next.all)
      else await schedule().catch(() => {})
    })()
    return draining
  }

  /** Forget what landed on a brain and mark every page the local copy holds:
      a reset brain, or a restore, starts from an empty base. */
  async function reseed(key: string, device: string) {
    const now = deps.now()
    const own = refsOf(deps.memory()).map((ref) =>
      dirtyRow(key, slugOfRef(ref, device), ref, now, now)
    )
    await st().reseed(key, own)
  }

  /** One reconcile of the rulebook pages with the effective brain. */
  async function reconcileOnce(gen: number) {
    if (!brainRecordsOn() || !deps.ready() || !deps.brainOn()) return
    const key = deps.brainKey()
    const s = st()
    const device = await by()
    const moved = () =>
      !brainRecordsOn() || gen !== generation || deps.brainKey() !== key || !deps.brainOn()
    let state = await s.syncState(key)
    const metaPage = await deps.brain.getPage(META_SLUG)
    if (moved()) return
    if (!metaPage?.body) {
      /* no mew/meta: a brain MEW has not moved into yet (the migration
         writes it), or one wiped since this device last read it, which
         starts over from an empty base */
      if (state.brainId !== null) {
        await reseed(key, device)
        await s.setSyncState(key, { ...NO_SYNC_STATE })
      }
      return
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
    type Seen = {
      remote: RemoteSide
      ref: StateRef | null
      updatedAt: string
      code: RecordWarning
    }
    const seen = new Map<string, Seen>()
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
      if (Date.parse(c.updatedAt) < since && !unmarked(c.slug)) continue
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
        })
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
      /* the page is dated by its newest change here: an undo or a restore
         puts back older rows, and is still the newest change */
      const at = changed[refId(ref)]
      const local =
        rendered && at !== undefined && at > rendered.ts ? { ...rendered, ts: at } : rendered
      const step = planReconcile(
        b && b.held === undefined ? { hash: b.hash, ts: b.ts, deleted: b.deleted } : undefined,
        local,
        got.remote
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
          if (unheld) baseRows.push(unheld)
          break
        case 'nothing':
          if (unheld) baseRows.push(unheld)
          break
        case 'deleted':
          if (b && 'deletedAt' in got.remote)
            baseRows.push({ ...withoutHeld(b), deleted: got.remote.deletedAt })
          break
        case 'adopt': {
          if (!('page' in got.remote)) break
          const before = local?.event ?? null
          if (step.event) {
            put.push(step.event)
            /* a dismissal from the brain retires the rule here as a forget
               does: its learned rows go (the undo brings them back) */
            if (step.event.kind === 'dismissed_rule')
              for (const e of rowsOf(ref)) if (e.kind === 'learned_rule') del.add(e.id)
            retiredSet[refId(ref)] = null
          } else {
            for (const e of rowsOf(ref)) del.add(e.id)
            retiredSet[refId(ref)] = step.at
          }
          const words = changeWords(ref, before, step.event)
          if (words) items.push(words)
          const r = got.remote.page
          taken.push({ ref, slug, kind: 'adopt', hash: r.hash, ts: r.ts })
          break
        }
        case 'forget': {
          if (!('deletedAt' in got.remote) || !local?.event) break
          const before = local.event
          const rows = rowsOf(ref)
          kept.push({ ref: refId(ref), slug, at: step.at, rows })
          const id = datedId(before.id, step.at)
          const day = dayKey(new Date(step.at))
          if (ref.rec === 'preference' && before.pref) {
            put.push({
              id,
              ts: step.at,
              kind: 'forgotten_pref',
              dayKey: day,
              by: device,
              pref: { kind: before.pref.kind, match: before.pref.match, value: '', stated: '' },
            })
          } else {
            for (const e of rows) if (e.kind === 'learned_rule') del.add(e.id)
            put.push({
              id,
              ts: step.at,
              kind: 'dismissed_rule',
              dayKey: day,
              by: device,
              rule: { match: ref.key },
            })
          }
          retiredSet[refId(ref)] = null
          items.push(`let go of ${ruleName(ref, before)}, whose page was deleted there`)
          taken.push({ ref, slug, kind: 'forget', at: step.at, deletedAt: got.remote.deletedAt })
          break
        }
        case 'hold':
          break
      }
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
        await inLane(() => reconcileOnce(gen))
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
    })()
    return reconciling
  }

  /** A new generation: a drain from the one before stops at its next step. */
  function restart() {
    generation++
    draining = null
    rerun = null
    reconciling = null
    reconcileAgain = false
    lane = Promise.resolve()
    swept.clear()
    holdUntil = 0
    failures = 0
    if (timer) clearTimeout(timer)
    timer = null
    timerAt = Infinity
  }

  /** Mark again any page whose render no longer matches what last landed,
      take what the brain changed, then send what waited. */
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
    } catch {
      /* the safety net is a second chance, never a blocker */
    }
    await reconcile()
    await drain(true)
  }

  return {
    origin: () => (device ? { by: device } : {}),
    /* an event logged before the device id was known is stored with it */
    async save(events) {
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
      await st().putMemory(stampedEvents, marksFor(deps.brainKey(), device, now), restored)
      await schedule()
    },
    async remove(ids) {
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
      await st().deleteMemory(ids, marksFor(deps.brainKey(), device, now), removed)
      await schedule()
    },
    async fold(events, ids) {
      const now = deps.now()
      const device = await by()
      const known = await st().eventMarks()
      const removed = (await st().getEvents(ids)).filter(isDayEvent).map((event): EventMark => ({
        id: event.id,
        day: event.dayKey,
        by: device,
        revision: nextRevision(known, event.id),
        state: 'removed',
      }))
      await st().foldMemory(events, ids, marksFor(deps.brainKey(), device, now), removed)
      await schedule()
    },
    canFold(event) {
      if (!device) return false
      const origin = event.by ?? device
      if (origin === device) return true
      if (!event.by) return false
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
    },
    drain,
    reconcile,
    /* A restore replaced the local copy. What landed before is no guide to
       it: an older backup would read as rules let go, and a mark for a page
       the backup lacks would render retired. So the brain is treated as
       holding nothing, and every page the restored copy holds is marked and
       dated by the restore: that is the newest change, so each of those
       pages is written to match the backup, also where the brain's is
       newer. The reconcile takes from the brain only what the backup lacks
       (nothing is read as a delete), and then what is left goes. */
    async restored() {
      restart()
      const key = deps.brainKey()
      const device = await by()
      const now = deps.now()
      const backup = deps.memory()
      await st().restored(
        refsOf(backup).map((ref) => dirtyRow(key, slugOfRef(ref, device), ref, now, now))
      )
      await reconcile()
      /* A removal known only to the brain still needs a higher restored mark. */
      knownOriginPages = undefined
      originReadsComplete = false
      await refresh(key, device)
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
    },
    observe() {
      if (!brainRecordsOn()) return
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
