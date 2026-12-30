/* Task 93: the day-one sentences, keyless, through the real store (the
   day-one table, board 4032). One sentence per group: the receipt, one
   undo, and nothing in the inbox. Neutral fixtures. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block } from '../../domain/types'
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
const TUE = (h: number, m = 0) => new Date(2026, 5, 9, h, m) // Tuesday, June 9
const TODAY = '2026-06-09'

const block = (over: Partial<Block>): Block => ({
  id: 'pw',
  title: 'Paperwork',
  tag: 'work',
  dayKey: TODAY,
  startMin: 8 * 60,
  endMin: 9 * 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
  ...over,
})

let booted = new Set<string>()
const boot = async (at: Date, blocks: Block[] = []) => {
  vi.setSystemTime(at)
  await freshStore(useMew, { at, memory: [], blocks, pristine })
  booted = new Set(useMew.getState().blocks.map((b) => b.id))
}
const flush = () => settle((ms) => vi.advanceTimersByTime(ms))
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await flush()
}
const mewSaid = () => useMew.getState().chat.filter((m) => m.role === 'mew')
const captures = () => useMew.getState().captures.map((c) => c.title)
const fresh = () => useMew.getState().blocks.filter((b) => !booted.has(b.id) && !b.placedBy)
const pw = () => useMew.getState().blocks.find((b) => b.id === 'pw')!

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 93 (1): "done" and its kin complete the block, keyless', () => {
  it('"I finished paperwork" marks it done, says so, and one undo reopens it', async () => {
    await boot(TUE(9, 40), [block({})])
    await say('I finished paperwork')
    expect(pw().status).toBe('done')
    expect(mewSaid().at(-1)!.body).toMatch(/^Marked Paperwork done — that's a mew/)
    expect(captures()).toEqual([])
    await say('undo that')
    expect(pw().status).toBe('open')
  })

  it('a bare "done" marks the block the talk is about, once it has begun', async () => {
    await boot(TUE(9, 40), [block({})])
    await say('move paperwork to 9:00')
    await say('done')
    expect(pw().status).toBe('done')
    expect(captures()).toEqual([])
  })

  it('a bare "done" on a block still ahead says when it is, and leaves it open', async () => {
    await boot(TUE(9, 40))
    await say('fitness at 6pm')
    await say('done')
    const [fitness] = fresh()
    expect(fitness).toMatchObject({ title: 'fitness', status: 'open' })
    expect(mewSaid().at(-1)!.body).toBe(
      'fitness is held today 18:00–19:00; "done" marks it once it has begun.'
    )
    expect(captures()).toEqual([])
  })
})

describe('task 93 (2): a title and a time, said without a verb, is a block', () => {
  it('"fitness at 6pm" holds 18:00, says so, and one undo removes it', async () => {
    await boot(TUE(9, 40))
    await say('fitness at 6pm')
    expect(fresh().map((b) => [b.title, b.dayKey, b.startMin, b.endMin, b.tag])).toEqual([
      ['fitness', TODAY, 1080, 1140, 'private'],
    ])
    expect(mewSaid().find((m) => m.body.startsWith('Done — '))!.body).toMatch(
      /^Done — today 18:00–19:00 is held for fitness/
    )
    expect(captures()).toEqual([])
    await say('undo that')
    expect(fresh()).toEqual([])
  })

  it('"I have a dentist appointment on friday at 10am" holds Friday 10:00, as health', async () => {
    await boot(TUE(9, 40))
    await say('I have a dentist appointment on friday at 10am')
    expect(fresh().map((b) => [b.title, b.dayKey, b.startMin, b.tag])).toEqual([
      ['dentist appointment', '2026-06-12', 600, 'health'],
    ])
    expect(captures()).toEqual([])
  })
})
