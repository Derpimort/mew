import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
  notifyMock,
  storageMock,
} from './storeHarness'
import { isDayEvent } from '../../domain/memory'
import type { MemoryEvent } from '../../domain/types'
import { mergeDays, type DayPass } from '../brainOutbox'
import { flushMergedDays, mergeInto, useMew } from '../store'

const h = vi.hoisted(() => ({
  folds: [] as { put: MemoryEvent[]; removed: string[] }[],
  puts: 0,
  deletes: 0,
}))

vi.mock('../../adapters/storage', () => {
  const real = storageMock()
  return {
    createDexieStorage: () => {
      const base = real.createDexieStorage()
      return {
        ...base,
        foldMemory: async (put: MemoryEvent[], removed: string[]) => {
          h.folds.push({ put, removed })
          await base.putMemory(put)
          if (removed.length) await base.deleteMemory(removed)
        },
        putMemory: async (events: MemoryEvent[]) => {
          h.puts++
          return base.putMemory(events)
        },
        deleteMemory: async (ids: string[]) => {
          h.deletes++
          return base.deleteMemory(ids)
        },
      }
    },
  }
})
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

const DAY = (i: number) => `2026-11-${String(i).padStart(2, '0')}`
const event = (i: number): MemoryEvent => ({
  id: `turn-${i}`,
  ts: i,
  kind: 'completed',
  dayKey: DAY(i),
  title: `Reading ${i}`,
  by: 'device-a',
})
const pristine = useMew.getState()
let updates = 0
let unsubscribe: () => void = () => {}

beforeEach(() => {
  h.folds = []
  h.puts = 0
  h.deletes = 0
  updates = 0
  fakeDb.reset()
  useMew.setState({ ...pristine, memory: [] }, true)
  unsubscribe = useMew.subscribe((state, previous) => {
    if (state.memory !== previous.memory) updates++
  })
})
afterEach(async () => {
  unsubscribe()
  await flushMergedDays()
})

function batched(
  initial: MemoryEvent[],
  live: () => boolean = () => true,
  shape: (day: string, events: MemoryEvent[]) => MemoryEvent[] = (_day, events) =>
    events.map((event) => ({ ...event, title: `Merged ${event.id}` }))
): DayPass {
  let pending: readonly MemoryEvent[] = initial
  return {
    memory: () => pending,
    remote: [],
    readable: [],
    marks: [],
    device: 'device-a',
    queued: new Set(),
    merge: async (day, events, slice) => {
      const merged = await mergeInto(
        (event) => isDayEvent(event) && event.dayKey === day,
        shape(day, events),
        slice,
        true
      )
      if (merged) pending = merged
      return merged
    },
    flush: async () => {
      await flushMergedDays()
      pending = useMew.getState().memory
    },
    mark: async () => {},
    live,
  }
}

describe('PERF 19: the store commits one turn of day merges', () => {
  it('an id moving between days in one turn leaves only its final row', async () => {
    useMew.setState({ memory: [event(1), event(2)] })
    updates = 0
    await mergeInto((event) => isDayEvent(event) && event.dayKey === DAY(1), [], undefined, true)
    await mergeInto(
      (event) => isDayEvent(event) && event.dayKey === DAY(2),
      [{ ...event(1), dayKey: DAY(2) }, event(2)],
      undefined,
      true
    )
    await flushMergedDays()
    expect(updates).toBe(1)
    expect(h.puts).toBe(0)
    expect(h.deletes).toBe(0)
    expect(h.folds).toHaveLength(1)
    expect(useMew.getState().memory).toEqual([
      expect.objectContaining({ id: 'turn-1', dayKey: DAY(2) }),
      expect.objectContaining({ id: 'turn-2', dayKey: DAY(2) }),
    ])
    expect(fakeDb.memory.get('turn-1')).toMatchObject({ dayKey: DAY(2) })
  })

  it('33 changed days take one memory update and one foldMemory per turn', async () => {
    const initial = Array.from({ length: 33 }, (_, i) => event(i + 1))
    useMew.setState({ memory: initial })
    updates = 0
    const pass = batched(initial)
    Object.assign(pass, { now: () => 0 })
    await mergeDays(pass)
    expect(updates).toBe(2)
    expect(h.folds).toHaveLength(2)
    expect(h.puts).toBe(0)
    expect(h.deletes).toBe(0)
    expect(useMew.getState().memory.every((event) => event.title?.startsWith('Merged '))).toBe(true)
  })

  it('a turn commits when its time budget is spent', async () => {
    const initial = Array.from({ length: 10 }, (_, i) => event(i + 1))
    useMew.setState({ memory: initial })
    const pass = batched(initial)
    let now = 0
    Object.assign(pass, { now: () => now })
    const merge = pass.merge!
    pass.merge = async (day, events, slice) => {
      const merged = await merge(day, events, slice)
      now += 12
      return merged
    }
    const flush = pass.flush!
    let flushes = 0
    pass.flush = async () => {
      flushes++
      await flush()
    }
    await mergeDays(pass)
    expect(flushes).toBe(4)
  })

  it('a frozen clock keeps the same ten days in one turn', async () => {
    const initial = Array.from({ length: 10 }, (_, i) => event(i + 1))
    useMew.setState({ memory: initial })
    const pass = batched(initial)
    Object.assign(pass, { now: () => 0 })
    const flush = pass.flush!
    let flushes = 0
    pass.flush = async () => {
      flushes++
      await flush()
    }
    await mergeDays(pass)
    expect(flushes).toBe(1)
  })

  it('a stop mid-pass commits completed merges and writes no later marks', async () => {
    const initial = Array.from({ length: 10 }, (_, i) => event(i + 1))
    useMew.setState({ memory: initial })
    updates = 0
    let merges = 0
    const marks: string[] = []
    const pass = batched(initial, () => merges < 5)
    const merge = pass.merge!
    pass.merge = async (day, events, slice) => {
      merges++
      return merge(day, events, slice)
    }
    pass.mark = async (slug) => {
      marks.push(slug)
    }
    await mergeDays(pass)
    expect(merges).toBe(5)
    expect(updates).toBe(1)
    expect(h.folds).toHaveLength(1)
    expect(marks).toEqual([])
    expect(
      useMew.getState().memory.filter((event) => event.title?.startsWith('Merged '))
    ).toHaveLength(5)

    const controlLog: string[] = []
    const control = batched(initial)
    const flush = control.flush!
    control.flush = async () => {
      await flush()
      controlLog.push('commit')
    }
    control.mark = async (slug) => {
      controlLog.push(`mark ${slug}`)
    }
    await mergeDays(control)
    expect(controlLog[0]).toBe('commit')
    expect(controlLog.filter((line) => line.startsWith('mark '))).toHaveLength(10)
  })
})
