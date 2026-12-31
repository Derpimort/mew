/* PERF 10 (task 123), through the real store on one synthetic year
   (domain/__tests__/perfYear.ts): the 5-second tick and the Inbox's offers
   stop growing with history.

   1. A tick later in the same day, with the history as it was, folds no
      aggregates and no insights: the day's one fold serves it.
   2. A tick later in the same day, with nothing new to offer, looks for no
      habit (the learn pass) and no week shape (the scaffold pass) again: a
      pass that found nothing looks again once what it reads has changed.
   3. With every waiting item offered today, a tick runs no slot search.
   4. The Inbox's list is made once for what it reads: the page reads it in
      its render (InboxPage.tsx), so a keystroke runs no slot search.
   Guards: the passes look again, and the day folds again, once the history,
   the chat, the week or the day changes; the list is made again when the
   clock, the inbox, the week, the rules or the owner's hours change, and
   equals a list made fresh; the tick offers the item the whole list offers
   first.

   The last test logs the tick and a keystroke's medians on this runner, RAW
   and FOLDED; they are this runner's numbers, and nothing asserts a time.
   Neutral fixtures: Tuesday 2026-12-29, 10:00. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { perfYear, YEAR_CALENDARS, YEAR_NOW, type PerfYear } from '../../domain/__tests__/perfYear'
import { prefContradictions } from '../../domain/insights'
import { addDaysKey, dayKey } from '../../domain/time'
import type { Block, Capture, MemoryEvent } from '../../domain/types'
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
  it('a tick later in the same day, with the history as it was, folds no aggregates and no insights', async () => {
    await boot(YEARS.folded)
    expect(await steady()).toBe(true)
    letLearnLook()
    const before = lastId()
    const was = { ...calls }
    await tickOnce()
    expect(lastId()).toBe(before) // the tick posted nothing
    expect.soft(calls.aggregates - was.aggregates).toBe(0)
    expect.soft(calls.insights - was.insights).toBe(0)
  }, 60_000)

  it('a tick later in the same day, with nothing new to offer, looks for no habit and no week shape again', async () => {
    await boot(YEARS.folded)
    expect(await steady()).toBe(true)
    /* the premise: the last tick looked, and found nothing to offer */
    expect(st().engine.lastFired['learn-offer']?.key).not.toBe(TODAY)
    expect(st().engine.lastFired['scaffold-week']).toBeUndefined()
    letLearnLook()
    const was = { ...calls }
    await tickOnce()
    expect.soft(calls.detectTaskRules - was.detectTaskRules).toBe(0)
    expect.soft(calls.weekScaffold - was.weekScaffold).toBe(0)
  }, 60_000)

  it('the passes look again, and the day folds again, once what they read changes', async () => {
    await boot(YEARS.folded)
    expect(await steady()).toBe(true)
    const looks = async (change: () => void) => {
      change()
      letLearnLook()
      const was = { ...calls }
      await tickOnce()
      return {
        folds: calls.aggregates - was.aggregates,
        habits: calls.detectTaskRules - was.detectTaskRules,
        shapes: calls.weekScaffold - was.weekScaffold,
      }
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
    expect(logged.folds).toBeGreaterThan(0)
    expect(logged.habits).toBeGreaterThan(0)
    expect(logged.shapes).toBeGreaterThan(0)
    /* a line in the chat: the learn pass reads what it has offered there */
    const said = await looks(() =>
      useMew.setState({
        chat: [...st().chat, { id: 'm-new', role: 'user', body: 'thanks', ts: st().nowMs }],
      })
    )
    expect(said.habits).toBeGreaterThan(0)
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
    expect(met.shapes).toBeGreaterThan(0)
    /* the next day: every pass, and the fold */
    const next = await looks(() => vi.setSystemTime(new Date(`${addDaysKey(TODAY, 1)}T10:00:00`)))
    expect(next.folds).toBeGreaterThan(0)
    expect(next.habits).toBeGreaterThan(0)
    expect(next.shapes).toBeGreaterThan(0)
  }, 60_000)

  it('with every waiting item offered today, a tick runs no slot search', async () => {
    await boot(YEARS.folded)
    expect(await steady()).toBe(true)
    expect(st().captures.every((c) => c.status !== 'open' || c.lastOfferedDay === TODAY)).toBe(true)
    letLearnLook()
    const was = calls.fitOffers
    await tickOnce()
    expect(calls.fitOffers - was).toBe(0)
  }, 60_000)

  it('the Inbox reads one list for what it reads: five keystrokes run no slot search', async () => {
    await boot(YEARS.folded)
    const first = st().inboxOffers()
    expect(first.length).toBeGreaterThan(5)
    const was = calls.fitOffers
    /* InboxPage reads the list in its render, and the draft is the page's
       own state: each keystroke renders it again */
    for (let k = 0; k < 5; k++) expect(st().inboxOffers()).toEqual(first)
    expect(calls.fitOffers - was).toBe(0)
  }, 60_000)

  it('the list is made again when what it reads changes, and equals a list made fresh', async () => {
    await boot(YEARS.folded)
    /* a list made fresh: the same captures in a new array */
    const fresh = () => {
      useMew.setState({ captures: [...st().captures] })
      return st().inboxOffers()
    }
    let before = st().inboxOffers()
    expect(before).toEqual(fresh())
    const changes: [string, () => void][] = [
      ['a week passes', () => useMew.setState({ nowMs: st().nowMs + 7 * 86_400_000 })],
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
      ],
      [
        'a rule names a time for the first offer’s item',
        () => {
          const o = st().inboxOffers()[0]
          const title = st()
            .captures.find((c) => c.id === o.itemId)!
            .title.toLowerCase()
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
      ],
      [
        'the owner’s hours move to the early morning',
        () =>
          useMew.setState({
            settings: { ...st().settings, plannableHours: { startMin: 6 * 60, endMin: 9 * 60 } },
          }),
      ],
    ]
    for (const [what, change] of changes) {
      change()
      const after = st().inboxOffers()
      /* the premise: this change moves the list */
      expect(JSON.stringify(after) === JSON.stringify(before), what).toBe(false)
      expect(after, what).toEqual(fresh())
      before = after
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
    expect(offer?.payload).toEqual({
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
         has nothing new to offer), then a tick once today's offer is made */
      const looking: number[] = []
      const offered: number[] = []
      for (let i = 0; i < 11; i++) {
        letLearnLook()
        vi.setSystemTime(Date.now() + 5_000)
        let t = performance.now()
        st().tick()
        looking.push(performance.now() - t)
        await flush()
        useMew.setState((s) => ({
          engine: {
            ...s.engine,
            lastFired: { ...s.engine.lastFired, 'learn-offer': { ts: s.nowMs, key: TODAY } },
          },
        }))
        vi.setSystemTime(Date.now() + 5_000)
        t = performance.now()
        st().tick()
        offered.push(performance.now() - t)
        await flush()
      }
      /* a keystroke: the Inbox renders with nothing it reads changed */
      st().inboxOffers()
      const keys: number[] = []
      for (let i = 0; i < 11; i++) {
        const t = performance.now()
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
        `PERF10 store, ${shape} year (${s.blocks.length} blocks, ${s.memory.length} events, ${s.chat.length} chat, ${s.captures.length} items; quiet ${quiet}): tick while the learn pass looks ${median(looking)} ms, tick after today's offer ${median(offered)} ms, Inbox keystroke ${median(keys)} ms; of each tick, the standing rules ${median(reads.rules)} ms and their drift check ${median(reads.drifts)} ms (${prefs.length} rules) (median of 11, this CI runner)`
      )
    }
    console.log(lines.join('\n'))
    expect(lines).toHaveLength(2)
  }, 120_000)
})
