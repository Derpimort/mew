/* Task 96 (reviewer-mem's delta audit, board 4041): the day proposal and the
   braindump leave each task once. D-m1: a shape tapped after the owner put
   that rule's block on the day lands no second one. D-m3: a braindump that
   re-plans a block with a "— suffix" keeps no inbox copy of it. (D-m2, the
   failed planner chunk, is in lazy-day-planner.test.ts.) Through the REAL
   store, keyless. Fixtures use the neutral scenario. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, MemoryEvent, PrefPayload, PrefSpec } from '../../domain/types'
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
/** gym somewhere 7:00-9:00 for an hour */
const GYM = rule(
  'flex',
  'gym',
  { t: 'flex', minMin: 60, maxMin: 60, earliestStartMin: 420, latestStartMin: 540 },
  0
)
const boot = async (memory: MemoryEvent[], blocks: Block[] = []) => {
  vi.setSystemTime(TUE(8))
  await freshStore(useMew, { at: TUE(8), memory, blocks, pristine })
}
const flush = () => settle((ms) => vi.advanceTimersByTime(ms))
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await flush()
}
const chat = () => useMew.getState().chat
const mewSaid = () =>
  chat()
    .filter((m) => m.role === 'mew')
    .map((m) => m.body)
const on = (key: string, title: RegExp) =>
  useMew.getState().blocks.filter((b) => b.dayKey === key && title.test(b.title))

beforeEach(() => {
  vi.useFakeTimers()
  scriptedModel.reset()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 96: the day proposal and the braindump leave each task once', () => {
  it('a proposal tapped after the owner put their own gym on the day lands no second gym', async () => {
    await boot([GYM])
    await say('propose tomorrow')
    const offer = chat()
      .filter((m) => m.choices?.some((c) => c.id === 'day-use'))
      .at(-1)!
    expect(
      offer.choices!.find((c) => c.id === 'day-use')!.preview!.ghosts.map((g) => g.title)
    ).toContain('Gym')
    /* the owner puts their own gym on tomorrow before tapping, on the grid
       (no chat turn, so the proposal's chips stay live) */
    const own: Block = {
      id: 'own-gym',
      title: 'gym',
      tag: 'private',
      dayKey: TOMORROW,
      startMin: 600,
      endMin: 660,
      protected: false,
      status: 'open',
      calendarRefs: [],
      estimateSource: 'user',
    }
    useMew.setState((st) => ({ blocks: [...st.blocks, own] }))
    await useMew.getState().pickChoice(offer.id, 'day-use')
    await flush()
    expect(on(TOMORROW, /gym/i).map((b) => [b.startMin, b.endMin])).toEqual([[600, 660]])
    expect(mewSaid().some((b) => b.startsWith('Tomorrow already holds gym 10:00–11:00'))).toBe(true)
  })

  it('plan my day re-planning a suffixed block keeps no inbox copy of it', async () => {
    const deck: Block = {
      id: 'deck',
      title: 'Q3 deck — deep work',
      tag: 'work',
      dayKey: TODAY,
      startMin: 14 * 60,
      endMin: 16 * 60,
      protected: false,
      status: 'open',
      calendarRefs: [],
      estimateSource: 'user',
    }
    await boot([GYM], [deck])
    await say('plan my day: q3 deck 1h, paperwork 1h')
    expect(useMew.getState().blocks.filter((b) => /q3 deck/i.test(b.title))).toHaveLength(1)
    expect(useMew.getState().captures.filter((c) => /q3 deck/i.test(c.title))).toEqual([])
  })

  /* reviewer-mem's round (PR comment 8215723602): the draw and the tap read one day */
  const block = (over: Partial<Block>): Block => ({
    id: 'x',
    title: 'gym',
    tag: 'private',
    dayKey: TOMORROW,
    startMin: 600,
    endMin: 660,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
  })
  const offerOf = () =>
    chat()
      .filter((m) => m.choices?.some((c) => c.id === 'day-use'))
      .at(-1)!

  it('a gym added and finished after the shape was drawn: the tap lands no second gym', async () => {
    await boot([GYM])
    await say('propose tomorrow')
    const offer = offerOf()
    useMew.setState((st) => ({
      blocks: [
        ...st.blocks,
        block({ id: 'done-gym', status: 'done', completedAt: TUE(8, 30).getTime() }),
      ],
    }))
    await useMew.getState().pickChoice(offer.id, 'day-use')
    await flush()
    expect(on(TOMORROW, /gym/i).map((b) => b.id)).toEqual(['done-gym'])
    expect(mewSaid().some((b) => b.startsWith('Tomorrow already holds gym 10:00–11:00'))).toBe(true)
  })

  it("an all-day 'Fun run' event with a run rule: the shape's tap lands; the draw and the tap agree", async () => {
    const RUN = rule(
      'flex',
      'run',
      { t: 'flex', minMin: 60, maxMin: 60, earliestStartMin: 420, latestStartMin: 540 },
      1
    )
    const funRun = block({
      id: 'fun-run',
      title: 'Fun run',
      startMin: 0,
      endMin: 24 * 60,
      allDay: true,
      external: { calId: 'cal', eventId: 'fun' },
    })
    await boot([RUN], [funRun])
    await say('propose tomorrow')
    const offer = offerOf()
    expect(
      offer.choices!.find((c) => c.id === 'day-use')!.preview!.ghosts.map((g) => g.title)
    ).toContain('Run')
    await useMew.getState().pickChoice(offer.id, 'day-use')
    await flush()
    expect(on(TOMORROW, /^run$/i)).toHaveLength(1)
    expect(mewSaid().some((b) => /already holds Fun run/.test(b))).toBe(false)
  })

  it("a float with uses is held by its own rule: the owner put that rule's block there, so no second", async () => {
    const EVENING = rule(
      'float',
      'evening time',
      { t: 'float', startMin: 19 * 60, endMin: 20 * 60, uses: ['reading', 'walk'] },
      2
    )
    await boot([EVENING])
    await say('propose tomorrow')
    const offer = offerOf()
    expect(
      offer.choices!.find((c) => c.id === 'day-use')!.preview!.ghosts.map((g) => g.title)
    ).toContain('Reading or walk')
    useMew.setState((st) => ({
      blocks: [
        ...st.blocks,
        block({ id: 'own-evening', title: 'Evening time', startMin: 18 * 60, endMin: 19 * 60 }),
      ],
    }))
    await useMew.getState().pickChoice(offer.id, 'day-use')
    await flush()
    expect(on(TOMORROW, /reading|walk/i)).toEqual([])
    expect(
      mewSaid().some((b) => b.startsWith('Tomorrow already holds Evening time 18:00–19:00'))
    ).toBe(true)
  })

  it("a 'meals only' shape that no longer lands names no gym: what is held comes from the tapped shape", async () => {
    await boot([GYM])
    await say('propose tomorrow')
    const offer = offerOf()
    const meals = offer.choices!.find((c) => c.id === 'day-meals')!
    expect(meals.preview!.ghosts.map((g) => g.title)).not.toContain('Gym')
    const ghost = meals.preview!.ghosts.find((g) => g.kind === 'add')!
    /* the owner puts their own gym on the day, and a call over the shape's
       first meal */
    useMew.setState((st) => ({
      blocks: [
        ...st.blocks,
        block({ id: 'own-gym' }),
        block({
          id: 'call',
          title: 'Client call',
          tag: 'work',
          startMin: ghost.startMin,
          endMin: ghost.endMin,
        }),
      ],
    }))
    await useMew.getState().pickChoice(offer.id, 'day-meals')
    await flush()
    expect(mewSaid().some((b) => b.startsWith('Tomorrow changed since this shape was drawn'))).toBe(
      true
    )
    expect(mewSaid().some((b) => /already holds gym/.test(b))).toBe(false)
  })

  /* reviewer-mem's D-m3 case. It does not drop a task through execPlan: its
     tiers land every place somewhere (here review shares code review's hour
     and the overlap ask follows), so each task is kept exactly once. withTasks
     now decides by the places execPlan reports landed, never by names. */
  it('plan my day: code review 1h, review 30m, with room for one hour: each task is kept once', async () => {
    /* the fortnight ahead is held by fixed meetings, with one free hour today
       (15:00-16:00) */
    const days = Array.from({ length: 15 }, (_, d) => {
      const k = new Date(2026, 5, 9 + d)
      return `${k.getFullYear()}-${String(k.getMonth() + 1).padStart(2, '0')}-${String(k.getDate()).padStart(2, '0')}`
    })
    const meeting = (id: string, dayKey: string, startMin: number, endMin: number) =>
      block({ id, title: 'Client meeting', tag: 'work', dayKey, startMin, endMin, protected: true })
    const held = days.flatMap((k, d) =>
      d === 0
        ? [meeting('m0a', k, 0, 15 * 60), meeting('m0b', k, 16 * 60, 24 * 60)]
        : [meeting(`m${d}`, k, 0, 24 * 60)]
    )
    await boot([], held)
    await useMew.getState().updateSettings({ sustenance: 'off' })
    await say('plan my day: code review 1h, review 30m')
    const blocks = useMew.getState().blocks
    const kept = (title: string) =>
      blocks.filter((b) => b.title.toLowerCase() === title).length +
      useMew.getState().captures.filter((c) => c.title.toLowerCase() === title).length
    expect(kept('code review')).toBe(1)
    expect(kept('review')).toBe(1)
  })
})
