/* Task 247: after a restart the chat reads in the order it was shown.

   Chat is read back by its stamps (ts, then id: chatOrder, the order the
   storage's ts index gives), so a line that joins the chat stamps at or
   after the one before it. Two ways a line broke that:
   - a line made during a turn and shown after its reply (an offer parked
     until the turn ends) kept the stamp of the moment it was made, before
     the reply's, so a reload put it above its receipt;
   - two lines in one millisecond were put in order by their random ids.

   Through the real store, keyless, over the harness's database (chat read
   back with the product's own chatOrder). A start is a fresh copy of the
   store's modules over that same database; its clock and timers carry on.
   A restore keeps the stamps it brought, and a chat brought back from a
   clock that ran ahead leaves the next line on the clock's own stamp.
   Tuesday 2026-06-16 at 08:00. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dayKey } from '../../domain/time'
import type { Block, ChatMessage } from '../../domain/types'
import {
  aiAdapterMock,
  brainMock,
  clearTimersKeepClock,
  desktopMock,
  fakeDb,
  freshStore,
  notifyMock,
  settle,
  storageMock,
} from './storeHarness'

/* the harness's storage, with a restore that writes the backup's tables as
   they came, as the real one does (storage.ts importJson: each table
   cleared, then its rows put as given) */
vi.mock('../../adapters/storage', () => {
  const base = storageMock()
  return {
    ...base,
    createDexieStorage: () => ({
      ...base.createDexieStorage(),
      importJson: async (json: string) => {
        const b = JSON.parse(json) as Record<'blocks' | 'captures' | 'chat' | 'memory', unknown>
        for (const t of ['blocks', 'captures', 'chat', 'memory'] as const) {
          fakeDb[t].clear()
          for (const row of (b[t] ?? []) as { id: string }[]) fakeDb[t].set(row.id, row)
        }
      },
    }),
  }
})
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

const NOW = new Date(2026, 5, 16, 8, 0)
const HOUR = 3_600_000

type Store = Awaited<typeof import('../store')>['useMew']
let useMew: Store
let SERIES_ONE: string
const chat = () => useMew.getState().chat
const ids = (rows: readonly ChatMessage[]) => rows.map((m) => m.id)
const flush = async () => {
  for (let i = 0; i < 10; i++) await settle((ms) => vi.advanceTimersByTime(ms))
}

/** the store's modules, fresh */
async function load() {
  vi.resetModules()
  ;({ useMew, SERIES_ONE } = await import('../store'))
}

/** the first start, on an empty database */
async function boot() {
  vi.setSystemTime(NOW)
  await load()
  await freshStore(useMew, {
    at: NOW,
    settings: { sustenance: 'off' },
    pristine: useMew.getState(),
  })
  await flush()
}

/** the next start (a reload): the last one's timers gone, the store's
    modules fresh, and the chat read back from what was written */
async function relaunch() {
  clearTimersKeepClock()
  await load()
  const at = Date.now()
  useMew.setState({ lastTickDay: dayKey(new Date(at)), nowMs: at, lastActivityMs: at })
  await useMew.getState().hydrate()
  await flush()
}

const say = async (t: string) => {
  await useMew.getState().speak(t)
  await flush()
}

/** the lines shown before the reload, in the order the reload reads them
    back (a line a start adds is left out) */
const readBack = (shown: readonly string[]) => ids(chat()).filter((id) => shown.includes(id))

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('task 247: the chat reads back in the order it was shown', () => {
  it('a series made keyless: its receipt, then the one-day offer parked under it, in that order after a reload', async () => {
    await boot()
    /* a clock that moves on between any two readings, as a real one does
       over a turn: the offer is made before the receipt is written */
    let t = NOW.getTime()
    const ticking = vi.spyOn(Date, 'now').mockImplementation(() => ++t)
    await say('add gym every wednesday at 7am')
    ticking.mockRestore()
    const receipt = chat().find((m) => m.role === 'mew' && /gym repeats /.test(m.body))
    const offer = chat().find((m) => m.choices?.some((c) => c.id.startsWith(SERIES_ONE)))
    expect(receipt, 'the receipt').toBeDefined()
    expect(offer, 'the one-day offer').toBeDefined()
    const shown = ids(chat())
    expect(shown.indexOf(offer!.id), 'shown under its receipt').toBeGreaterThan(
      shown.indexOf(receipt!.id)
    )

    await relaunch()

    const back = readBack(shown)
    expect(back.indexOf(offer!.id), 'still under its receipt').toBeGreaterThan(
      back.indexOf(receipt!.id)
    )
    expect(back, 'every line where it was shown').toEqual(shown)
  })

  it('lines made in one millisecond keep the order they were shown in, whatever their ids', async () => {
    await boot()
    /* the clock holds still over the turn; each new id sorts before the
       one made before it */
    let r = 0.9
    const random = vi.spyOn(Math, 'random').mockImplementation(() => (r -= 1e-6))
    const from = Date.now()
    await useMew.getState().speak('add call with sam at 15:00')
    expect(Date.now(), 'the turn ran in one millisecond').toBe(from)
    random.mockRestore()
    await flush()
    const line = chat().find((m) => m.role === 'user' && m.body === 'add call with sam at 15:00')
    expect(line, 'the owner’s line').toBeDefined()
    const shown = ids(chat())
    expect(
      shown.slice(shown.indexOf(line!.id)).length,
      'the line and what answered it'
    ).toBeGreaterThan(1)

    await relaunch()

    expect(readBack(shown), 'every line where it was shown').toEqual(shown)
  })
})

describe('task 247: a restore keeps the stamps it brought', () => {
  /* a backup's chat: two lines in one millisecond, one later, and the
     backup's own array order differs from its stamps */
  const brought = (ahead = 0): ChatMessage[] => [
    { id: 'kept-c', role: 'mew', body: 'Tuesday is set.', ts: NOW.getTime() - HOUR + ahead },
    { id: 'kept-a', role: 'user', body: 'plan tuesday', ts: NOW.getTime() - 2 * HOUR },
    { id: 'kept-b', role: 'mew', body: 'Here is a shape.', ts: NOW.getTime() - 2 * HOUR },
  ]
  const backup = (rows: ChatMessage[]) =>
    JSON.stringify({ blocks: [], captures: [], chat: rows, memory: [] })
  const stamps = (rows: readonly ChatMessage[]) =>
    Object.fromEntries(rows.filter((m) => m.id.startsWith('kept-')).map((m) => [m.id, m.ts]))
  const onDisk = () => [...fakeDb.chat.values()] as ChatMessage[]

  it('each line keeps its stamp, in the store and on disk, after the next lines too', async () => {
    await boot()
    const rows = brought()
    await useMew.getState().importData(backup(rows))
    await flush()
    expect(stamps(chat()), 'in the store').toEqual(stamps(rows))
    expect(stamps(onDisk()), 'on disk').toEqual(stamps(rows))
    expect(ids(chat()).slice(0, 3), 'read in their stamps’ order').toEqual([
      'kept-a',
      'kept-b',
      'kept-c',
    ])

    await say('add call with sam at 15:00')
    await relaunch()

    expect(stamps(onDisk()), 'on disk, after a turn and a start').toEqual(stamps(rows))
    expect(stamps(chat()), 'read back').toEqual(stamps(rows))
  })

  it('a chat brought back from a clock that ran ahead: the restore’s own line keeps the clock’s stamp', async () => {
    await boot()
    const rows = brought(2 * HOUR) // its last line an hour past this clock
    await useMew.getState().importData(backup(rows))
    await flush()
    const line = chat().find((m) => m.role === 'mew' && /^Restored/.test(m.body))
    expect(line, 'the restore’s line').toBeDefined()
    expect(line!.ts, 'stamped by the clock').toBeLessThanOrEqual(Date.now())
    expect(stamps(chat()), 'the lines brought keep theirs').toEqual(stamps(rows))
  })
})

/* review M1 (as ruled): a line keeps the moment it was made unless a later
   line is already in the chat, and then it takes the next millisecond after
   that line. The later-day recheck of a chip (#94) reads a line's stamp as
   the day its words were made on, so a card that waited out the quiet hours
   (18:30-08:30) keeps that day.

   The tick queues only nudge cards, and their taps read no stamp; no card
   with chips waits in the queue today. These rows put one there at 23:00 on
   Wednesday, as the tick queues its cards, so the rule is pinned for the day
   one does. Its chip moves Thursday's gym "to tomorrow": read on Thursday,
   those words name another day, so the tap is rechecked and spent. */
describe('task 247: a card that waited out the quiet hours keeps the day it was made on', () => {
  const WED = '2026-06-10'
  const THU = '2026-06-11'
  const at = (day: string, h: number, m = 0) => {
    const d = new Date(`${day}T00:00:00`)
    d.setHours(h, m)
    return d
  }
  const GYM: Block = {
    id: 'gym-thu',
    title: 'gym',
    tag: 'health',
    dayKey: THU,
    startMin: 18 * 60,
    endMin: 19 * 60,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
  }
  const card = (): ChatMessage => ({
    id: 'held-card',
    role: 'mew',
    body: 'Gym could go to tomorrow evening.',
    ts: at(WED, 23).getTime(),
    choices: [{ id: 'gym-tomorrow', label: 'move it to tomorrow', reply: 'move gym to tomorrow' }],
  })
  const posted = () => chat().find((m) => m.id === 'held-card')
  /** the line shown just before the card */
  const shownBefore = () => chat()[chat().findIndex((m) => m.id === 'held-card') - 1]
  const gymDay = () => useMew.getState().blocks.find((b) => b.id === GYM.id)?.dayKey
  const OFFERED_WED = /^That choice was offered on Wednesday /

  /** Wednesday 22:00, inside quiet hours; the card is queued at 23:00 */
  async function night() {
    vi.setSystemTime(at(WED, 22))
    await load()
    await freshStore(useMew, {
      at: at(WED, 22),
      blocks: [GYM],
      settings: { sustenance: 'off' },
      pristine: useMew.getState(),
    })
    await vi.dynamicImportSettled()
    await flush()
    vi.setSystemTime(at(WED, 23))
    useMew.setState((s) => ({ queuedNudges: [...s.queuedNudges, card()] }))
  }
  /** a tick at `d`, the owner at the screen */
  const tickAt = async (d: Date) => {
    vi.setSystemTime(d)
    useMew.setState({ lastActivityMs: d.getTime() })
    await useMew.getState().tick()
    await flush()
  }
  /** the quiet hours end, then the owner taps the card's chip */
  async function morningTap() {
    await tickAt(at(THU, 8, 30))
    expect(posted(), 'the card, posted as the quiet hours end').toBeDefined()
    vi.setSystemTime(at(THU, 8, 31))
    await useMew.getState().pickChoice('held-card', 'gym-tomorrow')
    await vi.dynamicImportSettled()
    await flush()
  }

  it('with no line since, the card keeps the moment it was made, and its tap is rechecked as a later day’s', async () => {
    await night()
    await morningTap()
    expect(posted()!.ts, 'stamped when it was made').toBe(at(WED, 23).getTime())
    expect(
      chat().some((m) => m.role === 'mew' && OFFERED_WED.test(m.body)),
      'the tap is spent, and the line says when it was offered'
    ).toBe(true)
    expect(gymDay(), 'gym stays on Thursday').toBe(THU)
  })

  it('with a line since on the same day, the card takes the next millisecond after it, and its tap is still rechecked', async () => {
    await night()
    vi.setSystemTime(at(WED, 23, 30))
    await say('add call with sam on friday at 15:00')
    await morningTap()
    expect(dayKey(new Date(shownBefore().ts)), 'the line before it, on Wednesday').toBe(WED)
    expect(posted()!.ts, 'the next millisecond after that line').toBe(shownBefore().ts + 1)
    expect(
      chat().some((m) => m.role === 'mew' && OFFERED_WED.test(m.body)),
      'the tap is spent, and the line says when it was offered'
    ).toBe(true)
    expect(gymDay(), 'gym stays on Thursday').toBe(THU)
  })

  it('the narrow case: with a line typed after midnight, the card lands on the new day, and its tap is read on that day', async () => {
    await night()
    vi.setSystemTime(at(THU, 0, 30))
    await say('add call with sam on friday at 15:00')
    await morningTap()
    expect(dayKey(new Date(shownBefore().ts)), 'the line before it, on Thursday').toBe(THU)
    expect(posted()!.ts, 'the next millisecond after that line').toBe(shownBefore().ts + 1)
    expect(dayKey(new Date(posted()!.ts)), 'on Thursday').toBe(THU)
    expect(
      chat().some((m) => m.role === 'mew' && OFFERED_WED.test(m.body)),
      'no recheck: read as offered on Thursday'
    ).toBe(false)
  })
})
