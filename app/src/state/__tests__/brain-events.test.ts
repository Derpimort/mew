import { beforeEach, afterEach, describe, expect, it } from 'vitest'
import {
  META_SLUG,
  RECORD_V,
  mergedEvents,
  parseRecord,
  type EventMark,
  type MemRecord,
} from '../../adapters/brain/records'
import { dayLogSlug, renderRecord, weekLogSlug } from '../../adapters/brain/recordRender'
import { NO_SYNC_STATE, createMemoryOutboxLedger } from '../../adapters/brain/syncStore'
import type { BrainRecordPage } from '../../adapters/brain/types'
import { consolidate, isDayEvent, isoWeekKey } from '../../domain/memory'
import type { MemoryEvent } from '../../domain/types'
import { createBrainOutbox } from '../brainOutbox'
import { setBrainRecords } from '../brainSync'

const DAY = '2026-12-29'
const OTHER_DAY = '2026-12-30'
const event = (id: string, by: string, dayKey = DAY): MemoryEvent => ({
  id,
  ts: 100,
  kind: 'completed',
  dayKey,
  title: id,
  by,
})

/* a brain MEW has moved into (MEMORY S6): it holds mew/meta */
const BRAIN_ID = 'shared-brain'
const META = renderRecord({ rec: 'meta', format: RECORD_V, brainId: BRAIN_ID, migratedAt: 0 })

function sharedBrain() {
  const pages = new Map<string, BrainRecordPage & { updatedAt: string }>()
  let puts = 0
  let lists = 0
  let reads = 0
  let tick = 0
  const failReads = new Set<string>()
  return {
    pages,
    failReads,
    failList: false,
    get puts() {
      return puts
    },
    get lists() {
      return lists
    },
    get reads() {
      return reads
    },
    async putRecord(page: BrainRecordPage) {
      puts++
      const updatedAt = new Date(Date.UTC(2026, 0, 1, 0, 0, ++tick)).toISOString()
      pages.set(page.slug, { ...page, updatedAt })
    },
    async restorePage() {},
    async getPage(slug: string) {
      if (slug === META_SLUG)
        return { slug, body: META.body, updatedAt: '2026-01-01T00:00:00.000Z' }
      reads++
      if (failReads.has(slug)) throw new Error(`read failed: ${slug}`)
      const page = pages.get(slug)
      return page ? { ...page } : null
    },
    async listChanged(after?: string) {
      lists++
      if (this.failList) throw new Error('list failed')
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
    async seed(record: MemRecord) {
      await this.putRecord(renderRecord(record))
    },
  }
}

type Remote = ReturnType<typeof sharedBrain>

function createInstall(remote: Remote, id: string, initial: MemoryEvent[] = []) {
  const disk = new Map(initial.map((event) => [event.id, event]))
  const ledger = createMemoryOutboxLedger({ memory: disk })
  ledger.deviceId = async () => id
  /* an install that has read the brain's mew/meta, as after its first
     launch: S6 sends pages only to a brain whose meta it has read */
  void ledger.setSyncState('sidecar', { ...NO_SYNC_STATE, brainId: BRAIN_ID })
  let memory = [...initial]
  let clock = 1_000
  const outbox = createBrainOutbox({
    openLedger: () => ledger,
    brain: remote,
    brainKey: () => 'sidecar',
    brainOn: () => true,
    link: () => 'same',
    memory: () => memory,
    mergeEvents: async (day, events) => {
      memory = [...memory.filter((event) => !isDayEvent(event) || event.dayKey !== day), ...events]
      const kept = new Set(events.map((event) => event.id))
      for (const [key, old] of disk)
        if (isDayEvent(old) && old.dayKey === day && !kept.has(key)) disk.delete(key)
      for (const event of events) disk.set(event.id, event)
      return true
    },
    mergeSummaries: async (week, events) => {
      const inWeek = (event: MemoryEvent) =>
        event.kind === 'weekly_summary' && isoWeekKey(event.dayKey) === week
      memory = [...memory.filter((event) => !inWeek(event)), ...events]
      const kept = new Set(events.map((event) => event.id))
      for (const [key, old] of disk) if (inWeek(old) && !kept.has(key)) disk.delete(key)
      for (const event of events) disk.set(event.id, event)
      return true
    },
    ready: () => true,
    now: () => clock,
  })
  return {
    outbox,
    get memory() {
      return memory
    },
    day(day = DAY) {
      return memory.filter((event) => isDayEvent(event) && event.dayKey === day)
    },
    marks() {
      return ledger.eventMarks()
    },
    async save(events: MemoryEvent[]) {
      const ids = new Set(events.map((event) => event.id))
      memory = [...memory.filter((event) => !ids.has(event.id)), ...events]
      await outbox.save(events)
    },
    async remove(id: string, at = 10) {
      clock = at
      memory = memory.filter((event) => event.id !== id)
      await outbox.remove([id])
    },
    async restore(backup: MemoryEvent[]) {
      memory = [...backup]
      disk.clear()
      for (const event of backup) disk.set(event.id, event)
      await outbox.restored()
    },
    async fold(today: Date) {
      const result = consolidate(
        memory,
        today,
        () => {
          throw new Error('summary ids are deterministic')
        },
        id,
        outbox.canFold
      )
      if (!result.removedIds.length) return
      memory = result.kept
      await outbox.fold(result.summaries, result.removedIds)
    },
    drain() {
      return outbox.drain(true)
    },
  }
}

async function page(remote: Remote, day: string, by: string): Promise<MemRecord | null> {
  const got = await remote.getPage(dayLogSlug(day, by))
  return got ? parseRecord(got.body) : null
}

function completedTotal(memory: MemoryEvent[], week: string): number {
  return memory.reduce(
    (total, event) =>
      total +
      (isoWeekKey(event.dayKey) !== week
        ? 0
        : event.kind === 'completed'
          ? 1
          : event.kind === 'weekly_summary'
            ? (event.summary?.completed ?? 0)
            : 0),
    0
  )
}

beforeEach(() => setBrainRecords(true))
afterEach(() => setBrainRecords(false))

describe('MEMORY S5b — merged event days', () => {
  it("a restored backup's events from another device are adopted", async () => {
    const remote = sharedBrain()
    const old = [event('one', 'd-old'), event('two', 'd-old', OTHER_DAY)]
    const fresh = createInstall(remote, 'd-new')

    await fresh.restore(old)

    expect(await page(remote, DAY, 'd-new')).toMatchObject({ events: [old[0]] })
    expect(await page(remote, OTHER_DAY, 'd-new')).toMatchObject({ events: [old[1]] })
    const puts = remote.puts
    await fresh.drain()
    expect(remote.puts).toBe(puts)
  })

  it('adoption is per day', async () => {
    const remote = sharedBrain()
    const synced = event('synced', 'd-old')
    const unsynced = event('unsynced', 'd-old', OTHER_DAY)
    await remote.seed({ rec: 'events', period: DAY, by: 'd-old', events: [synced] })
    const fresh = createInstall(remote, 'd-new')

    await fresh.restore([synced, unsynced])

    expect(await page(remote, DAY, 'd-new')).toMatchObject({ events: [] })
    expect(await page(remote, OTHER_DAY, 'd-new')).toMatchObject({ events: [unsynced] })
    expect(
      mergedEvents([await page(remote, DAY, 'd-old'), await page(remote, DAY, 'd-new')])
    ).toEqual([synced])
  })

  it('adoption adds to an existing emptied page without reviving its removal', async () => {
    const remote = sharedBrain()
    const old = event('old', 'd-new')
    const foreign = event('foreign', 'd-origin-offline')
    const removal: EventMark = {
      id: old.id,
      day: DAY,
      by: 'd-new',
      revision: 1,
      state: 'removed',
    }
    await remote.seed({ rec: 'events', period: DAY, by: 'd-new', events: [], marks: [removal] })
    const fresh = createInstall(remote, 'd-new')

    await fresh.save([foreign])
    await fresh.drain()

    expect(await page(remote, DAY, 'd-new')).toMatchObject({ events: [foreign] })
    expect(mergedEvents([await page(remote, DAY, 'd-new')])).toEqual([foreign])
  })

  it("removing another device's event writes a removal mark", async () => {
    const remote = sharedBrain()
    const original = event('shared', 'd-origin')
    await remote.seed({ rec: 'events', period: DAY, by: 'd-origin', events: [original] })
    const origin = createInstall(remote, 'd-origin', [original])
    const remover = createInstall(remote, 'd-remover', [original])
    await remover.drain()

    await remover.remove(original.id, 1) // remover's clock is behind the origin's
    await remover.drain()
    const marked = (await page(remote, DAY, 'd-remover')) as MemRecord & { marks: EventMark[] }
    expect(marked.marks).toMatchObject([
      { id: original.id, by: 'd-remover', revision: 1, state: 'removed' },
    ])
    expect(mergedEvents([await page(remote, DAY, 'd-origin'), marked])).toEqual([])

    await origin.drain()
    expect(origin.day()).toEqual([])
  })

  it('undo of a removal brings the event back on both', async () => {
    const remote = sharedBrain()
    const original = event('shared', 'd-origin')
    await remote.seed({ rec: 'events', period: DAY, by: 'd-origin', events: [original] })
    const origin = createInstall(remote, 'd-origin', [original])
    const undoer = createInstall(remote, 'd-undoer', [original])
    await undoer.drain()
    await undoer.remove(original.id)
    await undoer.drain()
    await origin.drain()
    expect(origin.day()).toEqual([])

    await undoer.save([original])
    await undoer.drain()
    expect(await page(remote, DAY, 'd-undoer')).toMatchObject({ events: [original] })
    await origin.drain()

    expect(origin.day()).toEqual([original])
    expect(await page(remote, DAY, 'd-origin')).toMatchObject({ events: [original] })
  })
})

describe('MEMORY S5b — cursor-based log reads', () => {
  it('an unchanged brain costs one list call and zero page reads', async () => {
    const remote = sharedBrain()
    const own = event('own', 'd-own')
    const install = createInstall(remote, 'd-own', [own])

    await install.drain()
    await install.drain()
    const lists = remote.lists
    const reads = remote.reads
    await install.drain()

    expect(remote.lists).toBe(lists + 1)
    expect(remote.reads).toBe(reads)
  })

  it('a failed remote read still lets dirty pages go out', async () => {
    const remote = sharedBrain()
    const foreign = event('foreign', 'd-origin')
    await remote.seed({ rec: 'events', period: DAY, by: 'd-origin', events: [foreign] })
    remote.failReads.add(dayLogSlug(DAY, 'd-origin'))
    const own = event('own', 'd-own')
    const install = createInstall(remote, 'd-own', [own])

    await install.drain()

    expect(await page(remote, DAY, 'd-own')).toMatchObject({ events: [own] })
    remote.failReads.clear()
    await install.drain()
    expect(install.day()).toEqual([foreign, own])
  })

  it('a failed list keeps the last adoption context for a dirty put', async () => {
    const remote = sharedBrain()
    const first = event('first', 'd-retired')
    const second = event('second', 'd-retired')
    const install = createInstall(remote, 'd-new', [first])
    await install.drain()
    await install.save([second])
    remote.failList = true

    await install.drain()

    expect(await page(remote, DAY, 'd-new')).toMatchObject({ events: [first, second] })
    expect(install.outbox.canFold(first)).toBe(false)
  })
})

const OLD_DAY = '2026-03-25'
const OLD_WEEK = '2026-w13'
const nights = [new Date(2026, 5, 10), new Date(2026, 5, 11), new Date(2026, 5, 12)]

describe('MEMORY S5b — folds preserve the merged week', () => {
  it('one device, four nights: a folded week keeps its first-night total', async () => {
    const remote = sharedBrain()
    const install = createInstall(remote, 'd-a')
    await install.save([event('a1', 'd-a', OLD_DAY), event('a2', 'd-a', OLD_DAY)])
    await install.drain()

    for (const night of [...nights, new Date(2026, 5, 13)]) {
      await install.fold(night)
      await install.drain()
      expect(completedTotal(install.memory, OLD_WEEK)).toBe(2)
    }

    expect(install.memory.filter((event) => event.kind === 'weekly_summary')).toHaveLength(1)
    expect(install.memory.find((event) => event.kind === 'weekly_summary')?.summary).toMatchObject({
      completed: 2,
    })
    expect(await install.marks()).toMatchObject([
      { id: 'a1', revision: 1, state: 'removed' },
      { id: 'a2', revision: 1, state: 'removed' },
    ])
  })

  it('the other device folds first without absorbing the origin rows', async () => {
    const remote = sharedBrain()
    const a = createInstall(remote, 'd-a')
    const b = createInstall(remote, 'd-b')
    await a.save([event('a1', 'd-a', OLD_DAY), event('a2', 'd-a', OLD_DAY)])
    await a.drain()
    await b.drain()

    await b.fold(nights[0])
    await b.drain()
    expect(completedTotal(b.memory, OLD_WEEK)).toBe(2)
    expect(b.memory.some((event) => event.kind === 'weekly_summary')).toBe(false)
    expect(await page(remote, OLD_DAY, 'd-a')).toMatchObject({
      events: [expect.objectContaining({ id: 'a1' }), expect.objectContaining({ id: 'a2' })],
    })

    await a.fold(nights[0])
    await a.drain()
    await b.drain()
    expect(completedTotal(a.memory, OLD_WEEK)).toBe(2)
    expect(completedTotal(b.memory, OLD_WEEK)).toBe(2)
  })

  it('an adopter folds once and a later adopter starts from its summary', async () => {
    const remote = sharedBrain()
    const x = createInstall(remote, 'd-x', [
      event('old1', 'd-retired', OLD_DAY),
      event('old2', 'd-retired', OLD_DAY),
    ])
    await x.drain()
    await x.fold(nights[0])
    await x.drain()

    const y = createInstall(remote, 'd-y')
    await y.drain()
    expect(completedTotal(y.memory, OLD_WEEK)).toBe(2)
    expect(y.day(OLD_DAY)).toEqual([])
    await y.fold(nights[1])
    await y.drain()
    expect(completedTotal(y.memory, OLD_WEEK)).toBe(2)

    await y.save([event('old3', 'd-retired', '2026-03-26')])
    await y.fold(nights[2])
    await y.drain()
    await x.drain()
    expect(completedTotal(y.memory, OLD_WEEK)).toBe(3)
    expect(completedTotal(x.memory, OLD_WEEK)).toBe(3)
  })

  const orders = [
    ['A.drain', 'B.drain', 'A.fold', 'B.fold', 'A.drain', 'B.drain'],
    ['A.fold', 'B.fold', 'B.drain', 'A.drain', 'B.drain', 'A.drain'],
    ['B.fold', 'B.drain', 'A.fold', 'A.drain', 'B.drain', 'A.drain'],
  ]
  it.each(orders)('two devices, three nights: %s', async (...order) => {
    const remote = sharedBrain()
    const a = createInstall(remote, 'd-a')
    const b = createInstall(remote, 'd-b')
    await a.save([event('a0', 'd-a', OLD_DAY)])
    await b.save([event('b0', 'd-b', OLD_DAY)])
    await a.drain()
    await b.drain()
    await b.remove('b0')

    for (const [night, date] of nights.entries()) {
      if (night) {
        await a.save([event(`a${night}`, 'd-a', OLD_DAY)])
        await b.save([event(`b${night}`, 'd-b', OLD_DAY)])
      }
      for (const action of order) {
        const install = action.startsWith('A.') ? a : b
        if (action.endsWith('.fold')) await install.fold(date)
        else await install.drain()
      }
    }
    await a.drain()
    await b.drain()
    await a.drain()
    await b.drain()

    expect(completedTotal(a.memory, OLD_WEEK)).toBe(5)
    expect(completedTotal(b.memory, OLD_WEEK)).toBe(5)
  })
})

describe('MEMORY S5b — revision sequences through device actions', () => {
  it('remove, undo and remove again advances the revision each time', async () => {
    const remote = sharedBrain()
    const original = event('shared', 'd-a')
    await remote.seed({ rec: 'events', period: DAY, by: 'd-a', events: [original] })
    const a = createInstall(remote, 'd-a', [original])
    await a.drain()

    await a.remove(original.id)
    await a.drain()
    await a.save([original])
    await a.drain()
    expect(a.day()).toEqual([original])
    await a.remove(original.id)
    await a.drain()

    expect(a.day()).toEqual([])
    expect(await a.marks()).toMatchObject([
      { id: original.id, by: 'd-a', revision: 1, state: 'removed' },
      { id: original.id, by: 'd-a', revision: 2, state: 'restored' },
      { id: original.id, by: 'd-a', revision: 3, state: 'removed' },
    ])
  })

  it('two concurrent removals keep the event removed', async () => {
    const remote = sharedBrain()
    const original = event('shared', 'd-a')
    await remote.seed({ rec: 'events', period: DAY, by: 'd-a', events: [original] })
    const a = createInstall(remote, 'd-a', [original])
    const b = createInstall(remote, 'd-b', [original])
    await a.drain()
    await b.drain()

    await a.remove(original.id)
    await b.remove(original.id)
    await a.drain()
    await b.drain()
    await a.drain()
    await b.drain()

    expect(a.day()).toEqual([])
    expect(b.day()).toEqual([])
    expect(await a.marks()).toMatchObject([
      { by: 'd-a', revision: 1, state: 'removed' },
      { by: 'd-b', revision: 1, state: 'removed' },
    ])
    expect(await b.marks()).toMatchObject([
      { by: 'd-a', revision: 1, state: 'removed' },
      { by: 'd-b', revision: 1, state: 'removed' },
    ])
  })

  it('an offline revision-1 removal loses to a restore, then a fresh removal wins', async () => {
    const remote = sharedBrain()
    const original = event('shared', 'd-a')
    await remote.seed({ rec: 'events', period: DAY, by: 'd-a', events: [original] })
    const a = createInstall(remote, 'd-a', [original])
    const b = createInstall(remote, 'd-b', [original])
    await a.drain()
    await b.drain()

    await a.remove(original.id)
    await a.save([original])
    await a.drain()
    await b.remove(original.id)
    await b.drain()
    expect(b.day()).toEqual([original])

    await b.remove(original.id)
    await b.drain()
    await a.drain()
    expect(a.day()).toEqual([])
    expect(b.day()).toEqual([])
    expect(await b.marks()).toMatchObject([
      { by: 'd-a', revision: 1, state: 'removed' },
      { by: 'd-b', revision: 1, state: 'removed' },
      { by: 'd-a', revision: 2, state: 'restored' },
      { by: 'd-b', revision: 3, state: 'removed' },
    ])
  })
})

describe("SEC 1 — another device's page never makes a row this device's own", () => {
  it("an owner-device 'by' on a foreign row is not republished", async () => {
    const remote = sharedBrain()
    /* a page under another id names this device as the origin of a row it never made */
    await remote.seed({
      rec: 'events',
      period: DAY,
      by: 'd-x',
      events: [event('x1', 'd-x'), event('forged', 'd-a')],
    })
    const a = createInstall(remote, 'd-a')
    await a.save([event('a1', 'd-a')])
    await a.drain()
    await a.drain()
    await a.save([event('a2', 'd-a')])
    await a.drain()

    expect(a.memory.map((e) => e.id).sort()).toEqual(['a1', 'a2', 'x1'])
    const own = await page(remote, DAY, 'd-a')
    expect(own?.rec === 'events' && own.events.map((e) => e.id)).toEqual(['a1', 'a2'])
  })

  it('a row this device holds stays one row when another device carries it too', async () => {
    const remote = sharedBrain()
    const mine = event('a1', 'd-a')
    await remote.seed({ rec: 'events', period: DAY, by: 'd-x', events: [mine, event('x1', 'd-x')] })
    const a = createInstall(remote, 'd-a', [mine])
    await a.drain()
    await a.drain()
    expect(
      a
        .day()
        .map((e) => e.id)
        .sort()
    ).toEqual(['a1', 'x1'])
    const own = await page(remote, DAY, 'd-a')
    expect(own?.rec === 'events' && own.events).toEqual([mine])
  })

  it('the origin reads the week an adopter folded for it (FOLD RULES i)', async () => {
    const remote = sharedBrain()
    const rows = [event('old1', 'd-a', OLD_DAY), event('old2', 'd-a', OLD_DAY)]
    /* the adopter has the origin's rows (from its backup) before the origin syncs */
    const x = createInstall(remote, 'd-x', rows)
    await x.drain()
    await x.fold(nights[0])
    await x.drain()

    const a = createInstall(remote, 'd-a', rows)
    await a.drain()
    await a.drain()
    expect(a.day(OLD_DAY)).toEqual([])
    expect(a.memory.map((e) => e.id)).toEqual([`ws:${OLD_WEEK}:d-a`])
    expect(completedTotal(a.memory, OLD_WEEK)).toBe(2)
  })

  it('a summary under this id on a foreign week page joins only while this device has no page for that week', async () => {
    const remote = sharedBrain()
    const a = createInstall(remote, 'd-a')
    await a.save([event('a1', 'd-a', OLD_DAY)])
    await a.drain()
    await a.fold(nights[0])
    await a.drain()
    expect(completedTotal(a.memory, OLD_WEEK)).toBe(1)

    const forged: MemoryEvent = {
      id: `ws:${OLD_WEEK}:d-a-forged`,
      ts: 100,
      kind: 'weekly_summary',
      dayKey: OLD_DAY,
      by: 'd-a',
      foldedAt: 5_000,
      summary: { completed: 9, rolled: 0, deepMin: 0, restKept: 0, restSkipped: 0, drifts: 0 },
    }
    await remote.seed({ rec: 'weekly_summary', period: OLD_WEEK, by: 'd-x', events: [forged] })
    await a.drain()
    await a.save([event('a2', 'd-a', OLD_DAY)])
    await a.fold(nights[1])
    await a.drain()

    expect(completedTotal(a.memory, OLD_WEEK)).toBe(2)
    const week = await remote.getPage(weekLogSlug(OLD_WEEK, 'd-a'))
    const own = week ? parseRecord(week.body) : null
    expect(own?.rec === 'weekly_summary' && own.events.map((e) => e.id)).toEqual([
      `ws:${OLD_WEEK}:d-a`,
    ])
  })
})
