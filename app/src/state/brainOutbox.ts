/* The brain outbox's drain (MEMORY S3), loaded on first use by
   state/brainSync.ts, so none of it is on first paint and none of it loads
   while the switch is off. What it does is described there. */

import {
  recordSlug,
  renderRecord,
  retiredRecord,
  slugOfRef,
  stateRecord,
} from '../adapters/brain/recordRender'
import {
  mergedEvents,
  parseRecord,
  type EventMark,
  type MemRecord,
} from '../adapters/brain/records'
import { isDayEvent } from '../domain/memory'
import type { MemoryEvent } from '../domain/types'
import {
  createDexieOutboxLedger,
  type OutboxLedger,
  type DirtyRow,
  type MarksFor,
} from '../adapters/brain/syncStore'
import {
  BACKOFF_MAX_MS,
  backoffMs,
  debounceFor,
  drainPlan,
  isStateRef,
  isoWeekKey,
  refId,
  refsOf,
  rowsFor,
  type PageRef,
} from '../domain/memorySync'
import { BrainRejected } from '../adapters/brain/types'
import { logger } from '../adapters/logger'
import { brainRecordsOn, type BrainSync, type BrainSyncDeps } from './brainSync'

const log = logger.withContext('brain-outbox')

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
    eventMarks: EventMark[] = [],
    originPages?: ReadonlySet<string>
  ): MemRecord {
    const rows = rowsFor(ref, deps.memory(), device, originPages).map((e) => stamped(e, device))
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
    const rows = await st().dirty(deps.brainKey())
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
      knownOriginPages = undefined
      log.warn('brain-outbox/read', { note: 'dirty pages still go to the brain' }, err)
      return undefined
    }
  }

  async function drainOnce(all: boolean, gen: number) {
    if (!brainRecordsOn() || !deps.ready() || !deps.brainOn()) return
    const key = deps.brainKey()
    const s = st()
    const device = await by()
    const originPages = await refresh(key, device)
    const eventMarks = await s.eventMarks()
    const rows = drainPlan(await s.dirty(key), deps.now(), all)
    if (!rows.length) return
    const landed = new Map((await s.base(key)).map((b) => [b.slug, b.hash]))
    const retired = await s.retiredAt()
    for (const row of rows) {
      /* the switch, the brain or the boot changed under us: stop here */
      if (!brainRecordsOn() || gen !== generation || deps.brainKey() !== key || !deps.brainOn())
        return
      const page = renderRecord(
        recordFor(row.ref, device, row.markedAt, retired, eventMarks, originPages)
      )
      if (landed.get(row.slug) !== page.hash) {
        try {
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
        landed.set(row.slug, page.hash)
      }
      await s.settle(row, page.hash)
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
        await drainOnce(all, gen)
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

  /** A new generation: a drain from the one before stops at its next step. */
  function restart() {
    generation++
    draining = null
    rerun = null
    holdUntil = 0
    failures = 0
    if (timer) clearTimeout(timer)
    timer = null
    timerAt = Infinity
  }

  /** Mark again any page whose render no longer matches what last landed,
      then send what waited. */
  async function boot() {
    if (!closeHooked && deps.onClose) {
      closeHooked = true
      deps.onClose(
        () => brainRecordsOn() && deps.brainOn(),
        () => drain(true)
      )
    }
    restart()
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
      return period !== null && knownOriginPages?.has(`${origin}\u0000${period}`) === false
    },
    drain,
    /* A restore replaced the local copy. What landed before is no guide to
       it: an older backup would read as rules let go, and a mark for a page
       the backup lacks would render retired. So the brain is treated as
       holding nothing: every page the restored copy holds goes again, and a
       page it does not hold is left as the brain has it. */
    async restored() {
      restart()
      const key = deps.brainKey()
      const device = await by()
      const now = deps.now()
      const backup = deps.memory()
      await st().restored(
        refsOf(backup).map((ref) => dirtyRow(key, slugOfRef(ref, device), ref, now, now))
      )
      /* A removal known only to the brain still needs a higher restored mark. */
      knownOriginPages = undefined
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
          void drain(true)
        }
      }
    },
  }
}
