/* The morning after: what MEW queued overnight is checked again before it
   posts. A MEW left open overnight (the desktop's normal state) queues what
   it makes inside quiet hours (18:30–08:30) and posts it when they end. Each
   line it posts then is true THAT morning: a line about a day that has ended
   stays with that day, one offer of a kind speaks per subject, and a queued
   offer is made again from the week as it is at 08:30. All through the real
   store's tick, the clock shifted the way a night passes. Fixtures are
   neutral. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  freshStore,
  notifyMock,
  storageMock,
} from './storeHarness'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { useMew } from '../store'
import { writesSettled } from '../pendingWrites'
import { dayKey } from '../../domain/time'
import type { Block, ChatMessage, MemoryEvent } from '../../domain/types'

const pristine = useMew.getState()
const st = () => useMew.getState()

const WED = '2026-06-10'
const THU = '2026-06-11'
const FRI = '2026-06-12'
const SAT = '2026-06-13'
const SUN = '2026-06-14'
const MON = '2026-06-15'
const at = (day: string, h: number, m = 0) => {
  const d = new Date(`${day}T00:00:00`)
  d.setHours(h, m)
  return d
}
/** one tick of the store's clock at `d`, the owner at the screen */
function tickAt(d: Date) {
  vi.setSystemTime(d)
  useMew.setState({ lastActivityMs: d.getTime() })
  st().tick()
}
/** a run of ticks a minute apart: the engine fires one nudge a tick */
function minutes(day: string, h: number, from: number, to: number) {
  for (let m = from; m <= to; m++) tickAt(at(day, h, m))
}

const block = (over: Partial<Block> & Pick<Block, 'id' | 'title' | 'dayKey'>): Block => ({
  tag: 'work',
  startMin: 9 * 60,
  endMin: 10 * 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
  ...over,
})

/* three earlier days of 4 hours of finished deep work: a realistic best of
   4h (three different pieces, so no habit reads as a rule to offer) */
const pieces = ['Design work', 'Report writing', 'Data cleanup']
const history: MemoryEvent[] = ['2026-06-03', '2026-06-04', '2026-06-05'].map((day, i) => ({
  id: `done-${i}`,
  ts: at(day, 13).getTime(),
  kind: 'completed',
  dayKey: day,
  tag: 'work',
  title: pieces[i],
  startMin: 9 * 60,
  plannedMin: 240,
  deep: true,
}))

/** the minute a line was made in: a line shown after others in its
    millisecond takes the next one (task 247), so a stamp is read to the minute */
const minuteOf = (ts: number) => ts - (ts % 60_000)

const nudges = (type?: string): ChatMessage[] =>
  st().chat.filter((m) => m.role === 'nudge' && (!type || m.nudgeType === type))
const madeOn = (m: ChatMessage) => dayKey(new Date(m.ts))
const proposals = () => st().chat.filter((m) => m.choices?.some((c) => c.id === 'day-use'))
const blockNamed = (title: string, day: string) =>
  st().blocks.find((b) => b.title === title && b.dayKey === day && b.status !== 'rolled')

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('the morning after: what MEW queued overnight is true at 08:30', () => {
  /* Wednesday: letters waits at 21:00, a deck review is done. Thursday holds
     6h of deep work (against a realistic 4h) with 12:00–13:00 and the
     afternoon free. MEW is opened at 23:55 Wednesday and left open. */
  async function wednesdayNight() {
    vi.setSystemTime(at(WED, 23, 55))
    await freshStore(useMew, {
      at: at(WED, 23, 55),
      pristine,
      memory: history,
      settings: { sustenance: 'off' },
      blocks: [
        block({ id: 'deck', title: 'Deck review', dayKey: WED, status: 'done' }),
        block({ id: 'letters', title: 'Letters', dayKey: WED, startMin: 21 * 60, endMin: 22 * 60 }),
        block({ id: 'spec', title: 'Spec review', dayKey: THU, startMin: 9 * 60, endMin: 12 * 60 }),
        block({
          id: 'roadmap',
          title: 'Roadmap draft',
          dayKey: THU,
          startMin: 13 * 60,
          endMin: 16 * 60,
        }),
      ],
    })
    minutes(WED, 23, 55, 59)
    /* everything made tonight waits for the morning */
    expect(nudges()).toEqual([])
    expect(st().queuedNudges.length).toBeGreaterThan(0)
  }

  it("a line about a day that has ended stays with that day: Wednesday's brief, wrap and debrief stay out of Thursday", async () => {
    await wednesdayNight()
    const queuedTypes = st().queuedNudges.map((m) => m.nudgeType)
    expect(queuedTypes).toEqual(
      expect.arrayContaining(['debrief', 'evening-wrap', 'morning-brief'])
    )

    tickAt(at(THU, 8, 29))
    tickAt(at(THU, 8, 30))
    tickAt(at(THU, 8, 31))
    for (const type of ['morning-brief', 'evening-wrap', 'debrief']) {
      expect(nudges(type).filter((m) => madeOn(m) === WED)).toEqual([])
    }
    /* Thursday's own brief, once */
    expect(nudges('morning-brief').map(madeOn)).toEqual([THU])
    expect(st().queuedNudges).toEqual([])
  })

  it("a proposal for Wednesday's evening, made in its quiet hours, stays with Wednesday", async () => {
    vi.setSystemTime(at(WED, 19, 0))
    await freshStore(useMew, {
      at: at(WED, 19, 0),
      pristine,
      memory: history,
      blocks: [
        block({ id: 'letters', title: 'Letters', dayKey: WED, startMin: 21 * 60, endMin: 22 * 60 }),
      ],
    })
    /* the planner rides its own chunk: the day's pass runs once it is in */
    tickAt(at(WED, 19, 1))
    await vi.dynamicImportSettled()
    tickAt(at(WED, 19, 2))
    /* inside quiet hours the pass waits: nothing queued, the key unburned */
    expect(st().queuedNudges.filter((m) => m.role !== 'nudge')).toEqual([])
    expect(st().engine.lastFired['day-proposal']).toBeUndefined()
    expect(nudges()).toEqual([])

    tickAt(at(THU, 8, 30))
    tickAt(at(THU, 8, 31))
    expect(st().chat.filter((m) => madeOn(m) === WED)).toEqual([])
    /* Thursday's own proposal, made when quiet hours end */
    expect(proposals().map((m) => minuteOf(m.ts))).toEqual([at(THU, 8, 30).getTime()])
    expect(st().engine.lastFired['day-proposal']?.key).toBe(THU)
  })

  it('a brief time inside quiet hours: the day proposal is built when they end, from the morning as it is then', async () => {
    vi.setSystemTime(at(THU, 7, 29))
    await freshStore(useMew, {
      at: at(THU, 7, 29),
      pristine,
      memory: history,
      settings: { briefMin: 7 * 60 + 30 },
    })
    tickAt(at(THU, 7, 30))
    await vi.dynamicImportSettled()
    tickAt(at(THU, 7, 31))
    tickAt(at(THU, 7, 45))
    expect(st().queuedNudges.filter((m) => m.role !== 'nudge')).toEqual([])
    expect(st().engine.lastFired['day-proposal']).toBeUndefined()

    tickAt(at(THU, 8, 30))
    expect(proposals().map((m) => minuteOf(m.ts))).toEqual([at(THU, 8, 30).getTime()])
    expect(st().engine.lastFired['day-proposal']?.key).toBe(THU)
  })

  it('one offer of a kind per subject: the right-size made at 23:55 and the one made at 08:29 speak once, about today', async () => {
    await wednesdayNight()
    expect(st().queuedNudges.filter((m) => m.nudgeType === 'right-size')).toHaveLength(1)
    tickAt(at(THU, 8, 29))
    tickAt(at(THU, 8, 30))
    tickAt(at(THU, 8, 31))
    const sized = nudges('right-size')
    expect(sized).toHaveLength(1)
    expect(sized[0].body).toMatch(/deep work today;/)
    expect(sized[0].payload).toEqual({ dayKey: THU })
  })

  it('the carry-over is made again at 08:30 from the week as it is: today, a span still free, and its receipt says what holds this morning', async () => {
    await wednesdayNight()
    const queued = st().queuedNudges.find((m) => m.nudgeType === 'close-loop')!
    expect(queued.body).toBe(
      "Letters isn't done — shall it live tomorrow at 12:00? Then let it go for tonight."
    )
    /* overnight, 12:00 Thursday is taken */
    useMew.setState({
      blocks: [
        ...st().blocks,
        block({
          id: 'lunch',
          title: 'Lunch with Sam',
          dayKey: THU,
          startMin: 12 * 60,
          endMin: 13 * 60,
        }),
      ],
    })
    tickAt(at(THU, 8, 30))
    tickAt(at(THU, 8, 31))

    const offers = nudges('close-loop')
    expect(offers).toHaveLength(1) // made once
    const offer = offers[0]
    expect(offer.body).toBe("Letters isn't done — shall it live today at 16:00?")
    expect(offer.actions?.map((a) => a.label)).toEqual(['Today at 16:00', 'Leave it open'])
    expect(offer.payload).toEqual({ blockId: 'letters', toDayKey: THU, toStartMin: 16 * 60 })

    await st().nudgeAction(offer.id, 'roll')
    const letters = blockNamed('Letters', THU)!
    expect([letters.startMin, letters.endMin]).toEqual([16 * 60, 17 * 60])
    expect(st().chat.at(-1)?.body).toBe('Held — Letters lives today at 16:00.')
  })

  /** Thursday 08:31: the carry-over's morning offer, "today at 16:00" (12:00
      taken overnight) */
  async function morningOffer() {
    await wednesdayNight()
    useMew.setState({
      blocks: [
        ...st().blocks,
        block({
          id: 'lunch',
          title: 'Lunch with Sam',
          dayKey: THU,
          startMin: 12 * 60,
          endMin: 13 * 60,
        }),
      ],
    })
    tickAt(at(THU, 8, 30))
    tickAt(at(THU, 8, 31))
    const [offer] = nudges('close-loop')
    expect(offer.payload).toEqual({ blockId: 'letters', toDayKey: THU, toStartMin: 16 * 60 })
    return offer
  }
  const lettersOnWed = () => blockNamed('Letters', WED)

  it('the chip is read at its tap: "Today at 16:00" tapped at 16:05 moves nothing and offers the next free time, today', async () => {
    const offer = await morningOffer()
    tickAt(at(THU, 16, 5))
    const from = st().chat.length
    await st().nudgeAction(offer.id, 'roll')
    expect(lettersOnWed()).toMatchObject({ startMin: 21 * 60, status: 'open' })
    const said = st().chat.slice(from)
    expect(said.map((m) => m.body)[0]).toBe(
      'Today at 16:00 has gone by. Letters can take the next free time.'
    )
    const again = said.find((m) => m.nudgeType === 'close-loop')!
    expect(again.body).toBe("Letters isn't done — shall it live today at 16:30?")
    expect(again.payload).toEqual({ blockId: 'letters', toDayKey: THU, toStartMin: 16 * 60 + 30 })
  })

  /** a call takes "Today at 16:00" after the morning's offer */
  const callAtFour = () =>
    useMew.setState({
      blocks: [
        ...st().blocks,
        block({
          id: 'call',
          title: 'Call with the bank',
          dayKey: THU,
          startMin: 16 * 60,
          endMin: 17 * 60,
        }),
      ],
    })

  it('the chip is read at its tap: taken since, tapped at 13:00 with the late afternoon open, offers today', async () => {
    const offer = await morningOffer()
    callAtFour()
    tickAt(at(THU, 13, 0))
    const from = st().chat.length
    await st().nudgeAction(offer.id, 'roll')
    const again = st()
      .chat.slice(from)
      .find((m) => m.nudgeType === 'close-loop')!
    /* the roadmap draft holds 13:00–16:00 and the call 16:00–17:00 */
    expect(again.body).toBe("Letters isn't done — shall it live today at 17:00?")
    expect(again.payload).toEqual({ blockId: 'letters', toDayKey: THU, toStartMin: 17 * 60 })
  })

  it('the chip is read at its tap: after the day ends (18:00, half an hour before quiet hours), the next free time is tomorrow, and the evening lets go', async () => {
    const offer = await morningOffer()
    tickAt(at(THU, 18, 10))
    const from = st().chat.length
    await st().nudgeAction(offer.id, 'roll')
    const again = st()
      .chat.slice(from)
      .find((m) => m.nudgeType === 'close-loop')!
    expect(again.body).toBe(
      "Letters isn't done — shall it live tomorrow at 9:00? Then let it go for tonight."
    )
  })

  it('the chip is read at its tap: with the rest of today and the next three days full, Letters stays open and the line names the days it looked at', async () => {
    const offer = await morningOffer()
    const full = (dayKey: string, id: string, startMin: number) =>
      block({ id, title: 'Workshop', dayKey, startMin, endMin: 23 * 60 + 30 })
    useMew.setState({
      blocks: [
        ...st().blocks,
        full(THU, 'w0', 13 * 60),
        full('2026-06-12', 'w1', 8 * 60),
        full('2026-06-13', 'w2', 8 * 60),
        full('2026-06-14', 'w3', 8 * 60),
      ],
    })
    tickAt(at(THU, 13, 0))
    const from = st().chat.length
    await st().nudgeAction(offer.id, 'roll')
    expect(lettersOnWed()).toMatchObject({ startMin: 21 * 60, status: 'open' })
    expect(
      st()
        .chat.slice(from)
        .map((m) => m.body)
    ).toEqual([
      'Today at 16:00 holds Workshop now. The rest of today and the next three days are full, so Letters stays open where it is.',
    ])
  })

  it('the chip is read at its tap: "Today at 16:00" taken since moves nothing and offers the next free time', async () => {
    const offer = await morningOffer()
    useMew.setState({
      blocks: [
        ...st().blocks,
        block({
          id: 'call',
          title: 'Call with the bank',
          dayKey: THU,
          startMin: 16 * 60,
          endMin: 17 * 60,
        }),
      ],
    })
    const from = st().chat.length
    await st().nudgeAction(offer.id, 'roll')
    expect(lettersOnWed()).toMatchObject({ startMin: 21 * 60, status: 'open' })
    const said = st().chat.slice(from)
    expect(said.map((m) => m.body)[0]).toBe(
      'Today at 16:00 holds Call with the bank now. Letters can take the next free time.'
    )
    const again = said.find((m) => m.nudgeType === 'close-loop')!
    expect(again.body).toBe("Letters isn't done — shall it live today at 17:00?")
    expect(again.payload).toEqual({ blockId: 'letters', toDayKey: THU, toStartMin: 17 * 60 })
  })

  it('a chip for tomorrow tapped at 14:00 holds it without "tonight"; tapped after the day ends, the evening lets go', async () => {
    for (const [h, m, tail] of [
      [14, 0, ''],
      [18, 10, ' Let it go for tonight.'],
    ] as const) {
      const offer = await morningOffer()
      /* the same chip, naming Friday 9:00 */
      useMew.setState({
        chat: st().chat.map((x) =>
          x.id === offer.id
            ? { ...x, payload: { blockId: 'letters', toDayKey: '2026-06-12', toStartMin: 9 * 60 } }
            : x
        ),
      })
      tickAt(at(THU, h, m))
      await st().nudgeAction(offer.id, 'roll')
      expect(st().chat.at(-1)?.body).toBe(`Held — Letters lives tomorrow at 9:00.${tail}`)
    }
  })

  it('a carry-over whose block is done by morning is let go: nothing to offer', async () => {
    await wednesdayNight()
    expect(st().queuedNudges.some((m) => m.nudgeType === 'close-loop')).toBe(true)
    useMew.setState({
      blocks: st().blocks.map((b) => (b.id === 'letters' ? { ...b, status: 'done' as const } : b)),
    })
    tickAt(at(THU, 8, 30))
    tickAt(at(THU, 8, 31))
    expect(nudges('close-loop')).toEqual([])
  })

  /* A closed app keeps the stored week and chat, but not its in-memory queue. */
  async function closedAndOpened(d: Date, flush = true) {
    await writesSettled()
    vi.setSystemTime(d)
    useMew.setState(
      {
        ...pristine,
        nowMs: d.getTime(),
        lastActivityMs: d.getTime(),
        lastTickDay: dayKey(d),
        queuedNudges: [],
      },
      true
    )
    await st().hydrate()
    if (flush) tickAt(d)
    await vi.dynamicImportSettled()
  }

  it('a closed night offers yesterday’s open block at the next start, once across a reload', async () => {
    await wednesdayNight()
    await closedAndOpened(at(THU, 8, 31))
    let offers = nudges('close-loop')
    expect(offers.map((m) => [m.body, m.payload])).toEqual([
      [
        "Letters isn't done — shall it live today at 12:00?",
        { blockId: 'letters', toDayKey: THU, toStartMin: 12 * 60 },
      ],
    ])
    await closedAndOpened(at(THU, 8, 32))
    offers = nudges('close-loop')
    expect(offers).toHaveLength(1)
  })

  it.each<[string, boolean, number]>([
    ['muted', true, 0],
    ['unmuted control', false, 1],
  ])('a %s close-loop at a closed start posts the expected cards', async (_name, muted, added) => {
    await wednesdayNight()
    tickAt(at(THU, 8, 30))
    expect(nudges('close-loop').map((m) => m.payload?.blockId)).toEqual(['letters'])
    if (muted) {
      const card = nudges('close-loop')[0]
      useMew.setState({ chat: [...st().chat.filter((m) => m.id !== card.id), card] })
      await st().speak('stop suggesting that')
      expect(st().memory.some((e) => e.kind === 'nudge_mute' && e.nudgeType === 'close-loop')).toBe(
        true
      )
    }

    await closedAndOpened(at(FRI, 8, 31))
    expect(nudges('close-loop').filter((m) => m.payload?.blockId === 'spec')).toHaveLength(added)
  })

  it('a same-day restart still posts the card queued before the first start closed', async () => {
    await wednesdayNight()
    await closedAndOpened(at(THU, 8, 31), false)
    expect(st().queuedNudges.some((m) => m.nudgeType === 'close-loop')).toBe(true)
    expect(nudges('close-loop')).toEqual([])

    await closedAndOpened(at(THU, 8, 32))
    expect(nudges('close-loop').map((m) => m.payload)).toEqual([
      { blockId: 'letters', toDayKey: THU, toStartMin: 12 * 60 },
    ])
  })

  it('a closed start posts the same one carry-over as MEW left open overnight', async () => {
    const start = (lastRunMarked = false) =>
      freshStore(useMew, {
        at: at(WED, 23, 56),
        pristine,
        memory: history,
        settings: {
          sustenance: 'off',
          ...(lastRunMarked
            ? {
                nudgeLastFired: {
                  'morning-brief': { ts: at(WED, 23, 55).getTime(), key: WED },
                },
              }
            : {}),
        },
        blocks: [
          block({
            id: 'letters',
            title: 'Letters',
            dayKey: WED,
            startMin: 21 * 60,
            endMin: 22 * 60,
          }),
          block({ id: 'notes', title: 'Notes', dayKey: WED, startMin: 20 * 60, endMin: 21 * 60 }),
        ],
      })
    await start()
    minutes(WED, 23, 56, 59)
    tickAt(at(THU, 8, 30))
    const live = nudges('close-loop').map((m) => [m.body, m.payload])
    expect(live).toEqual([
      [
        "Notes isn't done — shall it live today at 9:00?",
        { blockId: 'notes', toDayKey: THU, toStartMin: 9 * 60 },
      ],
    ])

    await start(true)
    await closedAndOpened(at(THU, 8, 31))
    expect(nudges('close-loop').map((m) => [m.body, m.payload])).toEqual(live)
  })

  it.each<[string, Partial<Block>, 'on' | 'off']>([
    ['Breather', { tag: 'rest', placedBy: 'pacing' }, 'off'],
    ['Lunch', { tag: 'private', placedBy: 'sustenance' }, 'on'],
    ['Optional review', { optional: true }, 'off'],
    ['Civic holiday', { allDay: true, startMin: 0, endMin: 0 }, 'off'],
  ])(
    'an open %s left from yesterday gets no closed-start carry-over',
    async (title, over, meals) => {
      await freshStore(useMew, {
        at: at(WED, 23, 56),
        pristine,
        memory: history,
        settings: { sustenance: meals },
        blocks: [block({ id: 'ineligible', title, dayKey: WED, ...over })],
      })
      await closedAndOpened(at(THU, 8, 31))
      expect(nudges('close-loop')).toEqual([])
    }
  )

  it('ineligible blocks on a later date do not hide the last run day’s real block', async () => {
    await freshStore(useMew, {
      at: at(WED, 23, 56),
      pristine,
      memory: history,
      settings: { sustenance: 'off' },
      blocks: [
        block({ id: 'letters', title: 'Letters', dayKey: WED, startMin: 21 * 60, endMin: 22 * 60 }),
        block({ id: 'breather', title: 'Breather', dayKey: THU, tag: 'rest', placedBy: 'pacing' }),
        block({ id: 'optional', title: 'Optional review', dayKey: THU, optional: true }),
        block({ id: 'holiday', title: 'Civic holiday', dayKey: THU, allDay: true }),
      ],
    })
    await closedAndOpened(at(FRI, 8, 31))
    expect(nudges('close-loop').map((m) => m.payload?.blockId)).toEqual(['letters'])
  })

  it('a start inside quiet hours holds the carry-over until they end', async () => {
    await wednesdayNight()
    await closedAndOpened(at(THU, 7))
    expect(nudges('close-loop')).toEqual([])
    tickAt(at(THU, 8, 29))
    expect(nudges('close-loop')).toEqual([])
    tickAt(at(THU, 8, 30))
    expect(nudges('close-loop')).toHaveLength(1)
  })

  it('a closed weekend offers Friday’s open block on Monday once', async () => {
    vi.setSystemTime(at(FRI, 23, 56))
    await freshStore(useMew, {
      at: at(FRI, 23, 56),
      pristine,
      memory: history,
      settings: { sustenance: 'off' },
      blocks: [
        block({ id: 'letters', title: 'Letters', dayKey: FRI, startMin: 21 * 60, endMin: 22 * 60 }),
        block({ id: 'run', title: 'Long run', dayKey: SAT, startMin: 9 * 60, endMin: 10 * 60 }),
      ],
    })
    await closedAndOpened(at(MON, 8, 31))
    const offers = nudges('close-loop')
    expect(offers).toHaveLength(1)
    expect(offers[0].payload?.blockId).toBe('letters')
    expect(offers[0].payload?.toDayKey).toBe(MON)
  })

  it('a start two days later offers the day MEW left, not a newer open day', async () => {
    await freshStore(useMew, {
      at: at(WED, 23, 56),
      pristine,
      memory: history,
      settings: { sustenance: 'off' },
      blocks: [
        block({ id: 'letters', title: 'Letters', dayKey: WED, startMin: 21 * 60, endMin: 22 * 60 }),
        block({ id: 'notes', title: 'Notes', dayKey: THU, startMin: 20 * 60, endMin: 21 * 60 }),
      ],
    })
    minutes(WED, 23, 56, 59)
    await closedAndOpened(at(FRI, 8, 31))
    expect(nudges('close-loop').map((m) => m.payload)).toEqual([
      { blockId: 'letters', toDayKey: FRI, toStartMin: 9 * 60 },
    ])
  })

  it.each(['done', 'moved', 'removed'] as const)(
    'a block %s while MEW was closed gets no carry-over',
    async (change) => {
      await wednesdayNight()
      if (change === 'done') st().toggleComplete('letters')
      if (change === 'moved') st().dragMove('letters', THU, 16 * 60)
      if (change === 'removed') st().removeBlock('letters')
      await closedAndOpened(at(THU, 8, 31))
      expect(nudges('close-loop').filter((m) => m.payload?.blockId === 'letters')).toEqual([])
    }
  )

  it("Sunday's week-shaping line and Monday's fresh start: Monday morning hears the fresh start alone", async () => {
    vi.setSystemTime(at(SUN, 23, 50))
    await freshStore(useMew, {
      at: at(SUN, 23, 50),
      pristine,
      memory: history,
      settings: { sustenance: 'off' },
      blocks: [
        block({ id: 'plan', title: 'Planning', dayKey: MON, startMin: 10 * 60, endMin: 11 * 60 }),
      ],
    })
    minutes(SUN, 23, 50, 59)
    expect(st().queuedNudges.map((m) => m.nudgeType)).toContain('weekly-ritual')
    minutes(MON, 8, 0, 3) // the fresh start is made at 08:00, inside quiet hours
    expect(st().queuedNudges.map((m) => m.nudgeType)).toContain('fresh-start')
    tickAt(at(MON, 8, 30))
    tickAt(at(MON, 8, 31))
    expect(nudges('weekly-ritual')).toEqual([])
    expect(nudges('fresh-start')).toHaveLength(1)
  })

  async function threeOpenYesterday() {
    await wednesdayNight()
    useMew.setState((s) => ({
      blocks: [
        ...s.blocks,
        block({ id: 'personal', title: 'Personal time', dayKey: WED, startMin: 20 * 60 }),
        block({ id: 'partner', title: 'Partner time', dayKey: WED, startMin: 21 * 60 }),
      ],
    }))
    await tickAt(at(THU, 8, 30))
  }

  const carryOffer = () => st().chat.find((m) => m.choices?.some((c) => c.id === 'carry-yesterday'))

  it('the morning offers all three open blocks; the tap moves them by the rules and one undo takes them back', async () => {
    await threeOpenYesterday()
    const offer = carryOffer()
    expect(offer?.body).toBe(
      'Yesterday still holds 3 open blocks: Letters, Personal time, Partner time. Bring them into today?'
    )
    const bring = offer?.choices?.find((c) => c.id === 'carry-yesterday')
    expect(bring?.label).toBe('bring 3 from yesterday')
    expect(bring?.preview?.ghosts).toHaveLength(3)
    expect(bring?.preview?.ghosts.every((g) => g.kind === 'move' && g.dayKey === THU)).toBe(true)

    const before = st().blocks
    await st().pickChoice(offer!.id, 'carry-yesterday')
    expect(st().blocks.find((b) => b.id === 'letters')?.dayKey).toBe(THU)
    expect(st().blocks.find((b) => b.id === 'personal')?.dayKey).toBe(THU)
    expect(st().blocks.find((b) => b.id === 'partner')?.dayKey).toBe(THU)
    await st().undoLast()
    expect(st().blocks).toEqual(before)
  })

  it('leaving yesterday’s blocks changes nothing, and the morning offer speaks once', async () => {
    await threeOpenYesterday()
    const offer = carryOffer()!
    const before = st().blocks
    await st().pickChoice(offer.id, 'carry-leave')
    expect(st().blocks).toEqual(before)
    await tickAt(at(THU, 8, 31))
    expect(
      st().chat.filter(
        (m) => m.id !== offer.id && m.choices?.some((c) => c.id === 'carry-yesterday')
      )
    ).toEqual([])
  })

  it('an earlier day start offers the brief’s time once; bring it changes only the brief', async () => {
    await freshStore(useMew, {
      at: at(THU, 8, 30),
      pristine,
      settings: { sustenance: 'off' },
      blocks: [],
    })
    const quiet = st().settings.quietHours
    const earlier = { ...st().settings.plannableHours, startMin: 5 * 60 + 30 }
    st().updateSettings({ plannableHours: earlier })
    const offer = st().chat.find((m) => m.choices?.some((c) => c.id === 'brief-time-bring'))!
    expect(offer.body).toBe('Your day starts at 5:30: bring the morning brief to 5:30 too?')
    st().updateSettings({ plannableHours: earlier })
    expect(
      st().chat.filter((m) => m.choices?.some((c) => c.id === 'brief-time-bring'))
    ).toHaveLength(1)
    await st().pickChoice(offer.id, 'brief-time-bring')
    expect(st().settings.briefMin).toBe(5 * 60 + 30)
    expect(st().settings.plannableHours.startMin).toBe(5 * 60 + 30)
    expect(st().settings.quietHours).toEqual(quiet)
  })

  it('keep leaves the brief at its time and quiet hours as they are', async () => {
    await freshStore(useMew, {
      at: at(THU, 8, 30),
      pristine,
      settings: { sustenance: 'off' },
      blocks: [],
    })
    const quiet = st().settings.quietHours
    st().updateSettings({
      plannableHours: { ...st().settings.plannableHours, startMin: 5 * 60 + 30 },
    })
    const offer = st().chat.find((m) => m.choices?.some((c) => c.id === 'brief-time-keep'))!
    await st().pickChoice(offer.id, 'brief-time-keep')
    expect(st().settings.briefMin).toBe(8 * 60 + 30)
    expect(st().settings.quietHours).toEqual(quiet)
  })
})

describe('the same morning: a starter and the brief made in quiet hours are true at 08:30', () => {
  /* "Inbox sweep" has rolled forward six times, and Thursday holds it at
     15:00 beside a Q3 deck; MEW is opened at 07:00, inside quiet hours */
  const rolls: MemoryEvent[] = Array.from({ length: 6 }, (_, i) => ({
    id: `roll-${i}`,
    ts: at('2026-06-0' + (i + 2), 9).getTime(),
    kind: 'rolled',
    dayKey: '2026-06-0' + (i + 2),
    title: 'Inbox sweep',
  }))
  const sweep = block({
    id: 'sweep',
    title: 'Inbox sweep',
    dayKey: THU,
    startMin: 15 * 60,
    endMin: 15 * 60 + 30,
  })
  const deck = block({
    id: 'deck',
    title: 'Q3 deck',
    dayKey: THU,
    startMin: 9 * 60,
    endMin: 11 * 60,
  })
  async function thursdayAtSeven(settings = {}) {
    vi.setSystemTime(at(THU, 7))
    await freshStore(useMew, {
      at: at(THU, 7),
      pristine,
      memory: rolls,
      settings: { sustenance: 'off', ...settings },
      blocks: [sweep, deck],
    })
  }
  const starters = () => nudges('break-smaller')
  const chips = (m: ChatMessage) => (m.actions ?? []).map((a) => a.label)

  it('a starter offered at 7:00 for a block removed at 7:01 posts nothing at 8:30', async () => {
    await thursdayAtSeven()
    minutes(THU, 7, 0, 0)
    expect(st().queuedNudges.map((m) => m.nudgeType)).toContain('break-smaller')
    st().removeBlock('sweep')
    tickAt(at(THU, 8, 30))
    expect(starters()).toEqual([])
  })

  it('a starter offered at 7:00 for 8:00 offers a time still ahead when it posts at 8:30', async () => {
    await thursdayAtSeven()
    minutes(THU, 7, 0, 0)
    const made = st().queuedNudges.find((m) => m.nudgeType === 'break-smaller')!
    expect(chips(made)).toEqual(['Starter today 8:00', 'Leave it whole'])
    tickAt(at(THU, 8, 30))
    /* 8:45 runs into the Q3 deck at 9:00: the first free 25 minutes are at 11:00 */
    expect(starters().map(chips)).toEqual([['Starter today 11:00', 'Leave it whole']])
  })

  it('the brief made at 7:35 counts the block added at 7:40 when it posts at 8:30', async () => {
    await thursdayAtSeven({ briefMin: 7 * 60 + 30 })
    minutes(THU, 7, 30, 35)
    expect(st().queuedNudges.map((m) => m.nudgeType)).toContain('morning-brief')
    useMew.setState((s) => ({
      blocks: [
        ...s.blocks,
        block({ id: 'dentist', title: 'Dentist', dayKey: THU, startMin: 10 * 60, endMin: 11 * 60 }),
      ],
    }))
    tickAt(at(THU, 8, 30))
    const [brief] = nudges('morning-brief')
    expect(brief.body).toContain('today: 3 blocks')
    expect(brief.body).not.toContain('no overlaps')
  })

  it('the brief made at 7:35, its time moved to 9:00 at 7:40: nothing at 8:30, and the brief at 9:00', async () => {
    await thursdayAtSeven({ briefMin: 7 * 60 + 30 })
    minutes(THU, 7, 30, 35)
    expect(st().queuedNudges.map((m) => m.nudgeType)).toContain('morning-brief')
    st().updateSettings({ briefMin: 9 * 60 })
    tickAt(at(THU, 8, 30))
    expect(nudges('morning-brief')).toEqual([])
    minutes(THU, 9, 0, 5)
    const briefs = nudges('morning-brief')
    expect(briefs.map(madeOn)).toEqual([THU])
    expect(new Date(briefs[0].ts).getHours()).toBe(9)
  })
})

describe('the starter’s tap places a starter for a block still open, at a time still ahead', () => {
  const sweep = block({
    id: 'sweep',
    title: 'Inbox sweep',
    dayKey: THU,
    startMin: 15 * 60,
    endMin: 15 * 60 + 30,
  })
  /** the starter card as posted, offering today at 8:00, and MEW at `h:m` */
  async function cardThenAt(h: number, m: number, blocks: Block[] = [sweep]) {
    vi.setSystemTime(at(THU, h, m))
    await freshStore(useMew, {
      at: at(THU, h, m),
      pristine,
      settings: { sustenance: 'off' },
      blocks,
    })
    const card: ChatMessage = {
      id: 'starter-card',
      role: 'nudge',
      body: '"inbox sweep" has rolled forward six times now. Want a 25-minute starter — just to crack it open?',
      ts: at(THU, 7).getTime(),
      nudgeType: 'break-smaller',
      nudgeLabel: 'break it smaller',
      actions: [
        { id: 'starter', label: 'Starter today 8:00', kind: 'primary' },
        { id: 'leave', label: 'Leave it whole', kind: 'secondary' },
      ],
      payload: { blockId: 'sweep', title: 'inbox sweep', dayKey: THU, startMin: 8 * 60 },
    }
    useMew.setState((s) => ({ chat: [...s.chat, card] }))
    return card
  }
  const starterBlocks = () => st().blocks.filter((b) => b.title.startsWith('Starter:'))
  const said = () =>
    st()
      .chat.filter((m) => m.role === 'mew')
      .map((m) => m.body)

  it('tapped at 8:30, "Starter today 8:00" has gone by: nothing is placed, and the next free time is offered', async () => {
    const card = await cardThenAt(8, 30)
    st().nudgeAction(card.id, 'starter')
    expect(starterBlocks()).toEqual([])
    expect(said().at(-1)).toBe(
      'Today at 8:00 has gone by. The starter can take the next free time.'
    )
    const again = nudges('break-smaller').at(-1)!
    expect(again.id).not.toBe(card.id)
    expect((again.actions ?? []).map((a) => a.label)).toEqual([
      'Starter today 8:45',
      'Leave it whole',
    ])
    expect(again.payload).toMatchObject({ blockId: 'sweep', dayKey: THU, startMin: 8 * 60 + 45 })
  })

  it('tapped for a block removed since: it says so, and nothing is placed', async () => {
    const card = await cardThenAt(7, 30, [])
    st().nudgeAction(card.id, 'starter')
    expect(starterBlocks()).toEqual([])
    expect(said().at(-1)).toBe('"inbox sweep" has left the week, so everything stays as it is.')
  })

  it('tapped while 8:00 is still ahead and free: the starter lands at 8:00, as offered', async () => {
    const card = await cardThenAt(7, 30)
    st().nudgeAction(card.id, 'starter')
    expect(starterBlocks().map((b) => [b.dayKey, b.startMin, b.endMin])).toEqual([
      [THU, 8 * 60, 8 * 60 + 25],
    ])
  })

  it('tapped after its block rolled to Friday: the starter is for the open copy, and lands at 8:00', async () => {
    const card = await cardThenAt(7, 30, [
      { ...sweep, status: 'rolled', rolledToId: 'sweep-fri' },
      { ...sweep, id: 'sweep-fri', dayKey: FRI },
    ])
    st().nudgeAction(card.id, 'starter')
    expect(starterBlocks().map((b) => [b.dayKey, b.startMin, b.endMin])).toEqual([
      [THU, 8 * 60, 8 * 60 + 25],
    ])
    expect(said().at(-1)).toBe(
      'Placed — a 25-minute starter for "inbox sweep" today at 8:00. Crack it open; the rest follows.'
    )
  })

  it('tapped at 8:30 after its block rolled: the next free time is offered for the open copy', async () => {
    const card = await cardThenAt(8, 30, [
      { ...sweep, status: 'rolled', rolledToId: 'sweep-fri' },
      { ...sweep, id: 'sweep-fri', dayKey: FRI },
    ])
    st().nudgeAction(card.id, 'starter')
    expect(starterBlocks()).toEqual([])
    expect(nudges('break-smaller').at(-1)!.payload).toMatchObject({
      blockId: 'sweep-fri',
      dayKey: THU,
      startMin: 8 * 60 + 45,
    })
  })

  it('tapped after its block is done: it says so, and nothing is placed', async () => {
    const card = await cardThenAt(7, 30, [{ ...sweep, status: 'done' }])
    st().nudgeAction(card.id, 'starter')
    expect(starterBlocks()).toEqual([])
    expect(said().at(-1)).toBe('"inbox sweep" is done, so everything stays as it is.')
  })

  it('tapped at 8:30 with today and tomorrow full: nothing is placed, and the line says the block stays whole', async () => {
    const full = (id: string, day: string) =>
      block({ id, title: 'Offsite', dayKey: day, startMin: 6 * 60, endMin: 23 * 60 + 45 })
    const card = await cardThenAt(8, 30, [
      sweep,
      full('offsite-thu', THU),
      full('offsite-fri', FRI),
    ])
    st().nudgeAction(card.id, 'starter')
    expect(starterBlocks()).toEqual([])
    expect(said().at(-1)).toBe(
      'Today at 8:00 has gone by. Today and tomorrow are full, so "inbox sweep" stays whole.'
    )
    expect(nudges('break-smaller')).toHaveLength(1)
  })
})
