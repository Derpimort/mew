/* Task 104, through the REAL store: the morning knows yesterday. Wednesday
   evening three blocks stay open; at Thursday's 8:30 the brief names them,
   highest rank first, and the morning offers them in one message: "bring 3
   from yesterday", whose preview moves each into today at the place the
   owner's rules pick, and "leave them", which changes nothing. Nothing moves
   without the tap, and one undo takes the tap back. storeHarness fakes the
   adapters; the keyless floor. Fixtures use the neutral scenario. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, ChatMessage, MemoryEvent } from '../../domain/types'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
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
const THU = (h: number, m = 0) => new Date(2026, 5, 11, h, m) // Thursday, June 11
const WED = (h: number, m = 0) => new Date(2026, 5, 10, h, m)
const WED_KEY = '2026-06-10'
const THU_KEY = '2026-06-11'

const priority = (match: string, rank: number, i: number): MemoryEvent => ({
  id: `pref-${i}`,
  ts: THU(6).getTime() - 86_400_000 + i,
  kind: 'preference',
  dayKey: WED_KEY,
  pref: {
    kind: 'priority',
    match,
    value: String(rank),
    stated: `${match} is priority ${rank}`,
    spec: { t: 'priority', rank },
    source: 'stated',
  },
})
/** the owner's priorities: fitness, paperwork, work, personal time */
const PRIORITIES = [
  priority('fitness', 1, 0),
  priority('paperwork', 2, 1),
  priority('work', 3, 2),
  priority('personal time', 4, 3),
]

const block = (over: Partial<Block> & Pick<Block, 'id' | 'title'>): Block => ({
  tag: 'private',
  dayKey: WED_KEY,
  startMin: 9 * 60,
  endMin: 10 * 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
  ...over,
})
/* Wednesday, in day order: paperwork 5:30, partner time 19:30, personal time
   21:00 left open; gaming done. Thursday holds the team sync, 9:00 to 12:00 */
const WEEK: Block[] = [
  block({ id: 'paper', title: 'Paperwork', startMin: 5 * 60 + 30, endMin: 6 * 60 + 30 }),
  block({ id: 'partner', title: 'Partner time', startMin: 19 * 60 + 30, endMin: 20 * 60 + 30 }),
  block({ id: 'personal', title: 'Personal time', startMin: 21 * 60, endMin: 21 * 60 + 45 }),
  block({
    id: 'gaming',
    title: 'Gaming',
    status: 'done',
    startMin: 16 * 60 + 45,
    endMin: 17 * 60 + 30,
  }),
  block({
    id: 'sync',
    title: 'Team sync',
    tag: 'work',
    dayKey: THU_KEY,
    startMin: 9 * 60,
    endMin: 12 * 60,
    calendarRefs: ['cal'],
    external: { calId: 'cal', eventId: 'sync' },
  }),
]

/** 8:00, inside quiet hours, then the first tick after them: the brief, the
    day's proposal and the offer */
const boot = async (blocks = WEEK) => {
  const at = THU(8, 0)
  vi.setSystemTime(at)
  await freshStore(useMew, { at, memory: PRIORITIES, blocks, pristine })
  vi.setSystemTime(THU(8, 31))
  useMew.getState().tick()
  await flush()
}
const flush = () => settle((ms) => vi.advanceTimersByTime(ms))
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await flush()
}
const pick = async (msg: ChatMessage, id: string) => {
  await useMew.getState().pickChoice(msg.id, id)
  await flush()
}
const chat = () => useMew.getState().chat
const offers = () => chat().filter((m) => m.choices?.some((c) => c.id === 'yesterday-bring'))
const spanOf = (id: string) => {
  const b = useMew.getState().blocks.find((x) => x.id === id)!
  return { dayKey: b.dayKey, startMin: b.startMin, endMin: b.endMin }
}
const OPEN_IDS = ['paper', 'personal', 'partner'] // highest rank first

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 104: the morning knows yesterday', () => {
  it("the 8:31 brief names yesterday's three open blocks, highest rank first", async () => {
    await boot()
    const brief = chat().find((m) => m.nudgeType === 'morning-brief')!
    expect(brief.body).toContain(
      'from yesterday: three still open — Paperwork, Personal time and Partner time'
    )
  })

  it('the morning offers them in one message: "bring 3 from yesterday", previewed into today, and "leave them"', async () => {
    await boot()
    expect(offers()).toHaveLength(1)
    const offer = offers()[0]
    expect(offer.body).toMatch(
      /^Three from yesterday are still open: Paperwork, Personal time and Partner time\. /
    )
    expect(offer.choices!.map((c) => c.label)).toEqual(['bring 3 from yesterday', 'leave them'])
    const ghosts = offer.choices![0].preview!.ghosts
    expect(ghosts.map((g) => [g.kind, g.blockId, g.dayKey])).toEqual(
      OPEN_IDS.map((id) => ['move', id, THU_KEY])
    )
    /* placed by the rules: inside the owner's hours, from now on, clear of the
       sync and of each other */
    const spans = ghosts.map((g) => [g.startMin, g.endMin])
    for (const [s, e] of spans) {
      expect(s).toBeGreaterThanOrEqual(8 * 60 + 30)
      expect(s >= 12 * 60 || e <= 9 * 60).toBe(true)
    }
    for (let i = 0; i < spans.length; i++)
      for (let j = i + 1; j < spans.length; j++)
        expect(spans[i][1] <= spans[j][0] || spans[j][1] <= spans[i][0]).toBe(true)
    /* nothing moves without the tap */
    for (const id of OPEN_IDS) expect(spanOf(id).dayKey).toBe(WED_KEY)
  })

  it('the tap moves all three as previewed, and one undo puts them back', async () => {
    await boot()
    const offer = offers()[0]
    expect(offer).toBeDefined()
    const ghosts = offer.choices![0].preview!.ghosts
    const before = OPEN_IDS.map(spanOf)
    await pick(offer, 'yesterday-bring')
    expect(OPEN_IDS.map(spanOf)).toEqual(
      OPEN_IDS.map((id) => {
        const g = ghosts.find((x) => x.blockId === id)!
        return { dayKey: g.dayKey, startMin: g.startMin, endMin: g.endMin }
      })
    )
    await say('undo that')
    expect(OPEN_IDS.map(spanOf)).toEqual(before)
  })

  it('"leave them" changes nothing', async () => {
    await boot()
    const offer = offers()[0]
    expect(offer).toBeDefined()
    const before = useMew.getState().blocks
    await pick(offer, 'yesterday-leave')
    expect(useMew.getState().blocks).toEqual(before)
  })

  it('once a morning: a restart offers nothing more', async () => {
    await boot()
    expect(offers()).toHaveLength(1)
    vi.setSystemTime(THU(9, 0))
    useMew.setState(
      {
        ...pristine,
        lastTickDay: THU_KEY,
        nowMs: THU(9).getTime(),
        lastActivityMs: THU(9).getTime(),
      },
      true
    )
    await useMew.getState().hydrate()
    vi.setSystemTime(THU(9, 1))
    useMew.getState().tick()
    await flush()
    expect(offers()).toHaveLength(1)
  })

  /* (b2), as ruled: one offer per subject. Task 160's morning settle stays as
     it is: a close-loop queued overnight with MEW left open is made again at
     the flush, and the morning offer leaves its block out. After a restart on
     a new day nothing is delivered again: the block is the offer's */
  const TITLES: Record<string, string> = {
    paper: 'Paperwork',
    personal: 'Personal time',
    partner: 'Partner time',
  }
  /** Wednesday 21:00, inside quiet hours: the close-loop goes to the queue;
      the block it carries */
  const queueCloseLoop = async () => {
    const at = WED(21, 0)
    vi.setSystemTime(at)
    await freshStore(useMew, { at, memory: PRIORITIES, blocks: WEEK, pristine })
    vi.setSystemTime(WED(21, 1))
    useMew.getState().tick()
    await flush()
    const queued = useMew.getState().queuedNudges.filter((m) => m.nudgeType === 'close-loop')
    expect(queued).toHaveLength(1)
    const carried = String(queued[0].payload?.blockId)
    expect(OPEN_IDS).toContain(carried)
    return carried
  }

  it('a close-loop queued on Wednesday evening, then a restart on Thursday: no close-loop posts, and the offer names its block', async () => {
    const carried = await queueCloseLoop()
    vi.setSystemTime(THU(8, 0))
    useMew.setState(
      {
        ...pristine,
        lastTickDay: THU_KEY,
        nowMs: THU(8).getTime(),
        lastActivityMs: THU(8).getTime(),
      },
      true
    )
    await useMew.getState().hydrate()
    vi.setSystemTime(THU(8, 31))
    useMew.getState().tick()
    await flush()
    expect(chat().filter((m) => m.nudgeType === 'close-loop')).toEqual([])
    expect(offers()).toHaveLength(1)
    expect(offers()[0].body).toContain(TITLES[carried])
    expect(offers()[0].choices![0].label).toBe('bring 3 from yesterday')
  })

  it('MEW left open overnight: the close-loop is made again at the flush, and the offer leaves its block out', async () => {
    const carried = await queueCloseLoop()
    vi.setSystemTime(THU(8, 31))
    useMew.getState().tick()
    await flush()
    const loops = chat().filter((m) => m.nudgeType === 'close-loop')
    expect(loops.map((m) => m.payload?.blockId)).toEqual([carried])
    expect(offers()).toHaveLength(1)
    const rest = OPEN_IDS.filter((id) => id !== carried).map((id) => TITLES[id])
    expect(offers()[0].body).toMatch(
      new RegExp(`^Two more from yesterday are still open: ${rest[0]} and ${rest[1]}\\. `)
    )
    expect(offers()[0].choices![0].label).toBe('bring 2 from yesterday')
    expect(offers()[0].choices![0].preview!.ghosts.map((g) => g.blockId)).not.toContain(carried)
  })

  it('a yesterday with nothing open offers nothing', async () => {
    await boot(WEEK.map((b) => (b.dayKey === WED_KEY ? { ...b, status: 'done' as const } : b)))
    expect(offers()).toHaveLength(0)
    expect(fakeDb.blocks.size).toBe(WEEK.length)
  })
})
