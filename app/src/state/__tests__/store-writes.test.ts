/* PERF 3: the store does work in proportion to what changed.

   S1. A block change writes the rows it changed, not every block: the store
   diffs the new array against what storage holds, by object identity (blocks
   are never mutated in place; the freeze test below holds the store to it).
   A restore, an import and the first seed replace whole tables and keep
   their full write.

   S2. The per-tick folds (aggregates, the interruption count, the standing
   rulebook) run once per memory change, not once per tick.

   Through the REAL store, with storage counting the rows each call writes. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, MemoryEvent } from '../../domain/types'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
  freshStore,
  notifyMock,
  settle,
  storageMock,
} from './storeHarness'

const h = vi.hoisted(() => ({
  put: 0,
  deleted: 0,
  imported: 0,
  putIds: [] as string[],
  aggregates: 0,
}))

vi.mock('../../adapters/storage', () => {
  const real = storageMock()
  return {
    createDexieStorage: () => {
      const base = real.createDexieStorage()
      return {
        ...base,
        putBlocks: async (bs: Block[]) => {
          h.put += bs.length
          h.putIds.push(...bs.map((b) => b.id))
          return base.putBlocks(bs)
        },
        deleteBlocks: async (ids: string[]) => {
          h.deleted += ids.length
          return base.deleteBlocks(ids)
        },
        /* a restore replaces the tables wholesale, the way the Dexie adapter does */
        exportJson: async () =>
          JSON.stringify({
            blocks: [...fakeDb.blocks.values()],
            memory: [...fakeDb.memory.values()],
          }),
        importJson: async (json: string) => {
          const state = JSON.parse(json) as { blocks?: Block[]; memory?: MemoryEvent[] }
          fakeDb.blocks.clear()
          for (const b of state.blocks ?? []) fakeDb.blocks.set(b.id, b)
          fakeDb.memory.clear()
          for (const e of state.memory ?? []) fakeDb.memory.set(e.id, e)
          h.imported += state.blocks?.length ?? 0
        },
      }
    },
  }
})
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())
vi.mock('../../domain/memory', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../domain/memory')>()
  return {
    ...real,
    aggregates: (...args: Parameters<typeof real.aggregates>) => {
      h.aggregates++
      return real.aggregates(...args)
    },
  }
})

import { useMew } from '../store'
import { addDaysKey, dayKey } from '../../domain/time'

const pristine = useMew.getState()
const AT = new Date(2026, 5, 10, 8, 0) // a Wednesday morning
const TODAY = dayKey(AT)

const block = (i: number, day: string, startMin: number, extra: Partial<Block> = {}): Block => ({
  id: `b${i}`,
  title: `paperwork ${i}`,
  tag: 'work',
  dayKey: day,
  startMin,
  endMin: startMin + 30,
  protected: false,
  status: 'done',
  calendarRefs: [],
  estimateSource: 'user',
  ...extra,
})

/** A year of history: `n` blocks over the days before today, done, plus four
    open blocks this week to act on. */
function history(n: number): Block[] {
  const out: Block[] = []
  for (let i = 0; i < n - 4; i++)
    out.push(block(i, addDaysKey(TODAY, -1 - (i % 365)), 7 * 60 + (Math.floor(i / 365) % 14) * 45))
  out.push(
    block(n - 4, TODAY, 9 * 60, { status: 'open', title: 'report draft' }),
    block(n - 3, TODAY, 11 * 60, { status: 'open', title: 'partner time', tag: 'private' }),
    block(n - 2, addDaysKey(TODAY, 1), 9 * 60, { status: 'open', title: 'deck polish' }),
    block(n - 1, addDaysKey(TODAY, 2), 14 * 60, { status: 'open', title: 'stretch', tag: 'health' })
  )
  return out
}

const boot = async (blocks: Block[], memory: MemoryEvent[] = []) => {
  vi.setSystemTime(AT)
  await freshStore(useMew, { at: AT, blocks, memory, settings: { sustenance: 'off' }, pristine })
  await settle((ms) => vi.advanceTimersByTime(ms))
  h.put = 0
  h.deleted = 0
  h.imported = 0
  h.putIds = []
}
const landed = () => settle((ms) => vi.advanceTimersByTime(ms))
/** what each block holds, by id, to name the rows an action changed */
const snapshot = () => new Map(useMew.getState().blocks.map((b) => [b.id, JSON.stringify(b)]))
const changedSince = (before: Map<string, string>) =>
  useMew
    .getState()
    .blocks.filter((b) => before.get(b.id) !== JSON.stringify(b))
    .map((b) => b.id)
    .sort()

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('PERF 3 (S1): a block change writes the rows it changed', () => {
  const N = 5_000

  it('ticking a checkbox writes one row', async () => {
    await boot(history(N))
    useMew.getState().toggleComplete(`b${N - 4}`)
    await landed()
    expect({ put: h.put, deleted: h.deleted }).toEqual({ put: 1, deleted: 0 })
    expect(h.putIds).toEqual([`b${N - 4}`])
    expect(fakeDb.blocks.get(`b${N - 4}`)).toMatchObject({ status: 'done' })
  })

  it('a drag across three days writes the rows it changed', async () => {
    await boot(history(N))
    const before = snapshot()
    expect(useMew.getState().dragMove(`b${N - 3}`, addDaysKey(TODAY, 3), 15 * 60)).toBe('moved')
    await landed()
    const changed = changedSince(before)
    expect(changed).toEqual([`b${N - 3}`])
    expect([...h.putIds].sort()).toEqual(changed)
    expect(h.deleted).toBe(0)
    expect(fakeDb.blocks.get(`b${N - 3}`)).toMatchObject({ dayKey: addDaysKey(TODAY, 3) })
  })

  it('deleting a block deletes one row', async () => {
    await boot(history(N))
    useMew.getState().removeBlock(`b${N - 2}`)
    await landed()
    expect({ put: h.put, deleted: h.deleted }).toEqual({ put: 0, deleted: 1 })
    expect(fakeDb.blocks.has(`b${N - 2}`)).toBe(false)
    expect(fakeDb.blocks.size).toBe(N - 1)
  })

  it('a restore writes them all, and the next change writes one row again', async () => {
    await boot(history(N))
    const backup = await useMew.getState().exportData()
    useMew.getState().toggleComplete(`b${N - 4}`)
    await landed()
    h.put = 0
    h.putIds = []
    await useMew.getState().importData(backup)
    await landed()
    expect(h.imported).toBe(N)
    expect(fakeDb.blocks.get(`b${N - 4}`)).toMatchObject({ status: 'open' })
    expect(h.put).toBe(0)
    useMew.getState().toggleComplete(`b${N - 1}`)
    await landed()
    expect(h.putIds).toEqual([`b${N - 1}`])
  })
})

/* a small seeded generator, so a failure replays */
function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('PERF 3 (S1): what storage holds is what the store holds', () => {
  it('a reload after 200 mixed actions reads back exactly the in-memory blocks', async () => {
    for (const seed of [1, 2, 3]) {
      const next = rng(seed)
      const pick = <T>(xs: T[]): T => xs[Math.floor(next() * xs.length)]
      await boot(history(300))
      const open = () => useMew.getState().blocks.filter((b) => b.status === 'open' && !b.external)
      const any = () => useMew.getState().blocks
      for (let i = 0; i < 200; i++) {
        const s = useMew.getState()
        const roll = next()
        if (roll < 0.15) await s.speak(`block ${pick([30, 45, 60])} min for errand ${i} today`)
        else if (roll < 0.25) await s.speak('undo that')
        else if (roll < 0.4 && any().length) s.toggleComplete(pick(any()).id)
        else if (roll < 0.55 && open().length)
          s.dragMove(
            pick(open()).id,
            addDaysKey(TODAY, Math.floor(next() * 7) - 2),
            (7 + Math.floor(next() * 12)) * 60
          )
        else if (roll < 0.7 && any().length) s.removeBlock(pick(any()).id)
        else if (roll < 0.8 && any().length) s.toggleProtected(pick(any()).id)
        else if (roll < 0.9 && any().length)
          s.setAttention(pick(any()).id, next() < 0.5 ? 'background' : 'focus')
        else if (open().length) s.moveToNextFree(pick(open()).id)
        await landed()
      }
      /* a reload reads what storage holds: exactly the week in memory */
      const byId = (bs: Block[]) => [...bs].sort((a, b) => (a.id < b.id ? -1 : 1))
      const inMemory = byId(useMew.getState().blocks)
      useMew.setState({ ...pristine }, true)
      await useMew.getState().hydrate()
      expect(byId(useMew.getState().blocks), `seed ${seed}`).toEqual(inMemory)
    }
  }, 60_000)
})

describe('PERF 3 (S2): the tick folds once per memory change', () => {
  it('the tick runs each fold once per memory change', async () => {
    await boot(history(40))
    /* one memory change (a finished block logs a completion), then twenty ticks */
    const memory = () => useMew.getState().memory
    const rows = memory().length
    h.aggregates = 0
    useMew.getState().toggleComplete('b36')
    expect(memory().length).toBe(rows + 1)
    for (let i = 1; i <= 20; i++) {
      vi.setSystemTime(new Date(AT.getTime() + i * 5_000))
      useMew.getState().tick()
    }
    expect(h.aggregates).toBe(1)
    /* a new memory event: one fold more, then quiet again */
    useMew.getState().toggleComplete('b37')
    expect(memory().length).toBe(rows + 2)
    for (let i = 21; i <= 40; i++) {
      vi.setSystemTime(new Date(AT.getTime() + i * 5_000))
      useMew.getState().tick()
    }
    expect(h.aggregates).toBe(2)
  })
})

describe('PERF 3: the store never changes a block in place', () => {
  it('in dev builds every block it holds is frozen, so a change made in place throws', async () => {
    await boot(history(40))
    useMew.getState().toggleComplete('b36')
    useMew.getState().dragMove('b37', addDaysKey(TODAY, 1), 13 * 60)
    await landed()
    const blocks = useMew.getState().blocks
    expect(blocks.every((b) => Object.isFrozen(b) && Object.isFrozen(b.calendarRefs))).toBe(true)
    const done = blocks.find((b) => b.id === 'b36')!
    expect(() => {
      ;(done as { title: string }).title = 'renamed in place'
    }).toThrow(TypeError)
    expect(() => done.calendarRefs.push('cal:event')).toThrow(TypeError)
  })
})

/* The numbers for the PR, on a year of use: MEW_BENCH=1 npx vitest run
   store-writes. Skipped otherwise, so CI never times anything. */
/* the real clock, taken before the fake timers replace it */
const realNow = performance.now.bind(performance)

describe.skipIf(!process.env.MEW_BENCH)('PERF 3: what a tick and a checkbox cost', () => {
  it('times 200 ticks and one checkbox at 5,000 blocks and a year of memory', async () => {
    const memory: MemoryEvent[] = []
    for (let d = 1; d <= 365; d++) {
      const day = addDaysKey(TODAY, -d)
      for (let k = 0; k < 40; k++)
        memory.push({
          id: `m${d}-${k}`,
          ts: AT.getTime() - d * 86_400_000 + k * 60_000,
          kind: k % 5 === 0 ? 'rolled' : k % 7 === 0 ? 'interruption' : 'completed',
          dayKey: day,
          tag: 'work',
          plannedMin: 30,
          deep: k % 3 === 0,
          title: `paperwork ${k}`,
          startMin: 7 * 60 + k * 15,
          endMin: 7 * 60 + k * 15 + 30,
        })
    }
    await boot(history(5_000), memory)
    useMew.getState().tick()
    const t0 = realNow()
    for (let i = 1; i <= 200; i++) {
      vi.setSystemTime(new Date(AT.getTime() + i * 5_000))
      useMew.getState().tick()
    }
    const tick = (realNow() - t0) / 200
    h.put = 0
    const t1 = realNow()
    useMew.getState().toggleComplete('b4996')
    await landed()
    const checkbox = realNow() - t1
    process.stderr.write(
      `PERF 3 bench: ${memory.length} memory rows, 5000 blocks: tick ${tick.toFixed(2)} ms, checkbox ${checkbox.toFixed(1)} ms writing ${h.put} block rows\n`
    )
    expect(h.put).toBeGreaterThan(0)
  }, 120_000)
})
