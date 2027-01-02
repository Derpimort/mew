/* Task 174 (A), through the REAL store, keyless: a day change with a series
   scope ("move gym to friday from now on", "move gym to fridays across the
   whole series") moves the series' weekday, not one day of it. Every open
   occurrence in scope moves by the same number of days and the rule's BYDAY
   names the new weekday; "from now on" splits the series as a time change
   does (the earlier ones keep the old id, bounded the day before; the rest
   take a new id). The receipt says from when and how many, "undo that" takes
   back the blocks and the rule, and one chip holds the other reading, just
   this one: the others go back, and the one asked about stays moved, a
   one-off of the old series. A series whose weekday cannot simply move (a
   daily one, one every two weeks, one that already fires on the new day)
   moves one day, as before, and says the rest keeps its time. Counts are
   read from storage too. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseCommand } from '../../domain/parse'
import { fillSeries } from '../../domain/seriesFill'
import { addDaysKey } from '../../domain/time'
import type { Block } from '../../domain/types'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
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
/* Tuesday June 16: last Thursday's gym (June 11) is behind, still open */
const NOW = new Date(2026, 5, 16, 8, 0)
const LAST_THU = '2026-06-11'
const THU = '2026-06-18'
const FRI = '2026-06-19'

type Rule = NonNullable<Block['rrule']>
const series = (title: string, first: string, n: number, h: number, id: string, rule: Rule) =>
  Array.from({ length: n }, (_, i): Block => ({
    id: `${id}-${i}`,
    title,
    tag: 'health',
    dayKey: addDaysKey(first, i * 7 * (rule.interval || 1)),
    startMin: h * 60,
    endMin: (h + 1) * 60,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    recurringBlockId: id,
    rrule: rule,
  }))
const WEEKLY = (day: 'TH' | 'MO'): Rule => ({ freq: 'WEEKLY', interval: 1, byday: [day] })
const WEEK = (): Block[] => [
  ...series('gym', LAST_THU, 12, 18, 'gym-s', WEEKLY('TH')),
  ...series('pottery', '2026-06-22', 8, 17, 'pot-s', WEEKLY('MO')),
]

const boot = async (blocks: Block[] = WEEK()) => {
  vi.setSystemTime(NOW)
  await freshStore(useMew, { at: NOW, blocks, memory: [], pristine })
}
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await settle((ms) => vi.advanceTimersByTime(ms))
}
const mew = () => useMew.getState().chat.filter((m) => m.role === 'mew')
const receipt = () => mew().find((m) => m.body.startsWith('Moved — '))?.body
const stored = () => [...fakeDb.blocks.values()] as Block[]
const live = () => useMew.getState().blocks
const weekday = (key: string) =>
  ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(`${key}T12:00`).getDay()]
/* the blocks of one title by weekday and start hour, in the store or in storage */
const days = (title: string, from: readonly Block[] = live()) =>
  from
    .filter((b) => b.title === title)
    .reduce<Record<string, number>>((n, b) => {
      const k = `${weekday(b.dayKey)} ${b.startMin / 60}`
      return { ...n, [k]: (n[k] ?? 0) + 1 }
    }, {})
const byDay = (bs: readonly Block[]) =>
  [...bs].sort((a, b) => a.dayKey.localeCompare(b.dayKey) || a.id.localeCompare(b.id))
const gyms = (from: readonly Block[] = live()) => byDay(from.filter((b) => b.title === 'gym'))
const justThisOne = () => mew().find((m) => m.choices?.some((c) => c.label === 'just this one'))
const pick = async (m: NonNullable<ReturnType<typeof justThisOne>>) => {
  await useMew.getState().pickChoice(m.id, m.choices![0].id)
  await settle((ms) => vi.advanceTimersByTime(ms))
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('task 174 (A): a day change with a series scope moves the series’ weekday', () => {
  it('the grammar reads "fridays" in a move’s destination as Friday, with its scope', () => {
    expect(parseCommand('move gym to fridays across the whole series', NOW)).toMatchObject({
      kind: 'move',
      query: 'gym',
      toDayKey: '3',
      seriesScope: 'series',
    })
    expect(parseCommand('move gym to friday from now on', NOW)).toMatchObject({
      kind: 'move',
      query: 'gym',
      toDayKey: '3',
      seriesScope: 'following',
    })
  })

  it('"move gym to friday from now on": Thursday’s gym and every one after it move to Fridays under a new id; last Thursday’s keeps the old one, bounded', async () => {
    await boot()
    await say('move gym to friday from now on')
    expect
      .soft(days('gym'), 'CLAIM: eleven on Fridays, last Thursday’s stays')
      .toEqual({ 'Thu 18': 1, 'Fri 18': 11 })
    expect.soft(days('gym', stored()), 'CLAIM: the same in storage').toEqual({
      'Thu 18': 1,
      'Fri 18': 11,
    })
    const [head, ...tail] = gyms()
    expect(head.dayKey, '(premise) the earliest is last Thursday’s').toBe(LAST_THU)
    expect
      .soft(
        [head.recurringBlockId, head.rrule],
        'CLAIM: last Thursday’s keeps the old id, its rule ends the day before'
      )
      .toEqual(['gym-s', { freq: 'WEEKLY', interval: 1, byday: ['TH'], until: '2026-06-17' }])
    expect.soft(tail[0]?.dayKey, 'CLAIM: Thursday’s gym lands on Friday').toBe(FRI)
    expect
      .soft(new Set(tail.map((b) => b.recurringBlockId)).size, 'CLAIM: the rest share one id')
      .toBe(1)
    expect.soft(tail[0]?.recurringBlockId, 'CLAIM: a new one').not.toBe('gym-s')
    expect
      .soft(
        tail.map((b) => b.rrule),
        'CLAIM: their rule fires on Fridays'
      )
      .toEqual(tail.map(() => ({ freq: 'WEEKLY', interval: 1, byday: ['FR'] })))
    expect
      .soft(receipt(), 'CLAIM: the receipt says from when, how many and what stays')
      .toMatch(
        /^Moved — gym to Fridays from Friday on: 11 blocks through [^;]+; the earlier ones stay on Thursdays\.$/
      )
  })

  it('"move gym to fridays across the whole series": every open one, the same id, the rule on Fridays', async () => {
    await boot()
    await say('move gym to fridays across the whole series')
    expect.soft(days('gym'), 'CLAIM: all twelve on Fridays').toEqual({ 'Fri 18': 12 })
    expect.soft(days('gym', stored()), 'CLAIM: the same in storage').toEqual({ 'Fri 18': 12 })
    expect
      .soft(
        gyms().map((b) => [b.recurringBlockId, b.rrule]),
        'CLAIM: one id, the rule on Fridays'
      )
      .toEqual(gyms().map(() => ['gym-s', { freq: 'WEEKLY', interval: 1, byday: ['FR'] }]))
    expect
      .soft(receipt(), 'CLAIM: the receipt says the whole series')
      .toMatch(/^Moved — gym to Fridays across the whole series: 12 blocks through [^.]+\.$/)
    expect(days('pottery'), 'pottery stays on Mondays').toEqual({ 'Mon 17': 8 })
  })

  it('"move gym to friday at 19:00 from now on": the new day and the new time, from Friday on', async () => {
    await boot()
    await say('move gym to friday at 19:00 from now on')
    expect.soft(days('gym'), 'CLAIM: Fridays at 19:00').toEqual({ 'Thu 18': 1, 'Fri 19': 11 })
    expect
      .soft(receipt(), 'CLAIM: the receipt names the time too')
      .toMatch(/^Moved — gym to Fridays at 19:00 from Friday on: 11 blocks through /)
  })

  /* the fill (task 81): the new series goes on from the day the old one was
     filled through, on Fridays, so no week is skipped and none filled twice */
  it('the new series’ fill goes on from where the old one stood: the first Friday after it, Fridays alone', async () => {
    await boot()
    const through = useMew.getState().settings.seriesFill?.['gym-s']?.through
    expect(through, '(premise) the series has its fill mark').toBeDefined()
    await say('move gym to friday from now on')
    const tail = gyms().filter((b) => b.recurringBlockId !== 'gym-s')
    const out = fillSeries(
      live(),
      useMew.getState().settings.seriesFill,
      tail.at(-1)?.dayKey ?? FRI
    )
    const added = byDay(out.added.filter((b) => b.title === 'gym'))
    let next = addDaysKey(through!, 1)
    while (weekday(next) !== 'Fri') next = addDaysKey(next, 1)
    expect
      .soft(added[0]?.dayKey, 'CLAIM: the first Friday after the day the series was filled through')
      .toBe(next)
    expect
      .soft(new Set(added.map((b) => weekday(b.dayKey))), 'CLAIM: Fridays alone')
      .toEqual(new Set(['Fri']))
  })

  it('"undo that" takes back the blocks and the rule, after either scope', async () => {
    await boot()
    const before = gyms().map((b) => [b.id, b.dayKey, b.recurringBlockId, b.rrule])
    for (const ask of [
      'move gym to friday from now on',
      'move gym to fridays across the whole series',
    ]) {
      await say(ask)
      expect(days('gym'), `(premise) ${ask} moved the series`).not.toEqual({ 'Thu 18': 12 })
      await say('undo that')
      expect(
        gyms().map((b) => [b.id, b.dayKey, b.recurringBlockId, b.rrule]),
        `CLAIM: after "${ask}", undo gives the blocks and the rule back`
      ).toEqual(before)
      expect(
        gyms(stored()).map((b) => [b.id, b.dayKey, b.recurringBlockId, b.rrule]),
        'CLAIM: and storage'
      ).toEqual(before)
    }
  })

  it('one chip holds the other reading: just this one puts the others back on Thursdays, and Friday’s stays, a one-off of the old series', async () => {
    await boot()
    await say('move gym to friday from now on')
    const m = justThisOne()
    expect(m?.body, 'CLAIM: the chip’s line says what its tap does').toBe(
      'If you meant just this one, one tap keeps gym on Friday alone and puts the others back on Thursdays.'
    )
    expect(
      m?.choices?.map((c) => c.label),
      'CLAIM: one chip'
    ).toEqual(['just this one'])
    expect(
      m?.choices?.[0].preview?.ghosts.filter((g) => g.kind === 'move').length,
      'CLAIM: its preview moves the ten others back'
    ).toBe(10)
    await pick(m!)
    expect(days('gym'), 'CLAIM: Friday’s alone on Friday').toEqual({ 'Thu 18': 11, 'Fri 18': 1 })
    expect(days('gym', stored()), 'CLAIM: the same in storage').toEqual({
      'Thu 18': 11,
      'Fri 18': 1,
    })
    expect(
      new Set(gyms().map((b) => b.recurringBlockId)),
      'CLAIM: one series again, the old one'
    ).toEqual(new Set(['gym-s']))
    expect(
      new Set(gyms().map((b) => JSON.stringify(b.rrule))),
      'CLAIM: its rule on Thursdays, with no end'
    ).toEqual(new Set([JSON.stringify(WEEKLY('TH'))]))
    expect(mew().at(-1)!.body, 'CLAIM: the tap’s line').toBe(
      'Just this one — gym stays on Friday at 18:00; the rest of the series is back on Thursdays.'
    )
  })
})

describe('task 174 (A): a series whose weekday cannot simply move keeps today’s reading', () => {
  const GUARDS: [string, Rule][] = [
    ['every two weeks', { freq: 'WEEKLY', interval: 2, byday: ['TH'] }],
    ['a rule that already fires on Fridays', { freq: 'WEEKLY', interval: 1, byday: ['TH', 'FR'] }],
    ['a daily one', { freq: 'DAILY', interval: 1 }],
  ]
  it.each(GUARDS)('%s: the one day moves, and the rest keeps its time', async (_name, rule) => {
    await boot(series('gym', THU, 6, 18, 'gym-s', rule))
    const n = gyms().length
    await say('move gym to friday from now on')
    expect(
      gyms().filter((b) => b.dayKey === FRI && b.id === 'gym-s-0').length,
      'Thursday’s gym moved to Friday'
    ).toBe(1)
    expect(
      gyms()
        .filter((b) => b.id !== 'gym-s-0')
        .map((b) => b.dayKey)
    ).toEqual(
      series('gym', THU, 6, 18, 'gym-s', rule)
        .slice(1)
        .map((b) => b.dayKey)
    )
    expect(new Set(gyms().map((b) => b.recurringBlockId))).toEqual(new Set(['gym-s']))
    expect(gyms()).toHaveLength(n)
    expect(receipt()).toMatch(/ The rest of the series keeps 18:00\.$/)
  })
})
