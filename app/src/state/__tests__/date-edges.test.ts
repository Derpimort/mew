/* Date and time edges (the dates audit, task 82), through the real store: a
   clock set back, "the coming week" across a DST change, and an hour asked for
   at 23:30. Each row runs in America/New_York and in America/Los_Angeles: the
   zone is set on the process for the describe and put back after, so every
   local Date below is that zone's wall clock. Fixtures are neutral. */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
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
import type { Block } from '../../domain/types'

const pristine = useMew.getState()
const st = () => useMew.getState()

function tickAt(d: Date) {
  vi.setSystemTime(d)
  useMew.setState({ lastActivityMs: d.getTime() })
  st().tick()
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

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
})
afterEach(() => {
  vi.useRealTimers()
})

describe.each(['America/New_York', 'America/Los_Angeles'])('date edges in the store (%s)', (tz) => {
  let was: string | undefined
  beforeAll(() => {
    was = process.env.TZ
    process.env.TZ = tz
  })
  afterAll(() => {
    if (was === undefined) delete process.env.TZ
    else process.env.TZ = was
  })

  it('a clock set back a day logs no rest event and keeps lastTickDay', async () => {
    /* Wednesday evening holds a rest block; MEW has reached Wednesday */
    const wed = new Date(2027, 0, 13, 10, 0)
    vi.setSystemTime(wed)
    await freshStore(useMew, {
      at: wed,
      pristine,
      blocks: [
        block({
          id: 'rest',
          title: 'Evening off',
          tag: 'rest',
          dayKey: '2027-01-13',
          startMin: 19 * 60,
          endMin: 21 * 60,
        }),
        block({ id: 'report', title: 'Report', dayKey: '2027-01-13' }),
      ],
    })
    const restEvents = () =>
      st().memory.filter((e) => e.kind === 'rest_kept' || e.kind === 'rest_skipped')
    expect(st().lastTickDay).toBe('2027-01-13')

    /* the clock goes back to Tuesday (set by hand, or a flight west) */
    tickAt(new Date(2027, 0, 12, 22, 0))
    expect(restEvents()).toEqual([])
    expect(st().lastTickDay).toBe('2027-01-13')

    /* back on Wednesday: the same day, nothing rolls */
    tickAt(new Date(2027, 0, 13, 10, 5))
    expect(restEvents()).toEqual([])
    /* Thursday comes: Wednesday's rest is logged once, for Wednesday */
    tickAt(new Date(2027, 0, 14, 8, 0))
    expect(restEvents().map((e) => [e.kind, e.dayKey])).toEqual([['rest_skipped', '2027-01-13']])
    expect(st().lastTickDay).toBe('2027-01-14')
  })

  it('the coming week from Sun 2027-03-07 23:30 is 2027-03-08: the offer and its draft name the week ahead', async () => {
    const sunday = new Date(2027, 2, 7, 23, 30)
    vi.setSystemTime(sunday)
    await freshStore(useMew, { at: sunday, pristine })
    st().confirmTaskRule({
      match: 'weekly review',
      tag: 'work',
      durationMin: 60,
      window: 'afternoon',
    })
    tickAt(new Date(2027, 2, 7, 23, 31))
    expect(st().engine.lastFired['scaffold-week']?.key).toBe('2027-03-08')

    expect(st().proposeScaffold()).toBe(true)
    const draft = st().chat.findLast((m) => (m.scenarios?.length ?? 0) > 0)!
    const days = draft.scenarios![0].places.map((p) => p.dayOffset)
    expect(days.length).toBeGreaterThan(0)
    /* every place lands Monday 03-08 … Sunday 03-14: one to seven days on */
    for (const offset of days) expect(offset).toBeGreaterThanOrEqual(1)
    for (const offset of days) expect(offset).toBeLessThanOrEqual(7)
  })

  it('an hour asked for at 23:30 reads 23:30–0:30 in both lines', async () => {
    const late = new Date(2027, 0, 13, 23, 58)
    vi.setSystemTime(late)
    await freshStore(useMew, { at: late, pristine })
    await st().speak('add night reading at 23:30 for 1h')
    const said = st()
      .chat.filter((m) => m.role === 'mew')
      .map((m) => m.body)
    const offer = said.find((b) => b.includes('is the other option'))
    expect(offer).toBe(
      'night reading is held today 23:30–0:30, and tomorrow 23:30–0:30 is the other option.'
    )
    const held = st().blocks.find((b) => b.title === 'night reading')!
    expect([held.dayKey, held.startMin, held.endMin]).toEqual([
      '2027-01-13',
      23 * 60 + 30,
      24 * 60 + 30,
    ])
  })
})
