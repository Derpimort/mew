/* Task 151 (reviewer-gate SWEEP 2, finding 3): a pass that is running when
   the store restarts the outbox (a put-back, a restore) reads, merges and
   marks nothing after the restart, and the new generation waits for it to
   leave the lane. Each pass here is held at one step (a slow disk, a slow
   read); the restart lands meanwhile; then the step is let go. The new
   generation is held at its first ledger step, so anything read, merged or
   marked after the restart is the old pass's. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { META_SLUG, RECORD_V, parseRecord, type MemRecord } from '../../adapters/brain/records'
import { dayLogSlug, renderRecord, weekLogSlug } from '../../adapters/brain/recordRender'
import { NO_SYNC_STATE, createMemoryOutboxLedger } from '../../adapters/brain/syncStore'
import type { BrainRecordPage } from '../../adapters/brain/types'
import { isDayEvent, isoWeekKey } from '../../domain/memory'
import type { MemoryEvent } from '../../domain/types'
import { createBrainOutbox } from '../brainOutbox'
import { setBrainRecords } from '../brainSync'

const DAY1 = '2026-12-27'
const DAY2 = '2026-12-28'
const W1 = '2026-12-09'
const W2 = '2026-12-16'
const ME = 'd-a1111111'
const OTHER = 'd-b2222222'
const event = (id: string, by: string, dayKey: string): MemoryEvent => ({
  id,
  ts: 100,
  kind: 'completed',
  dayKey,
  title: id,
  by,
})
const summary = (id: string, dayKey: string): MemoryEvent => ({
  id,
  ts: 100,
  kind: 'weekly_summary',
  dayKey,
  title: id,
  by: ME,
  summary: { completed: 1, rolled: 0, deepMin: 0, restKept: 0, restSkipped: 0, drifts: 0 },
})

const BRAIN_ID = 'one-brain'
const META = renderRecord({ rec: 'meta', format: RECORD_V, brainId: BRAIN_ID, migratedAt: 0 })

type Step = 'read' | 'merge' | 'week' | 'mark' | 'restored' | 'put back' | 'plan'

function deferred() {
  let open!: () => void
  const promise = new Promise<void>((resolve) => (open = resolve))
  return { promise, open }
}

/** What each step did, in order, and the step held next. */
function steps() {
  const log: string[] = []
  const held = new Map<
    Step,
    { skip: number; gate: ReturnType<typeof deferred>; entered: () => void }
  >()
  return {
    log,
    /** the `skip`+1-th `step` from now waits until `open`; `entered`
        resolves when it waits */
    hold(step: Step, skip = 0) {
      const gate = deferred()
      const entered = deferred()
      held.set(step, { skip, gate, entered: entered.open })
      return { open: gate.open, entered: entered.promise }
    },
    async pass(step: Step, what: string) {
      log.push(`${step} ${what}`.trim())
      const h = held.get(step)
      if (!h) return
      if (h.skip-- > 0) return
      held.delete(step)
      h.entered()
      await h.gate.promise
    },
  }
}

function brain(at: ReturnType<typeof steps>) {
  const pages = new Map<string, BrainRecordPage & { updatedAt: string }>()
  let tick = 0
  /* the meta page is read first by every reconcile */
  const meta = { reads: 0 }
  return {
    pages,
    meta,
    async putRecord(page: BrainRecordPage) {
      const updatedAt = new Date(Date.UTC(2026, 0, 1, 0, 0, ++tick)).toISOString()
      pages.set(page.slug, { ...page, updatedAt })
    },
    async restorePage() {},
    async getPage(slug: string) {
      if (slug === META_SLUG) {
        meta.reads++
        return { slug, body: META.body, updatedAt: '2026-01-01T00:00:00.000Z' }
      }
      await at.pass('read', slug)
      const page = pages.get(slug)
      return page ? { ...page } : null
    },
    async listChanged(after?: string) {
      const changed = [...pages.values()]
        .filter((page) => !after || page.updatedAt > after)
        .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt) || a.slug.localeCompare(b.slug))
      return {
        pages: changed.map((page) => ({
          slug: page.slug,
          updatedAt: page.updatedAt,
          deletedAt: null,
        })),
        cursor: changed.at(-1)?.updatedAt ?? after ?? null,
      }
    },
  }
}

function install(initial: MemoryEvent[]) {
  const at = steps()
  const remote = brain(at)
  const disk = new Map(initial.map((e) => [e.id, e]))
  const ledger = createMemoryOutboxLedger({ memory: disk })
  ledger.deviceId = async () => ME
  void ledger.setSyncState('sidecar', { ...NO_SYNC_STATE, brainId: BRAIN_ID })
  const mark = ledger.mark.bind(ledger)
  ledger.mark = async (rows) => {
    await at.pass('mark', rows.map((r) => r.slug).join(','))
    return mark(rows)
  }
  /* the new generation's first ledger step, after the restart */
  const restored = ledger.restored.bind(ledger)
  let failRestored = false
  ledger.restored = async (...args) => {
    await at.pass('restored', '')
    if (!failRestored) return restored(...args)
    failRestored = false
    throw new Error('the ledger did not answer')
  }
  /* the put-back's first ledger read can fail, once */
  let fail = false
  const brought = ledger.brought.bind(ledger)
  ledger.brought = async () => {
    await at.pass('plan', '')
    if (!fail) return brought()
    fail = false
    throw new Error('the ledger did not answer')
  }
  const applyPutBack = ledger.applyPutBack.bind(ledger)
  ledger.applyPutBack = async (p) => {
    await at.pass('put back', '')
    return applyPutBack(p)
  }
  let memory = [...initial]
  const outbox = createBrainOutbox({
    openLedger: () => ledger,
    brain: remote,
    brainKey: () => 'sidecar',
    brainOn: () => true,
    link: () => 'same',
    memory: () => memory,
    /* the store's merge sets memory, then waits on its disk write */
    mergeEvents: async (day, events) => {
      memory = [...memory.filter((e) => !isDayEvent(e) || e.dayKey !== day), ...events]
      await at.pass('merge', `${day} ${events.map((e) => e.id).join(',')}`)
      return true
    },
    mergeSummaries: async (week, events) => {
      const inWeek = (e: MemoryEvent) =>
        e.kind === 'weekly_summary' && isoWeekKey(e.dayKey) === week
      memory = [...memory.filter((e) => !inWeek(e)), ...events]
      await at.pass('week', week)
      return true
    },
    reconciled: async () => {
      at.log.push('reconciled')
    },
    ready: () => true,
    now: () => 1_000,
  })
  return {
    outbox,
    remote,
    at,
    failNext() {
      fail = true
    },
    /** the restore's ledger step fails, once */
    failRestored() {
      failRestored = true
    },
    get memory() {
      return memory
    },
    /** the store's import: memory and disk become `next` */
    set memory(next: MemoryEvent[]) {
      memory = [...next]
      disk.clear()
      for (const e of next) disk.set(e.id, e)
    },
  }
}

const ids = (events: readonly MemoryEvent[]) => events.map((e) => e.id).sort()
/** a few turns of the event loop: every step that is not held runs */
const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0))
}
/** the events on this device's own page for the day, null with no page */
async function pageIds(remote: ReturnType<typeof brain>, day: string) {
  const got = remote.pages.get(dayLogSlug(day, ME))
  const record: MemRecord | null = got ? parseRecord(got.body) : null
  return record?.rec === 'events' ? ids(record.events) : null
}

beforeEach(() => setBrainRecords(true))
afterEach(() => setBrainRecords(false))

describe('task 151: a restart stops the pass that is running', () => {
  it("a put-back mid-pass, in the store's order: the plan waits for the old pass, which merges and marks nothing more; what the put-back set aside stays aside", async () => {
    const mine = event('mine', ME, DAY1)
    const a = install([mine])
    await a.outbox.save([mine])
    await a.outbox.drain(true)
    const before = [...a.memory]
    const was = await a.outbox.times()

    /* the backup brings an event of this device's and one of another's,
       both on Monday; the restore lands them on this device's own page */
    a.memory = [mine, event('own-brought', ME, DAY2), event('theirs', OTHER, DAY2)]
    await a.outbox.restored()
    expect(await pageIds(a.remote, DAY2)).toEqual(['own-brought', 'theirs'])

    /* a pass starts and is held in Sunday's merge (a slow disk) */
    const disk = a.at.hold('merge')
    const pass = a.outbox.drain(true)
    await disk.entered
    expect(a.at.log.at(-1)).toMatch(new RegExp(`^merge ${DAY1}`))

    /* the put-back taps through, as the store runs it: the plan, then the
       snapshot's import once the plan is in, then the ledger's part */
    const from = a.at.log.length
    let planned = false
    const plan = a.outbox.planPutBack('pb-151', before, was).then(() => (planned = true))
    const imported = plan.then(async () => {
      a.memory = before
      await a.outbox.putBackImported()
    })
    await settle()
    /* the plan waits for the old pass to leave */
    expect(planned).toBe(false)
    expect(a.at.log.slice(from)).toEqual([])

    /* IndexedDB lets the slow write go before any later transaction: the
       old pass stops at its next step, and nothing it read lands */
    disk.open()
    await pass
    await imported
    await settle()
    /* the plan reads the ledger only once the old pass has left */
    expect(a.at.log.slice(from)).toEqual(['plan'])
    expect(ids(a.memory)).toEqual(['mine'])

    /* the ledger's part, then the new generation reads, merges and sends:
       the put-back's events stay set aside, on this device and on its page */
    await a.outbox.finishPutBack()
    expect(a.at.log.slice(from)).toContain('put back')
    expect(ids(a.memory)).toEqual(['mine'])
    await a.outbox.drain(true)
    expect(ids(a.memory)).toEqual(['mine'])
    expect(await pageIds(a.remote, DAY2)).toEqual([])
  })

  it("a restore mid-pass, in the store's order: quiesce waits for the old pass, which merges and marks nothing more", async () => {
    const mine = event('mine', ME, DAY1)
    const later = event('later', ME, DAY2)
    const a = install([mine, later])
    await a.outbox.save([mine, later])
    await a.outbox.drain(true)
    expect(await pageIds(a.remote, DAY2)).toEqual(['later'])

    const disk = a.at.hold('merge')
    const pass = a.outbox.drain(true)
    await disk.entered

    /* a backup without Monday's event is restored, as the store runs it:
       quiesce, the import, then restored() */
    const from = a.at.log.length
    let quiet = false
    const quiesced = a.outbox.quiesce().then(() => (quiet = true))
    const imported = quiesced.then(() => {
      a.memory = [mine]
    })
    await settle()
    expect(quiet).toBe(false)
    expect(a.at.log.slice(from)).toEqual([])

    disk.open()
    await pass
    await imported
    await settle()
    expect(a.at.log.slice(from)).toEqual([])
    expect(ids(a.memory)).toEqual(['mine'])
    /* the restore's own pass is the first step after the import */
    await a.outbox.restored()
    expect(a.at.log.slice(from)[0]).toBe('restored')
  })

  it('a restore mid-pass with no quiesce first: the old pass merges and marks nothing after the restart', async () => {
    const mine = event('mine', ME, DAY1)
    const later = event('later', ME, DAY2)
    const a = install([mine, later])
    await a.outbox.save([mine, later])
    await a.outbox.drain(true)
    expect(await pageIds(a.remote, DAY2)).toEqual(['later'])

    const disk = a.at.hold('merge')
    const pass = a.outbox.drain(true)
    await disk.entered

    /* a backup without Monday's event is restored meanwhile */
    const from = a.at.log.length
    const ledger = a.at.hold('restored')
    a.memory = [mine]
    const restore = a.outbox.restored()
    await settle()
    expect(a.at.log.slice(from)).toEqual([])

    disk.open()
    await pass
    await ledger.entered
    expect(a.at.log.slice(from)).toEqual(['restored'])
    expect(ids(a.memory)).toEqual(['mine'])
    ledger.open()
    await restore
  })

  /* One pass through every kind of step: two pages read (another device's
     Sunday and Monday), two days merged, each with its mark due, and two
     weeks merged, each with its mark due, then the backup. Wherever the
     restart lands, nothing after it is the old pass's. */
  const SEQUENCE: [Step, number][] = [
    ['read', 0],
    ['read', 1],
    ['merge', 0],
    ['mark', 0],
    ['merge', 1],
    ['mark', 1],
    ['week', 0],
    ['mark', 2],
    ['week', 1],
    ['mark', 3],
  ]
  it.each(SEQUENCE)('a restart while %s #%i waits: nothing after it', async (step, nth) => {
    const memory = [
      event('sunday', ME, DAY1),
      event('monday', ME, DAY2),
      summary('week-one', W1),
      summary('week-two', W2),
    ]
    const a = install(memory)
    for (const [day, id] of [
      [DAY1, 'their-sunday'],
      [DAY2, 'their-monday'],
    ])
      await a.remote.putRecord(
        renderRecord({
          rec: 'events',
          period: day,
          by: OTHER,
          events: [event(id, OTHER, day)],
          marks: [],
        })
      )

    /* the pass's steps, as they run with nothing held */
    const whole = install(memory)
    for (const [key, page] of a.remote.pages) whole.remote.pages.set(key, page)
    await whole.outbox.drain(true)
    const order = whole.at.log.filter((l) => !l.startsWith('restored'))
    expect(order).toEqual([
      `read ${dayLogSlug(DAY1, OTHER)}`,
      `read ${dayLogSlug(DAY2, OTHER)}`,
      `merge ${DAY1} sunday,their-sunday`,
      `mark ${dayLogSlug(DAY1, ME)}`,
      `merge ${DAY2} monday,their-monday`,
      `mark ${dayLogSlug(DAY2, ME)}`,
      `week ${isoWeekKey(W1)}`,
      `mark ${weekLogSlug(isoWeekKey(W1), ME)}`,
      `week ${isoWeekKey(W2)}`,
      `mark ${weekLogSlug(isoWeekKey(W2), ME)}`,
      'reconciled',
    ])

    /* the same pass, held at the step, and a restore lands meanwhile */
    const last = a.at.hold(step, nth)
    const pass = a.outbox.drain(true)
    await last.entered
    const from = a.at.log.length
    const ledger = a.at.hold('restored')
    const restore = a.outbox.restored()
    await settle()
    expect(a.at.log.slice(from)).toEqual([])
    last.open()
    await pass
    await ledger.entered
    expect(a.at.log.slice(from)).toEqual(['restored'])
    ledger.open()
    await restore
  })
})

describe('task 151: while an import is under way, no pass starts', () => {
  /** an install with another device's Monday page on the brain, which any
      pass reads */
  async function withTheirs() {
    const mine = event('mine', ME, DAY1)
    const a = install([mine])
    await a.outbox.save([mine])
    await a.outbox.drain(true)
    await a.remote.putRecord(
      renderRecord({
        rec: 'events',
        period: DAY2,
        by: OTHER,
        events: [event('their-monday', OTHER, DAY2)],
        marks: [],
      })
    )
    return a
  }
  const reads = (a: ReturnType<typeof install>, from: number) =>
    a.at.log.slice(from).filter((l) => l.startsWith('read'))

  it('after quiesce, a drain and a reconcile read nothing; restored() lets the next pass read', async () => {
    const a = await withTheirs()
    await a.outbox.quiesce()
    const from = a.at.log.length
    const metaReads = a.remote.meta.reads
    await a.outbox.drain(true)
    await a.outbox.reconcile()
    expect(reads(a, from)).toEqual([])
    expect(a.remote.meta.reads).toBe(metaReads)
    await a.outbox.restored()
    await a.outbox.drain(true)
    expect(reads(a, from)).toContain(`read ${dayLogSlug(DAY2, OTHER)}`)
    expect(ids(a.memory)).toEqual(['mine', 'their-monday'])
  })

  it("restored() holds passes until the ledger has dated the backup's pages", async () => {
    const a = await withTheirs()
    await a.outbox.quiesce()
    const from = a.at.log.length
    const metaReads = a.remote.meta.reads
    const ledger = a.at.hold('restored')
    const done = a.outbox.restored()
    await ledger.entered
    /* the tick or a window focus, while the ledger write is out */
    await a.outbox.reconcile()
    await a.outbox.drain(true)
    expect(reads(a, from)).toEqual([])
    expect(a.remote.meta.reads).toBe(metaReads)
    ledger.open()
    await done
    expect(reads(a, from)).toContain(`read ${dayLogSlug(DAY2, OTHER)}`)
    expect(ids(a.memory)).toEqual(['mine', 'their-monday'])
  })

  it('a restore whose ledger step fails keeps passes held', async () => {
    const a = await withTheirs()
    await a.outbox.quiesce()
    a.failRestored()
    await expect(a.outbox.restored()).rejects.toThrow('the ledger did not answer')
    const from = a.at.log.length
    await a.outbox.reconcile()
    await a.outbox.drain(true)
    expect(reads(a, from)).toEqual([])
  })

  it('an import that does not land: resume() lets the next pass read', async () => {
    const a = await withTheirs()
    await a.outbox.quiesce()
    const from = a.at.log.length
    await a.outbox.resume()
    expect(reads(a, from)).toContain(`read ${dayLogSlug(DAY2, OTHER)}`)
    expect(ids(a.memory)).toEqual(['mine', 'their-monday'])
  })

  it('a planned put-back holds passes until it is let go; a plan that fails lets them go at once', async () => {
    const a = await withTheirs()
    const before = [...a.memory]
    const was = await a.outbox.times()
    /* a drain that comes while the plan reads the ledger reads nothing */
    const reading = a.at.hold('plan')
    const plan = a.outbox.planPutBack('pb-drop', before, was)
    await reading.entered
    const from = a.at.log.length
    await a.outbox.drain(true)
    expect(reads(a, from)).toEqual([])
    reading.open()
    await plan
    await a.outbox.drain(true)
    expect(reads(a, from)).toEqual([])
    await a.outbox.dropPutBack()
    expect(reads(a, from)).toContain(`read ${dayLogSlug(DAY2, OTHER)}`)
    expect(ids(a.memory)).toEqual(['mine', 'their-monday'])

    const b = await withTheirs()
    b.failNext()
    await expect(
      b.outbox.planPutBack('pb-fail', [...b.memory], await b.outbox.times())
    ).rejects.toThrow('the ledger did not answer')
    const at = b.at.log.length
    await b.outbox.drain(true)
    expect(reads(b, at)).toContain(`read ${dayLogSlug(DAY2, OTHER)}`)
    expect(ids(b.memory)).toEqual(['mine', 'their-monday'])
  })
})
