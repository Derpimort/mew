/* Task 132, through the REAL store, keyless (ui-tester-drag's walk of the tip,
   F1 and F7). A series is made the way the walk made it: a confirmed cadence
   rule plus a chat ask. "The whole series" and "this & the ones after" act on
   the series' own id, so a one-off block of the same name stays; a series'
   receipt is short whatever its length; breathers go only into the days a plan
   covers; a series that lands on another series or a stays-put block is said
   once, with one tap for the nearest free time. Neutral fixtures. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, ChatMessage } from '../../domain/types'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  freshStore,
  notifyMock,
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
const TUE = new Date(2026, 5, 9, 9, 0) // Tuesday, June 9, 09:00
const TODAY = '2026-06-09'
const WEEKLY_MO = { freq: 'WEEKLY' as const, interval: 1, byday: ['MO' as const] }
const DAILY = { freq: 'DAILY' as const, interval: 1 }

function block(over: Partial<Block>): Block {
  return {
    id: 'x',
    title: 'Gym',
    tag: 'health',
    dayKey: TODAY,
    startMin: 17 * 60,
    endMin: 18 * 60 + 30,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
  }
}

async function fresh(blocks: Block[] = []) {
  vi.setSystemTime(TUE) // the store's own clock reads the test's day
  await freshStore(useMew, { at: TUE, blocks, pristine, settings: { sustenance: 'off' } })
}

const settle = () => settleWith((ms) => vi.advanceTimersByTime(ms))
const chat = () => useMew.getState().chat
const blocks = () => useMew.getState().blocks
const say = async (text: string) => {
  await useMew.getState().speak(text)
  await settle()
}
const lastMew = () => chat().findLast((m) => m.role === 'mew')?.body ?? ''
const isDayProposal = (m: ChatMessage) => !!m.choices?.some((c) => c.id === 'day-use')
const choicesMsg = () => chat().findLast((m) => (m.choices?.length ?? 0) > 0 && !isDayProposal(m))
const clashMsg = () =>
  chat().findLast((m) => !!m.choices?.some((c) => c.id.startsWith('series-clash-')))
async function pick(label: RegExp, msg = choicesMsg()!) {
  const choice = msg.choices!.find((c) => label.test(c.label))!
  expect(choice, `a chip matching ${label}`).toBeDefined()
  await useMew.getState().pickChoice(msg.id, choice.id)
  await settle()
}
const gyms = () => blocks().filter((b) => b.title.toLowerCase() === 'gym')
const seriesIds = (title: string) =>
  new Set(
    blocks().flatMap((b) =>
      b.title.toLowerCase() === title && b.recurringBlockId ? [b.recurringBlockId] : []
    )
  )

/** the walk's way: a confirmed weekly gym rule, then "block gym at 18:00 monday" */
async function gymSeries(at = '18:00') {
  useMew
    .getState()
    .confirmTaskRule({ match: 'gym', tag: 'health', rrule: WEEKLY_MO, stated: 'gym every monday' })
  await say(`block gym at ${at} monday`)
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('a scope acts on the series own id (F1)', () => {
  it('"delete gym on monday" -> "the whole series" removes the series and keeps the one-off Gym', async () => {
    // the seed's own one-off: Friday 17:00-18:30, never part of the series
    await fresh([block({ id: 'oneoff', dayKey: '2026-06-12' })])
    await gymSeries()
    const made = gyms().filter((b) => b.recurringBlockId)
    expect(made).toHaveLength(53)
    expect(lastMew()).toMatch(/53 blocks through/)

    await say('delete gym on monday')
    expect(gyms()).toHaveLength(54) // the offer drops nothing
    await pick(/whole series/)

    expect(gyms().map((b) => b.id)).toEqual(['oneoff'])
    expect(lastMew()).toMatch(/gym, the whole series: 53 blocks through/i)
    expect(lastMew().length).toBeLessThan(120)

    await say('undo that')
    expect(gyms()).toHaveLength(54)
    expect(gyms().filter((b) => b.recurringBlockId)).toHaveLength(53)
  })

  it('a typed "remove gym across the whole series" keeps the one-off too', async () => {
    await fresh([block({ id: 'oneoff', dayKey: '2026-06-12' })])
    await gymSeries()
    await say('remove gym across the whole series')
    expect(gyms().map((b) => b.id)).toEqual(['oneoff'])
  })

  /* reviewer-gate's item 5 on 4a205c3: a day named, and no series member there */
  it('"remove gym on friday across the whole series" leaves the lone one-off, and says how to take each', async () => {
    await fresh([block({ id: 'oneoff', dayKey: '2026-06-12' })])
    await gymSeries()
    await say('remove gym on friday across the whole series')
    expect(gyms()).toHaveLength(54)
    expect(lastMew()).toBe(
      'The gym on friday at 17:00 is a one-off, so everything stays as it is: "remove gym across the whole series" takes the series, and "remove gym on friday at 17:00" takes that one.'
    )
    expect(lastMew()).not.toMatch(/\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i)
    await say('remove gym on friday at 17:00')
    expect(gyms().map((b) => b.id)).not.toContain('oneoff')
    expect(gyms()).toHaveLength(53)
  })

  it('with no series by that name, the line offers only the one-off, and nothing goes', async () => {
    await fresh([block({ id: 'oneoff', dayKey: '2026-06-12' })])
    const before = gyms().length
    await say('remove gym on friday across the whole series')
    expect(gyms()).toHaveLength(before)
    expect(lastMew()).toBe(
      'The gym on friday at 17:00 is a one-off, so everything stays as it is: "remove gym on friday at 17:00" takes that one.'
    )
  })

  it('the scope chips name the weekday, today and tomorrow too, so a tap reads the same day all week', async () => {
    await fresh()
    useMew.getState().confirmTaskRule({
      match: 'stretch',
      tag: 'health',
      rrule: DAILY,
      stated: 'stretch every day',
    })
    // "7am": a bare "at 7" is the afternoon (ruling 3988, #292)
    await say('block stretch at 7am tomorrow')
    // the seed's own Stretch sits tomorrow at 17:30, so the ask names the time
    await say('delete stretch tomorrow at 7:00')
    expect(choicesMsg()!.choices!.map((c) => c.reply)).toEqual([
      'remove stretch on wednesday at 7:00 just this one',
      'remove stretch on wednesday at 7:00 this and following',
      'remove stretch on wednesday at 7:00 across the whole series',
    ])
    await pick(/just this one/)
    expect(blocks().some((b) => b.title === 'stretch' && b.dayKey === '2026-06-10')).toBe(false)
    expect(blocks().some((b) => b.title === 'stretch' && b.dayKey === '2026-06-11')).toBe(true)
  })

  it('"this & the ones after" keeps a one-off at the same time on another day', async () => {
    // a one-off Gym on Thursday at the series' own 18:00
    await fresh([block({ id: 'oneoff', dayKey: '2026-06-11', startMin: 18 * 60, endMin: 19 * 60 })])
    await gymSeries()
    await say('delete gym on monday')
    await pick(/after/)
    expect(gyms().map((b) => b.id)).toEqual(['oneoff'])
    expect(lastMew()).toMatch(/53 blocks/)

    // typed with the time and no day: the pool holds both, the scope picks the series
    await fresh([block({ id: 'oneoff', dayKey: '2026-06-11', startMin: 18 * 60, endMin: 19 * 60 })])
    await gymSeries()
    await say('remove gym at 18:00 this and following')
    expect(gyms().map((b) => b.id)).toEqual(['oneoff'])
  })

  it('"just this one" on a daily series removes the day the owner named', async () => {
    await fresh()
    useMew.getState().confirmTaskRule({
      match: 'stretch',
      tag: 'health',
      rrule: DAILY,
      stated: 'stretch every day',
    })
    await say('block stretch at 7am tomorrow')
    const friday = () => blocks().filter((b) => b.title === 'stretch' && b.dayKey === '2026-06-12')
    expect(friday()).toHaveLength(1)
    await say('delete stretch on friday')
    await pick(/just this one/)
    expect(friday()).toHaveLength(0)
    // tomorrow's (the soonest) stays
    expect(blocks().some((b) => b.title === 'stretch' && b.dayKey === '2026-06-10')).toBe(true)
  })

  it('"remove all gym" still sweeps every gym by name, as the owner said', async () => {
    await fresh([block({ id: 'oneoff', dayKey: '2026-06-12' })])
    await gymSeries()
    await say('remove all gym')
    expect(gyms()).toHaveLength(0)
    expect(seriesIds('gym').size).toBe(0)
  })
})

/* the walk's flood (F7): a daily stretch beside a weekly gym */
async function stretchBesideGym(gymAt: string, stretchAt: string) {
  await fresh()
  useMew
    .getState()
    .confirmTaskRule({ match: 'gym', tag: 'health', rrule: WEEKLY_MO, stated: 'gym every monday' })
  useMew.getState().confirmTaskRule({ match: 'stretch', rrule: DAILY, stated: 'stretch every day' })
  await say(`block gym at ${gymAt} monday`)
  await say(`block stretch at ${stretchAt} tomorrow`)
}
const week0 = [
  '2026-06-08',
  '2026-06-09',
  '2026-06-10',
  '2026-06-11',
  '2026-06-12',
  '2026-06-13',
  '2026-06-14',
]

describe('a series receipt is short; breathers stay inside the days a plan covers (F7)', () => {
  it('a daily stretch at 7 beside a weekly gym at 8: breathers only this week, a two-line receipt', async () => {
    await stretchBesideGym('8', '7am')
    expect(blocks().filter((b) => b.title === 'stretch')).toHaveLength(365)
    const receipt = chat().findLast((m) => m.role === 'mew' && m.body.startsWith('Done'))!.body
    const breathers = blocks().filter((b) => b.title === 'Breather')
    // the rule: today and the week on screen, never a year ahead
    expect(breathers.every((b) => week0.includes(b.dayKey))).toBe(true)
    expect(receipt).toMatch(/stretch repeats every day 7:00–8:00 — 365 blocks through/)
    expect((receipt.match(/breather/g) ?? []).length).toBeLessThanOrEqual(1)
    expect(receipt.length).toBeLessThan(240)
  })

  it('the week on screen is the one the owner paged to', async () => {
    await fresh()
    useMew.getState().setWeekOffset(2)
    useMew.getState().confirmTaskRule({
      match: 'gym',
      tag: 'health',
      rrule: WEEKLY_MO,
      stated: 'gym every monday',
    })
    useMew
      .getState()
      .confirmTaskRule({ match: 'stretch', rrule: DAILY, stated: 'stretch every day' })
    await say('block gym at 8 monday')
    await say('block stretch at 7am tomorrow')
    const days = new Set(
      blocks()
        .filter((b) => b.title === 'Breather')
        .map((b) => b.dayKey)
    )
    const week2 = [
      '2026-06-22',
      '2026-06-23',
      '2026-06-24',
      '2026-06-25',
      '2026-06-26',
      '2026-06-27',
      '2026-06-28',
    ]
    expect([...days].every((k) => k === TODAY || week2.includes(k))).toBe(true)
  })
})

describe('a series over another series or a stays-put block is said once, with one tap (F7)', () => {
  it('a daily stretch at 18:00 over a weekly gym at 18:00: one line, the days, one tap; nothing moves first', async () => {
    await stretchBesideGym('18:00', '18:00')
    // the weekly series' Mondays (the seed's own one-off Gym is flexible, so it is left out of the line)
    const gymDays = new Set(
      gyms()
        .filter((b) => b.recurringBlockId)
        .map((b) => b.dayKey)
    )
    const onGym = () =>
      blocks().filter(
        (b) => b.title === 'stretch' && gymDays.has(b.dayKey) && b.startMin === 18 * 60
      )
    const clashes = onGym().length
    expect(clashes).toBeGreaterThanOrEqual(52) // the walk saw 52 of 53 Mondays

    const offer = clashMsg()!
    expect(offer.body).toMatch(
      new RegExp(`stretch shares 18:00–19:00 with gym on ${clashes} days`, 'i')
    )
    expect(offer.body).toMatch(/Mondays/)
    expect(chat().filter((m) => /shares 18:00–19:00 with gym/.test(m.body))).toHaveLength(1)
    const before = blocks().map((b) => `${b.id}@${b.dayKey}/${b.startMin}`)

    await pick(/Mondays at/, offer)
    expect(onGym()).toHaveLength(0)
    const moved = blocks().filter((b) => b.title === 'stretch' && gymDays.has(b.dayKey))
    expect(moved.every((b) => b.startMin === 19 * 60)).toBe(true)
    // every other stretch and every gym stay where they were
    expect(
      blocks()
        .filter((b) => b.title === 'stretch' && !gymDays.has(b.dayKey))
        .every((b) => b.startMin === 18 * 60)
    ).toBe(true)
    expect(
      gyms()
        .filter((b) => b.recurringBlockId)
        .every((b) => b.startMin === 18 * 60)
    ).toBe(true)
    expect(lastMew()).toMatch(new RegExp(`${clashes} days`))

    await say('undo that')
    expect(
      blocks()
        .map((b) => `${b.id}@${b.dayKey}/${b.startMin}`)
        .sort()
    ).toEqual(before.sort())
  })

  it('a series over a block the owner said stays put names it; a flexible block is left out of the line', async () => {
    await fresh([
      block({
        id: 'piano',
        title: 'Piano',
        tag: 'private',
        dayKey: '2026-06-11',
        startMin: 7 * 60,
        endMin: 8 * 60,
      }),
      block({
        id: 'read',
        title: 'Reading',
        tag: 'private',
        dayKey: '2026-06-12',
        startMin: 7 * 60,
        endMin: 8 * 60,
      }),
    ])
    await say('remember that piano stays put')
    useMew
      .getState()
      .confirmTaskRule({ match: 'stretch', rrule: DAILY, stated: 'stretch every day' })
    await say('block stretch at 7am tomorrow')
    const offer = clashMsg()!
    expect(offer.body).toMatch(/shares 7:00–8:00 with Piano on 1 day, Thursday/)
    expect(offer.body).not.toMatch(/Reading/)
    // nothing moved before the tap
    expect(blocks().find((b) => b.title === 'stretch' && b.dayKey === '2026-06-11')!.startMin).toBe(
      7 * 60
    )
    await pick(/Thursday at/, offer)
    const thu = blocks().find((b) => b.title === 'stretch' && b.dayKey === '2026-06-11')!
    expect(thu.startMin === 6 * 60 || thu.startMin === 8 * 60).toBe(true)
    expect(blocks().find((b) => b.id === 'piano')!.startMin).toBe(7 * 60)
  })
})
