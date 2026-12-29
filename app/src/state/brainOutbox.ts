/* The brain outbox's drain (MEMORY S3), loaded on first use by
   state/brainSync.ts, so none of it is on first paint and none of it loads
   while the switch is off. What it does is described there. */

import { renderRecord, retiredRecord, slugOfRef, stateRecord } from '../adapters/brain/recordRender'
import type { MemRecord } from '../adapters/brain/records'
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

export function createBrainOutbox(deps: BrainSyncDeps): BrainSync {
  let store: OutboxLedger | null = null
  const st = () => (store ??= (deps.openLedger ?? createDexieOutboxLedger)())
  let device: string | null = null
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
      ledger), so it renders the same bytes every time. A log page holds only
      this device's own rows. A row without `by` is this device's, and the
      page says so: an event logged before the device id was known reaches
      the brain with it all the same. */
  function recordFor(
    ref: PageRef,
    device: string,
    markedAt: number,
    retired: Record<string, number> = {}
  ): MemRecord {
    const rows = rowsFor(ref, deps.memory(), device).map((e) => stamped(e, device))
    if (isStateRef(ref))
      return rows[0]
        ? stateRecord(rows[0], device)!
        : retiredRecord(ref.rec, ref.key, retired[refId(ref)] ?? markedAt, device)
    return ref.rec === 'events'
      ? { rec: 'events', period: ref.day, by: device, events: rows }
      : { rec: 'weekly_summary', period: ref.week, by: device, events: rows }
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

  async function drainOnce(all: boolean, gen: number) {
    if (!brainRecordsOn() || !deps.ready() || !deps.brainOn()) return
    const key = deps.brainKey()
    const s = st()
    const device = await by()
    const rows = drainPlan(await s.dirty(key), deps.now(), all)
    if (!rows.length) return
    const landed = new Map((await s.base(key)).map((b) => [b.slug, b.hash]))
    const retired = await s.retiredAt()
    for (const row of rows) {
      /* the switch, the brain or the boot changed under us: stop here */
      if (!brainRecordsOn() || gen !== generation || deps.brainKey() !== key || !deps.brainOn())
        return
      const page = renderRecord(recordFor(row.ref, device, row.markedAt, retired))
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
      await st().putMemory(
        events.map((e) => stamped(e, device)),
        marksFor(deps.brainKey(), device, now)
      )
      await schedule()
    },
    async remove(ids) {
      if (!ids.length) return
      const now = deps.now()
      await st().deleteMemory(ids, marksFor(deps.brainKey(), await by(), now))
      await schedule()
    },
    async fold(events, ids) {
      const now = deps.now()
      const device = await by()
      await st().foldMemory(events, ids, marksFor(deps.brainKey(), device, now))
      await schedule()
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
      await st().restored(
        refsOf(deps.memory()).map((ref) => dirtyRow(key, slugOfRef(ref, device), ref, now, now))
      )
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
