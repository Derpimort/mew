/* PERF 1, the seed chunk's cold path (lazy-load-rule.md §5). A fresh profile's
   sample week (state/seed.ts) loads in hydrate's first-run branch, which awaits
   it. Each test starts with a fresh module registry, so the chunk is cold.
   Only hydrate asks for the seed, once per fresh profile: nothing else can ask
   while it loads (the store is not hydrated yet), and a seed that does not
   arrive is not asked for again (the week starts empty and becomes the
   owner's), so the rule's "an ask before the load" and "the next ask
   succeeds" cases have no trigger here; the calendar chunk carries them
   (lazy-calendar.test.ts). Every case awaits hydrate; none waits by time. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
  notifyMock,
  storageMock,
} from './storeHarness'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

/* the chunk, counted, with a switch that makes its next load fail the way a
   browser fails to fetch a chunk while offline. Registered per test (doMock,
   after resetModules), so each test's first import runs it afresh. */
const chunk = { loads: 0, failNext: false }
const countedChunk = async (importOriginal: () => Promise<unknown>) => {
  chunk.loads++
  if (chunk.failNext) {
    chunk.failNext = false
    throw new TypeError('Failed to fetch dynamically imported module')
  }
  return importOriginal()
}

import { NOT_LOADED } from '../firstUse'
import { dayKey } from '../../domain/time'

type Store = typeof import('../store')
let useMew: Store['useMew']
const st = () => useMew.getState()

const AT = new Date(2026, 5, 9, 9, 40) // Tuesday, June 9

beforeEach(async () => {
  vi.setSystemTime(AT)
  vi.resetModules()
  vi.doMock('../seed', countedChunk)
  fakeDb.reset()
  chunk.loads = 0
  chunk.failNext = false
  ;({ useMew } = await import('../store'))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('PERF 1 — the seed chunk, cold', () => {
  it('a fresh profile seeds its first week', async () => {
    expect(chunk.loads).toBe(0)
    await st().hydrate()
    expect(chunk.loads).toBe(1)
    expect(st().hydrated).toBe(true)
    expect(st().blocks.filter((b) => b.dayKey === dayKey(AT)).length).toBeGreaterThan(0)
    expect(st().memory.length).toBeGreaterThan(0)
    expect(st().chat.length).toBeGreaterThan(0)
    /* and it is stored, so the next start is a returning one */
    expect(fakeDb.blocks.size).toBe(st().blocks.length)
    expect(fakeDb.memory.size).toBe(st().memory.length)
  })

  it('a seed that does not arrive gets the graceful reply, and the week starts empty', async () => {
    chunk.failNext = true
    await st().hydrate()
    expect(chunk.loads).toBe(1)
    expect(st().hydrated).toBe(true)
    expect(st().chat[0].body).toBe(NOT_LOADED.seed)
    /* no sample week and no sample memory: only what MEW does for any empty
       week (its meal pass places lunch and dinner) */
    expect(st().memory).toEqual([])
    expect(
      st()
        .blocks.map((b) => b.title)
        .sort()
    ).toEqual(['Dinner', 'Lunch'])

    /* that week is the owner's now: a later start never seeds over it */
    await st().hydrate()
    expect(chunk.loads).toBe(1)
    expect(
      st()
        .blocks.map((b) => b.title)
        .sort()
    ).toEqual(['Dinner', 'Lunch'])
  })
})
