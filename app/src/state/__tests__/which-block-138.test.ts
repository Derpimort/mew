/* Task 138, through the REAL store, keyless (ui-tester-drag's browser check of
   #308: q-which W1, W2, W4). When a named day holds a series occurrence AND a
   same-named one-off, MEW asks which: "2 "stretch" blocks ahead — the 7:00 or
   the 20:00? … or say "both"". Each chip keeps what the ask named: "both"
   takes exactly those blocks, by their ids, and a which-block chip carries the
   day the owner named, so "just this one" and "this and following" start
   there. Neutral fixtures. */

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
const WED = '2026-06-10'
const THU = '2026-06-11'
const FRI = '2026-06-12'
const DAILY = { freq: 'DAILY' as const, interval: 1 }
const WEEKLY_WE_FR = { freq: 'WEEKLY' as const, interval: 1, byday: ['WE' as const, 'FR' as const] }

function block(over: Partial<Block>): Block {
  return {
    id: 'x',
    title: 'stretch',
    tag: 'health',
    dayKey: TODAY,
    startMin: 20 * 60,
    endMin: 20 * 60 + 30,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
  }
}

async function fresh(blocks: Block[] = []) {
  vi.setSystemTime(TUE)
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
async function pick(label: RegExp, msg = choicesMsg()!) {
  const choice = msg.choices!.find((c) => label.test(c.label))!
  expect(choice, `a chip matching ${label}`).toBeDefined()
  await useMew.getState().pickChoice(msg.id, choice.id)
  await settle()
}
const named = (title: string) => blocks().filter((b) => b.title.toLowerCase() === title)
const on = (title: string, key: string) => named(title).filter((b) => b.dayKey === key)
const POSITIVE = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i

/** a daily stretch at 7 from tomorrow, beside a one-off stretch on Friday at
    20:00 and another day's Stretch (tomorrow 17:30, as the walk's seed has) */
async function stretchWeek() {
  await fresh([
    block({ id: 'fri-oneoff', dayKey: FRI }),
    block({
      id: 'wed-oneoff',
      title: 'Stretch',
      dayKey: WED,
      startMin: 17 * 60 + 30,
      endMin: 18 * 60,
    }),
  ])
  useMew.getState().confirmTaskRule({
    match: 'stretch',
    tag: 'health',
    rrule: DAILY,
    stated: 'stretch every day',
  })
  // "7am": a bare "at 7" is the afternoon once #292 is in (ruling 3988)
  await say('block stretch at 7am tomorrow')
  expect(named('stretch').filter((b) => b.recurringBlockId)).toHaveLength(365)
}

/** a weekly gym on Wednesdays and Fridays at 18:00, beside a one-off gym on
    Friday at 7:00 */
async function gymWeek() {
  await fresh([
    block({ id: 'fri-gym', title: 'gym', dayKey: FRI, startMin: 7 * 60, endMin: 8 * 60 }),
  ])
  useMew.getState().confirmTaskRule({
    match: 'gym',
    tag: 'health',
    rrule: WEEKLY_WE_FR,
    stated: 'gym every wednesday and friday',
  })
  await say('block gym at 18:00 wednesday')
  expect(named('gym').filter((b) => b.recurringBlockId).length).toBeGreaterThan(100)
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('"both" takes exactly the blocks the ask named (A)', () => {
  it("the two on Friday go; another day's Stretch and the series' other 364 stay; undo brings back two", async () => {
    await stretchWeek()
    const before = named('stretch').length
    const friday7 = on('stretch', FRI).find((b) => b.recurringBlockId)!

    await say('delete stretch on friday')
    const ask = choicesMsg()!
    expect(ask.body).toMatch(/^2 "stretch" blocks ahead/)
    expect(ask.choices!.map((c) => c.label)).toEqual(['the 20:00', 'the 7:00', 'both'])
    await pick(/^both$/)

    expect(named('stretch')).toHaveLength(before - 2)
    expect(on('stretch', FRI)).toEqual([])
    expect(named('stretch').filter((b) => b.recurringBlockId)).toHaveLength(364)
    expect(blocks().some((b) => b.id === friday7.id)).toBe(false)
    expect(blocks().some((b) => b.id === 'fri-oneoff')).toBe(false)
    // another day's Stretch (tomorrow 17:30) stays
    expect(blocks().some((b) => b.id === 'wed-oneoff')).toBe(true)
    expect(
      on('stretch', WED)
        .map((b) => b.startMin)
        .sort((a, b) => a - b)
    ).toEqual([7 * 60, 17 * 60 + 30])
    // the owner's line never reads as a sweep
    expect(chat().some((m) => m.role === 'user' && /remove all/i.test(m.body))).toBe(false)
    expect(lastMew()).toBe('Removed — stretch (Friday 20:00), stretch (Friday 7:00).')

    await say('undo that')
    expect(named('stretch')).toHaveLength(before)
    expect(
      on('stretch', FRI)
        .map((b) => b.id)
        .sort()
    ).toEqual([friday7.id, 'fri-oneoff'].sort())
  })

  it('typed "both" takes the same two', async () => {
    await stretchWeek()
    const before = named('stretch').length
    await say('delete stretch on friday')
    await say('both')
    expect(named('stretch')).toHaveLength(before - 2)
    expect(on('stretch', FRI)).toEqual([])
  })

  it('a stale "both" says so, and everything stays', async () => {
    await stretchWeek()
    await say('delete stretch on friday')
    const ask = choicesMsg()!
    // the one-off moves by a drag (a tap, so the ask stays live)
    expect(useMew.getState().dragMove('fri-oneoff', FRI, 21 * 60, 30)).toBe('moved')
    await settle()
    const before = named('stretch').length
    await pick(/^both$/, ask)
    expect(named('stretch')).toHaveLength(before)
    expect(lastMew()).toBe('Those blocks have changed since the ask, so everything stays as it is.')
    expect(lastMew()).not.toMatch(POSITIVE)
  })
})

describe('a which-block chip carries the day the owner named (B)', () => {
  it('daily: "the 7:00" then "just this one" takes Friday, and Wednesday (the soonest) stays', async () => {
    await stretchWeek()
    await say('delete stretch on friday')
    expect(
      choicesMsg()!
        .choices!.map((c) => c.reply)
        .slice(0, 2)
    ).toEqual(['remove stretch on friday at 20:00', 'remove stretch on friday at 7:00'])
    await pick(/^the 7:00$/)
    expect(choicesMsg()!.choices!.map((c) => c.reply)).toEqual([
      'remove stretch on friday at 7:00 just this one',
      'remove stretch on friday at 7:00 this and following',
      'remove stretch on friday at 7:00 across the whole series',
    ])
    await pick(/just this one/)
    expect(on('stretch', FRI).map((b) => b.id)).toEqual(['fri-oneoff'])
    expect(on('stretch', WED).some((b) => b.startMin === 7 * 60)).toBe(true)
    expect(on('stretch', THU)).toHaveLength(1)
  })

  it('daily: "the 7:00" then "this and following" starts on Friday', async () => {
    await stretchWeek()
    await say('delete stretch on friday')
    await pick(/^the 7:00$/)
    await pick(/after|following/)
    const series = named('stretch').filter((b) => b.recurringBlockId)
    expect(series.map((b) => b.dayKey).sort()).toEqual([WED, THU])
    expect(blocks().some((b) => b.id === 'fri-oneoff')).toBe(true)
  })

  it('weekly: "the 18:00" then "just this one" takes Friday, and Wednesday stays', async () => {
    await gymWeek()
    await say('delete gym on friday')
    expect(choicesMsg()!.choices!.map((c) => c.label)).toEqual(['the 7:00', 'the 18:00', 'both'])
    await pick(/^the 18:00$/)
    await pick(/just this one/)
    expect(on('gym', FRI).map((b) => b.id)).toEqual(['fri-gym'])
    expect(on('gym', WED)).toHaveLength(1)
  })

  it('weekly: "the 18:00" then "this and following" starts on Friday', async () => {
    await gymWeek()
    await say('delete gym on friday')
    await pick(/^the 18:00$/)
    await pick(/after|following/)
    expect(
      named('gym')
        .filter((b) => b.recurringBlockId)
        .map((b) => b.dayKey)
    ).toEqual([WED])
    expect(blocks().some((b) => b.id === 'fri-gym')).toBe(true)
  })
})

describe('the ask between two one-offs reads as it did', () => {
  it('the line, the labels and the time chips are the same; each chip takes its one; "both" takes both', async () => {
    const lunches = () => [
      block({ id: 'l1', title: 'lunch', tag: 'private', startMin: 12 * 60, endMin: 12 * 60 + 30 }),
      block({ id: 'l2', title: 'lunch', tag: 'private', startMin: 13 * 60, endMin: 13 * 60 + 30 }),
    ]
    await fresh(lunches())
    await say('remove lunch')
    const ask = choicesMsg()!
    expect(ask.body).toBe(
      '2 "lunch" blocks ahead — the 12:00 or the 13:00? Tell me which, or say "both" to drop them all.'
    )
    expect(ask.choices!.map((c) => [c.label, c.reply]).slice(0, 2)).toEqual([
      ['the 12:00', 'remove lunch 12:00'],
      ['the 13:00', 'remove lunch 13:00'],
    ])
    await pick(/^the 13:00$/)
    expect(named('lunch').map((b) => b.id)).toEqual(['l1'])

    await fresh(lunches())
    await say('remove lunch')
    await pick(/^both$/)
    expect(named('lunch')).toEqual([])
    await say('undo that')
    expect(
      named('lunch')
        .map((b) => b.id)
        .sort()
    ).toEqual(['l1', 'l2'])
  })
})

describe('the nits in the same lane', () => {
  const gymMondays = async () => {
    await fresh()
    useMew.getState().confirmTaskRule({
      match: 'gym',
      tag: 'health',
      rrule: { freq: 'WEEKLY', interval: 1, byday: ['MO'] },
      stated: 'gym every monday',
    })
    await say('block gym at 18:00 monday')
  }

  it('a removal receipt that runs into next year says the year', async () => {
    await gymMondays()
    await say('delete gym on monday')
    await pick(/after|following/)
    expect(lastMew()).toBe(
      'Removed — gym from Monday on: 53 blocks through Jun 14, 2027; the earlier ones stay.'
    )
    await say('undo that')
    await say('delete gym on monday')
    await pick(/whole series/)
    expect(lastMew()).toBe('Removed — gym, the whole series: 53 blocks through Jun 14, 2027.')
  })

  it('"✓ taking it off" shows only when something was taken off', async () => {
    const cards = () => chat().filter((m) => m.role === 'tool' && m.tool?.name === 'remove')
    await stretchWeek()
    await say('delete stretch on friday')
    // the ask took nothing off: no tick
    expect(cards()).toEqual([])
    await pick(/^the 20:00$/)
    expect(cards()).toHaveLength(1)
    expect(cards()[0].tool!.state).toBe('done')
  })
})
