/* Task 262 (review m4 of task 252), through the REAL store, keyless: the
   drift's held note says where a held block sits. Gym's standing 9:00 (a
   time, a weekly count, a length, as the keyless floor keeps them) holds gym
   on a day it stands on wherever it sits, so new work over it leaves it be.
   The reply says "keeps its usual time" only when gym sits at 9:00; at 10:00
   it says gym stays at 10:00, off its usual 9:00. Words only: what the drift
   holds is task 252's, and both rows check gym stays.
   Tuesday 2026-06-09 at 8:31; neutral fixtures. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, MemoryEvent, PrefPayload } from '../../domain/types'
import { parseCommand } from '../../domain/parse'
import { parseWeeklyCount } from '../../domain/plainRules'
import {
  aiAdapterMock,
  brainMock,
  clearTimersKeepClock,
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
const AT = new Date(2026, 5, 9, 8, 31) // a Tuesday
const TODAY = '2026-06-09'
const h = (hh: number, mm = 0) => hh * 60 + mm

/* the rules, as the keyless floor writes them */
const AT_NINE = (() => {
  const line = parseCommand('gym is always at 9am', AT)
  if (line.kind !== 'remember' || !line.pref) throw new Error('no rule')
  return line.pref
})()
const COUNT = parseWeeklyCount('gym 3 times a week, 60 min')!
const RULES: PrefPayload[] = [AT_NINE, COUNT.pref, ...(COUNT.more ?? [])]

const gym = (startMin: number): Block => ({
  id: 'gym',
  title: 'gym',
  tag: 'health',
  dayKey: TODAY,
  startMin,
  endMin: startMin + 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
})

const told = (prefs: PrefPayload[]): MemoryEvent[] =>
  prefs.map((pref, n) => ({
    id: `pref-${n}`,
    ts: AT.getTime() - 60_000 + n,
    kind: 'preference',
    dayKey: TODAY,
    pref: { source: 'stated', ...pref },
  }))

const boot = async (blocks: Block[], prefs = RULES) => {
  clearTimersKeepClock()
  vi.setSystemTime(AT)
  await freshStore(useMew, {
    at: AT,
    blocks,
    memory: told(prefs),
    settings: { sustenance: 'off', energyFit: 'off' },
    pristine,
  })
}
const flush = () => settle((ms) => vi.advanceTimersByTime(ms))
const st = () => useMew.getState()
const at = (b: Block | undefined) =>
  b && { dayKey: b.dayKey, startMin: b.startMin, endMin: b.endMin }
const byId = (id: string) => st().blocks.find((b) => b.id === id)
const byTitle = (t: string) => st().blocks.find((b) => b.title === t)
const putReport = async (time: string) => {
  const from = st().chat.length
  await st().speak(`block 1h for report today at ${time}`)
  await flush()
  return st()
    .chat.slice(from)
    .filter((m) => m.role === 'mew')
    .map((m) => m.body)
    .join(' ')
}

beforeEach(() => {
  vi.useFakeTimers()
  scriptedModel.reset()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 262: the drift’s held note, through the store', () => {
  it('gym at 10:00, off its standing 9:00: new work at 10:00 leaves it there, and the reply says where it stays', async () => {
    await boot([gym(h(10))])
    const said = await putReport('10:00')
    expect(at(byTitle('report')), '(precondition) report lands at 10:00').toEqual({
      dayKey: TODAY,
      startMin: h(10),
      endMin: h(11),
    })
    expect(at(byId('gym')), '(precondition) gym stays at 10:00').toEqual({
      dayKey: TODAY,
      startMin: h(10),
      endMin: h(11),
    })
    expect(said).toContain('gym stays at 10:00 (off its usual 9:00), so it shares that time')
    expect(said).not.toContain('keeps its usual time')
  })

  it('(guard) gym at its standing 9:00: the reply keeps today’s line', async () => {
    await boot([gym(h(9))])
    const said = await putReport('9:00')
    expect(at(byId('gym')), '(precondition) gym stays at 9:00').toEqual({
      dayKey: TODAY,
      startMin: h(9),
      endMin: h(10),
    })
    expect(said).toContain('gym keeps its usual time, so it shares that time')
  })
})
