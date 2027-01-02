/* Task 161, through the REAL store, keyless: a move on a series honours the
   scope word typed with it ("this and following", "from now on", "across the
   whole series", "just this one"), and the receipt says the scope and the
   count; a move that takes one day says the rest keeps its time; a bare move
   on a series asks the scope once, with chips; "undo that" takes back exactly
   what moved; and "add gym every wednesday at 7am" makes the weekly series,
   never a block titled "gym every". Counts are read from storage too. */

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

/* round 5 (the manager's ruling): the owner typed the series, so a plain
   "every <weekday> | day | weekday" line makes it at once; the receipt says
   how far it runs, "undo that" takes it all back, and one chip holds the
   other reading: just that day, with the rest of the series taken back */
describe('task 161: "add gym every wednesday at 7am" makes the weekly series, with one chip for just Wednesday', () => {
  const gyms = (from: readonly Block[] = useMew.getState().blocks) =>
    from.filter((b) => b.title === 'gym' && b.startMin === 7 * 60)
  const oneDay = () => mew().find((m) => m.choices?.some((c) => /^just /.test(c.label)))!
  const pickOneDay = async () => {
    const m = oneDay()
    await useMew.getState().pickChoice(m.id, m.choices![0].id)
    await settle((ms) => vi.advanceTimersByTime(ms))
  }

  it('makes the series at once: no title carries "every", Wednesdays at 7:00, the receipt says how far, and one chip offers just Wednesday', async () => {
    await boot()
    await say('add gym every wednesday at 7am')
    const titles = new Set(useMew.getState().blocks.map((b) => b.title))
    expect([...titles].filter((t) => /every/i.test(t))).toEqual([])
    expect(gyms().length).toBeGreaterThan(1)
    expect(gyms(stored())).toHaveLength(gyms().length)
    expect(new Set(gyms().map((b) => b.recurringBlockId)).size).toBe(1)
    expect(gyms().every((b) => new Date(`${b.dayKey}T12:00`).getDay() === 3)).toBe(true)
    expect(gyms()[0].dayKey).toBe('2026-06-17')
    expect(mew().some((m) => /gym repeats .*7:00–8:00 — \d+ blocks through /.test(m.body))).toBe(
      true
    )
    const m = oneDay()
    expect(m.body).toBe(
      'If you meant one day, one tap keeps gym on Wednesday alone and takes the rest of the series back.'
    )
    expect(m.choices!.map((c) => c.label)).toEqual(['just Wednesday'])
    /* the two-chip offer is for the unsure readings only */
    expect(mew().some((x) => x.choices?.some((c) => /^every /.test(c.label)))).toBe(false)
  })

  it('"undo that" takes the whole series back', async () => {
    await boot()
    await say('add gym every wednesday at 7am')
    expect(gyms().length).toBeGreaterThan(1)
    await say('undo that')
    expect(gyms()).toEqual([])
    expect(gyms(stored())).toEqual([])
  })

  it('the chip keeps that Wednesday alone and takes the rest back; "undo that" brings the series back', async () => {
    await boot()
    await say('add gym every wednesday at 7am')
    const made = gyms().length
    await pickOneDay()
    expect(gyms().map((b) => [b.dayKey, b.recurringBlockId ?? null, b.rrule ?? null])).toEqual([
      ['2026-06-17', null, null],
    ])
    expect(gyms(stored()).map((b) => [b.dayKey, b.recurringBlockId ?? null])).toEqual([
      ['2026-06-17', null],
    ])
    expect(said().body).toMatch(
      new RegExp(
        `^Gym is held [^;]+ on its own; the rest of the series \\(${made - 1} blocks\\) is taken back\\.$`
      )
    )
    await say('undo that')
    expect(gyms()).toHaveLength(made)
    expect(new Set(gyms().map((b) => b.recurringBlockId)).size).toBe(1)
  })

  /* reviewer-gate r5 (Y1): the tap takes back what is still open, as a
     series removal does; an occurrence already done stays as it is */
  it('the chip takes back only what is still open: two Wednesdays already done stay done, and the line says so', async () => {
    await boot()
    await say('add gym every wednesday at 7am')
    const byDay = (bs: readonly Block[]) => [...bs].sort((a, b) => a.dayKey.localeCompare(b.dayKey))
    const made = byDay(gyms())
    const done = [made[1], made[2]]
    for (const b of done) useMew.getState().toggleComplete(b.id)
    await pickOneDay()
    expect(byDay(gyms()).map((b) => [b.dayKey, b.status, b.recurringBlockId ?? null])).toEqual([
      ['2026-06-17', 'open', null],
      ['2026-06-24', 'done', made[1].recurringBlockId],
      ['2026-07-01', 'done', made[2].recurringBlockId],
    ])
    expect(byDay(gyms(stored())).map((b) => b.id)).toEqual(made.slice(0, 3).map((b) => b.id))
    expect(said().body).toMatch(
      new RegExp(
        `^Gym is held [^;]+ on its own; the rest of the series \\(${made.length - 3} blocks\\) is taken back, and the 2 already done stay as they are\\.$`
      )
    )
  })

  /* reviewer-gate r6 (Y2), ruled required: the done ones the chip keeps keep their
     series id and lose its rule, so nothing reads them as the series' head, and a
     fill once the series' mark falls behind brings nothing back */
  it('the done ones the chip keeps carry no rule: a fill a day past the mark adds nothing', async () => {
    await boot()
    await say('add gym every wednesday at 7am')
    const byDay = (bs: readonly Block[]) => [...bs].sort((a, b) => a.dayKey.localeCompare(b.dayKey))
    const made = byDay(gyms())
    const sid = made[0].recurringBlockId!
    for (const b of [made[1], made[2]]) useMew.getState().toggleComplete(b.id)
    await pickOneDay()
    expect(
      byDay(gyms()).map((b) => [b.status, b.recurringBlockId ?? null, b.rrule ?? null])
    ).toEqual([
      ['open', null, null],
      ['done', sid, null],
      ['done', sid, null],
    ])
    const { seriesFill } = useMew.getState().settings
    expect(seriesFill?.[sid]).toBeDefined()
    const past = addDaysKey(seriesFill![sid].through, 1)
    /* the fixture's two other series fill on as they should; this one adds none */
    const { added } = fillSeries(useMew.getState().blocks, seriesFill, past)
    expect(added.length).toBeGreaterThan(0)
    expect(added.filter((b) => b.recurringBlockId === sid)).toEqual([])
  })

  it('a bound it reads ends the series at once: "for 4 weeks" is four Wednesdays, and "this week" ends on Sunday', async () => {
    await boot()
    await say('add gym every wed at 7am for 4 weeks')
    expect(gyms().map((b) => b.dayKey)).toEqual([
      '2026-06-17',
      '2026-06-24',
      '2026-07-01',
      '2026-07-08',
    ])
    await boot()
    await say('add plan every day this week at 9')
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
    expect(mew().some((m) => m.choices?.some((c) => /^(?:every|just) /.test(c.label)))).toBe(false)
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

  /* round 5 (Y1, ruled): an ordinal before a weekday names a place in the
     month, so it is held once and said as "every month" is */
  it('"add book club every 1st monday at 7pm" is held once, titled book club, and the line says how a repeat is made', async () => {
    await boot()
    await say('add book club every 1st monday at 7pm')
    const made = useMew.getState().blocks.filter((b) => /book club/.test(b.title))
    expect(made.map((b) => [b.title, b.recurringBlockId ?? null])).toEqual([['book club', null]])
    expect(said().body).toMatch(
      / Book club is held once: a repeat by the day or the week \("every Monday", "every day"\) sets up a series\.$/
    )
  })
})

/* the unsure readings keep the two chips, and nothing is placed before a tap */
describe('task 161: "add gym every other wednesday at 7am" offers the series and the one day', () => {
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
    await say('add gym every other wednesday at 7am')
    expect(useMew.getState().blocks).toHaveLength(n)
    const m = offer()
    expect(m.body).toBe(
      'One tap makes gym repeat every other Wednesday at 7:00, or holds just Wednesday.'
    )
    expect(m.choices!.map((c) => c.label)).toEqual(['every other Wednesday', 'just Wednesday'])
  })

  it('the series chip makes it every other Wednesday, and the receipt says so in those words', async () => {
    await boot()
    await say('add gym every second wednesday at 7am')
    expect(offer().choices!.map((c) => c.label)).toEqual([
      'every other Wednesday',
      'just Wednesday',
    ])
    await tap(/^every /)
    expect(
      gyms()
        .map((b) => b.dayKey)
        .slice(0, 3)
    ).toEqual(['2026-06-17', '2026-07-01', '2026-07-15'])
    expect(new Set(gyms().map((b) => b.recurringBlockId)).size).toBe(1)
    expect(
      mew().some((m) => /gym repeats every other Wed 7:00–8:00 — \d+ blocks through /.test(m.body))
    ).toBe(true)
  })

  it('the one-day chip holds that Wednesday alone', async () => {
    await boot()
    await say('add gym every other wednesday at 7am')
    await tap(/^just /)
    expect(gyms().map((b) => [b.dayKey, b.recurringBlockId ?? null])).toEqual([
      ['2026-06-17', null],
    ])
  })

  it('a bound it cannot read keeps the two chips: "until march"', async () => {
    await boot()
    const n = useMew.getState().blocks.length
    await say('add gym every wednesday at 7am until march')
    expect(useMew.getState().blocks).toHaveLength(n)
    expect(offer().choices!.map((c) => c.label)).toEqual(['every Wednesday', 'just Wednesday'])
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
      await makeExecutor()
    )
    expect(out).toMatch(/^Moved — gym to 20:00 from Thursday on: /)
    expect(hours('gym', useMew.getState().blocks)).toEqual({ 18: 1, 20: n - 1 })
    await boot()
    const pots = useMew.getState().blocks.filter((b) => b.title === 'pottery').length
    await runTool('move_task', { query: 'pottery', toStartMin: 20 * 60 }, await makeExecutor())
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

  /* round 5: a plain series is made as typed, with the one-day chip */
  it.each([
    ['add gym every wednesday at 7am', 'just Wednesday'],
    ['add yoga every mon and thu at 7am', 'just Thursday'],
    ['add standup every day at 9:30', 'just today'],
    ['add gym every weekday at 7am', 'just Tuesday'],
  ])('%s: made at once, with the chip %s', (ask, label) => {
    expect(place(ask)).toHaveProperty('rrule')
    expect(place(ask)).not.toHaveProperty('offer')
    expect(place(ask)).toMatchObject({ oneDay: { label } })
  })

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
  it.each(
    [
      'repeat that',
      'repeat last week',
      'repeat yesterday',
      'repeat the quiz at 3pm',
      /* a repeat MEW does not make is no series either */
      'repeat rent every month',
    ].flatMap((ask) => [ask, ask.charAt(0).toUpperCase() + ask.slice(1)])
  )('"%s" names no series, so it waits in the inbox, as before', (ask) => {
    expect(parseCommand(ask, now)).toMatchObject({ kind: 'capture' })
  })

  it.each(['repeat gym every monday', 'Repeat gym every Monday'])(
    '"%s" makes the series, with no one-day offer',
    (ask) => {
      const place = parseCommand(ask, now).places![0]
      expect(place).toMatchObject({
        title: 'gym',
        rrule: { freq: 'WEEKLY', byday: ['MO'] },
      })
      expect(place).not.toHaveProperty('offer')
    }
  )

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
      reply: `Which block repeats ${when}? Name it, as in "repeat gym ${when}", which sets up the series at once.`,
    })
  })

  it('the step past the ask: naming the block makes its series', () => {
    expect(place('add gym every day at 9')).toMatchObject({
      title: 'gym',
      rrule: { freq: 'DAILY', interval: 1 },
    })
    expect(place('add gym every day at 9')).not.toHaveProperty('offer')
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

  /* round 4 (Y2): a typed ordinal before a unit reads as its interval; (Y4)
     a count keeps the plural day */
  it.each([
    ['add gym every 2nd week at 7am', { freq: 'WEEKLY', interval: 2 }],
    ['add gym every 3rd day at 7am', { freq: 'DAILY', interval: 3 }],
  ])('%s: titled gym, offered as %j', (ask, rrule) => {
    expect(place(ask)).toMatchObject({ title: 'gym', rrule })
    expect(place(ask)).toHaveProperty('offer')
  })

  /* round 5 (Y1, ruled): an ordinal before a weekday names a place in the
     month: held once, as "every month" is */
  it.each([
    'add gym every 1st monday at 7am',
    'add gym every 2nd wednesday at 7am',
    'add gym every 3rd thursday at 7am',
    'add gym every 4th friday at 7am',
    'add gym every first monday at 7am',
    'add gym every third thursday at 7am',
    'add gym every fourth friday at 7am',
    'add gym every last friday at 7am',
  ])('"%s" is held once, titled gym', (ask) => {
    const p = place(ask)
    expect(p).toMatchObject({ title: 'gym', repeatOnce: true })
    expect(p).not.toHaveProperty('rrule')
    expect(p).not.toHaveProperty('offer')
  })

  it('"every second wednesday" and "every other wednesday" are every other week, said in those words', () => {
    for (const ask of [
      'add gym every second wednesday at 7am',
      'add gym every other wednesday at 7am',
    ])
      expect(place(ask)).toMatchObject({
        title: 'gym',
        rrule: { freq: 'WEEKLY', interval: 2, byday: ['WE'] },
        offer: {
          prompt:
            'One tap makes gym repeat every other Wednesday at 7:00, or holds just Wednesday.',
          series: { label: 'every other Wednesday' },
        },
      })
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
