/* PLANNER slice 3, through the REAL store: "does today fit?" and "how is
   personal time this week?" answered keyless from the same pure functions the
   model reads through get_planning_context — and every one of them a pure
   read that takes no undo step. The neutral reference day and its rules come
   from domain/__tests__/referenceDay.ts. Keyless; storeHarness fakes the
   adapters. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MemoryEvent } from '../../domain/types'
import { DAY, HOURS, RULES, TUE } from '../../domain/__tests__/referenceDay'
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
import { runTool } from '../../adapters/model/tools'

const pristine = useMew.getState()
const NOW = new Date(2026, 5, 9, 9, 0) // Tuesday, June 9, 09:00 (TUE)

const memory: MemoryEvent[] = RULES.map((pref, i) => ({
  id: `p${i}`,
  ts: NOW.getTime() - 60_000 + i,
  kind: 'preference',
  dayKey: TUE,
  pref,
}))

/** 05:00, before the hours start: today reads whole, like the fixture */
const EARLY = new Date(2026, 5, 9, 5, 0)

const boot = async (withRules = true, now = NOW) => {
  vi.setSystemTime(now)
  await freshStore(useMew, {
    at: now,
    blocks: DAY,
    memory: withRules ? memory : [],
    settings: { sustenance: 'off', plannableHours: HOURS },
    pristine,
  })
}
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await settle((ms) => vi.advanceTimersByTime(ms))
}
const lastMew = () =>
  useMew
    .getState()
    .chat.filter((m) => m.role === 'mew')
    .at(-1)!.body

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('PLANNER slice 3 — does the day fit, keyless', () => {
  it('"does today fit?" reads the reference day exactly', async () => {
    await boot(true, EARLY)
    await say('does today fit?')
    expect(lastMew()).toBe(
      'Today has room at your minimums, filling your hours exactly; at your maximums it runs 2 hours over (measured against your hours, 5:30–22:00).'
    )
  })

  it('later in the day, today reads from now, and the rules whose time has passed are named (#257 review)', async () => {
    await boot()
    await say('does today fit?')
    expect(lastMew()).toBe(
      'Today has room at your minimums, filling your hours exactly; at your maximums it runs 1 hour over (measured from now, 9:00, to the end of your hours at 22:00). Already past today: wake, workout, morning personal time and breakfast.'
    )
  })

  it('after the hours end, today says so and points to tomorrow (#257 review)', async () => {
    await boot(true, new Date(2026, 5, 9, 23, 0))
    await say('does today fit?')
    /* every rule has passed by then, so the reply skips the list */
    expect(lastMew()).toBe(
      'Today\'s hours ended at 22:00. Ask "will tomorrow fit?" to plan the next day.'
    )
    const out = await runTool('get_planning_context', { span: 1 }, await makeExecutor())
    expect(out).toContain('\n- Today (2026-06-09): its hours ended at 22:00.\n')
    /* tomorrow reads whole, as before */
    await say('will tomorrow fit?')
    expect(lastMew()).toMatch(
      /^Tomorrow has room for your maximums: .* free around your blocks \(measured against your hours, 5:30–22:00\)/
    )
  })

  it('another day, and a day with no rules yet, read the same way', async () => {
    await boot()
    await say('will tomorrow fit?')
    /* tomorrow holds no blocks: only the rules ask anything of it */
    expect(lastMew()).toMatch(/^Tomorrow has room for your maximums: .* free around your blocks \(/)
    await boot(false)
    await say('does today fit?')
    expect(lastMew()).toBe(
      'Today has room: 4 hours free around your blocks (measured from now, 9:00, to the end of your hours at 22:00). Tell me the shape of your day, like "lunch between 11:00 and 13:30 for 45-60 min", and I\'ll weigh it in.'
    )
  })
})

/* task 101 item 5: "does my week fit?" answered for the week (the walk got
   the "I can place that for you" fallback): each day's line from today to
   Sunday, then the budgets still short of their floor */
describe('task 101 — does the week fit, keyless', () => {
  it('"does my week fit?" reads each day ahead, then the budgets still short', async () => {
    await boot()
    await say('does my week fit?')
    const lines = lastMew().split('\n')
    expect(lines[0]).toBe('This week, from today to Sunday:')
    expect(lines[1]).toBe(
      '• Today, from 9:00, has room at your minimums, filling your hours exactly; at your maximums it runs 1 hour over.'
    )
    expect(lines.slice(2, 7).map((l) => l.split(' ')[1])).toEqual([
      'Tomorrow',
      'Thursday',
      'Friday',
      'Saturday',
      'Sunday',
    ])
    const short = lines.indexOf('Still short of their floor this week:')
    expect(short).toBe(7)
    expect(lines.slice(short + 1).every((l) => l.startsWith('• '))).toBe(true)
    expect(lines.slice(short + 1).join('\n')).toMatch(/partner time/)
    /* a read: nothing in the week moved */
    expect(useMew.getState().blocks).toEqual(DAY)
  })
})

describe('PLANNER slice 3 — how a budget stands, keyless', () => {
  it('"how is personal time this week?" reads its ledger line', async () => {
    await boot()
    await say('how is personal time this week?')
    expect(lastMew()).toBe(
      'Personal time: 2h planned this week — 19h more reaches your 21h floor, about 3h 10m a day over the six days left; three days ahead still want their daily 1h.'
    )
  })

  it('"how are my budgets?" lists each; a match with no budget reads its week', async () => {
    await boot()
    await say('how are my budgets?')
    expect(lastMew().split('\n')).toEqual([
      'Your budgets this week:',
      /* the rulebook's order: the newest rule first */
      '• gaming: ready to plan this week — 3 sessions more reaches your 3 sessions floor across the six days left; within your cap of 4 sessions',
      '• partner time: ready to plan this week — 7h more reaches your 7h floor, about 1h 10m a day over the six days left; today wants 1h more for your daily 1h, and three days after it',
      '• personal time: 2h planned this week — 19h more reaches your 21h floor, about 3h 10m a day over the six days left; three days ahead still want their daily 1h',
    ])
    await say('how am I doing on work this week?')
    expect(lastMew()).toBe(
      `Work: 7h 40m planned this week. Say "at least 5h of work a week" and I'll keep the week to it.`
    )
  })

  it('what already meant something keeps its meaning', async () => {
    await boot()
    await say("how's my week looking?")
    expect(lastMew()).not.toMatch(/budget|planned this week/)
  })
})

describe('PLANNER slice 3 — get_planning_context is a pure read', () => {
  it('the tool reads priorities, the ledger and each day, and the week stays as it is', async () => {
    await boot()
    const before = useMew.getState().blocks
    const out = await runTool('get_planning_context', { span: 2 }, await makeExecutor())
    const lines = out.split('\n')
    expect(lines[0]).toBe('Priorities, in order: 1 fitness · 2 paperwork')
    expect(lines).toContain('Budgets this week:')
    expect(lines).toContain('Days, measured against the plannable hours 5:30–22:00:')
    /* today reads from now (09:00): the parts in day order, a skippable
       piece as "up to", and what has passed named */
    expect(out).toContain(
      '- Today (2026-06-09), from 9:00: 9h held of 13h; it has room at your minimums, filling your hours exactly; at your maximums it runs 1 hour over. Rules still to place: lunch 45 min–1h, gaming up to 45 min, dinner 45 min, evening float 45 min, screens off 45 min, partner time 1h. Already past today: wake, workout, morning personal time and breakfast.'
    )
    expect(out).toMatch(/\n- Tomorrow \(2026-06-10\): 0 min held of 16h 30m; it has room/)
    expect(lines.at(-1)).toMatch(/^Use it to plan: .*This read leaves the week as it is\.$/)
    expect(useMew.getState().blocks).toBe(before)
  })

  it('the tool takes no undo snapshot: "undo that" still takes back the change before it', async () => {
    await boot()
    await say('block 1h for paperwork today at 19:30')
    expect(useMew.getState().blocks).toHaveLength(DAY.length + 1)
    const exec = await makeExecutor()
    await runTool('get_planning_context', { span: 7 }, exec)
    await runTool('get_planning_context', { dayOffset: 1 }, exec)
    /* had the read snapshotted, undo would restore the week as the read saw
       it, with the paperwork block still in it */
    await say('undo that')
    expect(useMew.getState().blocks).toHaveLength(DAY.length)
    expect(lastMew()).toMatch(/^Undone/)
  })
})
