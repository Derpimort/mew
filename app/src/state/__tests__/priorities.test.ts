/* PLANNER slice 2, through the REAL store: priorities and the day's shapes
   by talk — set, show, reorder, forget — kept in the same preference memory as
   every standing rule, with the brain off. Each change is one undo step. The
   remember tool carries the planner's spec and an op to forget, and a pref
   page carries the spec through the brain as-is. Keyless; storeHarness fakes
   the adapters. Fixtures use the neutral scenario. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Insights } from '../../domain/insights'
import type { MemoryEvent, PrefPayload } from '../../domain/types'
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

import { activePrefsFrom, makeExecutor, prefLinesFrom, standingRulebook, useMew } from '../store'
import { runTool } from '../../adapters/model/tools'
import { contextBlock, type WeekContext } from '../../adapters/model/types'
import { parsePrefBody, prefPage } from '../../adapters/brain/senses'
import { memoryConsole } from '../../domain/console'
import { PREF_CAP } from '../../domain/prefMerge'
import {
  PLANNER_KINDS,
  parseBudget,
  parseFlex,
  plannerContextLines,
  priorityOrder,
  priorityPref,
} from '../../domain/planPrefs'

const pristine = useMew.getState()
const TUE = new Date(2026, 5, 9, 9, 0) // Tuesday, June 9, 09:00

const boot = async (memory: MemoryEvent[] = []) => {
  vi.setSystemTime(TUE)
  await freshStore(useMew, {
    at: TUE,
    memory,
    settings: { sustenance: 'off' },
    pristine,
  })
}
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await settle((ms) => vi.advanceTimersByTime(ms))
}
const rulebook = () => standingRulebook(useMew.getState()).prefs
const order = () => priorityOrder(rulebook())
const lastMew = () =>
  useMew
    .getState()
    .chat.filter((m) => m.role === 'mew')
    .at(-1)!.body
const priorityEvents = () =>
  useMew.getState().memory.filter((e) => e.kind === 'preference' && e.pref?.kind === 'priority')

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('PLANNER slice 2 — priorities by talk', () => {
  it("'priorities: fitness, paperwork, work' stores ranks 1-3 with the brain off", async () => {
    await boot()
    expect(useMew.getState().brainPrefs).toBeNull()
    await say('priorities: fitness, paperwork, work')
    expect(lastMew()).toBe('Priorities set — 1 fitness · 2 paperwork · 3 work.')
    expect(priorityEvents().map((e) => [e.pref!.match, e.pref!.spec, e.pref!.source])).toEqual([
      ['fitness', { t: 'priority', rank: 1 }, 'stated'],
      ['paperwork', { t: 'priority', rank: 2 }, 'stated'],
      ['work', { t: 'priority', rank: 3 }, 'stated'],
    ])
    expect(priorityEvents()[0].pref!.stated).toBe('priorities: fitness, paperwork, work')
    expect(order()).toEqual(['fitness', 'paperwork', 'work'])
  })

  it("'put paperwork first' reorders", async () => {
    await boot()
    await say('priorities: fitness, paperwork, work')
    const before = priorityEvents().length
    await say('put paperwork first')
    expect(order()).toEqual(['paperwork', 'fitness', 'work'])
    /* one set per rank that changes: work keeps 3 and is left alone */
    expect(
      priorityEvents()
        .slice(before)
        .map((e) => [e.pref!.match, e.pref!.value])
    ).toEqual([
      ['paperwork', 'priority 1'],
      ['fitness', 'priority 2'],
    ])
    /* every change to the order carries its undo (task 73) */
    expect(lastMew()).toBe(
      'Priorities set — 1 paperwork · 2 fitness · 3 work. "Undo that" puts them back as they were.'
    )
  })

  it('"what are my priorities?" lists them in rank order', async () => {
    await boot()
    await say('what are my priorities?')
    expect(lastMew()).toBe(
      `Your priorities are open. Say "priorities: fitness, paperwork, work" and I'll keep that order.`
    )
    await say('priorities: fitness, paperwork, work')
    await say('make work my top priority')
    await say('what are my priorities?')
    expect(lastMew()).toBe('Your priorities, in order: 1 work · 2 fitness · 3 paperwork.')
  })

  it('forget, then undo, restores', async () => {
    await boot()
    await say('priorities: fitness, paperwork, work')
    const memoryBefore = useMew.getState().memory
    await say('forget paperwork')
    expect(lastMew()).toBe(
      'Let go of paperwork (priority 2). Your priorities now: 1 fitness · 2 work. "Undo that" brings it back.'
    )
    expect(order()).toEqual(['fitness', 'work'])
    expect(rulebook().find((p) => p.match === 'work')!.spec).toEqual({ t: 'priority', rank: 2 })
    await say('undo that')
    expect(useMew.getState().memory).toEqual(memoryBefore)
    expect(order()).toEqual(['fitness', 'paperwork', 'work'])
    expect(lastMew()).toBe(
      'Undone — brought back the rule about paperwork, put the rule about work back as it was.'
    )
  })

  it('undo names each rule once, however often it was re-ranked', async () => {
    await boot()
    await say('priorities: fitness, paperwork, work')
    await say('put fitness last')
    await say('put fitness first')
    await say('forget fitness')
    expect(lastMew()).toBe(
      'Let go of fitness (priority 1). Your priorities now: 1 paperwork · 2 work. "Undo that" brings it back.'
    )
    await say('undo that')
    /* fitness comes back; paperwork and work close up again, named once each */
    expect(lastMew()).toBe(
      'Undone — brought back the rule about fitness, put two rules back as they were.'
    )
    expect(order()).toEqual(['fitness', 'paperwork', 'work'])
  })

  it('a priority list said again replaces the old one, naming what came off', async () => {
    await boot()
    await say('priorities: fitness, paperwork, work')
    await say('priorities: fitness, work')
    expect(order()).toEqual(['fitness', 'work'])
    expect(lastMew()).toBe(
      'Priorities set — 1 fitness · 2 work. paperwork came off the list; "put paperwork last on my priorities" brings it back.'
    )
    await say('put paperwork last on my priorities')
    expect(order()).toEqual(['fitness', 'work', 'paperwork'])
  })

  it('a rank said alone acts, keeping the order is one tap, and dates stay with the day (review #255, task 73)', async () => {
    await boot()
    await say('priorities: fitness, paperwork')
    const before = priorityEvents().length
    /* read past the morning day proposal (PLANNER slice 6), the tick's own message */
    const chips = () =>
      useMew
        .getState()
        .chat.filter((m) => m.choices?.length && !m.choices.some((c) => c.id === 'day-use'))
    for (const ask of ['put the review on 12th', 'put the dentist on the 5th']) await say(ask)
    expect(chips()).toHaveLength(0)
    expect(priorityEvents()).toHaveLength(before)
    /* task 73 (the owner's rule: act when I asked): a rank said alone sets it,
       says so, and keeping the order as it was is the one tap */
    await say('put the call first')
    expect(order()).toEqual(['call', 'fitness', 'paperwork'])
    const kept = chips().at(-1)!
    expect([kept.body, kept.choices!.map((c) => [c.label, c.reply])]).toEqual([
      'Priorities set — 1 call · 2 fitness · 3 paperwork. "Undo that" puts them back as they were.',
      [['keep them as they were', 'undo that']],
    ])
    await useMew.getState().pickChoice(kept.id, kept.choices![0].id)
    await settle((ms) => vi.advanceTimersByTime(ms))
    expect(order()).toEqual(['fitness', 'paperwork'])
    await say('put dinner last')
    expect(order()).toEqual(['fitness', 'paperwork', 'dinner'])
    /* a ranked entry still moves on a rank said alone */
    await say('put dinner first')
    expect(order()).toEqual(['dinner', 'fitness', 'paperwork'])
  })

  it('"put paperwork at 17:00" moves a block by that name, and is a capture when none answers', async () => {
    await boot()
    await say('block 1h for paperwork today at 15:00')
    await say('put Paperwork at 17:00')
    const paper = useMew.getState().blocks.find((b) => b.title === 'paperwork')!
    expect(paper.startMin).toBe(17 * 60)
    expect(lastMew()).toMatch(/^Moved — paperwork now lives today at 17:00/)
    await say('put plant repotting at 18:00')
    expect(useMew.getState().captures.map((c) => c.title)).toContain('put plant repotting at 18:00')
    expect(useMew.getState().blocks.some((b) => /repotting/i.test(b.title))).toBe(false)
    expect(order()).toEqual([])
  })

  it('the console reorder is one undo step, and a reorder that changes nothing spends none', async () => {
    await boot()
    await say('priorities: fitness, paperwork, work')
    await say('block 1h for paperwork today at 15:00')
    const placed = useMew.getState().blocks.length
    useMew.getState().reorderPriorities(['fitness', 'paperwork', 'work']) // as it stands
    useMew.getState().reorderPriorities(['work', 'fitness', 'paperwork'])
    expect(order()).toEqual(['work', 'fitness', 'paperwork'])
    await say('undo that')
    expect(order()).toEqual(['fitness', 'paperwork', 'work'])
    expect(lastMew()).toBe('Undone — put three rules back as they were.')
    expect(useMew.getState().blocks).toHaveLength(placed) // the block stays: one step back
  })

  it('a budget and a flexible shape, said out loud, are standing rules', async () => {
    await boot()
    await say('at least 21h of personal time a week')
    expect(lastMew()).toBe('Remembered — personal time at least 21h a week.')
    await say('lunch between 11:00 and 13:30 for 45-60 min')
    expect(lastMew()).toBe('Remembered — lunch 45–60 min, starting between 11:00 and 13:30.')
    expect(rulebook().map((p) => [p.kind, p.match, p.spec?.t])).toEqual([
      ['flex', 'lunch', 'flex'],
      ['budget', 'personal time', 'budget'],
    ])
  })
})

describe('PLANNER slice 2 — the remember tool carries the spec and forgets', () => {
  it('a priority at a rank is one move: the others shift, and one undo takes it back (review #255)', async () => {
    await boot()
    await say('priorities: fitness, paperwork, work')
    const exec = await makeExecutor()
    const out = await runTool(
      'remember',
      { kind: 'priority', match: 'work', value: 'priority 1', spec: { rank: 1, tag: 'work' } },
      exec
    )
    expect(out).toBe('Priorities set — 1 work · 2 fitness · 3 paperwork.')
    expect(order()).toEqual(['work', 'fitness', 'paperwork'])
    expect(rulebook().find((p) => p.match === 'work')!.spec).toEqual({
      t: 'priority',
      rank: 1,
      tag: 'work',
    })
    await say('undo that')
    expect(order()).toEqual(['fitness', 'paperwork', 'work'])
    expect(lastMew()).toBe('Undone — put three rules back as they were.')
  })

  it('a planner rule sent as a spec alone keeps its words from the spec', async () => {
    await boot()
    const exec = await makeExecutor()
    await runTool(
      'remember',
      { kind: 'budget', match: 'paperwork', spec: { unit: 'min', floor: 120 } },
      exec
    )
    expect(rulebook()[0]).toMatchObject({
      kind: 'budget',
      match: 'paperwork',
      value: 'at least 2h a week',
      stated: 'paperwork at least 2h a week',
    })
    expect(await runTool('remember', { kind: 'budget', match: 'gaming' }, exec)).toBe(
      'to remember, the rule needs a subject and a value'
    )
  })

  it('spec and source ride a set; op forget lets the rule go; each is one undo step', async () => {
    await boot()
    const exec = await makeExecutor()
    await runTool(
      'remember',
      {
        kind: 'anchor',
        match: 'dinner',
        value: 'at 18:45, within 15 min',
        stated: 'dinner is at 18:45',
        spec: { atMin: 18 * 60 + 45, toleranceMin: 15, bogus: 1 },
      },
      exec
    )
    expect(rulebook()[0]).toEqual({
      kind: 'anchor',
      match: 'dinner',
      value: 'at 18:45, within 15 min',
      stated: 'dinner is at 18:45',
      spec: { t: 'anchor', atMin: 18 * 60 + 45, toleranceMin: 15 },
      source: 'stated',
    })
    const out = await runTool('remember', { op: 'forget', kind: 'anchor', match: 'Dinner' }, exec)
    expect(out).toBe('Let go of dinner (at 18:45, within 15 min). "Undo that" brings it back.')
    expect(rulebook()).toEqual([])
    expect(await runTool('remember', { op: 'forget', match: 'dinner' }, exec)).toMatch(
      /^Your standing rules stay as they are/
    )
  })

  it('an identical remember is one row, says so, and undo finds no change', async () => {
    await boot()
    const exec = await makeExecutor()
    const pref: PrefPayload = {
      kind: 'ordering',
      match: 'meetings',
      value: 'none before noon',
      stated: 'meetings: none before noon',
    }
    const remembered = async (p: PrefPayload) => runTool('remember', p, exec)
    await remembered(pref)
    expect
      .soft(await remembered(pref))
      .toBe('I already hold "meetings none before noon". Nothing changed.')
    expect(priorityEvents()).toEqual([])
    expect(rulebook()).toEqual([pref])
    expect(useMew.getState().memory.filter((e) => e.kind === 'preference')).toHaveLength(1)
    await say('undo that')
    expect(lastMew()).toBe('the week is as it was — the last step left it unchanged.')
    expect(rulebook()).toEqual([pref])
  })

  it('the same fact in other casing and spacing is one row', async () => {
    await boot()
    const exec = await makeExecutor()
    const first: PrefPayload = {
      kind: 'ordering',
      match: 'Meetings',
      value: 'none  before noon',
      stated: 'Meetings: none before noon',
    }
    const second: PrefPayload = {
      ...first,
      match: 'meetings',
      value: 'none before noon',
    }
    await runTool('remember', first, exec)
    expect
      .soft(await runTool('remember', second, exec))
      .toBe('I already hold "meetings none before noon". Nothing changed.')
    expect(useMew.getState().memory.filter((e) => e.kind === 'preference')).toHaveLength(1)
  })

  it('a rule older than the prompt cap is still held', async () => {
    await boot()
    const exec = await makeExecutor()
    const prefs: PrefPayload[] = Array.from({ length: PREF_CAP + 1 }, (_, i) => ({
      kind: 'ordering',
      match: `rule ${i}`,
      value: 'before work',
      stated: `rule ${i} before work`,
    }))
    for (const pref of prefs) await runTool('remember', pref, exec)
    expect
      .soft(await runTool('remember', prefs[0], exec))
      .toBe('I already hold "rule 0 before work". Nothing changed.')
    expect(useMew.getState().memory.filter((e) => e.kind === 'preference')).toHaveLength(
      PREF_CAP + 1
    )
  })

  it('a rule remembered after its forget is live again', async () => {
    await boot()
    const exec = await makeExecutor()
    const pref: PrefPayload = {
      kind: 'ordering',
      match: 'meetings',
      value: 'none before noon',
      stated: 'meetings: none before noon',
    }
    await runTool('remember', pref, exec)
    await runTool('remember', { op: 'forget', kind: pref.kind, match: pref.match }, exec)
    expect(rulebook()).toEqual([])
    console.log(
      'forget-control memory',
      JSON.stringify(useMew.getState().memory.map((e) => [e.kind, e.pref]))
    )
    expect(await runTool('remember', pref, exec)).toBe('Remembered — meetings none before noon.')
    expect(rulebook()).toEqual([pref])
  })

  it('spacing inside a rule name does not make a second rule', async () => {
    await boot()
    const exec = await makeExecutor()
    const first: PrefPayload = {
      kind: 'ordering',
      match: 'lunch  break',
      value: 'before work',
      stated: 'lunch  break before work',
    }
    await runTool('remember', first, exec)
    expect
      .soft(await runTool('remember', { ...first, match: 'lunch break' }, exec))
      .toBe('I already hold "lunch break before work". Nothing changed.')
    expect(useMew.getState().memory.filter((e) => e.kind === 'preference')).toHaveLength(1)
  })

  it('a different substance keeps the existing update path', async () => {
    await boot()
    const exec = await makeExecutor()
    const first: PrefPayload = {
      kind: 'ordering',
      match: 'meetings',
      value: 'none before noon',
      stated: 'meetings: none before noon',
    }
    await runTool('remember', first, exec)
    const changed = { ...first, value: 'none before 1pm' }
    expect(await runTool('remember', changed, exec)).toBe('Remembered — meetings none before 1pm.')
    expect(rulebook()).toEqual([changed])
    expect(useMew.getState().memory.filter((e) => e.kind === 'preference')).toHaveLength(2)
  })
})

/* The neutral reference scenario's standing rules: about twenty, every one
   kept and every one applying (owner ruling Q5 for the memory flip; PREF_CAP
   was 15). */
const at = (h: number, m = 0) => h * 60 + m
const NO_INSIGHTS: Insights = {
  weekdayLoad: [],
  heaviestDow: null,
  bands: [],
  bestBand: null,
  worstBand: null,
  chronicRollers: [],
  latenessMin: null,
  estimateFactor: null,
  driftBand: null,
  lines: [],
}
const REFERENCE: PrefPayload[] = [
  priorityPref('fitness', 1, 'priorities: fitness, paperwork, work'),
  priorityPref('paperwork', 2, 'priorities: fitness, paperwork, work'),
  priorityPref('work', 3, 'priorities: fitness, paperwork, work'),
  ...(
    [
      ['wake', at(5, 30), 30, 60],
      ['bedtime', at(22), 30, 60],
      ['workout', at(5, 45), 15, 15],
      ['work start', at(8, 20), 0, 0],
      ['work stop', at(16, 45), 0, 0],
      ['dinner', at(18, 45), 15, 15],
      ['screens off', at(21, 15), 15, 15],
    ] as const
  ).map(([match, atMin, toleranceMin, weekendToleranceMin]): PrefPayload => ({
    kind: 'anchor',
    match,
    value: `around ${Math.floor(atMin / 60)}:${String(atMin % 60).padStart(2, '0')}`,
    stated: match,
    spec: { t: 'anchor', atMin, toleranceMin, weekendToleranceMin },
    source: 'stated',
  })),
  parseFlex('lunch between 11:00 and 13:30 for 45-60 min')!,
  {
    kind: 'flex',
    match: 'gaming',
    value: '45 min after work, skippable',
    stated: 'gaming 45 min after work',
    spec: {
      t: 'flex',
      minMin: 45,
      maxMin: 45,
      earliestStartMin: at(16, 45),
      latestStartMin: at(18),
      skippable: true,
    },
    source: 'stated',
  },
  {
    kind: 'flex',
    match: 'morning personal time',
    value: '30–60 min, starting between 6:45 and 7:30',
    stated: 'personal time in the morning',
    spec: {
      t: 'flex',
      minMin: 30,
      maxMin: 60,
      earliestStartMin: at(6, 45),
      latestStartMin: at(7, 30),
    },
    source: 'stated',
  },
  parseBudget('at least 21h of personal time a week')!,
  parseBudget('about 3 sessions of gaming a week')!,
  parseBudget('at least 2h of paperwork a week')!,
  parseBudget('at least 7h of partner time a week')!,
  parseBudget('at most 2 sessions of deep days a week')!,
  {
    kind: 'float',
    match: 'evening float',
    value: '20:30–21:15 for paperwork, light personal tasks, gaming or partner time',
    stated: 'the evening float',
    spec: {
      t: 'float',
      startMin: at(20, 30),
      endMin: at(21, 15),
      uses: ['paperwork', 'light personal tasks', 'gaming', 'partner time'],
      useByDay: { tue: 'paperwork', thu: 'paperwork' },
    },
    source: 'stated',
  },
  ...(
    [
      ['open midday', 'a full 12:00–13:30', 'lunch at 11:00'],
      ['long lunch', 'lunch runs 60 min', 'work ends 15 min later'],
      ['deep day', 'a deep day', 'personal time 16:45–18:45'],
    ] as const
  ).map(([match, when, then]): PrefPayload => ({
    kind: 'if-then',
    match,
    value: `when ${when}, ${then}`,
    stated: `${when} means ${then}`,
    spec: { t: 'if-then', when, then },
    source: 'stated',
  })),
]

describe('PLANNER slice 2 — the reference scenario is kept whole', () => {
  const memory = REFERENCE.map((pref, i): MemoryEvent => ({
    id: `p${i}`,
    ts: TUE.getTime() + i,
    kind: 'preference',
    dayKey: '2026-06-09',
    pref,
  }))

  it('every one of the ~20 rules applies, from memory and from a brain list alike', () => {
    expect(REFERENCE.length).toBeGreaterThanOrEqual(20)
    expect(REFERENCE.length).toBeLessThanOrEqual(PREF_CAP)
    const key = (p: PrefPayload) => `${p.kind}:${p.match}`
    const all = REFERENCE.map(key).sort()
    expect(activePrefsFrom(memory, null).map(key).sort()).toEqual(all)
    expect(activePrefsFrom([], REFERENCE).map(key).sort()).toEqual(all)
    /* the model reads each: the ranking and budgets as one line each, the rest
       as "match → value" lines */
    const lines = prefLinesFrom(memory, null)
    const { priorityLine, budgetLine } = plannerContextLines(activePrefsFrom(memory, null))
    expect(priorityLine).toBe('1 fitness · 2 paperwork · 3 work')
    expect(budgetLine!.split(' · ')).toHaveLength(5)
    expect(lines).toHaveLength(REFERENCE.length - 3 - 5)
    expect(lines).toContain('lunch → 45–60 min, starting between 11:00 and 13:30')
  })

  it('every planner kind has a reference rule, and its spec survives prefPage then parsePrefBody', () => {
    for (const kind of PLANNER_KINDS)
      expect(
        REFERENCE.some((p) => p.kind === kind),
        `no reference rule of kind ${kind}`
      ).toBe(true)
    for (const p of REFERENCE) expect(parsePrefBody(prefPage(p).body ?? '')).toEqual(p)
  })

  it('the console groups them: priorities in rank order, budgets, shapes', () => {
    const data = memoryConsole({
      events: memory,
      prefs: activePrefsFrom(memory, null),
      insights: NO_INSIGHTS,
    })
    expect(data.priorities!.map((p) => [p.rank, p.match])).toEqual([
      [1, 'fitness'],
      [2, 'paperwork'],
      [3, 'work'],
    ])
    expect(data.budgets!.map((b) => b.match)).toEqual([
      'deep days',
      'partner time',
      'paperwork',
      'gaming',
      'personal time',
    ])
    expect(data.shapes!.map((s) => s.kind).sort()).toEqual(
      [
        ...Array(7).fill('anchor'),
        ...Array(3).fill('flex'),
        'float',
        ...Array(3).fill('if-then'),
      ].sort()
    )
    expect(data.standingRules).toHaveLength(REFERENCE.length)
  })

  it('the context block carries <priorities> and <budgets> in the positive voice', () => {
    const ctx = {
      todayKey: '2026-06-09',
      todayLabel: 'Tuesday',
      nowLabel: '9:00',
      weekSummary: [],
      realisticBestH: null,
      mewsToday: 0,
      insightLines: [],
      recallLines: [],
      brainOn: false,
      prefLines: prefLinesFrom(memory, null),
      ...plannerContextLines(activePrefsFrom(memory, null)),
    } satisfies WeekContext
    const block = contextBlock(ctx)
    expect(block).toContain('>1 fitness · 2 paperwork · 3 work</priorities>')
    expect(block).toContain('<budgets note=')
    expect(block).toContain('  open midday → when a full 12:00–13:30, lunch at 11:00')
    expect(block).not.toContain('stated:')
  })
})
