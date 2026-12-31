/* Task 94, slice B1-B3, through the real store, keyless: the readout, the
   chips, and an unchanged inbox. Every boot carries memory, so the week starts
   empty unless a row seeds a block. Fixtures use the neutral scenario. */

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

const boot = async (blocks: Block[] = []) => {
  vi.setSystemTime(AT)
  await freshStore(useMew, { at: AT, memory: HISTORY, blocks, pristine })
}
const flush = () => settle((ms) => vi.advanceTimersByTime(ms))
const say = async (text: string) => {
  await useMew.getState().speak(text)
  await flush()
}
const last = () =>
  useMew
    .getState()
    .chat.filter((m) => m.role === 'mew')
    .at(-1)!
const lastMew = () => last().body
const choices = () => (last().choices ?? []).map((c) => c.label)
const inbox = () => useMew.getState().captures

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 94 B1: the next block and the free time around it', () => {
  it('"what\'s next?" names the next open block and the free time until it', async () => {
    await boot([block({ startMin: 11 * 60, endMin: 12 * 60 })])
    await say("what's next?")
    expect(lastMew()).toBe("Next is Paperwork at 11:00. You're free for 1h 20 min until then.")
    expect(inbox()).toEqual([])
  })

  it('"what now?" names the block in progress and when it ends', async () => {
    await boot([block({})])
    await say('what now?')
    expect(lastMew()).toBe("Paperwork is on now, 9:00–10:00. You're free at 10:00.")
    expect(inbox()).toEqual([])
  })

  it('"am I free at 3pm?" answers with the free time before the next block', async () => {
    await boot([block({ startMin: 15 * 60 + 30, endMin: 16 * 60 })])
    await say('am I free at 3pm?')
    expect(lastMew()).toBe("You're free at 15:00 for 30 min, until Paperwork at 15:30.")
    expect(inbox()).toEqual([])
  })
})

describe('task 94 B2: help is five executable choices, never a capture', () => {
  const labels = [
    'plan my day',
    "what's on today?",
    'what are my rules?',
    'remember that fitness takes 40 min',
    'undo that',
  ]
  const prompt =
    'I can plan your day, show today, read your rules, keep a rule, and take back your last change — all keyless.'

  it.each(['help', 'what can you do?'])(
    '"%s" offers the five things that work keyless',
    async (text) => {
      await boot()
      await say(text)
      expect(lastMew()).toBe(prompt)
      expect(choices()).toEqual(labels)
      expect(inbox()).toEqual([])
    }
  )
})

describe('task 94 B3: corrections offer a way forward and capture nothing', () => {
  it.each(["that's wrong", 'not that one'])('"%s" offers undo first', async (text) => {
    await boot()
    await say(text)
    expect(lastMew()).toBe('I can take back the last change.')
    expect(choices()).toEqual(['undo that'])
    expect(inbox()).toEqual([])
  })

  it('"wrong day" also offers tomorrow and a day pick', async () => {
    await boot()
    await say('wrong day')
    expect(lastMew()).toBe('I can take back the last change, or move it to tomorrow.')
    expect(choices()).toEqual(['undo that', 'move it to tomorrow', 'pick a day'])
    expect(inbox()).toEqual([])
  })

  it('the day pick asks which day, still with an empty inbox', async () => {
    await boot()
    await say('pick a day')
    expect(lastMew()).toBe("Which day should it be? Name it and I'll move it there.")
    expect(inbox()).toEqual([])
  })
})
