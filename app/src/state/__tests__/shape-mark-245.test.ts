/* Task 245: a shape's mark ('laid by a shape', Block.setBy) means a shape laid
   this piece on THIS day, so it stays behind whenever the block's day changes:
   a roll, a move to another day (an ask, the kinder shape's apply) and a
   batch move. A move inside the day keeps it, and an undo of a move to another
   day puts the piece back with its mark. Through the real store, keyless.
   Every boot carries memory, so the week holds only the fixtures. Fixtures use
   the neutral scenario. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, ChatMessage, MemoryEvent } from '../../domain/types'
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

import { makeExecutor, useMew } from '../store'
import { runTool } from '../../adapters/model/tools'

const pristine = useMew.getState()
const TUE = (h: number, m = 0) => new Date(2026, 5, 9, h, m) // Tuesday, June 9
const TODAY = '2026-06-09'
const TOMORROW = '2026-06-10'
const THU = '2026-06-11'
const FRI = '2026-06-12'

/** one finished session last week: a profile with history, so no sample week */
const SEEN: MemoryEvent = {
  id: 'seen',
  ts: new Date(2026, 5, 2, 10).getTime(),
  kind: 'completed',
  dayKey: '2026-06-02',
  title: 'notes',
  tag: 'work',
  plannedMin: 30,
  startMin: 9 * 60 + 30,
  endMin: 10 * 60,
}
/** a piece today's shape laid */
const piece = (id: string, title: string, startMin: number, endMin: number): Block => ({
  id,
  title,
  tag: 'work',
  dayKey: TODAY,
  startMin,
  endMin,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'mew',
  setBy: 'shape',
})

const boot = async (blocks: Block[]) => {
  vi.setSystemTime(TUE(9))
  await freshStore(useMew, {
    at: TUE(9),
    memory: [SEEN],
    blocks,
    settings: { sustenance: 'off' },
    pristine,
  })
}
const flush = () => settle((ms) => vi.advanceTimersByTime(ms))
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await flush()
}
const byId = (id: string) => useMew.getState().blocks.find((b) => b.id === id)
/** where a block is, and its mark */
const at = (id: string) => {
  const b = byId(id)
  return b && [b.dayKey, b.startMin, b.setBy]
}
const pick = async (label: string) => {
  const msg = useMew
    .getState()
    .chat.filter((m) => (m.choices?.length ?? 0) > 0)
    .at(-1)!
  const choice = msg.choices!.find((c) => c.label === label)!
  await useMew.getState().pickChoice(msg.id, choice.id)
  await flush()
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe("task 245: a shape's mark stays on the day the shape laid it", () => {
  it('"move paperwork to friday": the piece lands on Friday as the owner’s', async () => {
    await boot([piece('p', 'Paperwork', 14 * 60, 15 * 60)])
    await say('move paperwork to friday')
    expect(byId('p')?.dayKey, 'moved to Friday').toBe(FRI)
    expect(byId('p')?.setBy).toBeUndefined()
  })

  it('a named-time ask over held time puts the piece back with its mark', async () => {
    await boot([
      piece('p', 'Paperwork', 14 * 60, 15 * 60),
      { ...piece('meeting', 'Team sync', 14 * 60, 15 * 60), dayKey: FRI, protected: true },
    ])
    await say('move paperwork to friday at 2pm')
    expect(at('p')).toEqual([FRI, 14 * 60, undefined])
    const putBack = useMew
      .getState()
      .chat.findLast((m) => m.choices?.some((c) => c.label === 'put it back'))
    expect(putBack?.body).toBe(
      'Paperwork sits Friday 14:00–15:00, as you asked: it shares 14:00–15:00 with Team sync, a fixed time. It stood today 14:00–15:00 before.'
    )
    await pick('put it back')
    expect(at('p')).toEqual([TODAY, 14 * 60, 'shape'])
  })

  it('a plan at a named time keeps a set piece marked through put-back', async () => {
    await boot([
      { ...piece('p', 'Paperwork', 14 * 60, 15 * 60), dayKey: FRI },
      { ...piece('meeting', 'Team sync', 16 * 60, 17 * 60), dayKey: FRI, protected: true },
    ])
    await runTool(
      'plan_blocks',
      {
        places: [
          {
            title: 'Paperwork',
            tag: 'work',
            dayOffset: 3,
            startMin: 16 * 60,
            durationMin: 60,
            startStated: true,
            durationStated: true,
          },
        ],
      },
      await makeExecutor()
    )
    await flush()
    expect(at('p')).toEqual([FRI, 16 * 60, 'shape'])
    const putBack = useMew
      .getState()
      .chat.findLast((m) => m.choices?.some((c) => c.label === 'put it back'))
    expect(putBack).toBeDefined()
    expect(putBack!.body).toContain('It stood Friday 14:00–15:00 before.')
    await pick('put it back')
    expect(at('p')).toEqual([FRI, 14 * 60, 'shape'])
  })

  it('a drag to another day puts the piece back with its mark', async () => {
    await boot([
      piece('p', 'Paperwork', 14 * 60, 15 * 60),
      { ...piece('meeting', 'Team sync', 14 * 60, 15 * 60), dayKey: FRI, protected: true },
    ])
    await useMew.getState().dragMove('p', FRI, 14 * 60)
    await flush()
    expect(at('p')).toEqual([FRI, 14 * 60, undefined])
    const putBack = useMew
      .getState()
      .chat.findLast((m) => m.choices?.some((c) => c.label === 'put it back'))
    expect(putBack?.body).toBe(
      'Moved — Paperwork now lives Friday at 14:00 — it shares 14:00–15:00 with Team sync, a fixed time. Putting it back today at 14:00 is one tap away on screen.'
    )
    await pick('put it back')
    expect(at('p')).toEqual([TODAY, 14 * 60, 'shape'])
  })

  it('a resize over held time puts the piece back with its mark', async () => {
    await boot([
      piece('p', 'Paperwork', 14 * 60, 15 * 60),
      { ...piece('meeting', 'Team sync', 14 * 60, 15 * 60), protected: true },
    ])
    expect(await useMew.getState().dragMove('p', TODAY, 14 * 60, 90)).toBe('resized')
    await flush()
    expect(byId('p')).toMatchObject({
      dayKey: TODAY,
      startMin: 14 * 60,
      endMin: 15 * 60 + 30,
      setBy: 'shape',
    })
    await pick('put it back')
    expect(byId('p')).toMatchObject({
      dayKey: TODAY,
      startMin: 14 * 60,
      endMin: 15 * 60,
      setBy: 'shape',
    })
  })

  it('the chip adds no mark to a piece that never had one', async () => {
    await boot([
      { ...piece('p', 'Paperwork', 14 * 60, 15 * 60), setBy: undefined },
      { ...piece('meeting', 'Team sync', 14 * 60, 15 * 60), dayKey: FRI, protected: true },
    ])
    await say('move paperwork to friday at 2pm')
    await pick('put it back')
    expect(at('p')).toEqual([TODAY, 14 * 60, undefined])
  })

  it('"undo that" after a move to Friday puts the piece back with its mark', async () => {
    await boot([piece('p', 'Paperwork', 14 * 60, 15 * 60)])
    await say('move paperwork to friday')
    expect(byId('p')?.dayKey, 'moved to Friday').toBe(FRI)
    await say('undo that')
    expect(at('p')).toEqual([TODAY, 14 * 60, 'shape'])
  })

  it('a move inside the day keeps the mark: "move paperwork to 4pm"', async () => {
    await boot([piece('p', 'Paperwork', 14 * 60, 15 * 60)])
    await say('move paperwork to 4pm')
    expect(at('p')).toEqual([TODAY, 16 * 60, 'shape'])
  })

  it("a batch move to tomorrow: both pieces land there as the owner's", async () => {
    await boot([
      piece('p', 'Paperwork', 14 * 60, 15 * 60),
      piece('b', 'Budget review', 16 * 60, 17 * 60),
    ])
    await say("move all of today's work to tomorrow")
    await pick('do it')
    expect(at('p')).toEqual([TOMORROW, 14 * 60, undefined])
    expect(at('b')).toEqual([TOMORROW, 16 * 60, undefined])
  })

  it('a batch shift inside the day keeps the marks', async () => {
    await boot([
      piece('p', 'Paperwork', 17 * 60, 17 * 60 + 30),
      piece('b', 'Budget review', 18 * 60, 18 * 60 + 30),
    ])
    await say('push everything after 5pm back 30 min')
    expect(at('p')).toEqual([TODAY, 17 * 60 + 30, 'shape'])
    expect(at('b')).toEqual([TODAY, 18 * 60 + 30, 'shape'])
  })

  it("the kinder shape's apply moves a piece to Thursday as the owner's", async () => {
    await boot([piece('p', 'Paperwork', 14 * 60, 15 * 60)])
    /* the offer as the kinder-plan nudge posts it, naming one move */
    const offer: ChatMessage = {
      id: 'kinder',
      role: 'nudge',
      ts: TUE(9).getTime(),
      nudgeType: 'kinder-plan',
      nudgeLabel: 'the kinder shape',
      body: "Here's the kinder shape: Paperwork → thursday.",
      actions: [
        { id: 'apply', label: 'Apply the shape', kind: 'primary' },
        { id: 'skip', label: 'Not this week', kind: 'secondary' },
      ],
      payload: {
        moves: JSON.stringify([
          {
            blockId: 'p',
            title: 'Paperwork',
            fromDayKey: TODAY,
            toDayKey: THU,
            toStartMin: 10 * 60,
          },
        ]),
      },
    }
    useMew.setState((s) => ({ chat: [...s.chat, offer] }))
    useMew.getState().nudgeAction('kinder', 'apply')
    await flush()
    expect(at('p')).toEqual([THU, 10 * 60, undefined])
  })
})
