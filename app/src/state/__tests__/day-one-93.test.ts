/* Task 93, groups 1-3: the day-one sentences through the real store, keyless.
   Each: the receipt, one undo, and nothing in the inbox. A bare "done" names
   the block the conversation is about, and task 88's rule holds: Done is for
   a block that has started. Every boot carries memory, so the week starts
   empty (no sample week). Fixtures use the neutral scenario. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, MemoryEvent } from '../../domain/types'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  freshStore,
  notifyMock,
  settle,
  storageMock,
} from './storeHarness'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { useMew } from '../store'

const pristine = useMew.getState()
const AT = new Date(2026, 5, 9, 9, 40) // Tuesday, June 9, 9:40
const TODAY = '2026-06-09'

/** one finished session last week, so the boot has memory */
const HISTORY: MemoryEvent[] = [
  {
    id: 'e0',
    ts: new Date(2026, 5, 2, 9, 45).getTime(),
    kind: 'completed',
    dayKey: '2026-06-02',
    title: 'paperwork',
    tag: 'work',
    plannedMin: 45,
    startMin: 9 * 60,
    endMin: 9 * 60 + 45,
  },
]
const block = (over: Partial<Block>): Block => ({
  id: 'x',
  title: 'Paperwork',
  tag: 'work',
  dayKey: TODAY,
  startMin: 9 * 60,
  endMin: 10 * 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
  ...over,
})

let booted = new Set<string>()
const boot = async (blocks: Block[] = []) => {
  vi.setSystemTime(AT)
  await freshStore(useMew, { at: AT, memory: HISTORY, blocks, pristine })
  booted = new Set(useMew.getState().blocks.map((b) => b.id))
}
const flush = () => settle((ms) => vi.advanceTimersByTime(ms))
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await flush()
}
const lastMew = () =>
  useMew
    .getState()
    .chat.filter((m) => m.role === 'mew')
    .at(-1)!.body
/** the owner's blocks the asks added (MEW's own pieces left out) */
const tasks = () => useMew.getState().blocks.filter((b) => !booted.has(b.id) && !b.placedBy)
const statusOf = (id: string) => useMew.getState().blocks.find((b) => b.id === id)?.status
const inbox = () => useMew.getState().captures

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 93 group 1: "I finished paperwork" completes it', () => {
  it('marks the started block done, one undo opens it, and the inbox stays empty', async () => {
    await boot([block({ id: 'pw' })])
    await say('I finished paperwork')
    expect(statusOf('pw')).toBe('done')
    expect(lastMew()).toMatch(/^Marked Paperwork done/)
    expect(inbox()).toEqual([])
    await say('undo that')
    expect(statusOf('pw')).toBe('open')
    expect(inbox()).toEqual([])
  })
})

describe('task 93 groups 2 and 3: "fitness at 6pm" places it', () => {
  it('lands fitness at 18:00 today as health, one undo takes it back, and the inbox stays empty', async () => {
    await boot()
    await say('fitness at 6pm')
    expect(tasks().map((b) => [b.title, b.dayKey, b.startMin])).toEqual([
      ['fitness', TODAY, 18 * 60],
    ])
    expect(tasks()[0].tag).toBe('health')
    expect(lastMew()).toMatch(/18:00/)
    expect(inbox()).toEqual([])
    await say('undo that')
    expect(tasks()).toEqual([])
    expect(inbox()).toEqual([])
  })

  it('then a bare "done" names fitness, and leaves it open until it starts', async () => {
    await boot()
    await say('fitness at 6pm')
    const fitness = tasks()[0]
    expect(fitness.startMin).toBe(18 * 60)
    await say('done')
    expect(statusOf(fitness.id)).toBe('open')
    expect(lastMew()).toMatch(/fitness starts at 18:00 — its Done comes once it starts/i)
    expect(inbox()).toEqual([])
  })

  it('a bare "done" for a block on a later day names its day', async () => {
    await boot()
    await say('team sync tomorrow at 10')
    const sync = tasks()[0]
    expect([sync.title, sync.dayKey, sync.startMin]).toEqual(['team sync', '2026-06-10', 10 * 60])
    await say('done')
    expect(statusOf(sync.id)).toBe('open')
    expect(lastMew()).toMatch(/team sync is Wednesday at 10:00 — its Done comes once it starts/i)
    expect(inbox()).toEqual([])
  })
})
