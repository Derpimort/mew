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
const slots = (ids: string[]) =>
  blocks()
    .filter((b) => ids.includes(b.id))
    .map((b) => [b.id, b.dayKey, b.startMin, b.endMin])
const memory = () => useMew.getState().memory
const inbox = () => useMew.getState().captures
const lastChoices = () =>
  useMew
    .getState()
    .chat.filter((m) => m.role === 'mew')
    .at(-1)?.choices ?? []
const choose = async (label: string) => {
  const line = useMew.getState().chat.findLast((m) => m.choices?.some((c) => c.label === label))!
  await useMew.getState().pickChoice(line.id, line.choices!.find((c) => c.label === label)!.id)
  await settle((ms) => vi.advanceTimersByTime(ms))
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 94 B5: a typed split lands two pieces with one undo', () => {
  it('"split deep work in half" keeps both pieces contiguous, with one undo', async () => {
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
    expect(part).toMatchObject({ startMin: 9 * 60 + 30, endMin: 10 * 60 })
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

  it('keeps a split ask as a to-do when its block does not exist', async () => {
    await boot()
    await say('split the bill in half')
    expect(inbox().map((c) => c.title)).toEqual(['split the bill in half'])
  })

  it('after a split, "it" points at the first piece', async () => {
    await boot([
      block({ id: 'fit', title: 'fitness', startMin: 18 * 60, endMin: 19 * 60 }),
      block({ id: 'dw', title: 'Deep work' }),
    ])
    await say('split deep work in half')
    await say('move it to friday')
    expect(blocks().find((b) => b.id === 'dw')?.dayKey).toBe('2026-06-12')
    expect(blocks().find((b) => b.id === 'fit')?.dayKey).toBe(TODAY)
  })

  it('a split past usual hours keeps the owner-named span contiguous', async () => {
    await boot(
      [
        block({
          id: 'dw',
          title: 'Deep work',
          dayKey: '2026-06-12',
          startMin: 16 * 60 + 30,
          endMin: 17 * 60 + 30,
        }),
      ],
      { plannableHours: { startMin: 9 * 60, endMin: 17 * 60 } }
    )
    await say('split deep work in half')
    expect(lastMew()).toContain('Split — Deep work now runs 16:30–17:00 on Friday')
    expect(spans(['dw'])).toEqual([['dw', 16 * 60 + 30, 17 * 60]])
    expect(useMew.getState().blocks.find((b) => b.title === 'Deep work (part 2)')).toMatchObject({
      dayKey: '2026-06-12',
      startMin: 17 * 60,
      endMin: 17 * 60 + 30,
    })
    expect(inbox()).toEqual([])
  })
})

describe('task 94 B6: clear my afternoon keeps everything else', () => {
  it('clears only open MEW blocks this afternoon, and one undo restores them', async () => {
    await boot(
      [
        block({ id: 'morning', title: 'Morning work' }),
        block({ id: 'afternoon', title: 'Afternoon work', startMin: 13 * 60, endMin: 14 * 60 }),
        block({
          id: 'protected',
          title: 'Held work',
          startMin: 12 * 60 + 30,
          endMin: 13 * 60,
          protected: true,
        }),
        block({
          id: 'calendar',
          title: 'Team sync',
          startMin: 14 * 60,
          endMin: 15 * 60,
          external: { calId: 'c', eventId: 'sync' },
        }),
        block({
          id: 'done',
          title: 'Finished work',
          status: 'done',
          startMin: 15 * 60,
          endMin: 16 * 60,
        }),
      ],
      {
        calendars: [
          { id: 'c', name: 'Work', who: 'me', provider: 'google', kind: 'import', readOnly: true },
        ],
      }
    )
    expect(blocks().map((b) => b.id)).toEqual([
      'afternoon',
      'calendar',
      'done',
      'morning',
      'protected',
    ])
    expect(blocks().find((b) => b.id === 'calendar')?.external).toBeDefined()
    await say('clear my afternoon')
    expect(blocks().map((b) => b.id)).toEqual(['calendar', 'done', 'morning'])
    expect(lastMew()).toMatch(/Cleared — 2 open blocks this afternoon removed/)
    expect(inbox()).toEqual([])
    await say('undo that')
    expect(blocks().map((b) => b.id)).toEqual([
      'afternoon',
      'calendar',
      'done',
      'morning',
      'protected',
    ])
    expect(inbox()).toEqual([])
  })

  it('clear my morning leaves the afternoon in place', async () => {
    await boot([
      block({ id: 'morning', title: 'Morning work' }),
      block({ id: 'afternoon', title: 'Afternoon work', startMin: 13 * 60, endMin: 14 * 60 }),
    ])
    await say('clear my morning')
    expect(blocks().map((b) => b.id)).toEqual(['afternoon'])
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

  it('trades day and start while each block keeps its own length', async () => {
    await boot([
      block({ id: 'fit', title: 'fitness', tag: 'health' }),
      block({
        id: 'pw',
        title: 'Paperwork',
        dayKey: '2026-06-12',
        startMin: 11 * 60,
        endMin: 11 * 60 + 30,
      }),
    ])
    await say('swap fitness and paperwork')
    expect(slots(['fit', 'pw'])).toEqual([
      ['fit', '2026-06-12', 11 * 60, 12 * 60],
      ['pw', TODAY, 9 * 60, 9 * 60 + 30],
    ])
    expect(lastMew()).toContain('Friday at 11:00')
    expect(lastMew()).toContain('today at 9:00')
    expect(lastMew()).toContain('Each keeps its own length')
  })

  it('a shape piece swapped onto another day leaves the shape mark behind', async () => {
    await boot([
      block({ id: 'fit', title: 'fitness', tag: 'health', setBy: 'shape' }),
      block({
        id: 'pw',
        title: 'Paperwork',
        dayKey: '2026-06-12',
        startMin: 11 * 60,
        endMin: 12 * 60,
      }),
    ])
    await say('swap fitness and paperwork')
    expect(blocks().find((b) => b.id === 'fit')?.dayKey).toBe('2026-06-12')
    expect(blocks().find((b) => b.id === 'fit')).not.toHaveProperty('setBy')
  })

  it('a shape piece swapped inside its day keeps the shape mark', async () => {
    await boot([
      block({ id: 'fit', title: 'fitness', tag: 'health', setBy: 'shape' }),
      block({ id: 'pw', title: 'Paperwork', startMin: 11 * 60, endMin: 12 * 60 }),
    ])
    await say('swap fitness and paperwork')
    expect(blocks().find((b) => b.id === 'fit')).toMatchObject({ setBy: 'shape' })
  })

  it('a which-one chip pins the target time and lands the swap', async () => {
    await boot([
      block({ id: 'fit-9', title: 'fitness', tag: 'health' }),
      block({ id: 'fit-14', title: 'fitness', tag: 'health', startMin: 14 * 60, endMin: 15 * 60 }),
      block({ id: 'pw', title: 'Paperwork', startMin: 11 * 60, endMin: 12 * 60 }),
    ])
    await say('swap fitness and paperwork')
    await choose('the 9:00')
    expect(spans(['fit-9', 'fit-14', 'pw'])).toEqual([
      ['fit-14', 14 * 60, 15 * 60],
      ['fit-9', 11 * 60, 12 * 60],
      ['pw', 9 * 60, 10 * 60],
    ])
    expect(inbox()).toEqual([])
  })

  it('keeps a swap ask as a to-do when neither block exists', async () => {
    await boot()
    await say('swap the sheets and towels')
    expect(inbox().map((c) => c.title)).toEqual(['swap the sheets and towels'])
  })

  it('after a swap, a stale "it" names neither block', async () => {
    await boot([
      block({ id: 'fit', title: 'fitness', tag: 'health' }),
      block({ id: 'pw', title: 'Paperwork', startMin: 11 * 60, endMin: 12 * 60 }),
      block({ id: 'earlier', title: 'Earlier', startMin: 18 * 60, endMin: 19 * 60 }),
    ])
    useMew.setState({ lastReferent: { blockId: 'earlier', ts: Date.now() } })
    await say('swap fitness and paperwork')
    await say('move it to friday')
    expect(lastMew()).toMatch(/which block/i)
    expect(slots(['fit', 'pw'])).toEqual([
      ['fit', TODAY, 11 * 60, 12 * 60],
      ['pw', TODAY, 9 * 60, 10 * 60],
    ])
    expect(blocks().find((b) => b.id === 'earlier')?.dayKey).toBe(TODAY)
  })

  it('a recurring swap asks for just this occurrence before it moves', async () => {
    await boot([
      block({ id: 'fit-9', title: 'fitness', tag: 'health', recurringBlockId: 'fit-series' }),
      block({
        id: 'fit-next',
        title: 'fitness',
        tag: 'health',
        dayKey: '2026-06-10',
        startMin: 10 * 60,
        endMin: 11 * 60,
        recurringBlockId: 'fit-series',
      }),
      block({ id: 'pw', title: 'Paperwork', startMin: 11 * 60, endMin: 12 * 60 }),
    ])
    await say('swap fitness at 9:00 and paperwork')
    expect(lastMew()).toContain('repeats')
    expect(lastChoices().map((c) => c.label)).toEqual(['just this one'])
    expect(spans(['fit-9', 'pw'])).toEqual([
      ['fit-9', 9 * 60, 10 * 60],
      ['pw', 11 * 60, 12 * 60],
    ])
    await choose('just this one')
    expect(spans(['fit-9', 'fit-next', 'pw'])).toEqual([
      ['fit-9', 11 * 60, 12 * 60],
      ['fit-next', 10 * 60, 11 * 60],
      ['pw', 9 * 60, 10 * 60],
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
      expect(lastMew()).toBe('Today: 1 mew · 1 open block left. Done: Finished work.')
      expect(blocks()).toEqual(before)
      expect(inbox()).toEqual([])
    }
  )

  it('counts and names the same done blocks, leaving a breather out of both', async () => {
    await boot([
      block({ id: 'rest', title: 'Breather', tag: 'rest', status: 'done' }),
      block({ id: 'done', title: 'Paperwork', status: 'done' }),
    ])
    await say('what did I get done today?')
    expect(lastMew()).toBe('Today: 1 mew · 0 open blocks left. Done: Paperwork.')
  })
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
    useMew.setState((s) => ({
      engine: { ...s.engine, lastFired: {} },
      settings: { ...s.settings, nudgeLastFired: {} },
    }))
    expect(useMew.getState().engine.lastFired['morning-brief']).toBeUndefined()
    const count = useMew.getState().chat.filter((m) => m.nudgeType === 'morning-brief').length
    await useMew.getState().tick()
    expect(useMew.getState().chat.filter((m) => m.nudgeType === 'morning-brief')).toHaveLength(
      count
    )
    expect(useMew.getState().engine.lastFired['morning-brief']?.key).toBe(TODAY)
    expect(inbox()).toEqual([])
    await say('undo that')
    expect(memory().some((e) => e.kind === 'nudge_mute' && e.nudgeType === 'morning-brief')).toBe(
      false
    )
    expect(inbox()).toEqual([])
  })

  it('does not claim to mute a safety line', async () => {
    await boot()
    useMew.setState((s) => ({
      chat: [
        ...s.chat,
        {
          id: 'safety',
          role: 'nudge',
          body: 'Your data stays on this device.',
          ts: Date.now(),
          nudgeType: 'storage',
          nudgeLabel: 'saving',
          actions: [],
        },
      ],
    }))
    await say('stop suggesting that')
    expect(lastMew()).toContain('A new suggestion will name its kind')
    expect(memory().some((e) => e.kind === 'nudge_mute')).toBe(false)
  })

  it('does not mute an old nudge after a newer MEW line', async () => {
    await boot()
    useMew.setState((s) => ({
      chat: [
        ...s.chat,
        {
          id: 'old-nudge',
          role: 'nudge',
          body: 'A shape for today',
          ts: Date.now() - 2_000,
          nudgeType: 'morning-brief',
          nudgeLabel: 'morning brief',
          actions: [],
        },
        { id: 'newer', role: 'mew', body: 'Your week is as it stands.', ts: Date.now() - 1_000 },
      ],
    }))
    await say('stop suggesting that')
    expect(lastMew()).toContain('A new suggestion will name its kind')
    expect(memory().some((e) => e.kind === 'nudge_mute')).toBe(false)
  })
})
