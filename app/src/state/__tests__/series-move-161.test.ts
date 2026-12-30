/* Task 161, through the REAL store, keyless: a move on a series honours the
   scope word typed with it ("this and following", "from now on", "across the
   whole series", "just this one"), and the receipt says the scope and the
   count; a move that takes one day says the rest keeps its time; a bare move
   on a series asks the scope once, with chips; "undo that" takes back exactly
   what moved; and "add gym every wednesday at 7am" makes the weekly series,
   never a block titled "gym every". Counts are read from storage too. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseCommand } from '../../domain/parse'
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

const series = (title: string, first: string, n: number, h: number, id: string, day: 'TH' | 'MO') =>
  Array.from({ length: n }, (_, i): Block => ({
    id: `${id}-${i}`,
    title,
    tag: 'health',
    dayKey: addDaysKey(first, i * 7),
    startMin: h * 60,
    endMin: (h + 1) * 60,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    recurringBlockId: id,
    rrule: { freq: 'WEEKLY', interval: 1, byday: [day] },
  }))
const WEEK = () => [
  ...series('gym', LAST_THU, 12, 18, 'gym-s', 'TH'),
  ...series('pottery', '2026-06-22', 8, 17, 'pot-s', 'MO'),
]

const boot = async () => {
  vi.setSystemTime(NOW)
  await freshStore(useMew, { at: NOW, blocks: WEEK(), memory: [], pristine })
}
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await settle((ms) => vi.advanceTimersByTime(ms))
}
const mew = () => useMew.getState().chat.filter((m) => m.role === 'mew')
const said = () => mew().at(-1)!
/* the blocks of one title by their start hour, in the store and in storage */
const hours = (title: string, from: readonly Block[]) =>
  from
    .filter((b) => b.title === title)
    .reduce<Record<string, number>>((n, b) => {
      const k = `${b.startMin / 60}`
      return { ...n, [k]: (n[k] ?? 0) + 1 }
    }, {})
const stored = () => [...fakeDb.blocks.values()] as Block[]
const at = (title: string, dayKey: string) =>
  useMew.getState().blocks.find((b) => b.title === title && b.dayKey === dayKey)!.startMin / 60

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('task 161: each scope word moves exactly its scope, and the receipt says it', () => {
  it.each(['this and following', 'from now on'])(
    '"move gym on thursday to 20:00 %s": Thursday and every one after it, never the one before',
    async (words) => {
      await boot()
      const n = useMew.getState().blocks.filter((b) => b.title === 'gym').length
      await say(`move gym on thursday to 20:00 ${words}`)
      const after = n - 1
      expect(hours('gym', useMew.getState().blocks)).toEqual({ 18: 1, 20: after })
      expect(hours('gym', stored())).toEqual({ 18: 1, 20: after })
      expect(at('gym', LAST_THU)).toBe(18)
      expect(said().body).toMatch(
        new RegExp(
          `^Moved — gym to 20:00 from Thursday on: ${after} blocks through [^;]+; the earlier ones keep 18:00\\.$`
        )
      )
    }
  )

  it('"move gym to 20:00 across the whole series": every one of them', async () => {
    await boot()
    const n = useMew.getState().blocks.filter((b) => b.title === 'gym').length
    await say('move gym to 20:00 across the whole series')
    expect(hours('gym', useMew.getState().blocks)).toEqual({ 20: n })
    expect(hours('gym', stored())).toEqual({ 20: n })
    expect(said().body).toMatch(
      new RegExp(`^Moved — gym to 20:00 across the whole series: ${n} blocks through [^.]+\\.$`)
    )
  })

  it.each(['move gym to 20:00 just this one', 'move gym on thursday to 20:00'])(
    '"%s": that one day, and the receipt says the rest keeps its time',
    async (ask) => {
      await boot()
      const n = useMew.getState().blocks.filter((b) => b.title === 'gym').length
      await say(ask)
      expect(hours('gym', useMew.getState().blocks)).toEqual({ 18: n - 1, 20: 1 })
      expect(hours('gym', stored())).toEqual({ 18: n - 1, 20: 1 })
      expect(at('gym', THU)).toBe(20)
      expect(said().body).toMatch(/ The rest of the series keeps 18:00\.$/)
    }
  )
})

describe('task 161: a bare move on a series asks the scope once', () => {
  it('"move pottery to 20:00" moves nothing and asks with three chips; a chip moves that scope and asks no more', async () => {
    await boot()
    const n = useMew.getState().blocks.filter((b) => b.title === 'pottery').length
    await say('move pottery to 20:00')
    expect(hours('pottery', useMew.getState().blocks)).toEqual({ 17: n })
    const ask = said()
    expect(ask.body).toBe('"pottery" repeats — which do you mean?')
    expect(ask.choices?.map((c) => c.label)).toEqual([
      'just this one',
      'this & the ones after',
      'the whole series',
    ])
    const asks = mew().length
    await say(ask.choices![2].reply!)
    expect(hours('pottery', useMew.getState().blocks)).toEqual({ 20: n })
    expect(
      mew()
        .slice(asks)
        .some((m) => m.choices?.some((c) => c.label === 'just this one'))
    ).toBe(false)
    expect(said().body).toMatch(/^Moved — pottery to 20:00 across the whole series: /)
  })
})

describe('task 161: "undo that" takes back exactly what moved', () => {
  it('after the whole series, and after this and following', async () => {
    await boot()
    const n = useMew.getState().blocks.filter((b) => b.title === 'gym').length
    await say('move gym to 20:00 across the whole series')
    await say('undo that')
    expect(hours('gym', useMew.getState().blocks)).toEqual({ 18: n })
    expect(hours('gym', stored())).toEqual({ 18: n })
    await say('move gym on thursday to 20:00 this and following')
    await say('undo that')
    expect(hours('gym', useMew.getState().blocks)).toEqual({ 18: n })
    expect(hours('gym', stored())).toEqual({ 18: n })
    expect(
      new Set(
        useMew
          .getState()
          .blocks.filter((b) => b.title === 'gym')
          .map((b) => b.recurringBlockId)
      )
    ).toEqual(new Set(['gym-s']))
  })
})

describe('task 161: "add gym every wednesday at 7am" makes the weekly series', () => {
  it('no block carries the scope word; the series repeats Wednesdays at 7:00, and the reply says so', async () => {
    await boot()
    await say('add gym every wednesday at 7am')
    const titles = new Set(useMew.getState().blocks.map((b) => b.title))
    expect([...titles].filter((t) => /every/i.test(t))).toEqual([])
    const made = useMew.getState().blocks.filter((b) => b.title === 'gym' && b.startMin === 7 * 60)
    expect(made.length).toBeGreaterThan(1)
    expect(new Set(made.map((b) => b.recurringBlockId)).size).toBe(1)
    expect(made.every((b) => new Date(`${b.dayKey}T12:00`).getDay() === 3)).toBe(true)
    expect(mew().some((m) => /gym repeats .*7:00–8:00 — \d+ blocks through /.test(m.body))).toBe(
      true
    )
  })
})

describe('task 161: "every <day>" reads as the series, in parse', () => {
  const now = new Date(2026, 5, 16, 8, 0) // a Tuesday
  const place = (ask: string) =>
    (parseCommand(ask, now) as { places?: Record<string, unknown>[] }).places?.[0]

  it.each([
    ['add gym every Wednesdays at 7am', 'gym', ['WE'], 1],
    /* the series starts on the soonest day it names: Thursday, before Monday */
    ['add yoga every mon and thu at 7am', 'yoga', ['MO', 'TH'], 2],
    ['block gym every thursday at 18:00', 'gym', ['TH'], 2],
  ])('%s: titled %s, weekly on %j, from %i days on', (ask, title, byday, dayOffset) => {
    expect(place(ask)).toMatchObject({
      title,
      dayOffset,
      rrule: { freq: 'WEEKLY', interval: 1, byday },
    })
  })

  it('"every day" is daily; "every month" is no weekday, and reads as before', () => {
    expect(place('add standup every day at 9:30')).toMatchObject({
      title: 'standup',
      rrule: { freq: 'DAILY', interval: 1 },
    })
    expect(place('add rent every month')).not.toHaveProperty('rrule')
  })
})
