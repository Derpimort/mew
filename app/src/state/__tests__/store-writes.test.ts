/* PERF 3 (S1): a block change writes what it changed.

   S1. A block change writes the rows it changed, not every block: the store
   diffs the new array against what storage holds, by object identity (blocks
   are never mutated in place; the freeze test below holds the store to it).
   A restore, an import and the first seed replace whole tables and keep
   their full write.

   Through the REAL store, with storage counting the rows each call writes,
   and failing the writes a test asks it to: a block write that fails writes
   every block with the next change, a delete that fails goes again with it,
   so what storage holds heals as it did when every change wrote every row. */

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
  /* storage fails the block writes this answers yes to (a full disk), after
     `slow` settles when it is set (a write still out when the next change comes) */
  fail: null as null | ((op: 'put' | 'delete') => boolean),
  slow: null as Promise<void> | null,
}))

vi.mock('../../adapters/storage', () => {
  const real = storageMock()
  return {
    createDexieStorage: () => {
      const base = real.createDexieStorage()
      return {
        ...base,
        putBlocks: async (bs: Block[]) => {
          if (h.fail?.('put')) {
            await h.slow
            throw new Error('the disk is full')
          }
          h.put += bs.length
          h.putIds.push(...bs.map((b) => b.id))
          return base.putBlocks(bs)
        },
        deleteBlocks: async (ids: string[]) => {
          if (h.fail?.('delete')) throw new Error('the disk is full')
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

import { useMew } from '../store'
import { writesSettled } from '../pendingWrites'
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
/** Every write out has settled. A failed write reaches the store through
    the writer seat (task 77) and the write keeper (#291), a turn each after
    storage's own answer, so the pin waits for the writes, not for a count
    of turns. writesSettled's first wait is a timer: landed's step runs it. */
const writesLand = async () => {
  const settled = writesSettled()
  await landed()
  await settled
}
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

/** a reload reads what storage holds: the blocks in memory, by id */
const byId = (bs: Block[]) => [...bs].sort((a, b) => (a.id < b.id ? -1 : 1))
async function reloadMatches(what: string) {
  const inMemory = byId(useMew.getState().blocks)
  useMew.setState({ ...pristine }, true)
  await useMew.getState().hydrate()
  expect(byId(useMew.getState().blocks), what).toEqual(inMemory)
}
/** fails the first `op` storage is asked for, and nothing after it */
const failOnce = (op: 'put' | 'delete') => {
  let spent = false
  return (asked: 'put' | 'delete') => !spent && asked === op && (spent = true)
}

describe('PERF 3 (S1): a write that fails heals with the next change', () => {
  afterEach(() => {
    h.fail = null
    h.slow = null
  })

  it('200 mixed actions with about one block write in five failing, then one good change: a reload reads back the in-memory blocks', async () => {
    for (const seed of [4, 5, 6]) {
      const next = rng(seed)
      const disk = rng(seed * 7919)
      const pick = <T>(xs: T[]): T => xs[Math.floor(next() * xs.length)]
      await boot(history(300))
      let failed = 0
      h.fail = () => disk() < 0.2 && ++failed > 0
      const open = () => useMew.getState().blocks.filter((b) => b.status === 'open' && !b.external)
      const any = () => useMew.getState().blocks
      for (let i = 0; i < 200; i++) {
        const s = useMew.getState()
        const roll = next()
        if (roll < 0.15) await s.speak(`block ${pick([30, 45, 60])} min for errand ${i} today`)
        else if (roll < 0.25) await s.speak('undo that')
        else if (roll < 0.45 && any().length) s.toggleComplete(pick(any()).id)
        else if (roll < 0.6 && open().length)
          s.dragMove(
            pick(open()).id,
            addDaysKey(TODAY, Math.floor(next() * 7) - 2),
            (7 + Math.floor(next() * 12)) * 60
          )
        else if (roll < 0.8 && any().length) s.removeBlock(pick(any()).id)
        else if (any().length) s.toggleProtected(pick(any()).id)
        await landed()
      }
      expect(failed, `seed ${seed}: storage failed some writes`).toBeGreaterThan(10)
      /* the disk has room again: one good change */
      h.fail = null
      useMew.getState().toggleProtected(useMew.getState().blocks[0].id)
      await landed()
      await reloadMatches(`seed ${seed}`)
    }
  }, 60_000)

  it("a second change made before the first one's write fails writes its own rows, and the next change writes them all", async () => {
    await boot(history(40))
    let release = () => {}
    h.slow = new Promise<void>((r) => (release = r))
    h.fail = failOnce('put')
    useMew.getState().toggleComplete('b36') // its write is still out…
    useMew.getState().dragMove('b37', addDaysKey(TODAY, 1), 13 * 60) // …when this one goes
    await landed()
    expect(fakeDb.blocks.get('b37')).toMatchObject({ dayKey: addDaysKey(TODAY, 1) })
    release()
    await writesLand()
    /* the first write failed after the second went: storage misses it for now */
    expect(fakeDb.blocks.get('b36')).toMatchObject({ status: 'open' })
    h.putIds = []
    useMew.getState().toggleProtected('b38')
    await landed()
    expect(h.putIds).toHaveLength(40)
    expect(fakeDb.blocks.get('b36')).toMatchObject({ status: 'done' })
    await reloadMatches('after the full write')
  })

  it('an undo that brings back a block whose delete failed keeps it in storage', async () => {
    await boot(history(40))
    h.fail = failOnce('delete')
    useMew.getState().removeBlock('b37')
    await landed()
    expect(fakeDb.blocks.has('b37')).toBe(true) // the delete failed
    await useMew.getState().speak('undo that')
    await landed()
    expect(useMew.getState().blocks.some((b) => b.id === 'b37')).toBe(true)
    /* the next change sends the failed delete again: never for a block that is back */
    useMew.getState().toggleComplete('b36')
    await landed()
    expect(fakeDb.blocks.has('b37')).toBe(true)
    await reloadMatches('after the undo')
  })

  it("the first seed's write failing: the next change writes the whole seed", async () => {
    vi.setSystemTime(AT)
    h.fail = failOnce('put')
    await freshStore(useMew, {
      at: AT,
      blocks: [],
      memory: [],
      settings: { sustenance: 'off' },
      pristine,
    })
    await landed()
    const seeded = useMew.getState().blocks
    expect(seeded.length).toBeGreaterThan(1)
    expect(fakeDb.blocks.size).toBe(0)
    useMew.getState().toggleProtected(seeded[0].id)
    await landed()
    expect(fakeDb.blocks.size).toBe(seeded.length)
    await reloadMatches('after the seed')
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

/* The numbers for the PR, at a year of use: MEW_BENCH=1 npx vitest run
   store-writes. Skipped otherwise, so CI never times anything. */
/* the real clock, taken before the fake timers replace it */
const realNow = performance.now.bind(performance)

describe.skipIf(!process.env.MEW_BENCH)('PERF 3 (S1): what a checkbox and a drop cost', () => {
  it('times one checkbox and one drop at 5,000 blocks', async () => {
    await boot(history(5_000))
    const t1 = realNow()
    useMew.getState().toggleComplete('b4996')
    await landed()
    const checkbox = realNow() - t1
    const checkboxRows = h.put
    h.put = 0
    const t2 = realNow()
    useMew.getState().dragMove('b4998', addDaysKey(TODAY, 3), 10 * 60)
    await landed()
    const drop = realNow() - t2
    process.stderr.write(
      `PERF 3 bench, 5000 blocks: checkbox ${checkbox.toFixed(1)} ms writing ${checkboxRows} block rows; drop ${drop.toFixed(1)} ms writing ${h.put}\n`
    )
    expect(checkboxRows).toBeGreaterThan(0)
  }, 120_000)
})
