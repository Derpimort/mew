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
})
