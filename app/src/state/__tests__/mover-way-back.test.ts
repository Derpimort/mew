/* Task 105 through the REAL store: a block moved to make room lands where its
   own rules allow, the receipt that moved it carries one tap that puts it
   back, a chip names what its tap would move, and a drag that takes a block
   away from its own rule asks once. Steps from #287's browser check (rlx team
   show 4114: checks 7a, 10c and 4) and the scenario walk (4128, finding 9).
   Keyless floor, fixed clock, neutral fixtures; storeHarness fakes the
   adapters. The reports typed spans ("block 9:00 to 10:00"), #287's grammar,
   still open; these type the same spans the way the floor reads them here
   ("block 1h for report today at 9:00"). */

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

import { makeExecutor, useMew } from '../store'
import { runTool } from '../../adapters/model/tools'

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
  it('#287 7a: report typed for 9:00–10:00 never sends the held deep work past the work stop', async () => {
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
        block({
          id: 'tomorrow-early',
          title: 'Offsite',
          dayKey: TOMORROW,
          startMin: h(8),
          endMin: h(9),
        }),
      ],
      [WORK_STOP]
    )
    const from = chat().length
    await say('block 1h for report today at 9:00')
    expect(at(byTitle('report'))).toEqual({ dayKey: TODAY, startMin: h(9), endMin: h(10) })
    /* today has no room before the stop, so it takes tomorrow's first room */
    expect(at(byId('deck'))).toEqual({ dayKey: TOMORROW, startMin: h(9), endMin: h(11, 30) })
    const receipt = said(from)[0].body
    expect(receipt).toContain('moved Q3 deck to Wednesday 9:00 to clear report')
    expect(receipt).not.toMatch(/19:00/)
  })

  it('#287 10c: report typed for 10:00–14:00 keeps lunch in its window: it stays, and the overlap is named', async () => {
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
    await say('block 4h for report today at 10:00')
    expect(at(byTitle('report'))).toEqual({ dayKey: TODAY, startMin: h(10), endMin: h(14) })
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

  it('round 1, c2: a taught usual time with no weight may move, and the receipt names the usual time it leaves', async () => {
    await boot(
      [
        block({
          id: 'journal',
          title: 'journal',
          tag: 'private',
          startMin: h(20, 30),
          endMin: h(21),
        }),
      ],
      [
        pref({
          kind: 'time-default',
          match: 'journal',
          value: '20:30',
          stated: 'journal is always at 20:30',
        }),
      ],
      TUE(17)
    )
    const from = chat().length
    await say('block 30m for email today at 20:30')
    expect(at(byTitle('email'))).toEqual({ dayKey: TODAY, startMin: h(20, 30), endMin: h(21) })
    expect(at(byId('journal'))).toEqual({ dayKey: TODAY, startMin: h(21), endMin: h(21, 30) })
    expect(said(from)[0].body).toContain(
      'moved journal to 21:00 (off its usual 20:30) to clear email'
    )
  })
})

describe('task 105 — one tap puts the moved blocks back', () => {
  it('the receipt carries "put Lunch back": one tap puts it back, the new block stays, the line names the overlap; one undo undoes that', async () => {
    await boot([
      block({ id: 'lunch', title: 'Lunch', tag: 'private', startMin: h(12), endMin: h(12, 45) }),
    ])
    const from = chat().length
    await say('block 1h for report today at 12:00')
    /* the lunch moves inside its window */
    expect(at(byId('lunch'))).toEqual({ dayKey: TODAY, startMin: h(13), endMin: h(13, 45) })
    const lines = said(from)
    expect(lines[0].body).toContain('moved Lunch to 13:00 to clear report')
    const offer = chipMsg('drift-back')!
    expect(offer.body).toBe(
      'Moved Lunch to 13:00 to make room for report. Putting Lunch back keeps report at 12:00–13:00 too, and the two share that time.'
    )
    expect(offer.choices!.map((c) => c.label)).toEqual(['put Lunch back'])
    /* its preview is the way back, drawn */
    expect(offer.choices![0].preview!.ghosts).toMatchObject([
      { blockId: 'lunch', kind: 'move', startMin: h(12), from: { startMin: h(13) } },
    ])

    await pick(offer, 'drift-back')
    expect(at(byId('lunch'))).toEqual({ dayKey: TODAY, startMin: h(12), endMin: h(12, 45) })
    expect(at(byTitle('report'))).toEqual({ dayKey: TODAY, startMin: h(12), endMin: h(13) })
    expect(chat().at(-1)!.body).toBe(
      'Back as it was — Lunch 12:00–12:45. Lunch shares 12:00–12:45 with report.'
    )

    /* one undo undoes the tap: the lunch is where the drift put it */
    await say('undo that')
    expect(at(byId('lunch'))).toEqual({ dayKey: TODAY, startMin: h(13), endMin: h(13, 45) })
    expect(at(byTitle('report'))).toEqual({ dayKey: TODAY, startMin: h(12), endMin: h(13) })
  })

  it('"undo that" right after the receipt still takes back the whole act', async () => {
    await boot([
      block({ id: 'lunch', title: 'Lunch', tag: 'private', startMin: h(12), endMin: h(12, 45) }),
    ])
    await say('block 1h for report today at 12:00')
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
        block({
          id: 'thu-early',
          title: 'Offsite',
          dayKey: THURSDAY,
          startMin: h(8),
          endMin: h(9),
        }),
      ],
      [],
      TUE(15, 30),
      { plannableHours: { startMin: h(8), endMin: h(18) } }
    )
    await say('block 1h for report tomorrow')
    /* it lands today, the nearest day with room */
    expect(at(byTitle('report'))).toEqual({
      dayKey: TODAY,
      startMin: h(15, 30),
      endMin: h(16, 30),
    })
    const offer = chipMsg('alt')!
    const alt = offer.choices!.find((c) => c.id === 'alt')!
    expect(alt.label).toBe('tomorrow 8:00 instead')
    expect(offer.body).toContain(
      'tomorrow 8:00–9:00 is the other option (shares 8:00–9:00 with Q3 deck v2; moves Q3 deck v2 to Thursday 9:00)'
    )
    expect(alt.preview!.ghosts).toMatchObject([
      { kind: 'move', title: 'report', dayKey: TOMORROW, startMin: h(8) },
      {
        kind: 'move',
        blockId: 'v2',
        dayKey: THURSDAY,
        startMin: h(9),
        clears: expect.any(String),
      },
    ])
    expect(alt.preview!.notes.map((x) => x.text)).toContain('moves Q3 deck v2 to Thursday 9:00')

    await pick(offer, 'alt')
    expect(at(byTitle('report'))).toEqual({ dayKey: TOMORROW, startMin: h(8), endMin: h(9) })
    expect(at(byId('v2'))).toEqual({ dayKey: THURSDAY, startMin: h(9), endMin: h(13) })
    /* and the move it made has its own way back */
    expect(chipMsg('drift-back')!.choices![0].label).toBe('put Q3 deck v2 back')
  })

  it('a braindump whose own items collide: a new block the act also moved is named by where the tap returns it (ui-tester-putback, c6-dump-tap)', async () => {
    /* tomorrow's afternoon is a workshop, so what the morning's new blocks
       clear lands on Thursday: the deck, and then report, which review
       cleared after report had cleared the deck (both work: since #298,
       paperwork is private and fitness is health, and neither clears) */
    await boot([
      block({ id: 'v2', title: 'Q3 deck v2', dayKey: TOMORROW, startMin: h(8), endMin: h(12) }),
      block({ id: 'thu-early', title: 'Offsite', dayKey: THURSDAY, startMin: h(8), endMin: h(9) }),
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
      'plan tomorrow: report 8:00 1h, team sync 9:00 1h, partner time 10:00 1h, gaming 11:00 1h, review 8:30 30m'
    )
    expect(at(byId('v2'))).toEqual({ dayKey: THURSDAY, startMin: h(9), endMin: h(13) })
    expect(at(byTitle('report'))).toEqual({ dayKey: THURSDAY, startMin: h(13), endMin: h(14) })
    const offer = chipMsg('drift-back')!
    /* "keeps" names only what the tap leaves where it is: report is named
       by where the tap returns it, the morning it was asked for. Round 2
       (reviewer-mem m2): each move is paired with what it cleared, and the
       line names everything each returned block then shares time with */
    expect(offer.body).toBe(
      'Moved Q3 deck v2 to Thursday 9:00 for report, and report to Thursday 13:00 for review. Putting them back returns report to tomorrow 8:00–9:00 and keeps review at 8:30–9:00 too. Then Q3 deck v2 shares 8:00–12:00 with report, review, team sync, partner time and gaming, and report shares 8:30–9:00 with review.'
    )
    expect(offer.body).not.toMatch(/keeps[^.]*report/)
    /* no block makes room for itself */
    expect(offer.body).not.toMatch(/make room for/)
    expect(offer.body).not.toMatch(/report to [^,.]* for report/)
    for (const title of ['team sync', 'partner time', 'gaming'])
      expect(offer.body).toMatch(new RegExp(`Q3 deck v2 shares [^.]*${title}`))

    await pick(offer, 'drift-back')
    expect(at(byTitle('report'))).toEqual({ dayKey: TOMORROW, startMin: h(8), endMin: h(9) })
    expect(at(byId('v2'))).toEqual({ dayKey: TOMORROW, startMin: h(8), endMin: h(12) })
    for (const [title, start, end] of [
      ['team sync', h(9), h(10)],
      ['partner time', h(10), h(11)],
      ['gaming', h(11), h(12)],
      ['review', h(8, 30), h(9)],
    ] as const)
      expect(at(byTitle(title))).toEqual({ dayKey: TOMORROW, startMin: start, endMin: end })
    /* the line was true of the week the tap left: the deck's morning holds
       every block it named, and report's half hour holds review */
    const deckMorning = useMew
      .getState()
      .blocks.filter(
        (b) => b.dayKey === TOMORROW && b.id !== 'v2' && b.startMin < h(12) && b.endMin > h(8)
      )
      .map((b) => b.title)
      .sort()
    expect(deckMorning).toEqual(['gaming', 'partner time', 'report', 'review', 'team sync'])

    /* round 1, item 8: undoing the put-back names the blocks it returns */
    await say('undo that')
    expect(chat().at(-1)!.body).toBe('Undone — put Q3 deck v2 and report back where they were.')
    expect(at(byId('v2'))).toEqual({ dayKey: THURSDAY, startMin: h(9), endMin: h(13) })
    expect(at(byTitle('report'))).toEqual({ dayKey: THURSDAY, startMin: h(13), endMin: h(14) })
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
    /* one drag, one message: the receipt, then the question */
    expect(ask.body).toBe(
      'Moved — fitness now lives today at 12:05. Fitness is usually 5:45: keep it at 12:05 today?'
    )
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
    const ask = chipMsg('drag-keep-fit')!
    expect(ask.body).toBe(
      'Moved — fitness now lives Wednesday at 12:05. Fitness is usually 5:45: keep it at 12:05 on Wednesday?'
    )
    await pick(ask, 'drag-keep-fit')
    expect(at(byId('fit'))).toEqual({ dayKey: TOMORROW, startMin: h(12, 5), endMin: h(13, 5) })
  })

  /* ui-tester-putback's c5: fitness (a usual 5:45) dragged onto a Breather,
     with Lunch held in its window just after */
  const c5 = () =>
    boot(
      [
        block({ id: 'fit', title: 'fitness', startMin: h(5, 45), endMin: h(6, 45) }),
        block({ id: 'br', title: 'Breather', tag: 'rest', startMin: h(12), endMin: h(12, 15) }),
        block({
          id: 'lunch',
          title: 'Lunch, away from screen',
          tag: 'private',
          startMin: h(13),
          endMin: h(13, 45),
        }),
      ],
      FITNESS,
      TUE(5)
    )

  it('one drag, one message: the receipt names every move, then the question, with one row; "put it back" takes back the whole act (c5)', async () => {
    await c5()
    const from = chat().length
    useMew.getState().dragMove('fit', TODAY, h(12, 5))
    await flush()
    expect(at(byId('br'))).toEqual({ dayKey: TODAY, startMin: h(13, 45), endMin: h(14) })
    const lines = said(from)
    expect(lines).toHaveLength(1)
    expect(lines[0].body).toBe(
      'Moved — fitness now lives today at 12:05 — moved Breather to 13:45 to clear fitness — it shares 13:00–13:05 with Lunch, away from screen. Fitness is usually 5:45: keep it at 12:05 today?'
    )
    expect(lines[0].choices!.map((c) => c.label)).toEqual(['just today', 'put it back'])
    /* its preview is the whole act, each block as it stood */
    expect(lines[0].choices![1].preview!.ghosts).toMatchObject([
      { blockId: 'fit', startMin: h(5, 45), restores: { startMin: h(5, 45) } },
      { blockId: 'br', startMin: h(12), restores: { startMin: h(12) } },
    ])

    await pick(lines[0], 'back')
    expect(at(byId('fit'))).toEqual({ dayKey: TODAY, startMin: h(5, 45), endMin: h(6, 45) })
    expect(at(byId('br'))).toEqual({ dayKey: TODAY, startMin: h(12), endMin: h(12, 15) })
    expect(at(byId('lunch'))).toEqual({ dayKey: TODAY, startMin: h(13), endMin: h(13, 45) })
    expect(chat().at(-1)!.body).toBe('Back as it was — fitness 5:45–6:45 and Breather 12:00–12:15.')
    /* one undo step: the drop as it was */
    await say('undo that')
    expect(byId('fit').startMin).toBe(h(12, 5))
    expect(byId('br').startMin).toBe(h(13, 45))
  })

  it('a drag over held time with no rule: one line says the move, the shared time and the way back (ui-tester-drag, 4676)', async () => {
    /* the tip's walk: Walk dragged from 16:00 onto a protected 17:00 call
       posted "Walk sits today 17:05–18:05, as you asked …" beside "Moved —
       Walk now lives today at 17:05 …": the same move, twice */
    await boot(
      [
        block({ id: 'walk', title: 'Walk', tag: 'health', startMin: h(16), endMin: h(17) }),
        block({
          id: 'call',
          title: 'Client call',
          startMin: h(17),
          endMin: h(18),
          protected: true,
        }),
      ],
      [],
      TUE(14)
    )
    const from = chat().length
    expect(useMew.getState().dragMove('walk', TODAY, h(17, 5))).toBe('moved')
    await flush()
    const lines = said(from)
    expect(lines).toHaveLength(1)
    expect(lines[0].body).toMatch(/^Moved — Walk now lives today at 17:05/)
    expect(lines[0].body).toContain('Client call')
    expect(lines[0].body).toContain('Putting it back at 16:00 is one tap away on screen.')
    expect(lines[0].body).not.toContain('as you asked')
    expect(lines[0].choices!.map((c) => c.label)).toEqual(['put it back', 'keep it here'])
  })

  it("the overlap's choices come only once the owner keeps the drop (c5)", async () => {
    await c5()
    useMew.getState().dragMove('fit', TODAY, h(12, 5))
    await flush()
    const overlapAsk = () => chat().filter((m) => m.choices?.some((c) => c.id === 'keep'))
    expect(overlapAsk()).toHaveLength(0)

    await pick(chipMsg('drag-keep-fit')!, 'drag-keep-fit')
    expect(at(byId('fit'))).toEqual({ dayKey: TODAY, startMin: h(12, 5), endMin: h(13, 5) })
    const offer = chat().at(-1)!
    expect(overlapAsk()).toEqual([offer])
    expect(offer.body).toMatch(/^Lunch, away from screen and fitness share 13:00–13:05/)
    expect(offer.choices!.map((c) => c.label)).toContain('keep both')
  })

  it('a drag that began off the usual time: "put it back" says where it goes', async () => {
    /* on Thursday's question about a usual 5:45, the way back is Wednesday's
       14:00, where the drag began */
    await boot(
      [
        block({
          id: 'fit',
          title: 'fitness',
          tag: 'health',
          dayKey: TOMORROW,
          startMin: h(14),
          endMin: h(15),
        }),
      ],
      FITNESS,
      TUE(5)
    )
    useMew.getState().dragMove('fit', THURSDAY, h(12, 5))
    await flush()
    const ask = chipMsg('back')!
    expect(ask.body).toMatch(/Fitness is usually 5:45: keep it at 12:05 on Thursday\?$/)
    expect(ask.choices!.map((c) => c.label)).toEqual(['just today', 'back to tomorrow 14:00'])
    await pick(ask, 'back')
    expect(at(byId('fit'))).toEqual({ dayKey: TOMORROW, startMin: h(14), endMin: h(15) })
  })

  it("a drag across days: the receipt's way back names the day it returns to", async () => {
    await boot(
      [
        block({ id: 'deck', title: 'Deck', dayKey: TOMORROW, startMin: h(10), endMin: h(11) }),
        block({ id: 'walk', title: 'Walk', startMin: h(14), endMin: h(14, 45), protected: true }),
      ],
      [],
      TUE(9)
    )
    useMew.getState().dragMove('deck', TODAY, h(14))
    await flush()
    const ask = chipMsg('back')!
    expect(ask.body).toBe(
      'Moved — Deck now lives today at 14:00 — it shares 14:00–14:45 with Walk, a protected block. Putting it back tomorrow at 10:00 is one tap away on screen.'
    )
    expect(ask.choices!.map((c) => c.label)).toEqual(['put it back', 'keep it here'])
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

describe('task 170 — the way back puts back the slot; what the owner changed since stays', () => {
  /* the drift moves Lunch to 13:00 to make room for report; the receipt
     carries "put Lunch back" */
  const drifted = async () => {
    await boot([
      block({ id: 'lunch', title: 'Lunch', tag: 'private', startMin: h(12), endMin: h(12, 45) }),
    ])
    await say('block 1h for report today at 12:00')
    expect(at(byId('lunch'))).toEqual({ dayKey: TODAY, startMin: h(13), endMin: h(13, 45) })
    return chipMsg('drift-back')!
  }
  const edit = async (args: Record<string, unknown>) => {
    await runTool('edit_block', { query: 'Lunch', at: '13:00', ...args }, await makeExecutor())
    await flush()
  }
  /* the receipt says the block is back in its slot and names what stays */
  const receipt = (title: string, kept: string) => {
    const line = chat().at(-1)!.body
    expect(line).toMatch(new RegExp(`^Back where it was — ${title} 12:00–12:45\\.`))
    expect(line).toContain(` Your changes since stay: ${kept}.`)
  }
  /* the tap takes back the slot and leaves every other field as it is now */
  const slotOnly = async (offer: ChatMessage, kept: string, title = 'Lunch') => {
    const live = byId('lunch')
    await pick(offer, 'drift-back')
    /* task 107: the reason goes back with the place (none before the move) */
    expect(byId('lunch')).toEqual({
      ...live,
      why: undefined,
      dayKey: TODAY,
      startMin: h(12),
      endMin: h(12, 45),
    })
    receipt(title, kept)
  }

  it('a rename between the move and the tap stays', async () => {
    const offer = await drifted()
    await edit({ title: 'Team lunch' })
    expect(byId('lunch').title).toBe('Team lunch')
    await slotOnly(offer, 'its new name', 'Team lunch')
  })

  it('protected, set between the move and the tap, stays', async () => {
    const offer = await drifted()
    useMew.getState().toggleProtected('lunch')
    await flush()
    expect(byId('lunch').protected).toBe(true)
    await slotOnly(offer, 'its protection')
  })

  it('a tag changed between the move and the tap stays', async () => {
    const offer = await drifted()
    await edit({ tag: 'health' })
    expect(byId('lunch').tag).toBe('health')
    await slotOnly(offer, 'its tag')
  })

  it('a deadline set between the move and the tap stays', async () => {
    const offer = await drifted()
    await edit({ dueMin: h(15) })
    expect(byId('lunch').due).toBeDefined()
    await slotOnly(offer, 'its deadline')
  })

  it('a rule that counts the block apart from work, taught between the move and the tap, keeps its tag (life, task 103)', async () => {
    await boot([
      block({ id: 'gaming', title: 'Gaming', tag: 'work', startMin: h(12), endMin: h(12, 45) }),
    ])
    await say('block 1h for report today at 12:00')
    const moved = byId('gaming')
    expect(moved.startMin).not.toBe(h(12))
    const offer = chipMsg('drift-back')!
    useMew.getState().saveStandingPref({
      kind: 'budget',
      match: 'gaming',
      value: 'gaming',
      stated: 'gaming',
      spec: { t: 'budget', unit: 'count', floor: 3, cap: 4 },
      source: 'stated',
    })
    /* the rule comes from the settings panel, so no message supersedes the
       chip; the life pass runs when the next change completes (here a
       rename of report) and counts gaming apart from work */
    await runTool('edit_block', { query: 'report', title: 'Report draft' }, await makeExecutor())
    await flush()
    const live = byId('gaming')
    expect(live.tag).not.toBe('work')
    expect(chipMsg('drift-back')).toBe(offer)
    const n = chat().length
    await pick(offer, 'drift-back')
    /* task 107: the reason goes back with the place (none before the move) */
    expect(byId('gaming')).toEqual({
      ...live,
      why: undefined,
      dayKey: TODAY,
      startMin: h(12),
      endMin: h(12, 45),
    })
    /* one true receipt; the life line is said once, before the tap */
    const lines = chat()
      .slice(n)
      .map((m) => m.body)
      .filter(Boolean)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(
      /^Back where it was — Gaming 12:00–12:45\. Your changes since stay: its tag\./
    )
  })

  it("a 'this and following' edit between the move and the tap: the instance stays in the series it is in now", async () => {
    const WEEKLY_TU = { freq: 'WEEKLY' as const, interval: 1, byday: ['TU' as const] }
    /* last week's lunch, done, then today's and two to come */
    const lunches = ['2026-06-02', TODAY, '2026-06-16', '2026-06-23'].map((dayKey, i) =>
      block({
        id: `lunch-${i}`,
        title: 'Lunch',
        tag: 'private',
        dayKey,
        startMin: h(12),
        endMin: h(12, 45),
        recurringBlockId: 'lunch-s',
        rrule: WEEKLY_TU,
        ...(i === 0 ? { status: 'done' as const } : {}),
      })
    )
    await boot(lunches, [], TUE(8, 31), {
      seriesFill: { 'lunch-s': { from: '2026-06-02', through: '2099-12-31' } },
    } as Partial<Settings>)
    await say('block 1h for report today at 12:00')
    expect(byId('lunch-1').startMin).toBe(h(13))
    const offer = chipMsg('drift-back')!
    await runTool(
      'edit_block',
      { query: 'Lunch', at: '13:00', title: 'Team lunch', scope: 'following' },
      await makeExecutor()
    )
    await flush()
    const live = byId('lunch-1')
    expect(live.title).toBe('Team lunch')
    /* today's lunch and the ones after it are a series of their own now */
    expect(live.recurringBlockId).not.toBe('lunch-s')
    expect(byId('lunch-0').recurringBlockId).toBe('lunch-s')
    await pick(offer, 'drift-back')
    /* task 107: the reason goes back with the place (none before the move) */
    expect(byId('lunch-1')).toEqual({
      ...live,
      why: undefined,
      dayKey: TODAY,
      startMin: h(12),
      endMin: h(12, 45),
    })
    expect(byId('lunch-1').recurringBlockId).toBe(live.recurringBlockId)
    receipt('Team lunch', 'its new name and its series')
  })

  it('"undo that" after the tap returns the week to just before it, the edit included', async () => {
    const offer = await drifted()
    await edit({ title: 'Team lunch' })
    const before = byId('lunch')
    await pick(offer, 'drift-back')
    await say('undo that')
    expect(byId('lunch')).toEqual(before)
  })
})
