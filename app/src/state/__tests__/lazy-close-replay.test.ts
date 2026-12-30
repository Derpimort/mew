/* Task 139, the close journal's replay chunk, cold (lazy-load-rule.md §5).
   The replay of a close's journal and its lines (state/closeReplay.ts) load
   only when a start finds a journal: hydrate waits for it before the week is
   read. Each test starts with a fresh module registry, so the chunk is cold
   when the store first asks for it; every case awaits hydrate, and none
   waits by time. Fixtures are neutral. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Block } from '../../domain/types'
import { dayKey } from '../../domain/time'
import { SCHEMA_VERSION } from '../../adapters/storage-port'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
  notifyMock,
  storageMock,
} from './storeHarness'
import { memStorage } from './memStorage'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { NOT_LOADED } from '../firstUse'

/* the chunk, counted, with a switch that makes its next load fail the way a
   browser fails to fetch a chunk while offline (doMock per test, after
   resetModules, so each test's first import runs it afresh) */
const chunk = { loads: 0, failNext: false }
const countedChunk = async (importOriginal: () => Promise<unknown>) => {
  chunk.loads++
  if (chunk.failNext) {
    chunk.failNext = false
    throw new TypeError('Failed to fetch dynamically imported module')
  }
  return importOriginal()
}

const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/gi
const AT = new Date(2026, 11, 30, 9, 0)
const deck: Block = {
  id: 'deck',
  title: 'Q3 deck',
  tag: 'work',
  dayKey: dayKey(AT),
  startMin: 10 * 60,
  endMin: 11 * 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
}
const JOURNAL = 'mew-close-journal'
const journal = (extra: object = {}) =>
  JSON.stringify({
    v: SCHEMA_VERSION,
    rows: { blocks: { deck: { ...deck, status: 'done' } } },
    ...extra,
  })

let ls: ReturnType<typeof memStorage>
async function start() {
  vi.resetModules()
  vi.doMock('../closeReplay', countedChunk)
  const { useMew } = await import('../store')
  useMew.setState({ nowMs: AT.getTime(), lastActivityMs: AT.getTime() })
  await useMew.getState().hydrate()
  return useMew
}
const deckIn = (useMew: Awaited<ReturnType<typeof start>>) =>
  useMew.getState().blocks.find((b) => b.id === 'deck')?.status

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(AT)
  ls = memStorage()
  vi.stubGlobal('localStorage', ls)
  chunk.loads = 0
  chunk.failNext = false
  fakeDb.reset()
  fakeDb.blocks.set('deck', deck)
  fakeDb.settings = { ...DEFAULT_SETTINGS, mewName: 'Pixie' }
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('task 139: the replay chunk, cold', () => {
  it('a start with no journal loads nothing', async () => {
    await start()
    expect(chunk.loads).toBe(0)
  })

  it('(a) a journal waits: hydrate resolves with it laid from the chunk it loaded, and it goes', async () => {
    ls.setItem(JOURNAL, journal())
    const useMew = await start()
    expect(chunk.loads).toBe(1)
    expect(deckIn(useMew)).toBe('done')
    expect((fakeDb.blocks.get('deck') as Block | undefined)?.status).toBe('done')
    expect(ls.getItem(JOURNAL)).toBeNull()
  })

  it('(b) an ask the journal holds is said once the chunk is in, once', async () => {
    ls.setItem(JOURNAL, journal({ ask: { id: 'm-ask', text: 'plan my afternoon', ts: 1 } }))
    const useMew = await start()
    const line = useMew
      .getState()
      .chat.filter((m) => m.body === 'You asked "plan my afternoon" just before MEW closed.')
    expect(line).toHaveLength(1)
    expect(line[0].choices?.map((c) => c.label)).toEqual(['ask it again', 'let it go'])
    expect(ls.getItem(JOURNAL), 'offered once: the journal goes with it').toBeNull()
  })

  it('(c) a failed load says the reload line with its chip; the journal waits, and the next start lays it', async () => {
    ls.setItem(JOURNAL, journal())
    chunk.failNext = true
    const cold = await start()
    expect(deckIn(cold), 'the week as stored meanwhile').toBe('open')
    const line = cold.getState().chat.find((m) => m.body === NOT_LOADED.closeEdits)
    expect(line?.actions?.map((a) => a.label)).toEqual(['reload MEW'])
    expect(NOT_LOADED.closeEdits).not.toMatch(NEGATION)
    expect(ls.getItem(JOURNAL), 'the journal waits for the next start').not.toBeNull()
    const next = await start()
    expect(deckIn(next)).toBe('done')
    expect(ls.getItem(JOURNAL)).toBeNull()
  })
})
