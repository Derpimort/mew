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

import { makeExecutor, useMew } from '../store'
import { runTool } from '../../adapters/model/tools'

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

/* round 2 (B1): a keyless line never makes a series without a tap */
describe('task 161: "add gym every wednesday at 7am" offers the weekly series', () => {
  const offer = () => mew().find((m) => m.choices?.some((c) => /^every /.test(c.label)))!
  const tap = async (label: RegExp) => {
    const m = offer()
    await say(m.choices!.find((c) => label.test(c.label))!.reply!)
  }
  const gyms = () =>
    useMew.getState().blocks.filter((b) => b.title === 'gym' && b.startMin === 7 * 60)

  it('places nothing, and offers the series and the one day as two chips', async () => {
    await boot()
    const n = useMew.getState().blocks.length
    await say('add gym every wednesday at 7am')
    expect(useMew.getState().blocks).toHaveLength(n)
    const m = offer()
    expect(m.body).toBe(
      'One tap makes gym repeat every Wednesday at 7:00, or holds just Wednesday.'
    )
    expect(m.choices!.map((c) => c.label)).toEqual(['every Wednesday', 'just Wednesday'])
  })

  it('the series chip makes it: no title carries "every", one series on Wednesdays at 7:00, and the reply says it repeats', async () => {
    await boot()
    await say('add gym every wednesday at 7am')
    await tap(/^every /)
    const titles = new Set(useMew.getState().blocks.map((b) => b.title))
    expect([...titles].filter((t) => /every/i.test(t))).toEqual([])
    expect(gyms().length).toBeGreaterThan(1)
    expect(new Set(gyms().map((b) => b.recurringBlockId)).size).toBe(1)
    expect(gyms().every((b) => new Date(`${b.dayKey}T12:00`).getDay() === 3)).toBe(true)
    expect(mew().some((m) => /gym repeats .*7:00–8:00 — \d+ blocks through /.test(m.body))).toBe(
      true
    )
  })

  it('the one-day chip holds that Wednesday alone', async () => {
    await boot()
    await say('add gym every wednesday at 7am')
    await tap(/^just /)
    expect(gyms().map((b) => [b.dayKey, b.recurringBlockId ?? null])).toEqual([
      ['2026-06-17', null],
    ])
  })

  it('a bounded tail bounds it: "for 4 weeks" is four Wednesdays, and "this week" ends on Sunday', async () => {
    await boot()
    await say('add gym every wed at 7am for 4 weeks')
    expect(offer().body).toBe(
      'One tap makes gym repeat every Wednesday at 7:00 for 4 weeks, or holds just Wednesday.'
    )
    await tap(/^every /)
    expect(gyms().map((b) => b.dayKey)).toEqual([
      '2026-06-17',
      '2026-06-24',
      '2026-07-01',
      '2026-07-08',
    ])
    await boot()
    await say('add plan every day this week at 9')
    await tap(/^every /)
    expect(
      useMew
        .getState()
        .blocks.filter((b) => b.title === 'plan')
        .map((b) => b.dayKey)
    ).toEqual(['2026-06-16', '2026-06-17', '2026-06-18', '2026-06-19', '2026-06-20', '2026-06-21'])
  })

  it('"every" at the front of a title is the title\'s: "add Every Day Carry podcast at 5pm" is one block, and nothing is offered', async () => {
    await boot()
    await say('add Every Day Carry podcast at 5pm')
    const made = useMew.getState().blocks.filter((b) => /carry podcast/i.test(b.title))
    expect(made.map((b) => [b.title.toLowerCase(), b.recurringBlockId ?? null])).toEqual([
      ['every day carry podcast', null],
    ])
    expect(mew().some((m) => m.choices?.some((c) => /^every /.test(c.label)))).toBe(false)
  })

  it('"every month" is lifted from the title and held once, and the line says how a repeat is made', async () => {
    await boot()
    await say('add rent every month at 10am')
    const made = useMew.getState().blocks.filter((b) => /rent/.test(b.title))
    expect(made.map((b) => [b.title, b.recurringBlockId ?? null])).toEqual([['rent', null]])
    expect(said().body).toMatch(
      / Rent is held once: a repeat by the day or the week \("every Monday", "every day"\) sets up a series\.$/
    )
  })
})

/* round 2 (B2): the keyed route carries the scope */
describe('task 161: a keyed move on a series takes the scope its call carries', () => {
  it('move_task with scope following moves the tail; with none it asks once', async () => {
    await boot()
    const n = useMew.getState().blocks.filter((b) => b.title === 'gym').length
    const out = await runTool(
      'move_task',
      { query: 'gym', toDayOffset: 2, toStartMin: 20 * 60, scope: 'following' },
      makeExecutor()
    )
    expect(out).toMatch(/^Moved — gym to 20:00 from Thursday on: /)
    expect(hours('gym', useMew.getState().blocks)).toEqual({ 18: 1, 20: n - 1 })
    await boot()
    const pots = useMew.getState().blocks.filter((b) => b.title === 'pottery').length
    await runTool('move_task', { query: 'pottery', toStartMin: 20 * 60 }, makeExecutor())
    expect(hours('pottery', useMew.getState().blocks)).toEqual({ 17: pots })
    expect(said().body).toBe('"pottery" repeats — which do you mean?')
  })
})

/* round 2 (Y1): a relative move is the relative-move path: one block */
describe('task 161: a relative move on a series moves the one block', () => {
  it.each(['move gym 30 min later', 'move gym 30 min later from now on'])('"%s"', async (ask) => {
    await boot()
    const n = useMew.getState().blocks.filter((b) => b.title === 'gym').length
    await say(ask)
    expect(hours('gym', useMew.getState().blocks)).toEqual({ 18: n - 1, 18.5: 1 })
    expect(mew().some((m) => m.choices?.some((c) => c.label === 'just this one'))).toBe(false)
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

  /* round 2 (B3): no title keeps the scope word */
  it.each([
    ['add gym every morning at 7am', { freq: 'DAILY', interval: 1 }],
    [
      'add gym every weekday at 7am',
      { freq: 'WEEKLY', interval: 1, byday: ['MO', 'TU', 'WE', 'TH', 'FR'] },
    ],
    ['add gym every weekend at 7am', { freq: 'WEEKLY', interval: 1, byday: ['SA', 'SU'] }],
    ['add gym every week at 7am', { freq: 'WEEKLY', interval: 1 }],
    ['add gym every other wednesday at 7am', { freq: 'WEEKLY', interval: 2, byday: ['WE'] }],
    ['add gym every 2 weeks at 7am', { freq: 'WEEKLY', interval: 2 }],
  ])('%s: titled gym, offered as %j', (ask, rrule) => {
    expect(place(ask)).toMatchObject({ title: 'gym', rrule })
    expect(place(ask)).toHaveProperty('offer')
  })

  it('a bound reads as its count or its last day: "for 3 times" is three, "for 10 days" ends nine days on', () => {
    expect(place('add gym every wed at 7am for 3 times')).toMatchObject({
      title: 'gym',
      rrule: { freq: 'WEEKLY', byday: ['WE'], count: 3 },
    })
    expect(place('add standup every day at 9:30 for 10 days')).toMatchObject({
      title: 'standup',
      rrule: { freq: 'DAILY', until: '2026-06-25' },
    })
  })

  it('"every month" leaves the title; "repeat" acts; "every" leading a title stays the title', () => {
    expect(place('add rent every month')).toMatchObject({ title: 'rent', repeatOnce: true })
    expect(place('repeat gym every wednesday at 7am')).not.toHaveProperty('offer')
    expect(place('repeat gym every wednesday at 7am')).toMatchObject({
      title: 'gym',
      rrule: { freq: 'WEEKLY', byday: ['WE'] },
    })
    expect(place('add every day carry podcast at 5pm')).not.toHaveProperty('rrule')
  })

  /* round 3 (B1): "repeat" is the series chip's verb: a line that names no
     series MEW makes reads as before it (each of these waited in the inbox) */
  it.each([
    'repeat that',
    'repeat last week',
    'repeat yesterday',
    'repeat the quiz at 3pm',
    /* a repeat MEW does not make is no series either */
    'repeat rent every month',
  ])('"%s" names no series, so it waits in the inbox, as before', (ask) => {
    expect(parseCommand(ask, now)).toMatchObject({ kind: 'capture' })
  })

  /* round 4 (B1; the manager's ruling): a pointer is no name, so the line asks
     which block repeats, and naming it is the step past */
  it.each([
    ['repeat that every day', 'every day'],
    ['repeat that every day at 9', 'every day at 9:00'],
    ['repeat this every week', 'every week'],
    ['repeat it every monday', 'every Monday'],
    ['repeat the same every wednesday', 'every Wednesday'],
    ['add that every day', 'every day'],
  ])('"%s" makes no series named for a pointer: it asks which block repeats %s', (ask, when) => {
    expect(parseCommand(ask, now)).toEqual({
      kind: 'chat',
      reply: `Which block repeats ${when}? Name it, as in "repeat gym ${when}", and the series is one tap away.`,
    })
  })

  it('the step past the ask: naming the block offers its series', () => {
    expect(place('add gym every day at 9')).toMatchObject({
      title: 'gym',
      rrule: { freq: 'DAILY', interval: 1 },
    })
    expect(place('add gym every day at 9')).toHaveProperty('offer')
    expect(place('repeat gym every monday')).toMatchObject({
      title: 'gym',
      rrule: { freq: 'WEEKLY', byday: ['MO'] },
    })
  })

  /* round 4 (Y1): a possessive is the title's: "each week's notes" */
  it.each(["add review each week's notes at 3pm", 'add review each week\u2019s notes at 3pm'])(
    '"%s" places its block as before, titled with its words',
    (ask) => {
      const p = place(ask)
      expect(p).not.toHaveProperty('rrule')
      expect(p).not.toHaveProperty('offer')
      expect(String(p?.title)).toMatch(/^review each week['\u2019]s notes$/)
    }
  )

  /* round 4 (Y2): a typed ordinal reads as its interval; (Y4) a count keeps
     the plural day */
  it.each([
    ['add gym every 2nd week at 7am', { freq: 'WEEKLY', interval: 2 }],
    ['add gym every 3rd day at 7am', { freq: 'DAILY', interval: 3 }],
    ['add gym every 2nd wednesday at 7am', { freq: 'WEEKLY', interval: 2, byday: ['WE'] }],
  ])('%s: titled gym, offered as %j', (ask, rrule) => {
    expect(place(ask)).toMatchObject({ title: 'gym', rrule })
    expect(place(ask)).toHaveProperty('offer')
  })

  it('a count keeps the plural day: "every two wednesdays"', () => {
    expect(place('add gym every two wednesdays at 7am')).toMatchObject({
      offer: {
        prompt: 'One tap makes gym repeat every two Wednesdays at 7:00, or holds just Wednesday.',
      },
    })
  })

  /* round 3 (Y1): a number word, an ordinal, or "each" reads as the series too */
  it.each([
    ['add gym every two weeks at 7am', { freq: 'WEEKLY', interval: 2 }],
    ['add gym every second week at 7am', { freq: 'WEEKLY', interval: 2 }],
    ['add gym every third day at 7am', { freq: 'DAILY', interval: 3 }],
    ['add gym each wednesday at 7am', { freq: 'WEEKLY', interval: 1, byday: ['WE'] }],
    ['add gym each day at 7am', { freq: 'DAILY', interval: 1 }],
  ])('%s: titled gym, offered as %j', (ask, rrule) => {
    expect(place(ask)).toMatchObject({ title: 'gym', rrule })
    expect(place(ask)).toHaveProperty('offer')
  })

  it('"each wednesday" is offered in the words "every" uses', () => {
    expect(place('add gym each wednesday at 7am')).toMatchObject({
      offer: {
        prompt: 'One tap makes gym repeat every Wednesday at 7:00, or holds just Wednesday.',
        series: { label: 'every Wednesday' },
      },
    })
  })
})
