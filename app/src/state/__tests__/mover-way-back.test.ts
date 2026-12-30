/* Task 105 through the REAL store: a block moved to make room lands where its
   own rules allow, the receipt that moved it carries one tap that puts it
   back, a chip names what its tap would move, and a drag that takes a block
   away from its own rule asks once. Steps from #287's browser check (rlx team
   show 4114: checks 7a, 10c and 4) and the scenario walk (4128, finding 9).
   Keyless floor, fixed clock, neutral fixtures; storeHarness fakes the
   adapters. The reports typed spans ("block 9:00 to 10:00"), #287's grammar,
   still open; these type the same spans the way the floor reads them here
   ("block 1h for paperwork today at 9:00"). */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  Block,
  ChatMessage,
  MemoryEvent,
  PrefPayload,
  PrefSpec,
  Settings,
} from '../../domain/types'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  freshStore,
  notifyMock,
  scriptedModel,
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
const TOMORROW = '2026-06-10'
const THURSDAY = '2026-06-11'
const h = (hh: number, mm = 0) => hh * 60 + mm

const block = (over: Partial<Block> & Pick<Block, 'id' | 'title' | 'startMin' | 'endMin'>) =>
  ({
    tag: 'work',
    dayKey: TODAY,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
  }) as Block

let n = 0
const pref = (p: PrefPayload): MemoryEvent => ({
  id: `pref-${++n}`,
  ts: TUE(7).getTime() + n,
  kind: 'preference',
  dayKey: TODAY,
  pref: { source: 'stated', ...p },
})
const spec = (kind: PrefPayload['kind'], match: string, s: PrefSpec) =>
  pref({ kind, match, value: match, stated: match, spec: s })
/* the owner stops work at 18:00 (the remember tool's convention) */
const WORK_STOP = spec('anchor', 'work stop', { t: 'anchor', atMin: h(18), toleranceMin: 0 })

const boot = async (
  blocks: Block[],
  memory: MemoryEvent[] = [],
  at = TUE(8, 31),
  settings: Partial<Settings> = {}
) => {
  vi.setSystemTime(at)
  await freshStore(useMew, {
    at,
    blocks,
    memory,
    settings: { sustenance: 'off', ...settings },
    pristine,
  })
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
const byId = (id: string) => useMew.getState().blocks.find((b) => b.id === id)!
const byTitle = (t: string) => useMew.getState().blocks.find((b) => b.title === t)!
const said = (from: number) =>
  chat()
    .slice(from)
    .filter((m) => m.role === 'mew')
const chipMsg = (id: string) => chat().findLast((m) => m.choices?.some((c) => c.id === id))
const at = (b: Block) => ({ dayKey: b.dayKey, startMin: b.startMin, endMin: b.endMin })

beforeEach(() => {
  vi.useFakeTimers()
  scriptedModel.reset()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 105 — the mover keeps each block to its own rules (the two reports)', () => {
  it('#287 7a: paperwork typed for 9:00–10:00 never sends the held deep work past the work stop', async () => {
    await boot(
      [
        block({
          id: 'deck',
          title: 'Q3 deck — deep work',
          startMin: h(9),
          endMin: h(11, 30),
          protected: true,
        }),
        block({ id: 'spec', title: 'Spec review', startMin: h(11, 30), endMin: h(18) }),
      ],
      [WORK_STOP]
    )
    const from = chat().length
    await say('block 1h for paperwork today at 9:00')
    expect(at(byTitle('paperwork'))).toEqual({ dayKey: TODAY, startMin: h(9), endMin: h(10) })
    /* today has no room before the stop, so it takes tomorrow's first room */
    expect(at(byId('deck'))).toEqual({ dayKey: TOMORROW, startMin: h(8), endMin: h(10, 30) })
    const receipt = said(from)[0].body
    expect(receipt).toContain('moved Q3 deck to Wednesday 8:00 to clear paperwork')
    expect(receipt).not.toMatch(/19:00/)
  })

  it('#287 10c: paperwork typed for 10:00–14:00 keeps lunch in its window: it stays, and the overlap is named', async () => {
    await boot([
      block({
        id: 'lunch',
        title: 'Lunch, away from screen',
        tag: 'private',
        startMin: h(13),
        endMin: h(13, 45),
      }),
    ])
    const from = chat().length
    await say('block 4h for paperwork today at 10:00')
    expect(at(byTitle('paperwork'))).toEqual({ dayKey: TODAY, startMin: h(10), endMin: h(14) })
    expect(at(byId('lunch'))).toEqual({ dayKey: TODAY, startMin: h(13), endMin: h(13, 45) })
    const lines = said(from).map((m) => m.body)
    expect(lines[0]).toContain('Lunch, away from screen still shares that time')
    expect(lines.join(' ')).not.toMatch(/moved Lunch/)
  })

  it('the scenario walk: a block with a usual time is never moved to clear anything; the overlap is named', async () => {
    await boot(
      [
        block({
          id: 'fit',
          title: 'fitness',
          tag: 'health',
          startMin: h(17, 45),
          endMin: h(18, 45),
        }),
      ],
      [spec('anchor', 'fitness', { t: 'anchor', atMin: h(17, 45), toleranceMin: 15 })]
    )
    const from = chat().length
    await say('block 1h for review today at 17:30')
    expect(at(byId('fit'))).toEqual({ dayKey: TODAY, startMin: h(17, 45), endMin: h(18, 45) })
    expect(said(from)[0].body).toContain('fitness keeps its usual time, so it shares that time')
  })
})

describe('task 105 — one tap puts the moved blocks back', () => {
  it('the receipt carries "put Lunch back": one tap puts it back, the new block stays, the line names the overlap; one undo undoes that', async () => {
    await boot([
      block({ id: 'lunch', title: 'Lunch', tag: 'private', startMin: h(12), endMin: h(12, 45) }),
    ])
    const from = chat().length
    await say('block 1h for paperwork today at 12:00')
    /* the lunch moves inside its window */
    expect(at(byId('lunch'))).toEqual({ dayKey: TODAY, startMin: h(13), endMin: h(13, 45) })
    const lines = said(from)
    expect(lines[0].body).toContain('moved Lunch to 13:00 to clear paperwork')
    const offer = chipMsg('drift-back')!
    expect(offer.body).toBe(
      'Moved Lunch to 13:00 to make room for paperwork. Putting Lunch back keeps paperwork at 12:00–13:00 too, and the two share that time.'
    )
    expect(offer.choices!.map((c) => c.label)).toEqual(['put Lunch back'])
    /* its preview is the way back, drawn */
    expect(offer.choices![0].preview!.ghosts).toMatchObject([
      { blockId: 'lunch', kind: 'move', startMin: h(12), from: { startMin: h(13) } },
    ])

    await pick(offer, 'drift-back')
    expect(at(byId('lunch'))).toEqual({ dayKey: TODAY, startMin: h(12), endMin: h(12, 45) })
    expect(at(byTitle('paperwork'))).toEqual({ dayKey: TODAY, startMin: h(12), endMin: h(13) })
    expect(chat().at(-1)!.body).toBe(
      'Back as it was — Lunch 12:00–12:45. Lunch shares 12:00–12:45 with paperwork.'
    )

    /* one undo undoes the tap: the lunch is where the drift put it */
    await say('undo that')
    expect(at(byId('lunch'))).toEqual({ dayKey: TODAY, startMin: h(13), endMin: h(13, 45) })
    expect(at(byTitle('paperwork'))).toEqual({ dayKey: TODAY, startMin: h(12), endMin: h(13) })
  })

  it('"undo that" right after the receipt still takes back the whole act', async () => {
    await boot([
      block({ id: 'lunch', title: 'Lunch', tag: 'private', startMin: h(12), endMin: h(12, 45) }),
    ])
    await say('block 1h for paperwork today at 12:00')
    await say('undo that')
    expect(useMew.getState().blocks.map((b) => [b.id, b.startMin])).toEqual([['lunch', h(12)]])
  })

  it('#287 4: an "instead" chip names what its tap would move, in its line and its preview, and the tap moves exactly that', async () => {
    /* #287's "tomorrow 14:00 instead" came from a past-time alternative,
       which this base does not offer yet; the same chip shape comes from a
       full tomorrow: its runner-up shares the held deck's morning */
    const event = (id: string, title: string, startMin: number, endMin: number) =>
      block({
        id,
        title,
        dayKey: TOMORROW,
        startMin,
        endMin,
        external: { calId: 'cal', eventId: id },
      } as Partial<Block> & Pick<Block, 'id' | 'title' | 'startMin' | 'endMin'>)
    await boot(
      [
        block({
          id: 'v2',
          title: 'Q3 deck v2',
          dayKey: TOMORROW,
          startMin: h(8),
          endMin: h(12),
          protected: true,
        }),
        event('w', 'Workshop', h(12), h(18)),
        event('e', 'Dinner out', h(18), h(23, 55)),
      ],
      [],
      TUE(15, 30),
      { plannableHours: { startMin: h(8), endMin: h(18) } }
    )
    await say('block 1h for paperwork tomorrow')
    /* it lands today, the nearest day with room */
    expect(at(byTitle('paperwork'))).toEqual({
      dayKey: TODAY,
      startMin: h(15, 30),
      endMin: h(16, 30),
    })
    const offer = chipMsg('alt')!
    const alt = offer.choices!.find((c) => c.id === 'alt')!
    expect(alt.label).toBe('tomorrow 8:00 instead')
    expect(offer.body).toContain(
      'tomorrow 8:00–9:00 is the other option (shares 8:00–9:00 with Q3 deck v2; moves Q3 deck v2 to Thursday 8:00)'
    )
    expect(alt.preview!.ghosts).toMatchObject([
      { kind: 'move', title: 'paperwork', dayKey: TOMORROW, startMin: h(8) },
      {
        kind: 'move',
        blockId: 'v2',
        dayKey: THURSDAY,
        startMin: h(8),
        clears: expect.any(String),
      },
    ])
    expect(alt.preview!.notes.map((x) => x.text)).toContain('moves Q3 deck v2 to Thursday 8:00')

    await pick(offer, 'alt')
    expect(at(byTitle('paperwork'))).toEqual({ dayKey: TOMORROW, startMin: h(8), endMin: h(9) })
    expect(at(byId('v2'))).toEqual({ dayKey: THURSDAY, startMin: h(8), endMin: h(12) })
    /* and the move it made has its own way back */
    expect(chipMsg('drift-back')!.choices![0].label).toBe('put Q3 deck v2 back')
  })

  it('a braindump whose own items collide: a new block the act also moved is named by where the tap returns it (ui-tester-putback, c6-dump-tap)', async () => {
    /* tomorrow's afternoon is a workshop, so what the morning's new blocks
       clear lands on Thursday: the deck, and then paperwork, which fitness
       cleared after paperwork had cleared the deck */
    await boot([
      block({ id: 'v2', title: 'Q3 deck v2', dayKey: TOMORROW, startMin: h(8), endMin: h(12) }),
      block({
        id: 'ws',
        title: 'Workshop',
        dayKey: TOMORROW,
        startMin: h(12),
        endMin: h(22, 30),
        external: { calId: 'cal', eventId: 'ws' },
      } as Partial<Block> & Pick<Block, 'id' | 'title' | 'startMin' | 'endMin'>),
    ])
    await say(
      'plan tomorrow: paperwork 8:00 1h, team sync 9:00 1h, partner time 10:00 1h, gaming 11:00 1h, fitness 8:30 30m'
    )
    expect(at(byId('v2'))).toEqual({ dayKey: THURSDAY, startMin: h(8), endMin: h(12) })
    expect(at(byTitle('paperwork'))).toEqual({ dayKey: THURSDAY, startMin: h(12), endMin: h(13) })
    const offer = chipMsg('drift-back')!
    /* "keeps" names only what the tap leaves where it is: paperwork is named
       by where the tap returns it, the morning it was asked for */
    expect(offer.body).toBe(
      'Moved Q3 deck v2 to Thursday 8:00 and paperwork to Thursday 12:00 to make room for paperwork and fitness. Putting them back returns paperwork to tomorrow 8:00–9:00 and keeps fitness at 8:30–9:00 too, and they share that time.'
    )
    expect(offer.body).not.toMatch(/keeps[^.]*paperwork/)

    await pick(offer, 'drift-back')
    expect(at(byTitle('paperwork'))).toEqual({ dayKey: TOMORROW, startMin: h(8), endMin: h(9) })
    expect(at(byId('v2'))).toEqual({ dayKey: TOMORROW, startMin: h(8), endMin: h(12) })
    for (const [title, start, end] of [
      ['team sync', h(9), h(10)],
      ['partner time', h(10), h(11)],
      ['gaming', h(11), h(12)],
      ['fitness', h(8, 30), h(9)],
    ] as const)
      expect(at(byTitle(title))).toEqual({ dayKey: TOMORROW, startMin: start, endMin: end })
  })
})

describe('task 105 — a drag that takes a block away from its own rule asks once', () => {
  const FITNESS = [
    pref({
      kind: 'time-default',
      match: 'fitness',
      value: '05:45',
      stated: 'fitness is always at 5:45',
    }),
    pref({
      kind: 'flexibility',
      match: 'fitness',
      value: 'stays where it is',
      stated: 'fitness stays where it is',
    }),
  ]

  it('the scenario walk: fitness dragged to 12:05 asks "keep it at 12:05 today?" with [just today] [put it back], once', async () => {
    await boot(
      [block({ id: 'fit', title: 'fitness', tag: 'health', startMin: h(5, 45), endMin: h(6, 45) })],
      FITNESS,
      TUE(5)
    )
    expect(useMew.getState().dragMove('fit', TODAY, h(12, 5))).toBe('moved')
    await flush()
    expect(byId('fit').startMin).toBe(h(12, 5))
    const ask = chipMsg('back')!
    expect(ask.body).toBe('Fitness is usually 5:45: keep it at 12:05 today?')
    expect(ask.choices!.map((c) => c.label)).toEqual(['just today', 'put it back'])
    const asks = () => chat().filter((m) => m.choices?.some((c) => c.label === 'just today'))
    expect(asks()).toHaveLength(1)

    /* a second drag that day is not asked about again */
    expect(useMew.getState().dragMove('fit', TODAY, h(13))).toBe('moved')
    await flush()
    expect(asks()).toHaveLength(1)

    /* the first ask's "put it back" was for the week as it stood then; the
       second drag's own way back holds, so a typed time puts it back */
    await say('move fitness to 5:45')
    expect(byId('fit').startMin).toBe(h(5, 45))
  })

  it('"put it back" returns the block to its usual time; "just today" keeps the drop', async () => {
    await boot(
      [block({ id: 'fit', title: 'fitness', tag: 'health', startMin: h(5, 45), endMin: h(6, 45) })],
      FITNESS,
      TUE(5)
    )
    useMew.getState().dragMove('fit', TODAY, h(12, 5))
    await flush()
    await pick(chipMsg('back')!, 'back')
    expect(at(byId('fit'))).toEqual({ dayKey: TODAY, startMin: h(5, 45), endMin: h(6, 45) })

    /* another day: the same drag asks there once, and "just today" keeps it */
    useMew.getState().dragMove('fit', TOMORROW, h(12, 5))
    await flush()
    const ask = chipMsg('keep')!
    expect(ask.body).toBe('Fitness is usually 5:45: keep it at 12:05 on Wednesday?')
    await pick(ask, 'keep')
    expect(at(byId('fit'))).toEqual({ dayKey: TOMORROW, startMin: h(12, 5), endMin: h(13, 5) })
  })

  it('a drag that keeps to the rule asks nothing', async () => {
    await boot(
      [block({ id: 'fit', title: 'fitness', tag: 'health', startMin: h(5, 45), endMin: h(6, 45) })],
      FITNESS,
      TUE(5)
    )
    useMew.getState().dragMove('fit', TOMORROW, h(5, 45))
    await flush()
    expect(chat().some((m) => m.choices?.some((c) => c.label === 'just today'))).toBe(false)
  })
})
