import { beforeEach, afterEach, describe, expect, it } from 'vitest'
import {
  mergedEvents,
  parseRecord,
  type EventMark,
  type MemRecord,
} from '../../adapters/brain/records'
import { dayLogSlug, renderRecord } from '../../adapters/brain/recordRender'
import { createMemoryOutboxLedger } from '../../adapters/brain/syncStore'
import type { BrainRecordPage } from '../../adapters/brain/types'
import { isDayEvent } from '../../domain/memory'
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

function sharedBrain() {
  const pages = new Map<string, BrainRecordPage>()
  let puts = 0
  return {
    pages,
    get puts() {
      return puts
    },
    async putRecord(page: BrainRecordPage) {
      puts++
      pages.set(page.slug, page)
    },
    async getPage(slug: string) {
      const page = pages.get(slug)
      return page ? { ...page, updatedAt: '2026-12-29T00:00:00.000Z' } : null
    },
    async listChanged() {
      return {
        pages: [...pages.keys()].sort().map((slug) => ({
          slug,
          updatedAt: '2026-12-29T00:00:00.000Z',
          deletedAt: null,
        })),
        cursor: null,
      }
    },
    async seed(record: MemRecord) {
      await this.putRecord(renderRecord(record))
    },
  }
}

type Remote = ReturnType<typeof sharedBrain>

function install(remote: Remote, id: string, initial: MemoryEvent[] = []) {
  const disk = new Map(initial.map((event) => [event.id, event]))
  const ledger = createMemoryOutboxLedger({ memory: disk })
  ledger.deviceId = async () => id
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
    drain() {
      return outbox.drain(true)
    },
  }
}

async function page(remote: Remote, day: string, by: string): Promise<MemRecord | null> {
  const got = await remote.getPage(dayLogSlug(day, by))
  return got ? parseRecord(got.body) : null
}

beforeEach(() => setBrainRecords(true))
afterEach(() => setBrainRecords(false))

describe('MEMORY S5b — merged event days', () => {
  it("a restored backup's events from another device are adopted", async () => {
    const remote = sharedBrain()
    const old = [event('one', 'd-old'), event('two', 'd-old', OTHER_DAY)]
    const fresh = install(remote, 'd-new')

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
    const fresh = install(remote, 'd-new')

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
    const fresh = install(remote, 'd-new')

    await fresh.save([foreign])
    await fresh.drain()

    expect(await page(remote, DAY, 'd-new')).toMatchObject({ events: [foreign] })
    expect(mergedEvents([await page(remote, DAY, 'd-new')])).toEqual([foreign])
  })

  it("removing another device's event writes a removal mark", async () => {
    const remote = sharedBrain()
    const original = event('shared', 'd-origin')
    await remote.seed({ rec: 'events', period: DAY, by: 'd-origin', events: [original] })
    const origin = install(remote, 'd-origin', [original])
    const remover = install(remote, 'd-remover', [original])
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
    const origin = install(remote, 'd-origin', [original])
    const undoer = install(remote, 'd-undoer', [original])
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
