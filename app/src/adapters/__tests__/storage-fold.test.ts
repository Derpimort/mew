import 'fake-indexeddb/auto'
import { createDexieStorage, MewDb } from '../storage'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { consolidate } from '../../domain/memory'
import type { MemoryEvent } from '../../domain/types'
import type { BrainSyncStore } from '../brain/syncStore'
import type { StoragePort } from '../storage-port'

const legacy: MemoryEvent = {
  id: 'uid-1',
  ts: 1,
  kind: 'weekly_summary',
  dayKey: '2026-03-25',
  summary: { completed: 2, rolled: 0, deepMin: 60, restKept: 0, restSkipped: 0, drifts: 0 },
}
const raw = (id: string, dayKey: string, ts: number): MemoryEvent => ({
  id,
  ts,
  kind: 'completed',
  dayKey,
  plannedMin: 30,
  deep: true,
})
const noRandomId = () => 'unused'

let store: StoragePort & BrainSyncStore

beforeEach(async () => {
  store = createDexieStorage()
  await store.wipe()
})
afterEach(() => vi.restoreAllMocks())

describe('atomic weekly folds', () => {
  it('an upgraded profile keeps rc2 totals through repeated reload-and-fold cycles', async () => {
    await store.putMemory([legacy, raw('c3', '2026-03-26', 3)])

    for (const [date, extra] of [
      [new Date(2026, 5, 10), null],
      [new Date(2026, 5, 11), raw('c4', '2026-03-27', 4)],
      [new Date(2026, 5, 12), null],
    ] as const) {
      if (extra) await store.putMemory([extra])
      const loaded = await store.load()
      const result = consolidate(loaded.memory, date, noRandomId)
      await store.foldMemory!(result.summaries, result.removedIds)
    }

    const final = (await store.load()).memory
    expect(final).toHaveLength(1)
    expect(final[0].id).toBe('ws:2026-w13:local')
    expect(final[0].summary).toMatchObject({ completed: 4, deepMin: 120 })
  })

  it('a failure between save and remove leaves the totals unchanged', async () => {
    const open = vi.spyOn(MewDb.prototype, 'open')
    store = createDexieStorage()
    await store.putMemory([legacy, raw('c3', '2026-03-26', 3)])
    const before = (await store.load()).memory
    const result = consolidate(before, new Date(2026, 5, 10), noRandomId)
    const db = open.mock.instances[0] as MewDb
    vi.spyOn(db.memory, 'bulkDelete').mockImplementation(() => {
      throw new Error('injected delete failure')
    })

    await expect(store.foldMemory!(result.summaries, result.removedIds)).rejects.toThrow(
      'injected delete failure'
    )
    expect((await store.load()).memory).toEqual(before)

    vi.restoreAllMocks()
    await store.foldMemory!(result.summaries, result.removedIds)
    const final = (await store.load()).memory
    expect(final).toHaveLength(1)
    expect(final[0].summary).toMatchObject({ completed: 3, deepMin: 90 })
  })
})
