/* Task 136, through the REAL store, keyless: an edit names its block's day
   ("rename walk on friday to jog"), read with the move path's reader
   (#160), in all three edit grammars. On a repeating series a day names one
   occurrence: the change lands there ("just this one"), and the two wider
   scopes follow as chips, once, each doing what it says, one undo step each.
   A chip whose occurrence has changed since says so and changes nothing.
   Every scope chip names its block's day as well as its time, and a chip's
   reply is read on that day (chipReplyEffect). Neutral fixtures: a daily
   "walk" series from Tuesday June 16, 2026, and two one-off reviews. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chipReplyEffect } from '../../domain/chipEffect'
import { parseCommand } from '../../domain/parse'
import { addDaysKey } from '../../domain/time'
import type { Block, ScheduleIntent } from '../../domain/types'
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
/* Tuesday June 16, 6:00: today's walk is still ahead */
const NOW = new Date(2026, 5, 16, 6, 0)
const TUE = '2026-06-16'
const THU = '2026-06-18'
const FRI = '2026-06-19'

const block = (over: Partial<Block>): Block => ({
  id: 'x',
  title: 'x',
  tag: 'work',
  dayKey: TUE,
  startMin: 600,
  endMin: 660,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
  ...over,
})
/* ten days of walk at 7:00–7:30, Tuesday to the Thursday after next */
const STRETCH = Array.from({ length: 10 }, (_, i) =>
  block({
    id: `wlk-${i}`,
    title: 'walk',
    tag: 'health',
    dayKey: addDaysKey(TUE, i),
    startMin: 420,
    endMin: 450,
    recurringBlockId: 'wlk-s',
    rrule: { freq: 'DAILY', interval: 1, until: addDaysKey(TUE, 9) },
  })
)
const REVIEWS = [
  block({ id: 'rev-thu', title: 'review', dayKey: THU }),
  block({ id: 'rev-thu-pm', title: 'review', dayKey: THU, startMin: 840, endMin: 900 }),
  block({ id: 'rev-fri', title: 'review', dayKey: FRI }),
]

const boot = async () => {
  vi.setSystemTime(NOW)
  await freshStore(useMew, { at: NOW, blocks: [...STRETCH, ...REVIEWS], memory: [], pristine })
}
const tick = () => settle((ms) => vi.advanceTimersByTime(ms))
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await tick()
}
const st = () => useMew.getState()
const of = (id: string) => st().blocks.find((b) => b.id === id)!
const mews = () => st().chat.filter((m) => m.role === 'mew')
const chipMsgs = () => mews().filter((m) => m.choices?.length)
const chips = () => chipMsgs().at(-1)!
const receipt = () =>
  mews()
    .filter((m) => !m.choices?.length)
    .at(-1)!.body
const pick = async (label: string) => {
  const msg = chips()
  await st().pickChoice(msg.id, msg.choices!.find((c) => c.label === label)!.id)
  await tick()
}
const stored = (id: string) => fakeDb.blocks.get(id) as Block
const titles = () => STRETCH.map((b) => of(b.id).title)
const starts = () => STRETCH.map((b) => of(b.id).startMin / 60)
/* the positive-voice ratchet's reading of a negation */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('the three edit grammars read a day, as move does (#160)', () => {
  const read = (line: string) => {
    const i: ScheduleIntent = parseCommand(line, NOW)
    return Object.fromEntries(
      (['kind', 'query', 'at', 'fromDayOffset', 'edit', 'resize', 'toStartMin'] as const).flatMap(
        (k) => (i[k] == null ? [] : [[k, i[k]]])
      )
    )
  }
  it.each([
    /* rename */
    [
      'rename walk on friday to jog',
      { kind: 'edit', query: 'walk', edit: { title: 'jog' }, fromDayOffset: 3 },
    ],
    [
      "rename friday's walk to jog",
      { kind: 'edit', query: 'walk', edit: { title: 'jog' }, fromDayOffset: 3 },
    ],
    [
      'rename walk today at 7:00 to jog',
      { kind: 'edit', query: 'walk', at: '7:00', edit: { title: 'jog' }, fromDayOffset: 0 },
    ],
    /* review Y2: a possessive today / tomorrow comes off whole */
    [
      "rename tomorrow's walk to jog",
      { kind: 'edit', query: 'walk', edit: { title: 'jog' }, fromDayOffset: 1 },
    ],
    ['rename walk to jog', { kind: 'edit', query: 'walk', edit: { title: 'jog' } }],
    /* review Y1: a pronoun keeps the day it is said with */
    [
      'rename it on friday to jog',
      { kind: 'edit', query: '@referent', edit: { title: 'jog' }, fromDayOffset: 3 },
    ],
    [
      'make it on friday 45 min',
      { kind: 'edit', query: '@referent', edit: { durationMin: 45 }, fromDayOffset: 3 },
    ],
    [
      'it on friday should be 8-8:30',
      { kind: 'edit', query: '@referent', edit: { startMin: 480, endMin: 510 }, fromDayOffset: 3 },
    ],
    /* review round 2, Y1's fifth door: the relative length grammar for a
       pronoun (parseReferentEdit) reads the day too, and the amount after it */
    [
      'make it on friday 30 min longer',
      { kind: 'edit', query: '@referent', edit: { relDurationMin: 30 }, fromDayOffset: 3 },
    ],
    [
      'make it on friday shorter',
      { kind: 'edit', query: '@referent', edit: { relDurationMin: -15 }, fromDayOffset: 3 },
    ],
    [
      'give it on friday another 30',
      { kind: 'edit', query: '@referent', edit: { relDurationMin: 30 }, fromDayOffset: 3 },
    ],
    [
      'extend it on friday by an hour',
      { kind: 'edit', query: '@referent', edit: { relDurationMin: 60 }, fromDayOffset: 3 },
    ],
    ['make it 30 min longer', { kind: 'edit', query: '@referent', edit: { relDurationMin: 30 } }],
    [
      'rename the friday demo to retro',
      { kind: 'edit', query: 'friday demo', edit: { title: 'retro' } },
    ],
    /* retime: a span, and a length */
    [
      'walk on friday should be 8-8:30',
      { kind: 'edit', query: 'walk', edit: { startMin: 480, endMin: 510 }, fromDayOffset: 3 },
    ],
    [
      'walk should be 8-8:30',
      { kind: 'edit', query: 'walk', edit: { startMin: 480, endMin: 510 } },
    ],
    [
      'make walk on friday 45 min',
      { kind: 'edit', query: 'walk', edit: { durationMin: 45 }, fromDayOffset: 3 },
    ],
    ['make walk 45 min', { kind: 'edit', query: 'walk', edit: { durationMin: 45 } }],
    /* resize */
    [
      'make walk on friday 15 min longer',
      { kind: 'resize', query: 'walk', resize: { relDurationMin: 15 }, fromDayOffset: 3 },
    ],
    ['make walk 15 min longer', { kind: 'resize', query: 'walk', resize: { relDurationMin: 15 } }],
    /* move: #160's pin, and the day words the chips say */
    [
      'move walk on friday to 8:00',
      { kind: 'move', query: 'walk', toStartMin: 480, fromDayOffset: 3 },
    ],
    [
      'move walk today at 7:00 to 8:00',
      { kind: 'move', query: 'walk', at: '7:00', toStartMin: 480, fromDayOffset: 0 },
    ],
    [
      'move it on friday to 8:00',
      { kind: 'move', query: '@referent', toStartMin: 480, fromDayOffset: 3 },
    ],
    [
      "move today's walk to 8:00",
      { kind: 'move', query: 'walk', toStartMin: 480, fromDayOffset: 0 },
    ],
  ])('"%s"', (line, want) => {
    expect(read(line)).toEqual(want)
  })

  /* review R1: "next <weekday>" is a day MEW leaves unpinned (#72: this week's
     or the one after is the owner's call). Remove asks among every match, so
     lifting it there is safe; an edit and a move take the soonest, so here it
     stays in the name, and the name finds no block by it. The length and
     resize grammars then run stripTimeWords over the name, which drops the
     weekday and leaves "review next": that name finds no block either (the
     store rows below show both reviews keep their shape), and no day is
     pinned (review round 2, n2) */
  it.each([
    [
      'rename review next friday to retro',
      { kind: 'edit', query: 'review next friday', edit: { title: 'retro' } },
    ],
    [
      "rename next friday's review to retro",
      { kind: 'edit', query: "next friday's review", edit: { title: 'retro' } },
    ],
    [
      'make review next friday 45 min',
      { kind: 'edit', query: 'review next', edit: { durationMin: 45 } },
    ],
    [
      'review next friday should be 8-9',
      { kind: 'edit', query: 'review next friday', edit: { startMin: 480, endMin: 540 } },
    ],
    [
      'make review next friday 15 min longer',
      { kind: 'resize', query: 'review next', resize: { relDurationMin: 15 } },
    ],
    [
      'move review next friday to 8:00',
      { kind: 'move', query: 'review next friday', toStartMin: 480 },
    ],
  ])('"%s" keeps "next <weekday>" in the name, unpinned', (line, want) => {
    expect(read(line)).toEqual(want)
  })
})

describe('"next <weekday>" on an edit or a move: the soonest block keeps its shape (review R1)', () => {
  /* one review this Thursday and one on the Friday after this one, both one-offs */
  const TWO = [
    block({ id: 'rev-thu', title: 'review', dayKey: THU }),
    block({ id: 'rev-nfri', title: 'review', dayKey: addDaysKey(FRI, 7) }),
  ]
  const shape = () =>
    TWO.map((b) => {
      const now = of(b.id)
      return [now.title, now.dayKey, now.startMin, now.endMin]
    })
  it.each([
    'rename review next friday to retro',
    "rename next friday's review to retro",
    'make review next friday 45 min',
    'review next friday should be 8-9',
    'make review next friday 15 min longer',
    'move review next friday to 8:00',
  ])('"%s": both reviews keep their name, day, time and length', async (line) => {
    vi.setSystemTime(NOW)
    await freshStore(useMew, { at: NOW, blocks: [...STRETCH, ...TWO], memory: [], pristine })
    const before = shape()
    await say(line)
    expect(shape()).toEqual(before)
  })
})

describe('a day on a one-off names that block, and nothing more is offered', () => {
  it('"rename review on friday to retro" renames Friday\'s review alone', async () => {
    await boot()
    await say('rename review on friday to retro')
    expect([of('rev-thu').title, of('rev-thu-pm').title, of('rev-fri').title]).toEqual([
      'review',
      'review',
      'retro',
    ])
    expect(stored('rev-fri').title).toBe('retro')
    expect(receipt()).toBe('Updated — retro is now 10:00–11:00 (60 min).')
    expect(chipMsgs()).toHaveLength(0)
  })

  it('with no day, two reviews on Thursday ask which, and each chip names its day', async () => {
    await boot()
    await say('rename review to retro')
    expect(chips().choices!.map((c) => c.reply)).toEqual([
      'rename review on thursday at 10:00 to retro',
      'rename review on thursday at 14:00 to retro',
    ])
    await pick(chips().choices![1].label)
    expect([of('rev-thu').title, of('rev-thu-pm').title, of('rev-fri').title]).toEqual([
      'review',
      'retro',
      'review',
    ])
  })
})

describe('a day on a series: that occurrence changes, and the wider scopes follow', () => {
  it('"rename walk on friday to jog": Friday alone, "just this one", then two chips once', async () => {
    await boot()
    await say('rename walk on friday to jog')
    expect(titles()).toEqual(STRETCH.map((b) => (b.dayKey === FRI ? 'jog' : 'walk')))
    expect(receipt()).toBe('Updated — jog on Friday is now 7:00–7:30 (30 min), just this one.')
    expect(chipMsgs()).toHaveLength(1)
    const msg = chips()
    expect(msg.body).toBe('The other 9 walk blocks keep their name. The same for more of them?')
    expect(msg.body).not.toMatch(NEGATION)
    expect(msg.choices!.map((c) => c.label)).toEqual(['this & the ones after', 'the whole series'])
    /* each chip draws what it reaches, up to seven blocks: the later six, or
       seven of the nine others */
    expect(msg.choices!.map((c) => c.preview!.touches!.length)).toEqual([6, 7])
    expect(msg.choices![0].preview!.touches![0]).toEqual({
      blockId: 'wlk-4',
      label: 'renamed to jog',
    })
  })

  it('"this & the ones after" renames Friday on, and "undo that" takes back the tap alone', async () => {
    await boot()
    await say('rename walk on friday to jog')
    await pick('this & the ones after')
    const owner = st()
      .chat.filter((m) => m.role === 'user')
      .at(-1)!
    expect(owner.body).toBe('this & the ones after')
    expect(titles()).toEqual(STRETCH.map((b) => (b.dayKey >= FRI ? 'jog' : 'walk')))
    expect(stored('wlk-9').title).toBe('jog')
    expect(receipt()).toBe(
      'Updated — jog from Friday on (7 blocks); the earlier ones keep their old shape.'
    )
    await say('undo that')
    expect(titles()).toEqual(STRETCH.map((b) => (b.dayKey === FRI ? 'jog' : 'walk')))
  })

  it('"the whole series" renames every one', async () => {
    await boot()
    await say('rename walk on friday to jog')
    await pick('the whole series')
    expect(new Set(titles())).toEqual(new Set(['jog']))
    expect(receipt()).toBe('Updated — jog across the whole series (10 blocks).')
  })

  it('a chip whose occurrence has changed since says so, and the week stays', async () => {
    await boot()
    await say('rename walk on friday to jog')
    expect(st().dragMove('wlk-3', FRI, 9 * 60, 30)).toBe('moved')
    await tick()
    const before = st().blocks.map((b) => [b.id, b.title, b.startMin])
    await pick('the whole series')
    expect(receipt()).toBe("Friday's jog has changed since, so everything stays as it is.")
    expect(st().blocks.map((b) => [b.id, b.title, b.startMin])).toEqual(before)
  })

  it('"move walk on friday to 8:00": Friday moves, then "the whole series" moves them all', async () => {
    await boot()
    await say('move walk on friday to 8:00')
    expect(starts()).toEqual(STRETCH.map((b) => (b.dayKey === FRI ? 8 : 7)))
    expect(receipt()).toMatch(/^Moved — walk now lives Friday at 8:00\./)
    expect(receipt()).toMatch(/The rest of the series keeps 7:00\.$/)
    const msg = chips()
    expect(msg.body).toBe('The other 9 walk blocks keep their time. The same for more of them?')
    expect(msg.choices![1].preview!.ghosts).toHaveLength(7)
    await pick('the whole series')
    expect(new Set(starts())).toEqual(new Set([8]))
    expect(receipt()).toMatch(/^Moved — walk to 8:00 across the whole series: 10 blocks through/)
    await say('undo that')
    expect(starts()).toEqual(STRETCH.map((b) => (b.dayKey === FRI ? 8 : 7)))
  })

  it('"make walk on friday 45 min": Friday grows, then "this & the ones after" grows the rest', async () => {
    await boot()
    await say('make walk on friday 45 min')
    expect(STRETCH.map((b) => of(b.id).endMin - of(b.id).startMin)).toEqual(
      STRETCH.map((b) => (b.dayKey === FRI ? 45 : 30))
    )
    expect(receipt()).toBe('Updated — walk on Friday is now 7:00–7:45 (45 min), just this one.')
    expect(chips().body).toBe(
      'The other 9 walk blocks keep their length. The same for more of them?'
    )
    await pick('this & the ones after')
    expect(STRETCH.map((b) => of(b.id).endMin - of(b.id).startMin)).toEqual(
      STRETCH.map((b) => (b.dayKey >= FRI ? 45 : 30))
    )
  })

  it('"walk on friday should be 8-8:30": Friday takes the span; the chips carry it', async () => {
    await boot()
    await say('walk on friday should be 8-8:30')
    expect(starts()).toEqual(STRETCH.map((b) => (b.dayKey === FRI ? 8 : 7)))
    await pick('this & the ones after')
    expect(starts()).toEqual(STRETCH.map((b) => (b.dayKey >= FRI ? 8 : 7)))
  })
})

describe('a pronoun keeps the day it is said with (review Y1)', () => {
  const pointAt = (id: string) =>
    useMew.setState({ lastReferent: { blockId: id, ts: NOW.getTime() } })
  const week = () => st().blocks.map((b) => [b.id, b.title, b.dayKey, b.startMin, b.endMin])

  it('"it" is on the day named: the change lands on it', async () => {
    await boot()
    pointAt('rev-fri')
    await say('rename it on friday to retro')
    expect([of('rev-thu').title, of('rev-thu-pm').title, of('rev-fri').title]).toEqual([
      'review',
      'review',
      'retro',
    ])
  })

  it('"it" is one day of a series: the change lands on that series\' occurrence on the day named', async () => {
    await boot()
    pointAt('wlk-0') // today's walk
    await say('rename it on friday to jog')
    expect(titles()).toEqual(STRETCH.map((b) => (b.dayKey === FRI ? 'jog' : 'walk')))
    expect(receipt()).toBe('Updated — jog on Friday is now 7:00–7:30 (30 min), just this one.')
  })

  it('"it" is a one-off on another day: MEW says the day it is on, and the week stays', async () => {
    await boot()
    pointAt('rev-thu')
    const before = week()
    await say('move it on friday to 8:00')
    expect(week()).toEqual(before)
    const line = mews().at(-1)!.body
    expect(line).toBe(
      "review is on Thursday, so everything stays as it is. Name the block on Friday and I'll take it from there."
    )
    expect(line).not.toMatch(NEGATION)
  })

  /* review round 2, Y1's fifth door: the relative length grammar keeps the
     day too, and reads the amount said after it */
  const lengths = () => STRETCH.map((b) => of(b.id).endMin - of(b.id).startMin)

  it('"make it on friday 30 min longer", "it" a series: Friday\'s occurrence grows by 30, the rest keep theirs', async () => {
    await boot()
    pointAt('wlk-0') // today's walk
    await say('make it on friday 30 min longer')
    expect(lengths()).toEqual(STRETCH.map((b) => (b.dayKey === FRI ? 60 : 30)))
  })

  it('"make it on friday 30 min longer", "it" a one-off on Thursday: the week stays, and MEW says its day', async () => {
    await boot()
    pointAt('rev-thu')
    const before = week()
    await say('make it on friday 30 min longer')
    expect(week()).toEqual(before)
    expect(mews().at(-1)!.body).toBe(
      "review is on Thursday, so everything stays as it is. Name the block on Friday and I'll take it from there."
    )
  })
})

describe('a possessive today / tomorrow names that day (review Y2)', () => {
  it('"rename tomorrow\'s walk to jog" renames Wednesday\'s walk alone', async () => {
    await boot()
    await say("rename tomorrow's walk to jog")
    const WED = addDaysKey(TUE, 1)
    expect(titles()).toEqual(STRETCH.map((b) => (b.dayKey === WED ? 'jog' : 'walk')))
  })
})

describe('a resize with a day, and each chip for every kind of change (review Y3)', () => {
  const lengths = () => STRETCH.map((b) => of(b.id).endMin - of(b.id).startMin)

  it('"make walk on friday 15 min longer": Friday grows; "the whole series" makes every one that length', async () => {
    await boot()
    await say('make walk on friday 15 min longer')
    expect(lengths()).toEqual(STRETCH.map((b) => (b.dayKey === FRI ? 45 : 30)))
    expect(starts()).toEqual(STRETCH.map(() => 7))
    await pick('the whole series')
    expect(lengths()).toEqual(STRETCH.map(() => 45))
    expect(starts()).toEqual(STRETCH.map(() => 7))
  })

  type Row = [
    kind: string,
    scope: string,
    line: string,
    read: (id: string) => unknown,
    was: unknown,
    now: unknown,
    reaches: (b: Block) => boolean,
  ]
  const KINDS: [string, string, (id: string) => unknown, unknown, unknown][] = [
    ['title', 'rename walk on friday to jog', (id) => of(id).title, 'walk', 'jog'],
    [
      'start',
      'move walk on friday to 8:00',
      (id) => [of(id).startMin, of(id).endMin],
      [420, 450],
      [480, 510],
    ],
    [
      'length',
      'make walk on friday 45 min',
      (id) => [of(id).startMin, of(id).endMin],
      [420, 450],
      [420, 465],
    ],
    [
      'span',
      'walk on friday should be 8-8:30',
      (id) => [of(id).startMin, of(id).endMin],
      [420, 450],
      [480, 510],
    ],
  ]
  const SCOPES: [string, (b: Block) => boolean][] = [
    ['this & the ones after', (b) => b.dayKey >= FRI],
    ['the whole series', () => true],
  ]
  const ROWS = KINDS.flatMap(([kind, line, read, was, now]) =>
    SCOPES.map(([scope, reaches]): Row => [kind, scope, line, read, was, now, reaches])
  )
  it.each(ROWS)('%s, "%s": the chip reaches exactly its blocks', async (...row) => {
    const [, scope, line, read, was, now, reaches] = row
    await boot()
    await say(line)
    await pick(scope)
    expect(STRETCH.map((b) => read(b.id))).toEqual(STRETCH.map((b) => (reaches(b) ? now : was)))
  })
})

describe('the scope chips name the day as well as the time', () => {
  it('an edit with no day on a series asks first (#343), each chip naming the day', async () => {
    await boot()
    await say('rename walk to jog')
    expect(new Set(titles())).toEqual(new Set(['walk']))
    expect(chips().choices!.map((c) => c.reply)).toEqual([
      'rename walk today at 7:00 to jog just this one',
      'rename walk today at 7:00 to jog this and following',
      'rename walk today at 7:00 to jog across the whole series',
    ])
  })

  it('a move with no day on a series asks first (task 161), each chip naming the day', async () => {
    await boot()
    await say('move walk to 8:00')
    expect(chips().choices!.map((c) => c.reply)).toEqual([
      'move walk today at 7:00 to 8:00 just this one',
      'move walk today at 7:00 to 8:00 this and following',
      'move walk today at 7:00 to 8:00 across the whole series',
    ])
  })

  it("a chip's reply is read on the day it names (chipReplyEffect)", async () => {
    await boot()
    const blocks = st().blocks
    expect(chipReplyEffect(blocks, 'move walk on friday at 7:00 to 8:00', NOW)).toMatchObject({
      kind: 'move',
      target: 'wlk-3',
    })
    expect(chipReplyEffect(blocks, 'rename walk on friday at 7:00 to jog', NOW)).toMatchObject({
      kind: 'edit',
      target: 'wlk-3',
    })
  })
})
