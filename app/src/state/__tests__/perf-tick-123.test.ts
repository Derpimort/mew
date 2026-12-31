/* PERF 10 (task 123), through the real store on one synthetic year
   (domain/__tests__/perfYear.ts): the 5-second tick and the Inbox's offers
   stop growing with history.

   1. A tick later in the same day, with the history as it was, folds no
      aggregates, no insights and no drift check (which standing rules the
      last two weeks contradict): the day's one read serves it.
   2. A tick later in the same day, with nothing new to offer, looks for no
      habit (the learn pass) and no week shape (the scaffold pass) again: a
      pass that found nothing looks again once what it reads has changed.
   3. With every waiting item offered today, a tick runs no slot search.
   4. The Inbox's list is made once for what it reads: the page reads it in
      its render (InboxPage.tsx), so a keystroke runs no slot search.
   Guards: the passes look again, and the day folds and checks again, once
   the history, the chat, the week or the day changes, and the day alone (a
   week on, its turn made, so nothing is logged); the scaffold looks
   again once the owner's hours move, and the learn pass and the drift check
   once a brain's rule arrives, each with every other read of its key as it
   was. The list is made again, and equals a list made fresh, when anything
   it reads changes: the day, the minute, the inbox, the week, the rules,
   the brain's rules, the energy gear, the owner's hours, the meeting
   buffer, and the planner's rule reader coming in. The tick offers the item
   the whole list offers first. The records switch, in the learn, drift and
   list keys, has no step of its own.

   The last test logs the tick and a keystroke's medians on this runner, RAW
   and FOLDED; they are this runner's numbers, and nothing asserts a time.
   Neutral fixtures: Tuesday 2026-12-29, 10:00. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { perfYear, YEAR_CALENDARS, YEAR_NOW, type PerfYear } from '../../domain/__tests__/perfYear'
import { computeInsights, prefContradictions } from '../../domain/insights'
import { aggregates } from '../../domain/memory'
import type { TickInputs } from '../../domain/nudges/engine'
import { plannableOf } from '../../domain/plannable'
import { addDaysKey, dayKey, fromDayKey, minOfDay } from '../../domain/time'
import type { Block, Capture, MemoryEvent, PrefPayload } from '../../domain/types'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
  notifyMock,
  settle,
  storageMock,
} from './storeHarness'

/* the folds and the slot search, counted where the store calls them */
const calls = vi.hoisted(() => ({
  aggregates: 0,
  insights: 0,
  drifts: 0,
  fitOffers: 0,
  detectTaskRules: 0,
  weekScaffold: 0,
}))
vi.mock('../../domain/memory', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../domain/memory')>()
  return {
    ...real,
    aggregates: (...args: Parameters<typeof real.aggregates>) => {
      calls.aggregates++
      return real.aggregates(...args)
    },
  }
})
vi.mock('../../domain/insights', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../domain/insights')>()
  return {
    ...real,
    computeInsights: (...args: Parameters<typeof real.computeInsights>) => {
      calls.insights++
      return real.computeInsights(...args)
    },
    prefContradictions: (...args: Parameters<typeof real.prefContradictions>) => {
      calls.drifts++
      return real.prefContradictions(...args)
    },
  }
})
vi.mock('../../domain/inbox', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../domain/inbox')>()
  return {
    ...real,
    fitOffers: (...args: Parameters<typeof real.fitOffers>) => {
      calls.fitOffers++
      return real.fitOffers(...args)
    },
  }
})
vi.mock('../../domain/learn', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../domain/learn')>()
  return {
    ...real,
    detectTaskRules: (...args: Parameters<typeof real.detectTaskRules>) => {
      calls.detectTaskRules++
      return real.detectTaskRules(...args)
    },
  }
})
vi.mock('../../domain/scaffold', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../domain/scaffold')>()
  return {
    ...real,
    weekScaffold: (...args: Parameters<typeof real.weekScaffold>) => {
      calls.weekScaffold++
      return real.weekScaffold(...args)
    },
  }
})
/* what the tick hands the engine, as it hands it */
const engineSide = vi.hoisted(() => ({ seen: [] as unknown[] }))
vi.mock('../../domain/nudges/engine', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../domain/nudges/engine')>()
  return {
    ...real,
    buildCtx: (...args: Parameters<typeof real.buildCtx>) => {
      engineSide.seen.push(args[0])
      return real.buildCtx(...args)
    },
  }
})
vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

/* every timer but the performance clock, so the medians are real time */
const FAKE = [
  'setTimeout',
  'clearTimeout',
  'setInterval',
  'clearInterval',
  'setImmediate',
  'clearImmediate',
  'Date',
] as const

const YEARS = { raw: perfYear('raw'), folded: perfYear('folded') }
const TODAY = dayKey(YEAR_NOW)

type StoreModule = Awaited<typeof import('../store')>
let useMew: StoreModule['useMew']
let store: StoreModule
const st = () => useMew.getState()
const flush = async () => {
  for (let i = 0; i < 10; i++) await settle((ms) => vi.advanceTimersByTime(ms))
}

async function boot(year: PerfYear) {
  vi.resetModules()
  store = await import('../store')
  ;({ useMew } = store)
  vi.setSystemTime(YEAR_NOW)
  fakeDb.reset()
  for (const b of year.blocks) fakeDb.blocks.set(b.id, b)
  for (const e of year.memory) fakeDb.memory.set(e.id, e)
  for (const m of year.chat) fakeDb.chat.set(m.id, m)
  for (const c of year.captures) fakeDb.captures.set(c.id, c)
  const pristine = useMew.getState()
  fakeDb.settings = { ...pristine.settings, calendars: YEAR_CALENDARS, sustenance: 'off' }
  useMew.setState(
    {
      ...pristine,
      lastTickDay: TODAY,
      nowMs: YEAR_NOW.getTime(),
      lastActivityMs: YEAR_NOW.getTime(),
    },
    true
  )
  await st().hydrate()
  await flush()
}

const lastId = () => st().chat.at(-1)?.id
/** the learn pass looks again on the next tick, as it does every tick of a
    day until an offer posts */
const letLearnLook = () =>
  useMew.setState((s) => {
    const { ['learn-offer']: _spent, ...lastFired } = s.engine.lastFired
    return { engine: { ...s.engine, lastFired } }
  })
async function tickOnce() {
  vi.setSystemTime(Date.now() + 5_000)
  st().tick()
  await flush()
}
/** Tick until a tick posts nothing: each offer the year holds is made once
    (the learn offers, the scaffold, every inbox item), as an owner's day
    makes them. True when the tick has gone quiet. */
async function steady(): Promise<boolean> {
  for (let i = 0; i < 60; i++) {
    letLearnLook()
    const before = lastId()
    await tickOnce()
    if (lastId() === before) return true
  }
  return false
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: [...FAKE] })
  for (const k of Object.keys(calls) as (keyof typeof calls)[]) calls[k] = 0
})
afterEach(() => {
  vi.useRealTimers()
})

describe('PERF 10: the tick and the Inbox stop growing with history', () => {
  it('a tick later in the same day, with the history as it was, folds no aggregates, no insights and no drift check', async () => {
    await boot(YEARS.folded)
    expect.soft(await steady()).toBe(true)
    letLearnLook()
    const before = lastId()
    const was = { ...calls }
    await tickOnce()
    expect.soft(lastId()).toBe(before) // the tick posted nothing
    expect.soft(calls.aggregates - was.aggregates).toBe(0)
    expect.soft(calls.insights - was.insights).toBe(0)
    expect.soft(calls.drifts - was.drifts).toBe(0)
  }, 60_000)

  it('a tick later in the same day, with nothing new to offer, looks for no habit and no week shape again', async () => {
    await boot(YEARS.folded)
    expect.soft(await steady()).toBe(true)
    /* the premise: the last tick looked, and found nothing to offer */
    expect.soft(st().engine.lastFired['learn-offer']?.key).not.toBe(TODAY)
    expect.soft(st().engine.lastFired['scaffold-week']).toBeUndefined()
    letLearnLook()
    const was = { ...calls }
    await tickOnce()
    expect.soft(calls.detectTaskRules - was.detectTaskRules).toBe(0)
    expect.soft(calls.weekScaffold - was.weekScaffold).toBe(0)
  }, 60_000)

  it('the passes look again, and the day folds again, once what they read changes', async () => {
    await boot(YEARS.folded)
    expect.soft(await steady()).toBe(true)
    /* `same`: the other reads of the keys a change is for, each of which
       the change leaves as it was (the premise of a step for one read) */
    const looks = async (change: () => void, same?: () => Record<string, unknown>) => {
      const kept = same?.()
      change()
      if (same && kept)
        for (const [what, read] of Object.entries(same()))
          expect.soft(read === kept[what], `the premise: ${what} as it was`).toBe(true)
      letLearnLook()
      const was = { ...calls }
      await tickOnce()
      return {
        folds: calls.aggregates - was.aggregates,
        drifts: calls.drifts - was.drifts,
        habits: calls.detectTaskRules - was.detectTaskRules,
        shapes: calls.weekScaffold - was.weekScaffold,
      }
    }
    /* review round 2 (m1): a step for one read starts from a silent tick, so
       each pass's last look saw every other read as it stands. A tick can
       post a line after the learn pass looked (the engine runs after it),
       and the next look sees that chat whatever else its key reads */
    const silent = async () => {
      expect.soft(await steady(), 'the premise: the tick goes quiet').toBe(true)
      const { drifts, habits, shapes } = await looks(() => {})
      expect.soft({ drifts, habits, shapes }, 'the premise: a control tick looks at nothing').toEqual({
        drifts: 0,
        habits: 0,
        shapes: 0,
      })
    }
    /* a completion logged: every pass reads the history */
    const done: MemoryEvent = {
      id: 'ev-today',
      ts: st().nowMs,
      kind: 'completed',
      dayKey: TODAY,
      title: 'Walk',
      tag: 'health',
      plannedMin: 30,
      startMin: 8 * 60,
      endMin: 8 * 60 + 30,
    }
    const logged = await looks(() => useMew.setState({ memory: [...st().memory, done] }))
    expect.soft(logged.folds).toBeGreaterThan(0)
    expect.soft(logged.drifts).toBeGreaterThan(0)
    expect.soft(logged.habits).toBeGreaterThan(0)
    expect.soft(logged.shapes).toBeGreaterThan(0)
    /* a line in the chat: the learn pass reads what it has offered there */
    const said = await looks(() =>
      useMew.setState({
        chat: [...st().chat, { id: 'm-new', role: 'user', body: 'thanks', ts: st().nowMs }],
      })
    )
    expect.soft(said.habits).toBeGreaterThan(0)
    /* a meeting next week: the scaffold reads the coming week */
    const meeting: Block = {
      id: 'c-next',
      title: 'Sync',
      tag: 'work',
      dayKey: addDaysKey(TODAY, 7),
      startMin: 9 * 60,
      endMin: 9 * 60 + 30,
      protected: true,
      status: 'open',
      calendarRefs: [],
      estimateSource: 'user',
      external: { calId: 'cal-a', eventId: 'ev-next' },
    }
    const met = await looks(() => useMew.setState({ blocks: [...st().blocks, meeting] }))
    expect.soft(met.shapes).toBeGreaterThan(0)
    /* the next day: every pass, and the fold */
    const next = await looks(() => vi.setSystemTime(new Date(`${addDaysKey(TODAY, 1)}T10:00:00`)))
    expect.soft(next.folds).toBeGreaterThan(0)
    expect.soft(next.drifts).toBeGreaterThan(0)
    expect.soft(next.habits).toBeGreaterThan(0)
    expect.soft(next.shapes).toBeGreaterThan(0)
    /* the owner's hours: the scaffold reads them, and nothing else it reads
       moves with them */
    await silent()
    expect.soft(st().engine.lastFired['scaffold-week'], 'the premise: no week shape offered').toBe(
      undefined
    )
    const hours = await looks(
      () =>
        useMew.setState({
          settings: { ...st().settings, plannableHours: { startMin: 6 * 60, endMin: 20 * 60 } },
        }),
      () => {
        const s = st()
        return {
          'the history read through the rules': store.livedMemory(s),
          'the week': s.blocks,
          'the day': dayKey(new Date(s.nowMs)),
        }
      }
    )
    expect.soft(hours.shapes).toBeGreaterThan(0)
    /* the brain's rules. Ten of the year's rules are forgotten first, so a
       brain's rule has room in the rulebook (PREF_CAP), and the brain comes
       on; the passes look at what that leaves until the tick goes quiet */
    await looks(() => {
      const forgets = st()
        .memory.filter((e) => e.kind === 'preference' && /^topic /.test(e.pref?.match ?? ''))
        .slice(0, 10)
        .map((e, k): MemoryEvent => ({
          id: `forget-${k}`,
          ts: st().nowMs,
          kind: 'forgotten_pref',
          dayKey: dayKey(new Date(st().nowMs)),
          pref: e.pref,
        }))
      expect.soft(forgets.length, 'ten rules to forget').toBe(10)
      useMew.setState({
        memory: [...st().memory, ...forgets],
        settings: {
          ...st().settings,
          brainEnabled: true,
          brainUrl: 'http://127.0.0.1:9',
          brainToken: 'token',
        },
      })
    })
    expect.soft(await steady(), 'the premise: the tick goes quiet with the brain on').toBe(true)
    /* the records switch as the store reads it (this start's module) */
    const { brainRecordsOn } = await import('../brainSync')
    /* a brain's rule arrives: a time for the walk that every walk of the
       last two weeks is more than an hour from. With no rule naming a life
       tag, the history read through the rules stays the same array, so the
       brain's rules are the one read of the learn and drift keys that moves */
    engineSide.seen.length = 0
    const arrived = await looks(
      () =>
        store.setBrainPrefs([
          { kind: 'time-default', match: 'walk', value: 'starts 05:00', stated: 'walk at 5' },
        ]),
      () => {
        const s = st()
        return {
          memory: s.memory,
          'the chat': s.chat,
          'the records switch': brainRecordsOn(),
          'the history read through the rules': store.livedMemory(s),
          'the day': dayKey(new Date(s.nowMs)),
        }
      }
    )
    expect.soft(arrived.habits).toBeGreaterThan(0)
    expect.soft(arrived.drifts).toBeGreaterThan(0)
    const handed = engineSide.seen as TickInputs[]
    expect.soft(
      handed.some((t) => t.drifts?.some((d) => d.pref.match === 'walk')),
      'the tick hands the engine the brain’s rule as the last two weeks contradict it'
    ).toBe(true)
    /* the day alone: a week on, its turn made already (lastTickDay), so the
       tick logs nothing and lays no series. A day's turn can log (the rest
       it kept, the night's consolidation), so the next-day step above moves
       the history too; here every other read of the passes' keys stays */
    const weekOn = addDaysKey(TODAY, 7)
    await silent()
    const quiet = { memory: st().memory, lived: store.livedMemory(st()) }
    const dayAlone = await looks(
      () => {
        vi.setSystemTime(new Date(`${weekOn}T10:00:00`))
        useMew.setState({ lastTickDay: weekOn })
      },
      () => {
        const s = st()
        return {
          memory: s.memory,
          'the chat': s.chat,
          'the week': s.blocks,
          'the history read through the rules': store.livedMemory(s),
          'the owner’s hours': plannableOf(s.settings),
          'the brain’s rules': store.brainOn() ? store.brainPrefs : null,
          'the records switch': brainRecordsOn(),
        }
      }
    )
    expect.soft(
      st().memory === quiet.memory && store.livedMemory(st()) === quiet.lived,
      'the premise: the tick logged nothing'
    ).toBe(true)
    expect.soft(dayAlone.habits).toBeGreaterThan(0)
    expect.soft(dayAlone.drifts).toBeGreaterThan(0)
    expect.soft(dayAlone.shapes).toBeGreaterThan(0)
  }, 60_000)

  it('with every waiting item offered today, a tick runs no slot search', async () => {
    await boot(YEARS.folded)
    expect.soft(await steady()).toBe(true)
    expect.soft(st().captures.every((c) => c.status !== 'open' || c.lastOfferedDay === TODAY)).toBe(true)
    letLearnLook()
    const was = calls.fitOffers
    await tickOnce()
    expect.soft(calls.fitOffers - was).toBe(0)
  }, 60_000)

  it('the Inbox reads one list for what it reads: five keystrokes run no slot search', async () => {
    await boot(YEARS.folded)
    const first = st().inboxOffers()
    expect.soft(first.length).toBeGreaterThan(5)
    const was = calls.fitOffers
    /* InboxPage reads the list in its render, and the draft is the page's
       own state: each keystroke renders it again */
    for (let k = 0; k < 5; k++) expect.soft(st().inboxOffers()).toEqual(first)
    expect.soft(calls.fitOffers - was).toBe(0)
  }, 60_000)

  it('the list is made again when what it reads changes, and equals a list made fresh', async () => {
    await boot(YEARS.folded)
    /* a list made fresh: the same captures in a new array */
    const fresh = () => {
      useMew.setState({ captures: [...st().captures] })
      return st().inboxOffers()
    }
    let before = st().inboxOffers()
    expect.soft(before).toEqual(fresh())
    const firstOffer = () => st().inboxOffers()[0]
    const titleOf = (itemId: string) =>
      st()
        .captures.find((c) => c.id === itemId)!
        .title.toLowerCase()
    /* [what changes, the change, whether it moves the list for certain] */
    const changes: [string, () => void, boolean][] = [
      ['a week passes', () => useMew.setState({ nowMs: st().nowMs + 7 * 86_400_000 }), true],
      [
        'the clock reaches the first offer’s day, 15 minutes before it',
        () => {
          const o = firstOffer()
          const at = fromDayKey(o.dayKey)
          at.setMinutes(o.startMin - 15)
          useMew.setState({ nowMs: at.getTime() })
        },
        false,
      ],
      [
        'a minute later: the first offer’s start is no longer 15 minutes ahead',
        () => useMew.setState({ nowMs: st().nowMs + 60_000 }),
        true,
      ],
      [
        'a new item waits',
        () => {
          const item: Capture = {
            id: 'cap-new',
            title: 'Wash the car',
            createdAt: st().nowMs,
            status: 'open',
          }
          useMew.setState({ captures: [...st().captures, item] })
        },
        true,
      ],
      [
        'a block takes the first offer’s time',
        () => {
          const o = st().inboxOffers()[0]
          const b: Block = {
            id: 'b-new',
            title: 'Errand',
            tag: 'private',
            dayKey: o.dayKey,
            startMin: o.startMin,
            endMin: o.startMin + o.durationMin,
            protected: false,
            status: 'open',
            calendarRefs: [],
            estimateSource: 'user',
          }
          useMew.setState({ blocks: [...st().blocks, b] })
        },
        true,
      ],
      [
        'a rule names a time for the first offer’s item',
        () => {
          const title = titleOf(firstOffer().itemId)
          const rule: MemoryEvent = {
            id: 'rule-new',
            ts: st().nowMs,
            kind: 'preference',
            dayKey: dayKey(new Date(st().nowMs)),
            pref: {
              kind: 'time-default',
              match: title,
              value: 'starts 21:30',
              stated: 'starts 21:30',
              source: 'stated',
            },
          }
          useMew.setState({ memory: [...st().memory, rule] })
        },
        true,
      ],
      [
        /* the year's 40 rules and the one above fill the rulebook's cap
           (PREF_CAP), and a brain’s rule joins only below it */
        'ten of the year’s rules are forgotten, so a brain’s rule has room in the rulebook',
        () => {
          const forgets = st()
            .memory.filter((e) => e.kind === 'preference' && /^topic /.test(e.pref?.match ?? ''))
            .slice(0, 10)
            .map((e, k): MemoryEvent => ({
              id: `forget-${k}`,
              ts: st().nowMs,
              kind: 'forgotten_pref',
              dayKey: dayKey(new Date(st().nowMs)),
              pref: e.pref,
            }))
          expect.soft(forgets.length, 'ten rules to forget').toBe(10)
          useMew.setState({ memory: [...st().memory, ...forgets] })
        },
        false,
      ],
      [
        'a brain comes on, and its rules name a time for the first offer’s item',
        () => {
          const title = titleOf(firstOffer().itemId)
          useMew.setState({
            settings: {
              ...st().settings,
              brainEnabled: true,
              brainUrl: 'http://127.0.0.1:9',
              brainToken: 'token',
            },
          })
          store.setBrainPrefs([
            { kind: 'time-default', match: title, value: 'starts 20:00', stated: 'starts 20:00' },
          ])
        },
        true,
      ],
      [
        'the energy gear goes off',
        () => useMew.setState({ settings: { ...st().settings, energyFit: 'off' } }),
        true,
      ],
      [
        'the owner’s hours move to the early morning',
        () =>
          useMew.setState({
            settings: { ...st().settings, plannableHours: { startMin: 6 * 60, endMin: 9 * 60 } },
          }),
        true,
      ],
      [
        'an item waits with a standing time of its own, late in the evening',
        () => {
          const item: Capture = {
            id: 'cap-late',
            title: 'Call the bank',
            createdAt: st().nowMs,
            status: 'open',
          }
          const rule: MemoryEvent = {
            id: 'rule-late',
            ts: st().nowMs,
            kind: 'preference',
            dayKey: dayKey(new Date(st().nowMs)),
            pref: {
              kind: 'time-default',
              match: 'call the bank',
              value: 'starts 22:30',
              stated: 'starts 22:30',
              source: 'stated',
            },
          }
          useMew.setState({ captures: [...st().captures, item], memory: [...st().memory, rule] })
        },
        false,
      ],
      [
        'a meeting starts as that time ends, on the day it is offered',
        () => {
          const o = st()
            .inboxOffers()
            .find((x) => x.itemId === 'cap-late')
          expect.soft(o?.startMin, 'the premise: the item is offered at its standing time').toBe(
            22 * 60 + 30
          )
          if (!o) return
          const meeting: Block = {
            id: 'c-buffer',
            title: 'Sync',
            tag: 'work',
            dayKey: o.dayKey,
            startMin: o.startMin + o.durationMin,
            endMin: o.startMin + o.durationMin + 30,
            protected: true,
            status: 'open',
            calendarRefs: [],
            estimateSource: 'user',
            external: { calId: 'cal-a', eventId: 'ev-buffer' },
          }
          useMew.setState({ blocks: [...st().blocks, meeting] })
        },
        false,
      ],
      [
        /* the buffer holds the 15 minutes before the meeting, so the
           item's 22:30 is clear on a later day */
        'the meeting buffer grows to 15 minutes',
        () => useMew.setState({ settings: { ...st().settings, meetingBufferMin: 15 } }),
        true,
      ],
    ]
    for (const [what, change, moves] of changes) {
      change()
      const after = st().inboxOffers()
      /* the premise: this change moves the list */
      if (moves) expect.soft(JSON.stringify(after) === JSON.stringify(before), what).toBe(false)
      expect.soft(after, what).toEqual(fresh())
      before = after
    }
  }, 60_000)

  it('the list is made again when the planner’s rule reader comes in, and equals a list made fresh', async () => {
    /* the planner's rule reader, held back at this start: a mock of its
       own, since a hoisted mock's module outlives the reset of each start.
       The rest of the planner is in, so the start runs as it always does,
       and the list reads the reader alone (store.ts reads it there only) */
    const reader = { in: false }
    vi.doMock('../../domain/dayProposal', async (importOriginal) => {
      const real = await importOriginal<typeof import('../../domain/dayProposal')>()
      return {
        ...real,
        get asPlannerPrefs() {
          return reader.in ? real.asPlannerPrefs : undefined
        },
      }
    })
    try {
      /* a standing time for one waiting item: a time and a length the owner
         gave it, and that it stays put. A block holds that time on every day
         of the fit's horizon, so the item's own time finds no clear day; the
         reader makes that time an anchor, and the list places the item by
         it. With no reader, nothing in the rulebook speaks for the item */
      const year = YEARS.folded
      const item = year.captures.find((c) => c.title === 'Fix the shelf')!
      const match = item.title.toLowerCase()
      const said = (k: number, kind: PrefPayload['kind'], value: string): MemoryEvent => ({
        id: `rule-standing-${k}`,
        ts: YEAR_NOW.getTime() - 1000 + k,
        kind: 'preference',
        dayKey: TODAY,
        pref: { kind, match, value, stated: value, source: 'stated' },
      })
      const holds = Array.from({ length: 15 }, (_, k): Block => ({
        id: `hold-${k}`,
        title: 'Held',
        tag: 'private',
        dayKey: addDaysKey(TODAY, k),
        startMin: 14 * 60,
        endMin: 15 * 60,
        protected: false,
        status: 'open',
        calendarRefs: [],
        estimateSource: 'user',
      }))
      await boot({
        ...year,
        memory: [
          ...year.memory,
          said(0, 'time-default', 'starts 14:00'),
          said(1, 'duration-default', '60m'),
          said(2, 'flexibility', 'stays put'),
        ],
        blocks: [...year.blocks, ...holds],
      })
      expect.soft(store.dayPlanner !== null, 'the premise: the planner is in').toBe(true)
      expect.soft(store.dayPlanner?.asPlannerPrefs === undefined, 'the premise: its reader is out').toBe(
        true
      )
      const before = st().inboxOffers()
      expect.soft(
        before.some((o) => o.itemId === item.id),
        'the premise: the item is offered'
      ).toBe(true)
      /* what the list reads, the reader aside */
      const reads = () => {
        const s = st()
        const now = new Date(s.nowMs)
        return {
          'the items': s.captures,
          'the week': s.blocks,
          memory: s.memory,
          'the energy gear': s.settings.energyFit,
          'the owner’s hours': plannableOf(s.settings),
          'the meeting buffer': s.settings.meetingBufferMin,
          'the brain’s rules': store.brainOn() ? store.brainPrefs : null,
          'the records switch': s.settings.brainRecords,
          'the day': dayKey(now),
          'the minute': minOfDay(now),
        }
      }
      const was = reads()
      reader.in = true
      expect.soft(store.dayPlanner?.asPlannerPrefs !== undefined, 'the reader is in').toBe(true)
      /* the premise: only the reader came in */
      for (const [what, read] of Object.entries(reads()))
        expect.soft(read === was[what as keyof typeof was], `${what} as it was`).toBe(true)
      const after = st().inboxOffers()
      expect.soft(JSON.stringify(after) === JSON.stringify(before), 'the reader moves the list').toBe(
        false
      )
      useMew.setState({ captures: [...st().captures] })
      expect.soft(after).toEqual(st().inboxOffers())
    } finally {
      vi.doUnmock('../../domain/dayProposal')
    }
  }, 60_000)

  it('what the tick hands the engine is what the engine would read itself, as it is, after the history changes, and a week on', async () => {
    await boot(YEARS.folded)
    expect.soft(await steady()).toBe(true)
    const done: MemoryEvent = {
      id: 'ev-handed',
      ts: st().nowMs,
      kind: 'completed',
      dayKey: TODAY,
      title: 'Reading',
      tag: 'private',
      plannedMin: 45,
      startMin: 9 * 60,
      endMin: 9 * 60 + 45,
    }
    /* yesterday's rest, logged late as skipped: the day's aggregates read
       it (the rest kept in the last seven days), where they leave today */
    const restLate: MemoryEvent = {
      id: 'ev-rest-late',
      ts: st().nowMs,
      kind: 'rest_skipped',
      dayKey: addDaysKey(TODAY, -1),
    }
    /* a week on, its turn made already (lastTickDay): the tick logs
       nothing, so the day is the one read of the fold that moves */
    const weekOn = addDaysKey(TODAY, 7)
    const rounds: [string, () => void, 'history' | 'day' | null][] = [
      ['as it is', () => {}, null],
      [
        'a completion today, and yesterday’s rest logged late',
        () => useMew.setState({ memory: [...st().memory, done, restLate] }),
        'history',
      ],
      [
        'a week on, the history as it was',
        () => {
          vi.setSystemTime(new Date(`${weekOn}T10:00:00`))
          useMew.setState({ lastTickDay: weekOn })
        },
        'day',
      ],
    ]
    for (const [what, change, moves] of rounds) {
      const was = { lived: store.livedMemory(st()), now: new Date(st().nowMs) }
      const read = (lived: MemoryEvent[], now: Date) => JSON.stringify(aggregates(lived, now))
      change()
      engineSide.seen.length = 0
      await tickOnce()
      const handed = engineSide.seen as TickInputs[]
      expect.soft(handed.length, `${what}: the tick ran its engine`).toBeGreaterThan(0)
      /* the premise: what moved, the fold reads otherwise */
      if (moves === 'history')
        expect.soft(
          read(store.livedMemory(st()), was.now) === read(was.lived, was.now),
          `${what}: the premise, the day's aggregates move`
        ).toBe(false)
      if (moves === 'day') {
        expect.soft(
          handed.every((t) => t.events === was.lived),
          `${what}: the premise, the history as it was`
        ).toBe(true)
        expect.soft(
          read(was.lived, new Date(handed[0].nowMs)) === read(was.lived, was.now),
          `${what}: the premise, the aggregates move with the day`
        ).toBe(false)
      }
      for (const t of handed) {
        const now = new Date(t.nowMs)
        const events = t.events ?? []
        expect.soft(t.agg, what).toEqual(aggregates(events, now))
        expect.soft(t.insights, what).toEqual(computeInsights(events, aggregates(events, now), now))
        expect.soft(t.drifts, what).toEqual(prefContradictions(t.prefs ?? [], events, now))
      }
    }
  }, 60_000)

  it('the tick offers the item the whole list offers first among those still waiting', async () => {
    await boot(YEARS.folded)
    /* half the items were offered earlier today */
    useMew.setState({
      captures: st().captures.map((c, i) => (i % 2 ? { ...c, lastOfferedDay: TODAY } : c)),
    })
    const waiting = new Set(
      st()
        .captures.filter((c) => c.lastOfferedDay !== TODAY)
        .map((c) => c.id)
    )
    useMew.setState((s) => ({
      engine: {
        ...s.engine,
        lastFired: { ...s.engine.lastFired, 'learn-offer': { ts: s.nowMs, key: TODAY } },
      },
    }))
    vi.setSystemTime(Date.now() + 5_000)
    useMew.setState({ nowMs: Date.now() })
    const expected = st()
      .inboxOffers()
      .find((o) => waiting.has(o.itemId))!
    st().tick()
    await flush()
    const offer = [...st().chat].reverse().find((m) => m.nudgeType === 'inbox-offer')
    expect.soft(offer?.payload).toEqual({
      captureId: expected.itemId,
      dayKey: expected.dayKey,
      startMin: expected.startMin,
      durationMin: expected.durationMin,
    })
  }, 60_000)

  it('logs the tick and an Inbox keystroke on the year, RAW and FOLDED (no time asserted)', async () => {
    const lines: string[] = []
    const median = (ms: number[]) => [...ms].sort((a, b) => a - b)[ms.length >> 1].toFixed(2)
    for (const shape of ['raw', 'folded'] as const) {
      await boot(YEARS[shape])
      const quiet = await steady()
      /* a tick while the learn pass still looks (every tick of a day that
         has nothing new to offer), then a tick once today's offer is made.
         AS BEFORE, in turn with each: the same tick with the history and
         the items in new arrays, made outside the timing (and the history
         read through the rules made for them, as the store keeps it), so
         every read is made again, as each tick made it before the day's
         one fold and the passes' memos; and the whole Inbox list, which
         each tick's inbox pass made before while an item was open */
      const missed = () => {
        useMew.setState({ memory: [...st().memory], captures: [...st().captures] })
        store.livedMemory(st())
      }
      const ticks = { looking: [] as number[], offered: [] as number[] }
      const before = { looking: [] as number[], offered: [] as number[] }
      const timeTick = async (into: number[], again: boolean) => {
        if (again) missed()
        vi.setSystemTime(Date.now() + 5_000)
        let t = performance.now()
        st().tick()
        let ms = performance.now() - t
        if (again) {
          t = performance.now()
          st().inboxOffers()
          ms += performance.now() - t
        }
        into.push(ms)
        await flush()
      }
      const learnSpent = () =>
        useMew.setState((s) => ({
          engine: {
            ...s.engine,
            lastFired: { ...s.engine.lastFired, 'learn-offer': { ts: s.nowMs, key: TODAY } },
          },
        }))
      for (let i = 0; i < 11; i++) {
        for (const again of [true, false]) {
          letLearnLook()
          await timeTick(again ? before.looking : ticks.looking, again)
          learnSpent()
          await timeTick(again ? before.offered : ticks.offered, again)
        }
      }
      /* a keystroke: the Inbox renders with nothing it reads changed; AS
         BEFORE, in turn, the same read with the items in a new array */
      st().inboxOffers()
      const keys: number[] = []
      const keysBefore: number[] = []
      for (let i = 0; i < 11; i++) {
        useMew.setState({ captures: [...st().captures] })
        let t = performance.now()
        st().inboxOffers()
        keysBefore.push(performance.now() - t)
        t = performance.now()
        st().inboxOffers()
        keys.push(performance.now() - t)
      }
      /* what each tick reads again: the standing rules and which of them
         the last two weeks contradict (the engine's drift check) */
      const s = st()
      const lived = store.livedMemory(s)
      const now = new Date(s.nowMs)
      const prefs = store.activePrefsFrom(s.memory, null)
      const reads = { rules: [] as number[], drifts: [] as number[] }
      for (let i = 0; i < 11; i++) {
        let t = performance.now()
        store.activePrefsFrom(s.memory, null)
        reads.rules.push(performance.now() - t)
        t = performance.now()
        prefContradictions(prefs, lived, now)
        reads.drifts.push(performance.now() - t)
      }
      lines.push(
        `PERF10 store, ${shape} year (${s.blocks.length} blocks, ${s.memory.length} events, ${s.chat.length} chat, ${s.captures.length} items; quiet ${quiet}): tick while the learn pass looks ${median(ticks.looking)} ms (as before ${median(before.looking)} ms), tick after today's offer ${median(ticks.offered)} ms (as before ${median(before.offered)} ms), Inbox keystroke ${median(keys)} ms (as before ${median(keysBefore)} ms); of each tick, the standing rules ${median(reads.rules)} ms and their drift check ${median(reads.drifts)} ms (${prefs.length} rules) (median of 11, in turn, this CI runner)`
      )
    }
    console.log(lines.join('\n'))
    expect.soft(lines).toHaveLength(2)
  }, 120_000)
})
