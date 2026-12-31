/* PLANNER (task 102, item 6): the demo week is not the owner's history.
   Once the owner has taught a rule of their own, the demo's rows
   (domain/seedRow.ts isSeedRow) shape no plan, no learn offer and no "last
   week" line: the ritual's picker draws no "deep work in your best
   mornings", the learn pass offers no habit read from them, and Monday's
   fresh start names no realistic best or last week from them.

   Each claim row runs one morning: a Monday that holds the demo's week (its
   blocks with the sample mark taken off) and its three weeks of rows, the
   owner says "put paperwork first" at 07:30, the ticks run a minute apart
   from 08:30 (quiet hours end there), and at 08:50 the owner says "plan my
   week". "put paperwork first" is a priority, which leaves "plan my week"
   with the ritual. The CONTROL runs the same morning on the same history as
   the owner's own (ids renamed, as storeHarness's ownersWeek does): it makes
   each of the three, so a green claim is the gate's work, not a quiet week.
   Keyless; storeHarness fakes the adapters. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, ChatMessage, MemoryEvent } from '../../domain/types'
import { isSeedRow, SEED_ROW } from '../../domain/seedRow'
import { seed } from '../seed'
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
const st = () => useMew.getState()

/** a Monday, before quiet hours end */
const at = (h: number, m = 0) => new Date(2026, 5, 8, h, m)
const DEMO = seed(at(7, 30))
/** the demo's week, the sample mark taken off: the rows are this file's subject */
const WEEK: Block[] = DEMO.blocks.map(({ sample: _mark, ...b }) => b)
/** the demo's rows, as the owner's own: what storeHarness's ownersWeek does */
const asOwn = (rows: MemoryEvent[]): MemoryEvent[] =>
  rows.map((e) => (isSeedRow(e) ? { ...e, id: `own-${e.id.slice(SEED_ROW.length)}` } : e))

const say = async (t: string) => {
  await st().speak(t)
  await vi.dynamicImportSettled()
  await settle((ms) => vi.advanceTimersByTime(ms))
}
function tickAt(d: Date) {
  vi.setSystemTime(d)
  useMew.setState({ lastActivityMs: d.getTime() })
  st().tick()
}

interface Morning {
  /** the lines of the ritual's picker */
  lines: string[]
  learnOffers: ChatMessage[]
  freshStarts: ChatMessage[]
}

/** One Monday morning on `rows`, as the file's header says. */
async function morning(rows: MemoryEvent[]): Promise<Morning> {
  vi.setSystemTime(at(7, 30))
  await freshStore(useMew, {
    at: at(7, 30),
    blocks: WEEK,
    memory: rows,
    settings: { sustenance: 'off' },
    pristine,
  })
  /* the premise: the history is in memory, and the owner has a rule of their own */
  expect(st().memory.filter((e) => e.kind === 'completed').length).toBeGreaterThan(10)
  await say('put paperwork first')
  expect(st().memory.some((e) => e.kind === 'preference' && !isSeedRow(e))).toBe(true)
  for (let m = 30; m <= 49; m++) tickAt(at(8, m))
  await settle((ms) => vi.advanceTimersByTime(ms))
  vi.setSystemTime(at(8, 50))
  useMew.setState({ nowMs: at(8, 50).getTime() })
  const asked = st().chat.length
  await say('plan my week')
  const lines = st()
    .chat.slice(asked)
    .flatMap((m) => (m.scenarios ?? []).map((sc) => sc.line))
  return {
    lines,
    learnOffers: st().chat.filter((m) => m.nudgeType === 'learn-offer'),
    freshStarts: st().chat.filter((m) => m.nudgeType === 'fresh-start'),
  }
}

const BEST = /\byour best (?:mornings|afternoons|evenings)\b/

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 102, item 6 — the demo week is not the owner’s history', () => {
  it('CONTROL: the same rows as the owner’s own shape the picker, a learn offer and the fresh start', async () => {
    const m = await morning(asOwn(DEMO.memory))
    expect(m.lines.length, 'the ritual offered its picker').toBeGreaterThan(0)
    expect(m.lines.filter((l) => BEST.test(l)).length).toBeGreaterThan(0)
    expect(m.learnOffers.length).toBeGreaterThan(0)
    expect(m.freshStarts).toHaveLength(1)
    expect(m.freshStarts[0].body).toMatch(/realistic ~\d/)
    expect(m.freshStarts[0].body).toMatch(/last week/i)
  })

  it('the demo’s rows shape no line of the ritual’s picker', async () => {
    const m = await morning(DEMO.memory)
    expect(m.lines.length, 'the ritual offered its picker').toBeGreaterThan(0)
    expect(m.lines.filter((l) => BEST.test(l))).toEqual([])
  })

  it('the demo’s rows make no learn offer', async () => {
    const m = await morning(DEMO.memory)
    expect(m.learnOffers.map((x) => x.body)).toEqual([])
  })

  it('the demo’s rows give Monday’s fresh start no realistic best and no last week', async () => {
    const m = await morning(DEMO.memory)
    expect(m.freshStarts).toHaveLength(1)
    expect(m.freshStarts[0].body).not.toMatch(/realistic ~\d/)
    expect(m.freshStarts[0].body).not.toMatch(/last week/i)
  })
})
