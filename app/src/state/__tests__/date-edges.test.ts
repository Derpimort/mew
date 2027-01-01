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

async function tickAt(d: Date) {
  vi.setSystemTime(d)
  useMew.setState({ lastActivityMs: d.getTime() })
  await st().tick()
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
    await tickAt(new Date(2027, 0, 12, 22, 0))
    expect(restEvents()).toEqual([])
    expect(st().lastTickDay).toBe('2027-01-13')

    /* back on Wednesday: the same day, nothing rolls */
    await tickAt(new Date(2027, 0, 13, 10, 5))
    expect(restEvents()).toEqual([])
    /* Thursday comes: Wednesday's rest is logged once, for Wednesday */
    await tickAt(new Date(2027, 0, 14, 8, 0))
    expect(restEvents().map((e) => [e.kind, e.dayKey])).toEqual([['rest_skipped', '2027-01-13']])
    expect(st().lastTickDay).toBe('2027-01-14')
  })

  it('a clock set back a day posts no once-a-day line for it, and back on the day none twice', async () => {
    const wed = new Date(2027, 0, 13, 9, 0)
    vi.setSystemTime(wed)
    await freshStore(useMew, {
      at: wed,
      pristine,
      blocks: [block({ id: 'report', title: 'Report', dayKey: '2027-01-13', startMin: 10 * 60 })],
    })
    const posted = (type: string) => st().chat.filter((m) => m.nudgeType === type).length
    const proposalKey = () => st().engine.lastFired['day-proposal']?.key
    await tickAt(new Date(2027, 0, 13, 9, 1)) // Wednesday's brief, after 08:30
    await tickAt(new Date(2027, 0, 13, 17, 31)) // and its wrap, after 17:30
    expect([posted('morning-brief'), posted('evening-wrap')]).toEqual([1, 1])
    expect(proposalKey()).toBe('2027-01-13')

    /* the clock goes back to Tuesday: nothing for a day MEW has passed */
    await tickAt(new Date(2027, 0, 12, 9, 1))
    await tickAt(new Date(2027, 0, 12, 17, 31))
    expect([posted('morning-brief'), posted('evening-wrap')]).toEqual([1, 1])
    expect(proposalKey()).toBe('2027-01-13')

    /* back on Wednesday: its lines stay said once */
    await tickAt(new Date(2027, 0, 13, 9, 5))
    await tickAt(new Date(2027, 0, 13, 17, 35))
    expect([posted('morning-brief'), posted('evening-wrap')]).toEqual([1, 1])

    /* Thursday comes: its brief posts */
    await tickAt(new Date(2027, 0, 14, 9, 1))
    expect(posted('morning-brief')).toBe(2)
  })

  it('keys a ?d= preview left four days ahead read as unspent: each day between hears its brief, wrap and proposal', async () => {
    const wed = new Date(2027, 0, 13, 9, 0)
    vi.setSystemTime(wed)
    /* a preview of Sunday 01-17 spent that day's keys, and they were stored */
    const ahead = { ts: wed.getTime(), key: '2027-01-17' }
    await freshStore(useMew, {
      at: wed,
      pristine,
      blocks: [block({ id: 'report', title: 'Report', dayKey: '2027-01-13', startMin: 10 * 60 })],
      settings: {
        nudgeLastFired: {
          'morning-brief': ahead,
          'evening-wrap': ahead,
          'day-proposal': ahead,
        },
      },
    })
    const posted = (type: string) => st().chat.filter((m) => m.nudgeType === type).length
    /* Wednesday to Saturday, the days between the real one and the preview's */
    for (const [i, d] of [13, 14, 15, 16].entries()) {
      await tickAt(new Date(2027, 0, d, 9, 1))
      expect(posted('morning-brief')).toBe(i + 1)
      expect(st().engine.lastFired['day-proposal']?.key).toBe(`2027-01-${d}`)
      await tickAt(new Date(2027, 0, d, 17, 31))
      expect(posted('evening-wrap')).toBe(i + 1)
    }
  })

  it('the coming week from Sun 2027-03-07 23:30 is 2027-03-08: the offer and its draft name the week ahead', async () => {
    const sunday = new Date(2027, 2, 7, 23, 30)
    vi.setSystemTime(sunday)
    /* quiet hours that begin after 23:31: inside them the offer waits for the
       morning (task 221), and this row reads the week's edge itself */
    await freshStore(useMew, {
      at: sunday,
      pristine,
      settings: { quietHours: { startMin: 23 * 60 + 45, endMin: 7 * 60 } },
    })
    st().confirmTaskRule({
      match: 'weekly review',
      tag: 'work',
      durationMin: 60,
      window: 'afternoon',
    })
    await tickAt(new Date(2027, 2, 7, 23, 31))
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
