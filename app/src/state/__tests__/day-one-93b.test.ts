/* Task 93, groups 4-7: the day-one sentences through the real store, keyless.
   Groups 4 and 6: the receipt, one undo, and nothing in the inbox. Groups 5
   and 7: the new sentence does in the store exactly what the phrase that
   works on the RC does ("plan my day", "cancel fitness today"): the same
   week and the same reply, and nothing in the inbox. Every boot carries
   memory, so the week starts empty (no sample week). Neutral fixtures. */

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
  title: 'Fitness',
  tag: 'health',
  dayKey: TODAY,
  startMin: 18 * 60,
  endMin: 19 * 60,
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
/** the week as it stands: title, day and span, ids left out */
const week = () =>
  useMew
    .getState()
    .blocks.map((b) => [b.title, b.dayKey, b.startMin, b.endMin])
    .sort()
const inbox = () => useMew.getState().captures

/** what one line leaves behind: the week, MEW's reply, and the inbox */
const after = async (line: string, blocks: Block[] = []) => {
  await boot(blocks)
  await say(line)
  return { week: week(), reply: lastMew(), inbox: inbox().length }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 93 group 4: "add paperwork this afternoon"', () => {
  it('lands inside the afternoon at less than its whole span, one undo takes it back, and the inbox stays empty', async () => {
    await boot()
    await say('add paperwork this afternoon')
    const [p] = tasks()
    expect(p.title).toBe('paperwork')
    expect(p.dayKey).toBe(TODAY)
    expect(p.startMin).toBeGreaterThanOrEqual(13 * 60)
    expect(p.endMin).toBeLessThanOrEqual(17 * 60)
    expect(p.endMin - p.startMin).toBeLessThan(4 * 60)
    expect(inbox()).toEqual([])
    await say('undo that')
    expect(tasks()).toEqual([])
    expect(inbox()).toEqual([])
  })
})

describe('task 93 group 4: a part of the day is the span the block lands in', () => {
  it('with this afternoon held, "add paperwork this afternoon" lands tomorrow afternoon and says why', async () => {
    await boot([
      block({ id: 'pm', title: 'Board prep', tag: 'work', startMin: 13 * 60, endMin: 17 * 60 }),
    ])
    await say('add paperwork this afternoon')
    const [p] = tasks().filter((b) => b.id !== 'pm')
    expect(p.title).toBe('paperwork')
    expect(p.dayKey).toBe('2026-06-10')
    expect(p.startMin).toBeGreaterThanOrEqual(13 * 60)
    expect(p.endMin).toBeLessThanOrEqual(17 * 60)
    expect(
      useMew
        .getState()
        .chat.some((m) =>
          m.body.includes('this afternoon is held, so this is the nearest afternoon with room')
        )
    ).toBe(true)
    expect(inbox()).toEqual([])
  })

  it('"add paperwork tomorrow morning" lands tomorrow before noon', async () => {
    await boot()
    await say('add paperwork tomorrow morning')
    const [p] = tasks()
    expect([p.title, p.dayKey]).toEqual(['paperwork', '2026-06-10'])
    expect(p.endMin).toBeLessThanOrEqual(12 * 60)
    expect(p.endMin - p.startMin).toBeLessThan(3 * 60)
    expect(inbox()).toEqual([])
  })
})

describe('task 93 group 5: "help me plan my day" is "plan my day"', () => {
  it('leaves the same week and the same reply, and nothing in the inbox', async () => {
    const asked = await after('help me plan my day')
    const plain = await after('plan my day')
    expect(asked).toEqual(plain)
    expect(asked.inbox).toBe(0)
  })
})

describe('task 93 group 6: "make it 4pm" after "fitness at 6pm"', () => {
  it('moves fitness to 16:00, one undo puts it back at 18:00, and the inbox stays empty', async () => {
    await boot()
    await say('fitness at 6pm')
    await say('make it 4pm')
    expect(tasks().map((b) => [b.title, b.dayKey, b.startMin])).toEqual([
      ['fitness', TODAY, 16 * 60],
    ])
    expect(lastMew()).toMatch(/16:00/)
    expect(inbox()).toEqual([])
    await say('undo that')
    expect(tasks().map((b) => b.startMin)).toEqual([18 * 60])
    expect(inbox()).toEqual([])
  })
})

describe('task 93 group 7: "skip fitness today" is "cancel fitness today"', () => {
  it('leaves the same week and the same reply, and nothing in the inbox', async () => {
    const asked = await after('skip fitness today', [block({ id: 'fit' })])
    const plain = await after('cancel fitness today', [block({ id: 'fit' })])
    expect(asked).toEqual(plain)
    expect(asked.inbox).toBe(0)
  })
})

/* review round 1 (M1): the receipt says what "free up" keeps, and what is
   still inside it; nothing moves */
describe('task 93 part 2 round 1: "free up tomorrow morning" says what it keeps', () => {
  it('names the morning, and the block already in it, which stays where it is', async () => {
    await boot([
      block({
        id: 'pw',
        title: 'Paperwork',
        tag: 'work',
        dayKey: '2026-06-10',
        startMin: 10 * 60,
        endMin: 11 * 60,
      }),
    ])
    await say('free up tomorrow morning')
    expect(lastMew()).toMatch(/Wednesday morning kept free/)
    expect(lastMew()).toMatch(/Paperwork at 10:00 still sits in it/)
    const pw = useMew.getState().blocks.find((b) => b.id === 'pw')!
    expect([pw.dayKey, pw.startMin, pw.endMin]).toEqual(['2026-06-10', 10 * 60, 11 * 60])
    expect(inbox()).toEqual([])
  })
})

/* review round 1 (m1): an evening said with a day is the evening window */
describe('task 93 part 2 round 1: "add reading tomorrow evening"', () => {
  it('lands tomorrow evening at less than the whole evening', async () => {
    await boot()
    await say('add reading tomorrow evening')
    const [r] = tasks()
    expect([r.title, r.dayKey]).toEqual(['reading', '2026-06-10'])
    expect(r.startMin).toBeGreaterThanOrEqual(17 * 60)
    expect(r.endMin - r.startMin).toBeLessThan(3 * 60)
    expect(inbox()).toEqual([])
  })
})

/* review round 1 (m2): the task's check, an empty selector shifts only
   today's blocks from now on */
describe('task 93 part 2 round 1: "push everything back 30 min" at 9:40', () => {
  it('moves what is still to come, and leaves the block that has started', async () => {
    await boot([
      block({ id: 'su', title: 'Standup', tag: 'work', startMin: 9 * 60, endMin: 10 * 60 }),
      block({ id: 'pw', title: 'Paperwork', tag: 'work', startMin: 11 * 60, endMin: 12 * 60 }),
    ])
    await say('push everything back 30 min')
    const at = (id: string) => {
      const b = useMew.getState().blocks.find((x) => x.id === id)!
      return [b.dayKey, b.startMin, b.endMin]
    }
    expect(at('pw')).toEqual([TODAY, 11 * 60 + 30, 12 * 60 + 30])
    expect(at('su')).toEqual([TODAY, 9 * 60, 10 * 60])
  })
})
