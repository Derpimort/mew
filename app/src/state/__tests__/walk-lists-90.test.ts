/* Task 90: the owner's-eye walk's first asks, keyless, through the real store.
   Item 1: a list typed in chat is a braindump for the day it names, the route
   "plan my day: …" takes (one undo step). Item 6: a block placed inside a
   meal window the owner taught says so, and where the meal still fits.
   Every boot carries memory, so the week starts empty (no sample week).
   Fixtures use the neutral scenario. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, MemoryEvent, PrefPayload, PrefSpec, Tag } from '../../domain/types'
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
import { mealRoomNotes } from '../../domain/mealRoom'
import { parseCommand } from '../../domain/parse'

const pristine = useMew.getState()
const TUE = (h: number, m = 0) => new Date(2026, 5, 9, h, m) // Tuesday, June 9
const TODAY = '2026-06-09'
const TOMORROW = '2026-06-10'

let n = 0
/** a session finished `d` days before Tuesday the 9th, marked done as it
    ended (the length a history reads is the span to that mark) */
const done = (d: number, title: string, tag: Tag, startMin: number, min: number): MemoryEvent => ({
  id: `e${n++}`,
  ts: new Date(2026, 5, 9 - d, 0, startMin + min).getTime(),
  kind: 'completed',
  dayKey: `2026-06-${String(9 - d).padStart(2, '0')}`,
  title,
  tag,
  plannedMin: min,
  startMin,
  endMin: startMin + min,
})
/** paperwork's usual 45 min and fitness's usual 40, three sessions each */
const HISTORY = [
  ...[2, 4, 6].map((d) => done(d, 'paperwork', 'work', 9 * 60, 45)),
  ...[3, 5, 7].map((d) => done(d, 'fitness', 'health', 7 * 60, 40)),
]
const rule = (
  kind: PrefPayload['kind'],
  match: string,
  spec: PrefSpec,
  i: number
): MemoryEvent => ({
  id: `pref-${i}`,
  ts: TUE(7).getTime() + i,
  kind: 'preference',
  dayKey: TODAY,
  pref: { kind, match, value: match, stated: match, spec, source: 'stated' },
})
/** lunch, 45–60 min, starting between 11:00 and 13:30 (the walk's taught rule) */
const LUNCH = rule(
  'flex',
  'lunch',
  { t: 'flex', minMin: 45, maxMin: 60, earliestStartMin: 11 * 60, latestStartMin: 13 * 60 + 30 },
  0
)
/** personal time, 30–90 min, starting between 20:00 and 21:00: a window, not a meal */
const PERSONAL = rule(
  'flex',
  'personal time',
  { t: 'flex', minMin: 30, maxMin: 90, earliestStartMin: 20 * 60, latestStartMin: 21 * 60 },
  1
)
const block = (over: Partial<Block>): Block => ({
  id: 'x',
  title: 'Paperwork',
  tag: 'work',
  dayKey: TOMORROW,
  startMin: 10 * 60 + 30,
  endMin: 11 * 60 + 30,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
  ...over,
})

let booted = new Set<string>()
const boot = async (at: Date, memory: MemoryEvent[], blocks: Block[] = []) => {
  vi.setSystemTime(at)
  await freshStore(useMew, { at, memory, blocks, pristine })
  booted = new Set(useMew.getState().blocks.map((b) => b.id))
}
const flush = () => settle((ms) => vi.advanceTimersByTime(ms))
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await flush()
}
const mewSaid = () => useMew.getState().chat.filter((m) => m.role === 'mew')
/** every block the asks added, MEW's meals and breathers included */
const added = () => useMew.getState().blocks.filter((b) => !booted.has(b.id))
/** the owner's tasks the asks added: title, day and length */
const tasks = () =>
  added()
    .filter((b) => !b.placedBy)
    .map((b) => [b.title, b.dayKey, b.endMin - b.startMin])
    .sort()
const receipt = () => mewSaid().find((m) => m.body.startsWith('Done — '))!.body

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 90 item 1: a list typed in chat is a braindump for the day it names', () => {
  it.each([
    ['tomorrow', TOMORROW],
    ['today', TODAY],
  ])(
    '"%s: paperwork 1h, fitness 40 min" lands both on that day, and one undo takes it back',
    async (word, day) => {
      await boot(TUE(9), HISTORY)
      expect(added(), 'the week starts empty').toEqual([])
      await say(`${word}: paperwork 1h, fitness 40 min`)
      expect(tasks()).toEqual([
        ['fitness', day, 40],
        ['paperwork', day, 60],
      ])
      await say('undo that')
      expect(added()).toEqual([])
    }
  )

  /* budget review is work, which MEW places in the day, so its evening comes
     from "tonight" alone */
  it.each([
    ['tonight: partner time', 'partner time'],
    ['tonight: budget review', 'budget review'],
    ['plan tonight: budget review', 'budget review'],
  ])('"%s" lands today in the evening', async (line, title) => {
    await boot(TUE(9), HISTORY)
    await say(line)
    const made = added().filter((b) => !b.placedBy)
    expect(made.map((b) => [b.title, b.dayKey])).toEqual([[title, TODAY]])
    expect(made[0].startMin, 'from the evening on').toBeGreaterThanOrEqual(18 * 60 + 30)
  })

  it('a bare list with lengths lands every item today, and one undo takes it back', async () => {
    await boot(TUE(9), HISTORY)
    await say('paperwork 1h, team sync 30m, fitness 40 min')
    expect(tasks()).toEqual([
      ['fitness', TODAY, 40],
      ['paperwork', TODAY, 60],
      ['team sync', TODAY, 30],
    ])
    await say('undo that')
    expect(added()).toEqual([])
  })

  it('a bare list that ends with a day lands on that day', async () => {
    await boot(TUE(9), HISTORY)
    await say('paperwork 1h, fitness 40 min tomorrow')
    expect(tasks()).toEqual([
      ['fitness', TOMORROW, 40],
      ['paperwork', TOMORROW, 60],
    ])
  })

  /* "time" alone is a title's word ("partner time"); "times" stays a rule's
     ("fitness 40 min 3 times"), and the list reads leave that line alone */
  it('a bare list with a "time" task lands it today', async () => {
    await boot(TUE(9), HISTORY)
    await say('paperwork 1h, partner time 30m')
    expect(tasks()).toEqual([
      ['paperwork', TODAY, 60],
      ['partner time', TODAY, 30],
    ])
  })

  it.each([
    ['tomorrow: fitness 40 min 3 times, paperwork 1h'],
    ['fitness 40 min 3 times, paperwork 1h'],
  ])('"%s" is no list: "times" is a rule\'s word', (line) => {
    expect(parseCommand(line, TUE(9)).kind).not.toBe('proposeDay')
  })

  it('"I need to do paperwork, fitness and team sync today": each at its usual length', async () => {
    await boot(TUE(9), HISTORY)
    await say('I need to do paperwork, fitness and team sync today')
    expect(tasks()).toEqual([
      ['fitness', TODAY, 40],
      ['paperwork', TODAY, 45],
      ['team sync', TODAY, 60],
    ])
    await say('undo that')
    expect(added()).toEqual([])
  })

  /* what stays as it was */
  it.each([
    ['a bare list without lengths', 'paperwork, fitness'],
    ['one task after "I need to do"', 'I need to do paperwork'],
    ['a list whose task names a day of its own', 'paperwork 1h tomorrow, fitness 40 min'],
    ['a day-named line that starts with another ask', 'tomorrow: move the deck to friday'],
    /* a rule said as a list is the rule's (the walk's taught lunch) */
    ['a rule said as a list', 'lunch is 45 minutes, any time between 11:00 and 13:30'],
    ['a list in a rule’s words', 'paperwork 1h every day, fitness 40 min'],
  ])('%s adds no block', async (_, line) => {
    await boot(TUE(9), HISTORY)
    await say(line)
    expect(added()).toEqual([])
  })
})

/* review round 1: a list read never takes chat. A question or a sign-off reads
   as it does without these reads; each list read sits after the check that
   keeps a question as chat */
describe('task 90 item 1: a question or a sign-off is never a list', () => {
  const daySet = () => mewSaid().filter((m) => /\bis set\b/.test(m.body))

  it.each([
    /* M1: a question led by a day */
    ['tomorrow: what do I have?'],
    ['today — anything left?'],
    ['tomorrow: does it all fit?'],
    /* a day-led list in a rule's words is the rule's, as for the bare list */
    ['monday: paperwork 1h every week'],
    /* the sweep: a sign-off led by a day, and a list ending in a sign-off */
    ['tomorrow: sounds good, thanks!'],
    ['I need to do paperwork, thanks!'],
    /* a bare list that asks */
    ['paperwork 1h, fitness 40 min, does that fit?'],
    /* a sentence led by a day: news or a reply, not a task */
    ['tomorrow — I’m out all day'],
    ['today: I think so'],
  ])('"%s" adds no block and sets no day', async (line) => {
    await boot(TUE(9), HISTORY)
    await say(line)
    expect(added()).toEqual([])
    expect(daySet()).toEqual([])
  })

  /* M2: sign-offs stay one inbox capture each, as on the RC */
  it.each([["I've got to run, thanks!"], ['I have to go, bye'], ['I must say, nice work']])(
    '"%s" stays one inbox capture: no block, no day set',
    async (line) => {
      await boot(TUE(9), HISTORY)
      await say(line)
      expect(added()).toEqual([])
      expect(daySet()).toEqual([])
      expect(useMew.getState().captures).toHaveLength(1)
    }
  )
})

describe('task 90 item 6: a block in a taught meal window says so, and where the meal still fits', () => {
  it('paperwork at 12:00 tomorrow: lunch still fits at 11:00–12:00', async () => {
    await boot(TUE(9), [LUNCH])
    expect(added(), 'the week starts empty').toEqual([])
    await say('block paperwork 1h tomorrow at 12:00')
    expect(receipt()).toContain(
      'Wednesday 12:00–13:00 is held for paperwork — it sits in your 11:00–13:30 window for lunch, and lunch still fits there at 11:00–12:00'
    )
  })

  it('"plan paperwork 1h tomorrow" into the one free hour, inside the window: it says the window is full', async () => {
    await boot(
      TUE(9),
      [LUNCH],
      [
        block({ id: 'am', title: 'Q3 deck', startMin: 8 * 60, endMin: 12 * 60 }),
        block({ id: 'pm', title: 'Spec review', startMin: 13 * 60, endMin: 22 * 60 + 30 }),
      ]
    )
    await say('plan paperwork 1h tomorrow')
    expect(receipt()).toContain(
      'Wednesday 12:00–13:00 is held for paperwork — it sits in your 11:00–13:30 window for lunch, and that window is full that day'
    )
  })

  it('today, the room starts from now: at 11:22, lunch still fits at 13:00–14:00', async () => {
    await boot(TUE(11, 22), [LUNCH])
    await say('block paperwork 1h today at 12:00')
    expect(receipt()).toContain(
      'today 12:00–13:00 is held for paperwork — it sits in your 11:00–13:30 window for lunch, and lunch still fits there at 13:00–14:00'
    )
  })

  /* review round 1, n1: today, when the window's only room lies behind now,
     the line says what is true of today, not that the window is full */
  it('today at 12:30, with the rest of the window taken: "the rest of that window is taken today"', async () => {
    await boot(
      TUE(12, 30),
      [LUNCH],
      [
        block({
          id: 'busy',
          title: 'Spec review',
          dayKey: TODAY,
          startMin: 13 * 60 + 30,
          endMin: 15 * 60,
        }),
      ]
    )
    await say('block paperwork 45 min today at 12:45')
    expect(receipt()).toContain(
      'today 12:45–13:30 is held for paperwork — it sits in your 11:00–13:30 window for lunch, and the rest of that window is taken today'
    )
  })

  it('today, once the window has passed: "that window has passed for today"', () => {
    const placed = block({ id: 'p', dayKey: TODAY, startMin: 12 * 60, endMin: 13 * 60 })
    const notes = mealRoomNotes(placed, [placed], [LUNCH.pref!], 14 * 60)
    expect(notes.map((x) => x.text)).toEqual([
      'it sits in your 11:00–13:30 window for lunch, and that window has passed for today',
    ])
  })

  it.each<[string, MemoryEvent[], Block[], string]>([
    [
      'a day that already holds lunch',
      [LUNCH],
      [block({ id: 'l', title: 'lunch', startMin: 11 * 60, endMin: 11 * 60 + 45 })],
      'at 12:00',
    ],
    ['a block outside the window', [LUNCH], [], 'at 14:00'],
    ['a taught window that is not a meal', [PERSONAL], [], 'at 20:00'],
  ])('%s: the line says nothing of a window', async (_, memory, blocks, at) => {
    await boot(TUE(9), memory, blocks)
    await say(`block paperwork 1h tomorrow ${at}`)
    expect(receipt()).toMatch(/is held for paperwork/)
    expect(receipt()).not.toMatch(/window/)
  })
})
