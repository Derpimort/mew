/* PLANNER slice 8: learned priorities and "X after Y" preferences, offered
   then confirmed. The detection is pure (learn.ts); the offer, the tap, the
   "leave it off" silence, "forget that" and "undo that" run through the
   REAL store, keyless and with the brain off (storeHarness fakes the
   adapters). Fixtures use the neutral scenario: work, personal time,
   paperwork, partner time. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatMessage, MemoryEvent, PrefPayload, Tag } from '../types'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  freshStore,
  notifyMock,
  settle,
  storageMock,
} from '../../state/__tests__/storeHarness'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { prefLinesFrom, standingRulebook, useMew } from '../../state/store'
import {
  detectPlanPrefs,
  dismissedMatchesFrom,
  observedCovered,
  parseObservedPref,
  planOfferPhrase,
  taskRuleCovered,
} from '../learn'
import { ruleSource } from '../console'
import { priorityOrder, priorityPref } from '../planPrefs'
import { addDaysKey } from '../time'

const TODAY = '2026-06-09' // a Tuesday
const TUE = (h: number, m = 0) => new Date(2026, 5, 9, h, m)
const ago = (d: number) => addDaysKey(TODAY, -d)

let n = 0
const done = (d: number, title: string, tag: Tag, startMin: number, min: number): MemoryEvent => ({
  id: `e${n++}`,
  ts: TUE(9).getTime() - d * 86_400_000,
  kind: 'completed',
  dayKey: ago(d),
  title,
  tag,
  plannedMin: min,
  startMin,
  endMin: startMin + min,
})

/* four weeks where work takes most of the finished time: 16h of 22h, on 8
   days. Every title is its own, so no task rule forms from repetition and the
   priority is the one pattern to offer. */
const workWeeks = (): MemoryEvent[] => [
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((d) => done(d, `report draft ${d}`, 'work', 9 * 60, 120)),
  ...[1, 2, 3, 4].map((d) => done(d, `walk with a friend ${d}`, 'private', 17 * 60, 60)),
  ...[2, 4, 6].map((d) => done(d, `stretch ${d}`, 'health', 7 * 60, 40)),
]

/* paperwork right after partner time on three evenings. The owner already
   confirmed both as task rules, so the pattern left to offer is the order. */
const eveningsInOrder = (): MemoryEvent[] => [
  ...[1, 2, 3].flatMap((d) => [
    done(d, 'partner time', 'private', 18 * 60, 60),
    done(d, 'paperwork', 'work', 19 * 60 + 10, 30),
  ]),
  ...['partner time', 'paperwork'].map((match, i): MemoryEvent => ({
    id: `r${i}`,
    ts: TUE(8).getTime(),
    kind: 'learned_rule',
    dayKey: TODAY,
    rule: { match, stated: `${match} — learned from what you do` },
  })),
]

const stated = (pref: PrefPayload, i: number): MemoryEvent => ({
  id: `p${i}`,
  ts: TUE(8).getTime() + i,
  kind: 'preference',
  dayKey: TODAY,
  pref,
})

describe('PLANNER slice 8 — what the last four weeks say (pure)', () => {
  it('a repeated pattern yields one offer with its evidence line', () => {
    const [priority, ...rest] = detectPlanPrefs(workWeeks(), TODAY, [], [])
    expect(rest).toEqual([])
    expect(priority.key).toBe('work as a priority')
    expect(priority.evidence).toBe(
      '16h of the 22h you finished these four weeks went to work, on 8 days'
    )
    expect(planOfferPhrase(priority)).toBe(
      '16h of the 22h you finished these four weeks went to work, on 8 days — want me to keep work among your priorities?'
    )
    expect(priority.pref).toEqual({
      kind: 'priority',
      match: 'work',
      value: 'priority 1',
      /* the evidence alone: the console's source label says where it came from */
      stated: '16h of the 22h you finished these four weeks went to work, on 8 days',
      spec: { t: 'priority', rank: 1, tag: 'work' },
      source: 'observed',
    })

    const [after] = detectPlanPrefs(eveningsInOrder(), TODAY, [], [])
    expect(after.key).toBe('paperwork after partner time')
    expect(planOfferPhrase(after)).toBe(
      'On 3 days these four weeks you did paperwork right after partner time — want me to plan paperwork after partner time from now on?'
    )
    expect(after.pref).toMatchObject({
      kind: 'ordering',
      match: 'paperwork',
      value: 'after partner time',
      spec: { t: 'if-then', when: 'partner time is done', then: 'paperwork' },
      source: 'observed',
    })
  })

  it('with too little evidence MEW stays silent', () => {
    /* two days of work: under five days and under 5h in all */
    const thin = [1, 2].map((d) => done(d, `report draft ${d}`, 'work', 9 * 60, 120))
    expect(detectPlanPrefs(thin, TODAY, [], [])).toEqual([])
    /* the order on two evenings only */
    const twice = eveningsInOrder().filter((e) => e.dayKey !== ago(3))
    expect(detectPlanPrefs(twice, TODAY, [], [])).toEqual([])
    /* a third evening that went the other way: the order is not a habit */
    const mixed = [
      ...eveningsInOrder(),
      done(4, 'paperwork', 'work', 17 * 60, 30),
      done(4, 'partner time', 'private', 17 * 60 + 40, 60),
    ]
    expect(detectPlanPrefs(mixed, TODAY, [], [])).toEqual([])
    /* an hour and a half apart is not "right after" */
    const apart = eveningsInOrder().map((e) =>
      e.title === 'paperwork' ? { ...e, startMin: 20 * 60 + 30, endMin: 21 * 60 } : e
    )
    expect(detectPlanPrefs(apart, TODAY, [], [])).toEqual([])
    /* history older than four weeks speaks for nothing */
    const old = workWeeks().map((e) => ({ ...e, dayKey: addDaysKey(e.dayKey, -30) }))
    expect(detectPlanPrefs(old, TODAY, [], [])).toEqual([])
  })

  it('a dismissed offer stays quiet for that pattern', () => {
    expect(detectPlanPrefs(workWeeks(), TODAY, [], ['work as a priority'])).toEqual([])
    expect(detectPlanPrefs(eveningsInOrder(), TODAY, [], ['paperwork after partner time'])).toEqual(
      []
    )
  })

  it('a stated rank outranks it: a ranked area is covered, a new one joins below', () => {
    const work = priorityPref('work', 2, 'priorities: fitness, work')
    expect(detectPlanPrefs(workWeeks(), TODAY, [work], [])).toEqual([])
    const tagged = priorityPref('the job', 1, 'the job first', 'work')
    expect(detectPlanPrefs(workWeeks(), TODAY, [tagged], [])).toEqual([])
    const others = [
      priorityPref('fitness', 1, 'priorities: fitness, paperwork'),
      priorityPref('paperwork', 2, 'priorities: fitness, paperwork'),
    ]
    expect(detectPlanPrefs(workWeeks(), TODAY, others, [])[0].pref.spec).toEqual({
      t: 'priority',
      rank: 3,
      tag: 'work',
    })
  })

  it('what MEW observed never hides a task rule, and the console says where it came from', () => {
    const observed = detectPlanPrefs(eveningsInOrder(), TODAY, [], [])[0].pref
    const told: PrefPayload = { ...observed, source: 'stated' }
    expect(taskRuleCovered([], [observed])).toEqual([])
    expect(taskRuleCovered([], [told])).toEqual(['paperwork'])
    expect(ruleSource({ pref: observed })).toBe('from what you do')
    expect(ruleSource({ pref: told })).toBe('you told me')
    expect(ruleSource({ pref: observed, fromBrain: true })).toBe('from your brain')
  })

  it('a fixed-time block that follows another is the calendar, so it is never offered', () => {
    /* a call right after paperwork on three days: the call keeps its clock */
    const calls = [1, 2, 3].flatMap((d) => [
      done(d, 'paperwork', 'work', 9 * 60, 30),
      done(d, 'team call', 'work', 9 * 60 + 35, 30),
    ])
    expect(detectPlanPrefs(calls, TODAY, [], [])).toEqual([])
    /* paperwork right after the call is the owner's choice, so it is offered */
    const after = [1, 2, 3].flatMap((d) => [
      done(d, 'team call', 'work', 9 * 60, 30),
      done(d, 'paperwork', 'work', 9 * 60 + 35, 30),
    ])
    expect(detectPlanPrefs(after, TODAY, [], [])[0]?.key).toBe('paperwork after team call')
    /* the owner's own rule outranks the meeting words: a movable call is a task */
    const movable: PrefPayload = {
      kind: 'flexibility',
      match: 'team call',
      value: 'can move',
      stated: 'my team call can move',
    }
    expect(detectPlanPrefs(calls, TODAY, [movable], [])[0]?.key).toBe('team call after paperwork')
  })

  it('the rule that covers an observed one is found by name or by area', () => {
    const [work] = detectPlanPrefs(workWeeks(), TODAY, [], [])
    const [order] = detectPlanPrefs(eveningsInOrder(), TODAY, [], [])
    expect(observedCovered(work.pref, [])).toBeNull()
    const told = priorityPref('work', 1, 'put work first')
    expect(observedCovered(work.pref, [told])).toBe(told)
    const job = priorityPref('the job', 2, 'the job second', 'work')
    expect(observedCovered(work.pref, [job])).toBe(job)
    const dinner: PrefPayload = {
      kind: 'ordering',
      match: 'Paperwork',
      value: 'after dinner',
      stated: 'paperwork after dinner',
      source: 'stated',
    }
    expect(observedCovered(order.pref, [told])).toBeNull()
    expect(observedCovered(order.pref, [dinner])).toBe(dinner)
  })

  it('a chip carrying anything but an observed priority or order keeps nothing', () => {
    const ok = detectPlanPrefs(workWeeks(), TODAY, [], [])[0].pref
    expect(parseObservedPref(JSON.stringify(ok))).toEqual(ok)
    expect(parseObservedPref(JSON.stringify({ ...ok, source: 'stated' }))).toBeNull()
    expect(parseObservedPref(JSON.stringify({ ...ok, kind: 'budget' }))).toBeNull()
    expect(parseObservedPref('{')).toBeNull()
  })
})

const pristine = useMew.getState()

const boot = async (memory: MemoryEvent[]) => {
  vi.setSystemTime(TUE(9, 40))
  await freshStore(useMew, { at: TUE(9, 40), memory, settings: { sustenance: 'off' }, pristine })
}
/* the learn pass rides a regular tick, never the boot tick */
const tickAt = (d: Date) => {
  vi.setSystemTime(d)
  useMew.getState().tick()
}
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await settle((ms) => vi.advanceTimersByTime(ms))
}
const offers = () =>
  useMew.getState().chat.filter((m) => m.role === 'nudge' && m.nudgeType === 'learn-offer')
const tap = (msg: ChatMessage, id: string) => useMew.getState().nudgeAction(msg.id, id)
const rulebook = () => standingRulebook(useMew.getState()).prefs
const lastMew = () =>
  useMew
    .getState()
    .chat.filter((m) => m.role === 'mew')
    .at(-1)!.body
const observedWork = () =>
  rulebook().find((p) => p.kind === 'priority' && p.match === 'work' && p.source === 'observed')

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('PLANNER slice 8 — offered, then confirmed, through the real store', () => {
  it('a tap keeps the priority as an observed rule, below every stated rank', async () => {
    await boot([
      ...workWeeks(),
      stated(priorityPref('fitness', 1, 'priorities: fitness, paperwork'), 0),
      stated(priorityPref('paperwork', 2, 'priorities: fitness, paperwork'), 1),
    ])
    expect(useMew.getState().brainPrefs).toBeNull()
    tickAt(TUE(9, 41))
    const [offer] = offers()
    expect(offer.body).toBe(
      '16h of the 22h you finished these four weeks went to work, on 8 days — want me to keep work among your priorities?'
    )
    expect(offer.actions!.map((a) => a.label)).toEqual(['yes, it matters', 'leave it off'])

    tap(offer, 'confirm')
    expect(observedWork()).toMatchObject({
      value: 'priority 3',
      spec: { t: 'priority', rank: 3, tag: 'work' },
    })
    expect(priorityOrder(rulebook())).toEqual(['fitness', 'paperwork', 'work'])
    expect(lastMew()).toBe(
      'Got it — work is on your priorities: 1 fitness · 2 paperwork · 3 work. "Put work first" moves it up; "forget that" lets it go.'
    )
    /* one offer a day, and a kept pattern is never offered again */
    tickAt(TUE(9, 42))
    tickAt(new Date(2026, 5, 10, 9, 40))
    expect(offers()).toHaveLength(1)
  })

  it('"forget that" lets it go, and "undo that" brings it back', async () => {
    await boot(workWeeks())
    tickAt(TUE(9, 41))
    tap(offers()[0], 'confirm')
    expect(observedWork()).toBeDefined()

    await say('forget that')
    expect(observedWork()).toBeUndefined()
    expect(lastMew()).toBe('Let go of work (priority 1). "Undo that" brings it back.')

    await say('undo that')
    expect(observedWork()).toMatchObject({ spec: { t: 'priority', rank: 1, tag: 'work' } })
  })

  it('a tap on an offer the owner has since answered in words keeps their words', async () => {
    await boot(workWeeks())
    tickAt(TUE(9, 41))
    const [offer] = offers()
    /* the owner ranks work themselves before tapping the older offer */
    await say('priorities: work, paperwork')
    const before = useMew.getState().memory.length
    tap(offer, 'confirm')
    expect(useMew.getState().memory).toHaveLength(before)
    expect(priorityOrder(rulebook())).toEqual(['work', 'paperwork'])
    expect(
      rulebook()
        .filter((p) => p.kind === 'priority')
        .map((p) => p.source)
    ).toEqual(['stated', 'stated'])
    expect(lastMew()).toBe(
      "Your priorities already cover work: 1 work · 2 paperwork. I'll keep them as they stand."
    )
    /* the offer is settled: the pattern is not offered again */
    tickAt(new Date(2026, 5, 10, 9, 40))
    expect(offers()).toHaveLength(1)
  })

  it('a tap on an order the owner has since stated keeps theirs', async () => {
    await boot(eveningsInOrder())
    tickAt(TUE(9, 41))
    const [offer] = offers()
    useMew.getState().saveStandingPref({
      kind: 'ordering',
      match: 'paperwork',
      value: 'after dinner',
      stated: 'paperwork after dinner',
      source: 'stated',
    })
    tap(offer, 'confirm')
    expect(rulebook().filter((p) => p.kind === 'ordering')).toMatchObject([
      { match: 'paperwork', value: 'after dinner', source: 'stated' },
    ])
    expect(lastMew()).toBe(
      "Your rules already place paperwork: paperwork after dinner. I'll keep it as it stands."
    )
  })

  it('a priority only renumbered keeps where it came from; a named one is told', async () => {
    await boot([
      ...workWeeks(),
      stated(priorityPref('fitness', 1, 'priorities: fitness, paperwork'), 0),
      stated(priorityPref('paperwork', 2, 'priorities: fitness, paperwork'), 1),
    ])
    tickAt(TUE(9, 41))
    tap(offers()[0], 'confirm')
    const evidence = observedWork()!.stated

    /* fitness let go: work moves up a place and stays observed, in its own words */
    await say('forget fitness')
    expect(observedWork()).toMatchObject({ value: 'priority 2', stated: evidence })
    expect(ruleSource({ pref: observedWork()! })).toBe('from what you do')

    /* the owner names work: from then on it is theirs */
    await say('put work first')
    const work = rulebook().find((p) => p.kind === 'priority' && p.match === 'work')!
    expect(work).toMatchObject({ value: 'priority 1', source: 'stated', stated: 'put work first' })
    expect(ruleSource({ pref: work })).toBe('you told me')
    /* paperwork, only moved down, keeps its own words */
    expect(rulebook().find((p) => p.match === 'paperwork')).toMatchObject({
      value: 'priority 2',
      stated: 'priorities: fitness, paperwork',
      source: 'stated',
    })
  })

  it('"forget that" anywhere else stays a shrug', async () => {
    await boot(workWeeks())
    tickAt(TUE(9, 41))
    tap(offers()[0], 'confirm')
    await say('what are my priorities?')
    await say('forget that')
    expect(observedWork()).toBeDefined()
  })

  it('"leave it off" keeps that pattern quiet', async () => {
    await boot(workWeeks())
    tickAt(TUE(9, 41))
    tap(offers()[0], 'dismiss')
    expect(observedWork()).toBeUndefined()
    expect(dismissedMatchesFrom(useMew.getState().memory)).toContain('work as a priority')
    tickAt(new Date(2026, 5, 10, 9, 40))
    tickAt(new Date(2026, 5, 11, 9, 40))
    expect(offers()).toHaveLength(1)
  })

  it('with too little evidence MEW stays silent', async () => {
    await boot([1, 2].map((d) => done(d, `report draft ${d}`, 'work', 9 * 60, 120)))
    tickAt(TUE(9, 41))
    expect(offers()).toEqual([])
  })

  it('an "X after Y" tap keeps an observed order the model reads', async () => {
    await boot(eveningsInOrder())
    tickAt(TUE(9, 41))
    const [offer] = offers()
    expect(offer.body).toBe(
      'On 3 days these four weeks you did paperwork right after partner time — want me to plan paperwork after partner time from now on?'
    )
    expect(offer.actions!.map((a) => a.label)).toEqual(['yes, keep that order', 'keep it loose'])

    tap(offer, 'confirm')
    expect(rulebook().find((p) => p.kind === 'ordering')).toMatchObject({
      match: 'paperwork',
      value: 'after partner time',
      spec: { t: 'if-then', when: 'partner time is done', then: 'paperwork' },
      source: 'observed',
    })
    expect(prefLinesFrom(useMew.getState().memory, null)).toContain(
      'paperwork → after partner time'
    )
    expect(lastMew()).toBe(
      'Got it — I\'ll plan paperwork after partner time. "Forget that" lets it go.'
    )

    await say('forget that')
    expect(rulebook().some((p) => p.kind === 'ordering')).toBe(false)
    await say('undo that')
    expect(rulebook().find((p) => p.kind === 'ordering')?.source).toBe('observed')
  })
})
