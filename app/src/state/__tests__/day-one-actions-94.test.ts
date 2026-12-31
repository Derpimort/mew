/* Task 94, second slice B5-B9, through the real store, keyless. Each change
   has one undo, and every sentence leaves the inbox unchanged. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, MemoryEvent, Settings } from '../../domain/types'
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
const AT = new Date(2026, 5, 9, 9, 40)
const TODAY = '2026-06-09'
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
  id: 'pw',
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

const boot = async (blocks: Block[] = [], settings: Partial<Settings> = {}) => {
  vi.setSystemTime(AT)
  await freshStore(useMew, { at: AT, memory: HISTORY, blocks, settings, pristine })
}
const say = async (text: string) => {
  await useMew.getState().speak(text)
  await settle((ms) => vi.advanceTimersByTime(ms))
}
const lastMew = () =>
  useMew
    .getState()
    .chat.filter((m) => m.role === 'mew')
    .at(-1)!.body
const blocks = () => [...useMew.getState().blocks].sort((a, b) => a.id.localeCompare(b.id))
const spans = (ids: string[]) =>
  blocks()
    .filter((b) => ids.includes(b.id))
    .map((b) => [b.id, b.startMin, b.endMin])
const memory = () => useMew.getState().memory
const inbox = () => useMew.getState().captures

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 94 B5: a typed split lands two pieces with one undo', () => {
  it('"split deep work in half" puts part two at the next free slot that day', async () => {
    await boot([
      block({ id: 'dw', title: 'Deep work' }),
      block({
        id: 'sync',
        title: 'Team sync',
        startMin: 9 * 60 + 30,
        endMin: 10 * 60 + 30,
        protected: true,
        external: { calId: 'c', eventId: 'sync' },
      }),
    ])
    await say('split deep work in half')
    expect(spans(['dw', 'sync'])).toEqual([
      ['dw', 9 * 60, 9 * 60 + 30],
      ['sync', 9 * 60 + 30, 10 * 60 + 30],
    ])
    const part = useMew.getState().blocks.find((b) => b.title === 'Deep work (part 2)')
    expect(part).toMatchObject({ startMin: 10 * 60 + 30, endMin: 11 * 60 })
    expect(inbox()).toEqual([])
    await say('undo that')
    expect(spans(['dw', 'sync'])).toEqual([
      ['dw', 9 * 60, 10 * 60],
      ['sync', 9 * 60 + 30, 10 * 60 + 30],
    ])
    expect(useMew.getState().blocks.some((b) => b.title === 'Deep work (part 2)')).toBe(false)
  })

  it.each(['split paperwork into two 30 minute blocks', 'split the walk in two'])(
    '"%s" makes two pieces and takes them back together',
    async (text) => {
      await boot([block({ id: 'pw', title: text.includes('walk') ? 'Walk' : 'Paperwork' })])
      await say(text)
      const original = useMew.getState().blocks.find((b) => b.id === 'pw')!
      expect(original.endMin - original.startMin).toBe(30)
      const part = useMew.getState().blocks.find((b) => /\(part 2\)$/.test(b.title))
      expect(part).toMatchObject({ startMin: 9 * 60 + 30, endMin: 10 * 60 })
      expect(inbox()).toEqual([])
      await say('undo that')
      expect(useMew.getState().blocks.find((b) => b.id === 'pw')).toMatchObject({
        startMin: 9 * 60,
        endMin: 10 * 60,
      })
      expect(useMew.getState().blocks.some((b) => /\(part 2\)$/.test(b.title))).toBe(false)
    }
  )
})

describe('task 94 B6: clear my afternoon keeps everything else', () => {
  it('clears only open MEW blocks this afternoon, and one undo restores them', async () => {
    await boot(
      [
        block({ id: 'morning', title: 'Morning work' }),
        block({ id: 'afternoon', title: 'Afternoon work', startMin: 13 * 60, endMin: 14 * 60 }),
        block({
          id: 'calendar',
          title: 'Team sync',
          startMin: 14 * 60,
          endMin: 15 * 60,
          external: { calId: 'c', eventId: 'sync' },
        }),
        block({ id: 'done', title: 'Finished work', status: 'done' }),
      ],
      {
        calendars: [
          { id: 'c', name: 'Work', who: 'me', provider: 'google', kind: 'import', readOnly: true },
        ],
      }
    )
    expect(blocks().map((b) => b.id)).toEqual(['afternoon', 'calendar', 'done', 'morning'])
    expect(blocks().find((b) => b.id === 'calendar')?.external).toBeDefined()
    await say('clear my afternoon')
    expect(blocks().map((b) => b.id)).toEqual(['calendar', 'done', 'morning'])
    expect(lastMew()).toMatch(/Cleared — 1 open block this afternoon removed/)
    expect(inbox()).toEqual([])
    await say('undo that')
    expect(blocks().map((b) => b.id)).toEqual(['afternoon', 'calendar', 'done', 'morning'])
    expect(inbox()).toEqual([])
  })
})

describe('task 94 B7: two blocks trade times with one undo', () => {
  it('"swap fitness and paperwork" swaps their starts and puts both back', async () => {
    await boot([
      block({ id: 'fit', title: 'fitness', tag: 'health' }),
      block({ id: 'pw', title: 'Paperwork', startMin: 11 * 60, endMin: 12 * 60 }),
    ])
    await say('swap fitness and paperwork')
    expect(spans(['fit', 'pw'])).toEqual([
      ['fit', 11 * 60, 12 * 60],
      ['pw', 9 * 60, 10 * 60],
    ])
    expect(lastMew()).toMatch(/Swapped fitness and Paperwork/)
    expect(inbox()).toEqual([])
    await say('undo that')
    expect(spans(['fit', 'pw'])).toEqual([
      ['fit', 9 * 60, 10 * 60],
      ['pw', 11 * 60, 12 * 60],
    ])
  })
})

describe('task 94 B8: the day readout names done and left', () => {
  it.each(['what did I get done today?', 'how am I doing today?'])(
    '"%s" reads one mew and one open block, with no change',
    async (text) => {
      await boot([
        block({ id: 'done', title: 'Finished work', status: 'done' }),
        block({ id: 'open', title: 'Open work', startMin: 11 * 60, endMin: 12 * 60 }),
      ])
      const before = blocks()
      await say(text)
      expect(lastMew()).toBe('Today: 1 mew · 1 open block left.')
      expect(blocks()).toEqual(before)
      expect(inbox()).toEqual([])
    }
  )
})

describe('task 94 B9: stop suggesting that quiets the last nudge kind', () => {
  it('persists the kind as declined, holds the next one, and undo unmutes it', async () => {
    await boot()
    useMew.setState((s) => ({
      chat: [
        ...s.chat,
        {
          id: 'nudge-1',
          role: 'nudge',
          body: 'A shape for today',
          ts: Date.now(),
          nudgeType: 'morning-brief',
          nudgeLabel: 'morning brief',
          actions: [],
        },
      ],
    }))
    await say('stop suggesting that')
    expect(lastMew()).toBe('Morning brief stays quiet. "undo that" brings it back.')
    expect(memory().some((e) => e.kind === 'nudge_mute' && e.nudgeType === 'morning-brief')).toBe(
      true
    )
    const count = useMew.getState().chat.filter((m) => m.nudgeType === 'morning-brief').length
    await useMew.getState().tick()
    expect(useMew.getState().chat.filter((m) => m.nudgeType === 'morning-brief')).toHaveLength(
      count
    )
    expect(inbox()).toEqual([])
    await say('undo that')
    expect(memory().some((e) => e.kind === 'nudge_mute' && e.nudgeType === 'morning-brief')).toBe(
      false
    )
    expect(inbox()).toEqual([])
  })
})
