/* Task 256 (7): a weekly series made in plain talk ("team sync tuesdays
   10:00") is blocks, not a rule, and both answers about the owner's rules
   name it in one line, as blocks that repeat: "what are my rules" and the
   spoken memory console ("what do you know about me?"). Through the real
   store, keyless. Neutral fixtures. Rows red first; the guards hold on the
   head. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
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

import { makeExecutor, standingRulebook, useMew } from '../store'
import { runTool } from '../../adapters/model/tools'
import { rule } from '../../domain/__tests__/referenceDay'
import { budgetText, priorityPref } from '../../domain/planPrefs'
import type { MemoryEvent, PrefPayload, PrefSpec } from '../../domain/types'

const pristine = useMew.getState()
const TUE = (h: number, m = 0) => new Date(2026, 5, 9, h, m) // Tuesday, June 9

const boot = async () => {
  vi.setSystemTime(TUE(9))
  await freshStore(useMew, { at: TUE(9), memory: [], blocks: [], pristine })
}
const flush = () => settle((ms) => vi.advanceTimersByTime(ms))
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await vi.dynamicImportSettled()
  await flush()
}
const receipt = () =>
  useMew
    .getState()
    .chat.filter((m) => m.role === 'mew')
    .at(-1)!.body
const series = () =>
  new Set(useMew.getState().blocks.flatMap((b) => (b.recurringBlockId ? [b.recurringBlockId] : [])))

const RULES_LINE = 'Repeating blocks: team sync each Tuesday at 10:00'
const CONSOLE_LINE = '• repeating blocks: team sync each Tuesday at 10:00'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 256 (7): a series made in plain talk is named among the owner’s rules', () => {
  for (const plain of ['team sync tuesdays 10:00', 'add team sync every tuesday at 10:00'])
    it(`after "${plain}", "what are my rules" names it in one line`, async () => {
      await boot()
      await say(plain)
      expect(series().size, 'SPEC: the line made one series').toBe(1)
      await say('what are my rules')
      expect(receipt()).toBe(`Your rules, by kind:\n${RULES_LINE}`)
    })

  it('"what do you know about me?" names it in one line', async () => {
    await boot()
    await say('team sync tuesdays 10:00')
    await say('what do you know about me?')
    expect(receipt().split('\n')).toContain(CONSOLE_LINE)
  })

  it('beside a rule, the rule keeps its group and the series follows', async () => {
    await boot()
    await say('remember that paperwork is always at 20:30')
    await say('team sync tuesdays 10:00')
    await say('what are my rules')
    expect(receipt().split('\n')).toEqual([
      'Your rules, by kind:',
      'Fixed times: paperwork → starts 20:30',
      RULES_LINE,
    ])
  })

  it('(guard) a one-off block is no series, and neither answer names it', async () => {
    await boot()
    await say('add team sync tuesday at 10:00')
    expect(series().size, 'SPEC: no series').toBe(0)
    await say('what are my rules')
    expect(receipt()).not.toMatch(/team sync/i)
    await say('what do you know about me?')
    expect(receipt()).not.toMatch(/team sync/i)
  })

  it('(guard) a rulebook with no series answers as before', async () => {
    await boot()
    await say('remember that paperwork is always at 20:30')
    await say('what are my rules')
    expect(receipt()).toBe('Your rules, by kind:\nFixed times: paperwork → starts 20:30')
  })
})

/* 8a, through the store: a bare "plan my week" goes to the week engine when
   the rulebook holds something it places (rules.ts shapesTheWeek), a budget
   among them; a budget kept with words only is one, as its spec'd twin is */
describe('task 256 (8a): "plan my week" reads a budget kept with words only', () => {
  const FITNESS = rule('budget', 'fitness', { t: 'budget', unit: 'count', floor: 3 })
  const twin = (p: PrefPayload): PrefPayload => {
    const { spec, ...rest } = p
    return { ...rest, value: budgetText(spec as Extract<PrefSpec, { t: 'budget' }>) }
  }
  const taught = (pref: PrefPayload): MemoryEvent[] => [
    { id: 'p0', ts: TUE(8).getTime(), kind: 'preference', dayKey: '2026-06-09', pref },
  ]
  /** the week's offer to "plan my week": each option's fitness places */
  const weekOffer = async (pref: PrefPayload) => {
    vi.setSystemTime(TUE(9))
    await freshStore(useMew, { at: TUE(9), memory: taught(pref), blocks: [], pristine })
    await say('plan my week')
    return useMew
      .getState()
      .chat.filter((m) => m.scenarios?.some((sc) => sc.week))
      .map((m) =>
        m.scenarios!.map((sc) =>
          sc.places.filter((x) => /^fitness$/i.test(x.title)).map((x) => [x.dayOffset, x.startMin])
        )
      )
  }

  it('the week engine offers the same fitness sessions for the twin', async () => {
    const kept = await weekOffer(FITNESS)
    expect(kept.flat(2).length, 'SPEC: the spec’d budget is offered sessions').toBeGreaterThan(0)
    expect(await weekOffer(twin(FITNESS))).toEqual(kept)
  })
})

/* 8c, the lists (ruling): "what are my priorities" names a priority kept
   with words only, at the rank its words read, the newer first on one rank */
describe('task 256 (8c): "what are my priorities" names a priority kept with words only', () => {
  const kept = (...prefs: PrefPayload[]): MemoryEvent[] =>
    prefs.map((pref, i) => ({
      id: `p${i}`,
      ts: TUE(8, i).getTime(),
      kind: 'preference',
      dayKey: '2026-06-09',
      pref,
    }))
  const PAPERWORK = priorityPref('paperwork', 1, 'paperwork first')
  const asked = async (memory: MemoryEvent[]) => {
    vi.setSystemTime(TUE(9))
    await freshStore(useMew, { at: TUE(9), memory, blocks: [], pristine })
    await say('what are my priorities?')
    return receipt()
  }

  it('"gym matters most", kept after paperwork at 1, is named first', async () => {
    const gym: PrefPayload = {
      kind: 'priority',
      match: 'gym',
      value: 'matters most',
      stated: 'gym matters most',
    }
    expect(await asked(kept(PAPERWORK, gym))).toBe(
      'Your priorities, in order: 1 gym · 2 paperwork.'
    )
  })

  it('(guard) numbered priorities answer as before', async () => {
    expect(await asked(kept(PAPERWORK))).toBe('Your priorities, in order: 1 paperwork.')
  })

  /* review G3 (ruling): kept alone, words that deny the lead rank nothing */
  const OPEN = `Your priorities are open. Say "priorities: fitness, paperwork, work" and I'll keep that order.`
  const said = (value: string): PrefPayload => ({
    kind: 'priority',
    match: 'gym',
    value,
    stated: `gym ${value}`,
  })

  it.each(['is not my top priority', 'no longer matters most', 'matters least'])(
    '"gym %s", kept alone, is no ranked priority',
    async (value) => {
      expect(await asked(kept(said(value)))).toBe(OPEN)
    }
  )

  it('(guard) "gym is a priority", kept alone, is named first', async () => {
    expect(await asked(kept(said('is a priority')))).toBe('Your priorities, in order: 1 gym.')
  })

  /* a change to the order reads the same list: the rule kept with words
     only has its place in it, and is numbered there */
  const READING = priorityPref('reading', 2, 'reading second')
  const GYM: PrefPayload = {
    kind: 'priority',
    match: 'gym',
    value: 'matters most',
    stated: 'gym matters most',
  }

  it('"put reading first" puts reading over gym, and gym keeps its place before paperwork', async () => {
    vi.setSystemTime(TUE(9))
    await freshStore(useMew, {
      at: TUE(9),
      memory: kept(PAPERWORK, READING, GYM),
      blocks: [],
      pristine,
    })
    await say('put reading first')
    await say('what are my priorities?')
    expect(receipt()).toBe('Your priorities, in order: 1 reading · 2 gym · 3 paperwork.')
  })

  it('a whole new list leaves gym out when it names it nowhere', async () => {
    vi.setSystemTime(TUE(9))
    await freshStore(useMew, {
      at: TUE(9),
      memory: kept(PAPERWORK, READING, GYM),
      blocks: [],
      pristine,
    })
    await say('priorities: reading, paperwork')
    const left = standingRulebook(useMew.getState()).prefs.filter((p) => p.kind === 'priority')
    expect(left.map((p) => p.match).sort()).toEqual(['paperwork', 'reading'])
  })

  it('a whole new list also lets an unranked priority go, and keeps another kind of rule', async () => {
    const other: PrefPayload = {
      kind: 'budget',
      match: 'fitness',
      value: 'when I can',
      stated: 'fitness when I can',
    }
    await freshStore(useMew, {
      at: TUE(9),
      memory: kept(said('is not my top priority'), other),
      blocks: [],
      pristine,
    })
    await say('priorities: reading, paperwork')
    await say('what are my priorities?')
    expect(receipt()).toBe('Your priorities, in order: 1 reading · 2 paperwork.')
    const left = standingRulebook(useMew.getState()).prefs
    expect(left.some((p) => p.kind === 'priority' && p.match === 'gym')).toBe(false)
    expect(left).toContainEqual(other)
  })

  const worded: PrefPayload = {
    kind: 'priority',
    match: 'reading',
    value: 'matters most',
    stated: 'reading matters most',
  }
  const unranked = said('is not my top priority')
  const gymStays = () => {
    const left = standingRulebook(useMew.getState()).prefs
    expect(left).toContainEqual(unranked)
  }

  it('a move keeps an unranked priority and does not name it as removed', async () => {
    await freshStore(useMew, {
      at: TUE(9),
      memory: kept(worded, unranked),
      blocks: [],
      pristine,
    })
    await say('put reading first')
    gymStays()
    expect(receipt()).not.toMatch(/came off the list/i)
  })

  it('a model reorder also keeps an unranked priority', async () => {
    await freshStore(useMew, {
      at: TUE(9),
      memory: kept(worded, unranked),
      blocks: [],
      pristine,
    })
    const exec = await makeExecutor()
    const out = await runTool(
      'remember',
      { kind: 'priority', match: 'reading', value: 'priority 1', spec: { rank: 1 } },
      exec
    )
    gymStays()
    expect(out).not.toMatch(/came off the list/i)
  })
})
