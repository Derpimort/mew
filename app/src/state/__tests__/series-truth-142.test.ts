/* Task 142, through the REAL store (reviewer-gate's F3 and F4 on #308). A
   series clash tapped later than it was offered moves nothing to a time that
   has gone by, and its receipt says what each day got. A series made or copied
   on Dec 30 says the year it runs through. Neutral fixtures. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block } from '../../domain/types'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  freshStore,
  notifyMock,
  scriptedModel,
  settle as settleWith,
  storageMock,
} from './storeHarness'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { useMew } from '../store'

const pristine = useMew.getState()
const at = (h: number, m = 0) => new Date(2026, 11, 30, h, m) // Wednesday, Dec 30
const TODAY = '2026-12-30'
const TOMORROW = '2026-12-31'
const DAILY = { freq: 'DAILY' as const, interval: 1 }
const WEEKLY_MO = { freq: 'WEEKLY' as const, interval: 1, byday: ['MO' as const] }

function block(over: Partial<Block>): Block {
  return {
    id: 'x',
    title: 'Desk tidy',
    tag: 'work',
    dayKey: TODAY,
    startMin: 16 * 60,
    endMin: 16 * 60 + 30,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
  }
}
/* a reading series, 21:00–22:30 today and tomorrow; the day ends at 22:30 */
const reading = [TODAY, TOMORROW].map((dayKey, i) =>
  block({
    id: `r-${i}`,
    title: 'Reading',
    tag: 'private',
    dayKey,
    startMin: 21 * 60,
    endMin: 22 * 60 + 30,
    recurringBlockId: 'r',
  })
)

async function fresh(when: Date, blocks: Block[]) {
  vi.setSystemTime(when)
  await freshStore(useMew, { at: when, blocks, pristine, settings: { sustenance: 'off' } })
}
const settle = () => settleWith((ms) => vi.advanceTimersByTime(ms))
const chat = () => useMew.getState().chat
const say = async (text: string) => {
  await useMew.getState().speak(text)
  await settle()
}
const lastMew = () => chat().findLast((m) => m.role === 'mew')?.body ?? ''
const clashMsg = () =>
  chat().findLast((m) => !!m.choices?.some((c) => c.id.startsWith('series-clash-')))
const gyms = () =>
  useMew
    .getState()
    .blocks.filter((b) => b.title === 'gym' && (b.dayKey === TODAY || b.dayKey === TOMORROW))
    .sort((a, b) => a.dayKey.localeCompare(b.dayKey))
    .map((b) => [b.dayKey, b.startMin])

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  scriptedModel.reset()
  vi.useRealTimers()
})

describe('a clash tapped after the time it offered moves nothing into the past (Repro B)', () => {
  async function offeredAt(h: number, m = 0) {
    await fresh(at(h, m), reading)
    useMew.getState().confirmTaskRule({ match: 'gym', rrule: DAILY, stated: 'gym every day' })
    await say('block gym at 21:00 today')
    return clashMsg()!
  }
  async function tapAt(offer: ReturnType<typeof clashMsg>, h: number, m = 0) {
    vi.setSystemTime(at(h, m))
    useMew.setState({ nowMs: at(h, m).getTime() })
    const chip = offer!.choices!.find((c) => c.id.startsWith('series-clash-'))!
    await useMew.getState().pickChoice(offer!.id, chip.id)
    await settle()
  }

  it("offered at 19:00, tapped at 20:30: today's gym keeps 21:00, tomorrow's moves to 20:00, and the receipt says so", async () => {
    const offer = await offeredAt(19)
    expect(offer.body).toMatch(/\. 20:00–21:00 is free on each of them, one tap away\.$/)
    expect(gyms()).toEqual([
      [TODAY, 21 * 60],
      [TOMORROW, 21 * 60],
    ])
    await tapAt(offer, 20, 30)
    expect(gyms()).toEqual([
      [TODAY, 21 * 60],
      [TOMORROW, 20 * 60],
    ])
    expect(lastMew()).toBe(
      "Moved — gym to 20:00–21:00 on Thursday Dec 31; Wednesday Dec 30's free time has passed, so it still shares 21:00–22:00 with Reading; the rest of the series keeps 21:00."
    )
  })

  it('offered at 20:30: the line offers tomorrow alone, and says today keeps 21:00', async () => {
    const offer = await offeredAt(20, 30)
    expect(offer.body).toMatch(
      /20:00–21:00 is free on Thursday Dec 31, one tap away; Wednesday Dec 30's free time has passed, so that one keeps 21:00\.$/
    )
    await tapAt(offer, 20, 30)
    expect(gyms()).toEqual([
      [TODAY, 21 * 60],
      [TOMORROW, 20 * 60],
    ])
  })
})

describe('a dragged Monday gets its own time, and the receipt names each (Repro A)', () => {
  /* a team call 19:00–20:00 on three Mondays; gym every Monday at 19:00 */
  const calls = ['2027-01-04', '2027-01-11', '2027-01-18'].map((dayKey, i) =>
    block({
      id: `c-${i}`,
      title: 'Team call',
      dayKey,
      startMin: 19 * 60,
      endMin: 20 * 60,
      recurringBlockId: 'c',
    })
  )
  const gymOn = (k: string) =>
    useMew.getState().blocks.find((b) => b.title === 'gym' && b.dayKey === k)!

  it('the middle Monday dragged to 19:30 before the tap: it goes to 20:30, the others to 20:00, and the receipt says both', async () => {
    await fresh(at(9), calls)
    useMew
      .getState()
      .confirmTaskRule({ match: 'gym', rrule: WEEKLY_MO, stated: 'gym every monday' })
    await say('block gym at 19:00 monday')
    const offer = clashMsg()!
    expect(offer.body).toMatch(/^Gym shares 19:00–20:00 with Team call on 3 days/)
    useMew.getState().dragMove(gymOn('2027-01-11').id, '2027-01-11', 19 * 60 + 30)
    const chip = offer.choices!.find((c) => c.id.startsWith('series-clash-'))!
    await useMew.getState().pickChoice(offer.id, chip.id)
    await settle()
    expect(
      ['2027-01-04', '2027-01-11', '2027-01-18'].map((k) => [gymOn(k).startMin, gymOn(k).endMin])
    ).toEqual([
      [20 * 60, 21 * 60],
      [20 * 60 + 30, 21 * 60 + 30],
      [20 * 60, 21 * 60],
    ])
    expect(lastMew()).toBe(
      'Moved — gym to 20:00–21:00 on Monday Jan 4 and Monday Jan 18, and to 20:30–21:30 on Monday Jan 11; the rest of the series keeps 19:00.'
    )
  })
})

describe('a series made or copied on Dec 30 says the year it runs through (F4)', () => {
  it('the plan receipt: "through Jan 3, 2028"', async () => {
    await fresh(at(9), [block({ id: 'desk' })])
    useMew
      .getState()
      .confirmTaskRule({ match: 'gym', rrule: WEEKLY_MO, stated: 'gym every monday' })
    await say('block gym at 18:00 monday')
    const receipt = chat().findLast((m) => m.role === 'mew' && m.body.startsWith('Done'))!.body
    expect(receipt).toBe('Done — gym repeats Mon 18:00–19:00 — 53 blocks through Jan 3, 2028.')
  })

  it('the copy receipt: "through Dec 30, 2027", a year from today rather than today', async () => {
    await fresh(at(9), [block({ id: 'desk' })])
    useMew.getState().updateSettings({ modelLocation: 'local' })
    let receipt = ''
    scriptedModel.chunks = ['Copied.']
    scriptedModel.midTurn = async (exec) => {
      receipt = String(
        await exec.duplicate({
          query: 'desk tidy',
          toDayOffset: 1,
          rrule: { freq: 'WEEKLY', interval: 1 },
        })
      )
    }
    await say('copy desk tidy to every thursday')
    expect(receipt).toBe(
      'Copied — Desk tidy now repeats Thu 16:00–16:30, 53 blocks through Dec 30, 2027.'
    )
  })
})
