/* PLANNER slice 7: every string a tool returns says what to do.

   positive-voice.test.ts holds what the model reads before a turn (MEW_VOICE,
   the tool descriptions, the context notes) at zero negations. This file
   holds the other half: what a tool hands back mid-turn. A tool result is
   both the model's next instruction and, on the keyless floor, the reply the
   owner reads, so it says what happened and what to do next, in positive
   terms ("I'm looking for "deck" to move — say it the way it reads on the
   week?" rather than a refusal).

   Two sweeps, through the REAL store with storeHarness's fakes:
   - every tool, called through runTool (the dispatch the keyed model and MCP
     use) on a neutral week built to reach the common paths and the edge ones:
     a name that matches nothing, a done block, a fixed call, a full day, an
     empty day, an undo with nothing left, an offer that has expired;
   - the no-bounce scenarios (PLANNER slice 1), keyless: every MEW line and
     every chip prompt they post.

   The fixtures' own words carry no negation, so the regex needs no
   allowance here: any match is MEW's. Fixtures use the neutral scenario. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block } from '../../domain/types'
import { addDaysKey } from '../../domain/time'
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

import { makeExecutor, useMew } from '../store'
import { MEW_TOOLS, runTool } from '../../adapters/model/tools'

/** positive-voice.test.ts's regex (design section 1.9), case-insensitive */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/gi

const pristine = useMew.getState()
const TUE = (h: number, m = 0) => new Date(2026, 5, 9, h, m) // Tuesday, June 9
const TODAY = '2026-06-09'
const HOURS = { startMin: 9 * 60, endMin: 22 * 60 + 30 }

function block(over: Partial<Block>): Block {
  return {
    id: 'x',
    title: 'Paperwork',
    tag: 'private',
    dayKey: TODAY,
    startMin: 14 * 60,
    endMin: 15 * 60,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
  }
}

const boot = async (at: Date, blocks: Block[], hours = HOURS) => {
  vi.setSystemTime(at)
  await freshStore(useMew, {
    at,
    blocks,
    settings: { sustenance: 'off', plannableHours: hours },
    pristine,
  })
}
const flush = () => settle((ms) => vi.advanceTimersByTime(ms))

/** what the owner and the model read after a turn: MEW's lines, chip prompts
    and chip labels */
const spoken = (from: number) =>
  useMew
    .getState()
    .chat.slice(from)
    .filter((m) => m.role === 'mew')
    .flatMap((m) => [m.body, ...(m.choices ?? []).map((c) => c.label)])

/** each offending string with the words that matched */
const offenders = (said: { from: string; text: string }[]) =>
  said
    .filter((x) => NEGATION.test(x.text) && ((NEGATION.lastIndex = 0), true))
    .map((x) => `${x.from}: [${(x.text.match(NEGATION) ?? []).join(', ')}] ${x.text}`)

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

/** a Tuesday with a little of everything */
const WEEK = (): Block[] => [
  block({ id: 'deck', title: 'Deck', tag: 'work', startMin: 9 * 60, endMin: 11 * 60 }),
  block({ id: 'deck2', title: 'Deck', tag: 'work', startMin: 11 * 60, endMin: 12 * 60 }),
  block({
    id: 'call',
    title: 'Client call',
    tag: 'work',
    startMin: 16 * 60,
    endMin: 16 * 60 + 30,
    calendarRefs: ['c'],
    external: { calId: 'c', eventId: 'call-ev' },
  }),
  block({
    id: 'done',
    title: 'Inbox sweep',
    tag: 'work',
    startMin: 8 * 60,
    endMin: 8 * 60 + 30,
    status: 'done',
  }),
  block({ id: 'pt', title: 'Personal time', startMin: 18 * 60 + 30, endMin: 19 * 60 + 30 }),
  block({ id: 'pw', title: 'Paperwork', startMin: 14 * 60, endMin: 15 * 60 }),
  block({
    id: 'full',
    title: 'Workshop',
    tag: 'work',
    dayKey: addDaysKey(TODAY, 2),
    startMin: 9 * 60,
    endMin: 22 * 60 + 30,
  }),
]

/** every tool, the happy path and the edges, in an order where each call
    leaves the week the next one expects */
const CALLS: [string, Record<string, unknown>][] = [
  ['list_blocks', {}],
  ['list_blocks', { day: '5' }],
  ['list_blocks', { day: 'week', tag: 'work' }],
  ['list_blocks', { day: 'tomorrow', tag: 'rest' }],
  ['find_slot', { durationMin: 60, dayOffset: 0 }],
  ['find_slot', { durationMin: 60, dayOffset: 2 }],
  ['suggest_slots', { title: 'Reading time', tag: 'private', durationMin: 60 }],
  ['suggest_slots', { title: 'Lunch', tag: 'private', durationMin: 45 }],
  ['analyze_day', { dayOffset: 0 }],
  ['analyze_day', { dayOffset: 2 }],
  ['get_planning_context', {}],
  ['get_planning_context', { dayOffset: 2, span: 3 }],
  [
    'plan_blocks',
    {
      places: [{ title: 'Review', tag: 'work', dayOffset: 0, startMin: 16 * 60, durationMin: 60 }],
    },
  ],
  ['plan_blocks', { places: [{ title: 'Reading time', tag: 'private', durationMin: 60 }] }],
  [
    'plan_blocks',
    { places: [{ title: 'Focus block', tag: 'work', dayOffset: 2, durationMin: 60 }] },
  ],
  [
    'plan_blocks',
    {
      places: [
        {
          title: 'Gym',
          tag: 'health',
          dayOffset: 1,
          startMin: 7 * 60,
          durationMin: 60,
          recurrence: { freq: 'WEEKLY', byday: 'MO,WE', count: 4 },
        },
      ],
    },
  ],
  [
    'plan_blocks',
    {
      places: [
        { title: 'Dinner', tag: 'private', dayOffset: 0, startMin: 15 * 60 + 30, durationMin: 45 },
      ],
    },
  ],
  ['move_task', { query: 'gardening', toDayOffset: 1, toStartMin: 10 * 60 }],
  ['move_task', { query: 'paperwork', toDayOffset: 0, toStartMin: 16 * 60 }],
  ['move_task', { query: 'deck', toDayOffset: 1, toStartMin: 10 * 60 }],
  ['move_task', { query: 'client call', toDayOffset: 0, toStartMin: 17 * 60 }],
  ['edit_block', { query: 'gardening', title: 'Garden' }],
  ['edit_block', { query: 'personal time', endMin: 20 * 60 }],
  ['resize_block', { query: 'personal time', deltaMin: 30 }],
  ['resize_block', { query: 'gardening', deltaMin: 30 }],
  ['duplicate_block', { query: 'personal time', toDayOffset: 1 }],
  ['duplicate_block', { query: 'personal time', toDayOffset: 2, toStartMin: 10 * 60 }],
  ['duplicate_block', { query: 'gardening', toDayOffset: 1 }],
  ['merge_blocks', { query: 'gardening' }],
  ['merge_blocks', { query: 'personal time' }],
  ['split_block', { query: 'paperwork', aroundStartMin: 14 * 60 + 20, aroundEndMin: 14 * 60 + 40 }],
  ['split_block', { query: 'gardening', aroundQuery: 'client call' }],
  ['split_block', { query: 'personal time', aroundQuery: 'gardening' }],
  ['split_block', { query: 'personal time', aroundQuery: 'client call' }],
  ['move_relative', { query: 'personal time', direction: 'later', amountMin: 30 }],
  ['move_relative', { query: 'personal time', direction: 'next_free' }],
  ['move_relative', { query: 'gardening', direction: 'earlier' }],
  ['batch_blocks', { dayOffset: 0, afterMin: 21 * 60 + 30, op: 'shift', deltaMin: 30 }],
  ['batch_blocks', { dayOffset: 0, afterMin: 17 * 60, op: 'shift', deltaMin: 30 }],
  ['batch_blocks', { dayOffset: 0, titleQuery: 'personal time', op: 'set_tag', toTag: 'rest' }],
  ['batch_blocks', { dayOffset: 0, titleQuery: 'gardening', op: 'shift', deltaMin: 30 }],
  ['batch_blocks', { dayOffset: 0, tag: 'work', op: 'move_to_day', toDayOffset: 3 }],
  ['complete_task', { query: 'personal time' }],
  ['complete_task', { query: 'gardening' }],
  ['remove_blocks', { query: 'inbox sweep' }],
  ['remove_blocks', { query: 'gardening' }],
  ['remove_blocks', { query: 'review' }],
  ['capture_intention', { title: 'call the bank' }],
  ['capture_intention', { title: ' ' }],
  [
    'remember',
    {
      kind: 'priority',
      match: 'paperwork',
      value: 'paperwork first',
      stated: 'paperwork first',
      rank: 1,
    },
  ],
  [
    'remember',
    {
      kind: 'priority',
      match: 'personal time',
      value: 'personal time first',
      stated: 'personal time comes first',
      rank: 1,
    },
  ],
  ['remember', { kind: 'fact', match: ' ', value: ' ' }],
  [
    'remember',
    {
      kind: 'budget',
      match: 'personal time',
      value: 'at least 21h a week',
      stated: 'at least 21h of personal time a week',
      spec: { t: 'budget', unit: 'min', floor: 21 * 60 },
    },
  ],
  ['remember', { op: 'forget', kind: 'priority', match: 'paperwork' }],
  ['remember', { op: 'forget', match: 'gardening' }],
  ['remember', { op: 'forget', match: ' ' }],
  ['query_brain', { question: 'how much time has paperwork taken this week' }],
  ['query_brain', { question: 'how were my gardening sessions last week' }],
  ['query_brain', { question: 'how much gardening next week' }],
  ['give_room', { focusClass: 'deep' }],
  ['propose_day', { dayOffset: 3 }],
  ['propose_day', { dayOffset: 4, apply: true }],
  ['propose_day', { dayOffset: 2 }],
  [
    'offer_choices',
    {
      prompt: 'which deck block?',
      options: [
        { label: 'the 9:00 one', reply: 'move the 9:00 deck to 13:00' },
        { label: 'the 11:00 one', reply: 'move the 11:00 deck to 13:00' },
      ],
    },
  ],
  [
    'propose_scenarios',
    {
      prompt: '',
      tasks: [
        { title: 'Deck polish', tag: 'work', durationMin: 90 },
        { title: 'Budget review', tag: 'work', durationMin: 60 },
        { title: 'Reading time', tag: 'private', durationMin: 60 },
      ],
    },
  ],
  ['propose_scenarios', { prompt: '', tasks: [] }],
  ['clear_blocks', { scope: 'tomorrow' }],
  ['clear_blocks', { scope: 'today' }],
  ['clear_blocks', { scope: 'today' }],
  ['undo_last_action', {}],
  ['undo_last_action', {}],
  ['undo_last_action', {}],
]

describe('PLANNER slice 7 — what tools return says what to do', () => {
  it('every tool, on the common paths and the edges', async () => {
    await boot(TUE(13, 0), WEEK())
    const exec = makeExecutor()
    const said: { from: string; text: string }[] = []
    const called = new Set<string>()
    for (const [name, args] of CALLS) {
      const from = useMew.getState().chat.length
      const out = await runTool(name, args, exec)
      await flush()
      if (!out.startsWith('unknown tool')) called.add(name)
      said.push({ from: name, text: out })
      /* what the call posted beside its result: an alternative, a confirm */
      for (const text of spoken(from)) said.push({ from: `${name} (posted)`, text })
    }
    /* the morning proposal's own words: with meals on, an open day has a
       shape to offer, and a tap's apply has a receipt */
    useMew.getState().updateSettings({ sustenance: 'on' })
    for (const args of [
      { dayOffset: 5 },
      { dayOffset: 5, apply: true },
      { dayOffset: 6, apply: true },
    ]) {
      const from = useMew.getState().chat.length
      const out = await runTool('propose_day', args, exec)
      await flush()
      said.push({ from: `propose_day ${JSON.stringify(args)}`, text: out })
      for (const text of spoken(from)) said.push({ from: 'propose_day (posted)', text })
    }
    expect(said.some((x) => /A shape for \w+: lunch/.test(x.text))).toBe(true)
    expect(said.some((x) => /^\w+ is set: lunch/.test(x.text))).toBe(true)
    /* anti-vacuous: every advertised tool ran, and each returned words */
    expect(MEW_TOOLS.map((t) => t.name).filter((n) => !called.has(n))).toEqual([])
    expect(said.every((x) => typeof x.text === 'string')).toBe(true)
    expect(said.length).toBeGreaterThan(CALLS.length)
    expect(offenders(said)).toEqual([])
  })

  it('the no-bounce scenarios, keyless: every line and chip they post', async () => {
    const said: { from: string; text: string }[] = []
    const run = async (name: string, at: Date, blocks: Block[], asks: string[], hours = HOURS) => {
      await boot(at, blocks, hours)
      for (const ask of asks) {
        const from = useMew.getState().chat.length
        await useMew.getState().speak(ask)
        await flush()
        for (const text of spoken(from)) said.push({ from: `${name}: ${ask}`, text })
      }
    }
    const homeCall = block({
      id: 'call',
      title: 'Home call',
      startMin: 23 * 60 + 15,
      endMin: 24 * 60,
    })
    await run(
      'late, before a fixed call',
      TUE(21, 50),
      [homeCall],
      ['block 1h for prod release tonight', 'undo that', 'undo that']
    )
    await run('22:00, a full evening', TUE(22, 0), [], ['block 1h for taxes today'])
    const held = Array.from({ length: 15 }, (_, i) =>
      block({
        id: `w${i}`,
        title: 'Workshop',
        tag: 'work',
        dayKey: addDaysKey(TODAY, i),
        startMin: 9 * 60,
        endMin: 22 * 60 + 30,
      })
    )
    await run(
      'two held weeks',
      TUE(14, 0),
      [...held, block({ id: 'paper', startMin: 7 * 60, endMin: 8 * 60 })],
      ['move the paperwork to the next free slot', 'move the gardening to the next free slot']
    )
    /* task 71's lines, keyless: an end before its start, a time already
       passed today, and a range past midnight */
    await run(
      'stated times',
      TUE(16, 0),
      [],
      [
        'block 15:00 to 14:00 today for paperwork',
        'block 14:00 to 15:00 today for paperwork',
        'block 23:00 to 01:00 today for deploy',
      ]
    )
    expect(said.some((x) => /ends before it starts/.test(x.text))).toBe(true)
    expect(said.some((x) => /has already passed today/.test(x.text))).toBe(true)
    /* task 73's lines, keyless: a bare forget with and without rules, a
       priority said as a fact, a rank said alone, "add" beside a block of
       that name, and "next friday" said on a Friday */
    await run(
      'first sentences',
      TUE(9, 0),
      [
        block({
          id: 'pw',
          dayKey: addDaysKey(TODAY, 1),
          startMin: 10 * 60 + 30,
          endMin: 11 * 60 + 30,
        }),
      ],
      [
        'forget that',
        'priorities: fitness, paperwork',
        'forget that',
        'work is my top priority',
        'put dinner first',
        'add paperwork 1h tomorrow',
        'block gym at 7 tomorrow',
      ]
    )
    await run(
      'next friday, said on a friday',
      new Date(2027, 0, 1, 10),
      [],
      ['block review next friday at 14:00']
    )
    expect(said.some((x) => /Which rule should I let go/.test(x.text))).toBe(true)
    expect(said.some((x) => /already sits/.test(x.text))).toBe(true)
    expect(said.some((x) => /move the existing one instead/.test(x.text))).toBe(true)
    expect(said.some((x) => /Friday 8 January/.test(x.text))).toBe(true)
    expect(said.some((x) => /"at 7" reads as 19:00/.test(x.text))).toBe(true)
    /* task 93's day-one sentences, keyless: a title and a time with no verb,
       a bare "done" before the block has begun, and the kin of "done" */
    await run(
      'day one',
      TUE(9, 40),
      [block({ id: 'pw', startMin: 8 * 60, endMin: 9 * 60 })],
      [
        'fitness at 6pm',
        'done',
        'I have a dentist appointment on friday at 10am',
        'I finished paperwork',
        'paperwork is done',
      ]
    )
    expect(said.some((x) => /"done" marks it once it has begun/.test(x.text))).toBe(true)
    /* a change, a read turn, then undo: undo reaches one message back, so
       the change stands, and the line says what stands rather than what was
       taken back (#275) */
    await run(
      'a change, a read turn, then undo',
      TUE(10, 0),
      [],
      ['block 1h for paperwork today', 'what is next', 'undo that']
    )
    expect(useMew.getState().blocks.filter((b) => /paperwork/i.test(b.title))).toHaveLength(1)
    const undoLine = useMew
      .getState()
      .chat.filter((m) => m.role === 'mew')
      .at(-1)!.body
    expect(undoLine).toMatch(/everything on the week stays as it stands/)
    expect(undoLine).not.toMatch(/as it was|took back|undone/i)
    expect(said.length).toBeGreaterThan(5)
    expect(offenders(said)).toEqual([])
  })
})
