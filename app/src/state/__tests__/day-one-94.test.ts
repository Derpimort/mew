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
const TOMORROW = '2026-06-10'
const FRIDAY = '2026-06-12'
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
const choose = async (label: string) => {
  const line = useMew.getState().chat.findLast((m) => m.choices?.some((c) => c.label === label))!
  await useMew.getState().pickChoice(line.id, line.choices!.find((c) => c.label === label)!.id)
  await flush()
}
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

  it('reads through the block that starts when the current one ends', async () => {
    await boot([
      block({ id: 'pw', endMin: 10 * 60 }),
      block({ id: 'fit', title: 'Fitness', startMin: 10 * 60, endMin: 11 * 60 }),
    ])
    await say('what now?')
    expect(lastMew()).toBe("Paperwork is on now, 9:00–10:00. You're free at 11:00.")
    expect(inbox()).toEqual([])
  })

  it('"am I free at 3pm?" answers with the free time before the next block', async () => {
    await boot([block({ startMin: 15 * 60 + 30, endMin: 16 * 60 })])
    await say('am I free at 3pm?')
    expect(lastMew()).toBe("You're free at 15:00 for 30 min, until Paperwork at 15:30.")
    expect(inbox()).toEqual([])
  })

  it.each([
    ['am I free at 3pm tomorrow?', TOMORROW],
    ['am I free at 3pm on friday?', FRIDAY],
  ])('"%s" reads that day', async (text, dayKey) => {
    await boot([block({ dayKey, startMin: 15 * 60 + 30, endMin: 16 * 60 })])
    await say(text)
    expect(lastMew()).toBe("You're free at 15:00 for 30 min, until Paperwork at 15:30.")
    expect(inbox()).toEqual([])
  })

  it('"am I free at 3?" reads the afternoon, not the night', async () => {
    await boot([block({ startMin: 15 * 60 + 30, endMin: 16 * 60 })])
    await say('am I free at 3?')
    expect(lastMew()).toBe("You're free at 15:00 for 30 min, until Paperwork at 15:30.")
    expect(inbox()).toEqual([])
  })
})

describe('task 94 B2: help shows working asks, with undo only when it applies', () => {
  const labels = ['plan my day', "what's on today?", 'what are my rules?', 'keep a rule']
  const prompt =
    'I can plan your day, show today, read your rules, and keep a rule. Pick one to try it.'

  it.each(['help', 'what can you do?'])('"%s" offers the four things that work', async (text) => {
    await boot()
    await say(text)
    expect(lastMew()).toBe(prompt)
    expect(choices()).toEqual(labels)
    expect(inbox()).toEqual([])
  })

  it('keep a rule shows the form and writes no rule', async () => {
    await boot()
    await say('help')
    await choose('keep a rule')
    expect(lastMew()).toBe(
      'Tell me a rule like "remember that fitness takes 40 min" and I\'ll keep it.'
    )
    expect(useMew.getState().memory.filter((e) => e.kind === 'preference')).toEqual([])
  })

  it('with a change to take back, help offers undo and it lands', async () => {
    await boot()
    await say('fitness at 6pm')
    await say('help')
    expect(choices()).toContain('undo that')
    await choose('undo that')
    expect(useMew.getState().blocks.filter((b) => b.title === 'fitness')).toEqual([])
    expect(inbox()).toEqual([])
  })

  it('after a read spends the one-message undo hold, help offers no undo', async () => {
    await boot()
    await say('fitness at 6pm')
    await say("what's next?")
    await say('help')
    expect(choices()).not.toContain('undo that')
  })

  it('after a read spends the one-message undo hold, a correction names no undo', async () => {
    await boot()
    await say('fitness at 6pm')
    await say("what's next?")
    await say("that's wrong")
    expect(lastMew()).toBe('Your week is as it stands. I can read today, or plan it with you.')
    expect(choices()).toEqual(["what's on today?", 'plan my day'])
  })

  it('two help turns keep the hold, so the offered undo still lands', async () => {
    await boot()
    await say('fitness at 6pm')
    await say('help')
    await say('help')
    expect(choices()).toContain('undo that')
    await choose('undo that')
    expect(useMew.getState().blocks.filter((b) => b.title === 'fitness')).toEqual([])
  })
})

describe('task 94 B3: corrections offer a way forward and capture nothing', () => {
  it.each(["that's wrong", 'not that one'])(
    '"%s" offers working reads when there is no undo to name',
    async (text) => {
      await boot()
      await say(text)
      expect(lastMew()).toBe('Your week is as it stands. I can read today, or plan it with you.')
      expect(choices()).toEqual(["what's on today?", 'plan my day'])
      expect(inbox()).toEqual([])
    }
  )

  it('after a change, wrong day puts undo first and moves to tomorrow', async () => {
    await boot()
    await say('fitness at 6pm')
    await say('wrong day')
    expect(lastMew()).toBe('I can take back the last change, or move it to tomorrow.')
    expect(choices()).toEqual(['undo that', 'move it to tomorrow', 'pick a day'])
    await choose('move it to tomorrow')
    expect(useMew.getState().blocks.find((b) => b.title === 'fitness')?.dayKey).toBe(TOMORROW)
    expect(inbox()).toEqual([])
  })

  it('pick a day offers real days, and the Friday chip moves the block', async () => {
    await boot()
    await say('fitness at 6pm')
    await say('wrong day')
    await choose('pick a day')
    expect(choices()).toEqual(['tomorrow', 'thursday', 'friday'])
    await choose('friday')
    expect(useMew.getState().blocks.find((b) => b.title === 'fitness')?.dayKey).toBe(FRIDAY)
    expect(inbox()).toEqual([])
  })
})

describe('a command typed after its chip was picked still runs', () => {
  it('the correction offer: "move it to tomorrow" tapped, then "undo that" typed', async () => {
    await boot()
    await say('fitness at 6pm')
    await say('wrong day')
    await choose('move it to tomorrow')
    expect(useMew.getState().blocks.find((b) => b.title === 'fitness')?.dayKey).toBe(TOMORROW)
    await say('undo that')
    expect(useMew.getState().blocks.find((b) => b.title === 'fitness')?.dayKey).toBe(TODAY)
    expect(lastMew()).toContain('Undone')
  })

  it('the help offer: "plan my day" tapped, then typed again', async () => {
    await boot()
    await say('help')
    await choose('plan my day')
    await say('plan my day')
    expect(lastMew()).toBe(
      'Today already holds what your rules and meals ask of it, so the day stays as it is.'
    )
    expect(inbox()).toEqual([])
  })
})
