/* Task 252, review m2, through the REAL store, keyless: the cases of a weighted standing time
   that this change moves. The drift reads "stays put" (fixed) and a block ranked above the new
   work (kept) before the standing time (mover.ts, the drift's order), so those kept their place
   already; these did not:
   - a standing time weighted by a weekly count alone ("gym is always at 9am", "gym 3 times a
     week, 60 min"), as the keyless floor keeps it, is held on a day it stands on, as the day
     proposal holds it;
   - a standing time weighted by a priority, under new work ranked above it, is held too: the
     standing time is kept over the rank, as an anchor is;
   - on a day it does not stand on (the week's other days already hold its three sessions), it
     drifts (the day gate, a guard).
   Tuesday 2026-06-09 at 8:31; neutral fixtures. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, MemoryEvent, PrefPayload } from '../../domain/types'
import { parseCommand } from '../../domain/parse'
import { parseWeeklyCount } from '../../domain/plainRules'
import { priorityPref } from '../../domain/planPrefs'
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

const gym = (id: string, dayKey: string, status: Block['status'] = 'open'): Block => ({
  id,
  title: 'gym',
  tag: 'health',
  dayKey,
  startMin: h(9),
  endMin: h(10),
  protected: false,
  status,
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
const putReport = async () => {
  const from = st().chat.length
  await st().speak('block 1h for report today at 9:00')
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

describe('task 252, review m2: a drift holds a standing time weighted by a weekly count', () => {
  it('(precondition) the keyless floor keeps a plain time, a count with a spec and a plain length', () => {
    expect(RULES.map((p) => [p.kind, p.match, p.spec?.t])).toEqual([
      ['time-default', 'gym', undefined],
      ['budget', 'gym', 'budget'],
      ['duration-default', 'gym', undefined],
    ])
  })

  it('on a day it stands on, new work at 9:00 leaves gym at 9:00, and the reply names it', async () => {
    await boot([gym('gym', TODAY)])
    const said = await putReport()
    expect(at(byTitle('report')), '(precondition) report lands at 9:00').toEqual({
      dayKey: TODAY,
      startMin: h(9),
      endMin: h(10),
    })
    expect(at(byId('gym')), 'gym keeps its standing time').toEqual({
      dayKey: TODAY,
      startMin: h(9),
      endMin: h(10),
    })
    expect(said, 'the reply says it stays').toContain('gym keeps its usual time')
  })

  it('under new work ranked above it, gym keeps its standing time, and the reply names it', async () => {
    /* "report, then gym" as priorities, with gym's time and length: no count */
    const RANKED = [
      AT_NINE,
      ...(COUNT.more ?? []),
      priorityPref('report', 1, 'report is my top priority, then gym'),
      priorityPref('gym', 2, 'report is my top priority, then gym'),
    ]
    await boot([gym('gym', TODAY)], RANKED)
    const said = await putReport()
    expect(at(byTitle('report')), '(precondition) report lands at 9:00').toEqual({
      dayKey: TODAY,
      startMin: h(9),
      endMin: h(10),
    })
    expect(at(byId('gym')), 'gym keeps its standing time').toEqual({
      dayKey: TODAY,
      startMin: h(9),
      endMin: h(10),
    })
    expect(said, 'the reply says it stays').toContain('gym keeps its usual time')
  })

  it('(guard, the day gate) on a day it does not stand on, it drifts: the week holds its three', async () => {
    /* Monday's done, Wednesday's and Thursday's planned: the count is met on the other days */
    await boot([
      gym('gym', TODAY),
      gym('mon', '2026-06-08', 'done'),
      gym('wed', '2026-06-10'),
      gym('thu', '2026-06-11'),
    ])
    await putReport()
    expect(at(byTitle('report')), '(precondition) report lands at 9:00').toEqual({
      dayKey: TODAY,
      startMin: h(9),
      endMin: h(10),
    })
    expect(at(byId('gym'))?.startMin, 'gym moves off 9:00').not.toBe(h(9))
  })
})
