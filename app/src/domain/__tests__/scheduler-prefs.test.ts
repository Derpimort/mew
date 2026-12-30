/* PLANNER slice 5: the scorer honours the owner's planner rules. One named
   case per term: anchor proximity (scaled by its tolerance), the flex start
   window, the weekly budget's floor and cap, the work stop, and priority rank
   as tie-break and as who yields. Every term ranks and notes; none refuses a
   slot. Pure. Fixtures use the neutral scenario: paperwork, personal time,
   partner time. */

import { describe, expect, it } from 'vitest'
import type { Block, PrefPayload, PrefSpec } from '../types'
import { driftCollisions } from '../mover'
import { scoreSlots, type SlotCandidate, type SlotQuery } from '../scheduler'
import { placementTiers, type PlanCtx } from '../placement'
import { planAcross } from '../planAcross'
import { priorityPref } from '../planPrefs'
import { outranks, plannerTermsFor, rankFor, workStopMin } from '../plannerTerms'

const MON = '2026-06-08' // a Monday
const TUE = '2026-06-09'
const SAT = '2026-06-13'
const NEXT_MON = '2026-06-15'
const HOURS = { startMin: 9 * 60, endMin: 22 * 60 + 30 }
const EARLY = 8 * 60

const rule = (kind: PrefPayload['kind'], match: string, spec: PrefSpec): PrefPayload => ({
  kind,
  match,
  value: match,
  stated: match,
  spec,
})
const anchor = (match: string, atMin: number, toleranceMin: number, weekendToleranceMin?: number) =>
  rule('anchor', match, {
    t: 'anchor',
    atMin,
    toleranceMin,
    ...(weekendToleranceMin != null ? { weekendToleranceMin } : {}),
  })
const flex = (match: string, earliestStartMin: number, latestStartMin: number) =>
  rule('flex', match, { t: 'flex', minMin: 30, maxMin: 60, earliestStartMin, latestStartMin })
const budget = (match: string, spec: Omit<Extract<PrefSpec, { t: 'budget' }>, 't'>) =>
  rule('budget', match, { t: 'budget', ...spec })

function block(over: Partial<Block>): Block {
  return {
    id: over.id ?? 'x',
    title: 'Paperwork',
    tag: 'work',
    dayKey: MON,
    startMin: 9 * 60,
    endMin: 10 * 60,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
  }
}
const q = (title: string, tag: SlotQuery['tag'] = 'private', durationMin = 60): SlotQuery => ({
  title,
  tag,
  durationMin,
})
const score = (blocks: Block[], query: SlotQuery, prefs: PrefPayload[], todayKey = MON) =>
  scoreSlots(blocks, query, todayKey, EARLY, prefs, undefined, 7, undefined, 0, HOURS)
const at = (list: SlotCandidate[], dayKey: string, startMin: number) =>
  list.find((c) => c.dayKey === dayKey && c.startMin === startMin)!

describe('scoreSlots — the planner terms', () => {
  it('anchor proximity: full inside the tolerance, a note past it, scaled by the weekend tolerance', () => {
    const prefs = [anchor('partner time', 19 * 60, 30, 90)]
    const list = score([], q('Partner time'), prefs)
    const top = list[0]
    expect(top.dayKey).toBe(MON)
    expect(Math.abs(top.startMin - 19 * 60)).toBeLessThanOrEqual(30)
    expect(top.notes).toBeUndefined()
    expect(at(list, MON, 10 * 60).notes).toEqual([
      { kind: 'anchor', text: 'starts 9h before your usual 19:00', minutes: 540 },
    ])
    /* 20:30 sits 90 min off: outside Monday's 30, inside Saturday's 90 */
    expect(at(list, MON, 20 * 60 + 30).notes?.[0]).toMatchObject({ kind: 'anchor', minutes: 90 })
    expect(at(list, SAT, 20 * 60 + 30).notes).toBeUndefined()
    expect(at(list, SAT, 20 * 60 + 30).score).toBeGreaterThan(at(list, MON, 20 * 60 + 30).score)
    /* without the anchor the evening ranks low, past the classic day */
    expect(score([], q('Partner time'), [])[0].startMin).toBeLessThan(18 * 60)
  })

  it('flex window: the start lands inside the window, and a start outside it is listed with a note', () => {
    const prefs = [flex('personal time', 19 * 60, 20 * 60 + 30)]
    const list = score([], q('Personal time'), prefs)
    const top = list[0]
    expect(top.startMin).toBeGreaterThanOrEqual(19 * 60)
    expect(top.startMin).toBeLessThanOrEqual(20 * 60 + 30)
    expect(top.why).toContain('inside your window')
    const morning = at(list, MON, 10 * 60)
    expect(morning.notes).toEqual([
      { kind: 'window', text: 'starts outside your 19:00–20:30 window for personal time' },
    ])
    expect(morning.score).toBeLessThan(top.score / 10)
  })

  it('budget floor: a day behind its daily floor scores up, a day that holds a session spreads', () => {
    const prefs = [budget('paperwork', { unit: 'min', dailyFloorMin: 60 })]
    /* Monday already holds its hour of paperwork; Tuesday holds none */
    const blocks = [block({ id: 'mon', dayKey: MON })]
    const withFloor = score(blocks, q('Paperwork', 'work'), prefs)
    const plain = score(blocks, q('Paperwork', 'work'), [])
    expect(plain[0].dayKey).toBe(MON)
    expect(withFloor[0].dayKey).toBe(TUE)
    expect(at(withFloor, TUE, 14 * 60).score).toBeGreaterThan(at(plain, TUE, 14 * 60).score)
    expect(at(withFloor, MON, 14 * 60).score).toBeLessThan(at(plain, MON, 14 * 60).score)
    expect(withFloor[0].notes).toBeUndefined()
  })

  it('budget cap: a slot past the weekly cap scores down with a note, and next week leads', () => {
    const prefs = [budget('personal time', { unit: 'min', cap: 120 })]
    const blocks = [
      block({
        id: 'a',
        title: 'Personal time',
        tag: 'private',
        dayKey: MON,
        startMin: 19 * 60,
        endMin: 20 * 60,
      }),
      block({
        id: 'b',
        title: 'Personal time',
        tag: 'private',
        dayKey: TUE,
        startMin: 19 * 60,
        endMin: 20 * 60,
      }),
    ]
    const list = score(blocks, q('Personal time'), prefs)
    const thisWeek = at(list, '2026-06-10', 10 * 60)
    expect(thisWeek.notes).toEqual([
      { kind: 'budget', text: 'takes personal time past your 2h a week', minutes: 60 },
    ])
    expect(list[0].dayKey).toBe(NEXT_MON)
    expect(list[0].notes).toBeUndefined()
    /* a count budget names its sessions */
    const sessions = score(blocks, q('Personal time'), [
      budget('personal time', { unit: 'count', cap: 2 }),
    ])
    expect(at(sessions, '2026-06-10', 10 * 60).notes).toEqual([
      { kind: 'budget', text: 'takes personal time past your 2 sessions a week' },
    ])
  })

  it('the work stop: work past the owner’s stop ranks low and says so; other tags keep the classic day', () => {
    const prefs = [anchor('work stop', 17 * 60, 0)]
    expect(workStopMin(prefs)).toBe(17 * 60)
    /* the remember tool's convention names it; other anchors about work stay anchors */
    expect(workStopMin([anchor('Work  Stop', 17 * 60, 0)])).toBe(17 * 60)
    expect(workStopMin([anchor('end-of-week work review', 16 * 60, 30)])).toBeNull()
    expect(workStopMin([anchor('stop work', 17 * 60, 0)])).toBeNull()
    const list = score([], q('Paperwork', 'work'), prefs)
    const plain = score([], q('Paperwork', 'work'), [])
    const late = at(list, MON, 16 * 60 + 30)
    expect(late.notes).toEqual([
      { kind: 'past-hours', text: 'runs 30 min past your 17:00 stop', minutes: 30 },
    ])
    expect(late.score).toBeLessThan(at(plain, MON, 16 * 60 + 30).score)
    /* the stop pulls no block itself, and a private item reads the classic day */
    expect(plannerTermsFor(q('Personal time'), prefs)).toBeNull()
    expect(score([], q('Personal time'), prefs)).toEqual(score([], q('Personal time'), []))
  })
})

describe('priority rank', () => {
  const ranks = [
    priorityPref('personal time', 1, 'personal time first'),
    priorityPref('paperwork', 2, 'then paperwork'),
  ]

  it('reads a rank by title or by tag, and a ranked block outranks an unranked one', () => {
    expect(rankFor({ title: 'Personal time', tag: 'private' }, ranks)).toBe(1)
    expect(rankFor({ title: 'Paperwork — taxes', tag: 'work' }, ranks)).toBe(2)
    expect(rankFor({ title: 'Inbox', tag: 'work' }, [priorityPref('work', 3, 'work third')])).toBe(
      3
    )
    expect(rankFor({ title: 'Inbox', tag: 'work' }, ranks)).toBeNull()
    expect(outranks(1, 2)).toBe(true)
    expect(outranks(2, null)).toBe(true)
    expect(outranks(null, 1)).toBe(false)
    expect(outranks(null, null)).toBe(false)
  })

  it('rank as tie-break: two items want the one free hour, and the first-ranked takes it', () => {
    const day = [
      block({ id: 'full', title: 'Workshop', dayKey: MON, startMin: 9 * 60, endMin: 21 * 60 + 30 }),
    ]
    const items = [
      { title: 'Paperwork', tag: 'work' as const, durationMin: 60 },
      { title: 'Personal time', tag: 'private' as const, durationMin: 60 },
    ]
    const ctx: PlanCtx = { todayKey: MON, nowMin: EARLY, hours: HOURS }
    const plain = planAcross(day, items, ctx, 0)
    expect(plain.placed.map((p) => p.title)).toEqual(['Paperwork'])
    expect(plain.waits).toEqual(['Personal time'])
    const ranked = planAcross(day, items, { ...ctx, prefs: ranks.slice(0, 1) }, 0)
    expect(ranked.placed.map((p) => [p.title, p.startMin])).toEqual([
      ['Personal time', 21 * 60 + 30],
    ])
    expect(ranked.waits).toEqual(['Paperwork'])
  })

  it('rank as tie-break when time is shared: the lower-ranked flexible block is the one that shares', () => {
    const day = [
      block({
        id: 'fixed',
        title: 'Workshop',
        external: { calId: 'cal', eventId: 'e1' },
        startMin: 9 * 60,
        endMin: 13 * 60,
      }),
      block({
        id: 'pt',
        title: 'Personal time',
        tag: 'private',
        startMin: 13 * 60,
        endMin: 14 * 60,
      }),
      block({ id: 'pw', title: 'Paperwork', tag: 'work', startMin: 14 * 60, endMin: 15 * 60 }),
      block({
        id: 'late',
        title: 'Workshop',
        external: { calId: 'cal', eventId: 'e2' },
        startMin: 15 * 60,
        endMin: 22 * 60 + 30,
      }),
    ]
    const ctx: PlanCtx = { todayKey: MON, nowMin: EARLY, hours: HOURS }
    const shares = (prefs: PrefPayload[]) =>
      placementTiers(day, q('Partner time'), { dayKey: MON }, { ...ctx, prefs })[3][0]
    expect(shares([]).notes.map((n) => n.blockId)).toEqual(['pt'])
    expect(shares(ranks).notes.map((n) => n.blockId)).toEqual(['pw'])
  })

  it('rank as who yields: a block ranked above the new work keeps its time and is offered', () => {
    const placed = block({ id: 'new', title: 'Paperwork', startMin: 14 * 60, endMin: 15 * 60 })
    const pt = block({
      id: 'pt',
      title: 'Personal time',
      tag: 'private',
      startMin: 14 * 60,
      endMin: 15 * 60,
    })
    const blocks = [pt, placed]
    const plain = driftCollisions(blocks, placed, MON, EARLY)
    expect(plain.drifts.map((d) => d.block.id)).toEqual(['pt'])
    const ranked = driftCollisions(blocks, placed, MON, EARLY, ranks)
    expect(ranked.drifts).toEqual([])
    expect(ranked.kept?.map((b) => b.id)).toEqual(['pt'])
    expect(ranked.stuck).toEqual([])
    /* ranked below the new work, it yields as before */
    const below = driftCollisions(blocks, placed, MON, EARLY, [
      priorityPref('paperwork', 1, 'paperwork first'),
      priorityPref('personal time', 2, 'then personal time'),
    ])
    expect(below.drifts.map((d) => d.block.id)).toEqual(['pt'])
  })
})

describe('task 158: a budget weighs the items it would count', () => {
  const prefs = [
    budget('work', { unit: 'min', cap: 4 * 60 }),
    budget('paperwork', { unit: 'min', floor: 210 }),
  ]
  /* 4h of work-tagged blocks, none of them titled "work" */
  const week = [
    block({ id: 'fb', title: 'Feature build', startMin: 9 * 60, endMin: 12 * 60 }),
    block({ id: 'cr', title: 'Code review', startMin: 13 * 60, endMin: 14 * 60 }),
  ]

  it('a budget named for a tag speaks for every item that carries the tag, and no other', () => {
    expect(plannerTermsFor(q('Design review', 'work'), prefs)?.budget?.match).toBe('work')
    expect(plannerTermsFor(q('Walk after work', 'private'), prefs)?.budget).toBeUndefined()
    /* a budget named for a title still speaks for that title */
    expect(plannerTermsFor(q('paperwork', 'private'), prefs)?.budget?.match).toBe('paperwork')
  })

  it("a new work block past the work cap says so, a walk after work doesn't", () => {
    const work = at(score(week, q('Design review', 'work'), prefs), TUE, 15 * 60)
    expect(work.notes ?? []).toContainEqual({
      kind: 'budget',
      text: 'takes work past your 4h a week',
      minutes: 60,
    })
    const walk = at(score(week, q('Walk after work'), prefs), TUE, 15 * 60)
    expect((walk.notes ?? []).filter((n) => n.kind === 'budget')).toEqual([])
  })

  /* round 2, B1: the budget that names the title speaks before the one named
     for its tag, in either order; the tag budget speaks for the rest */
  it.each([
    ['Email', 'work', ['work', 'email'], 'email'],
    ['Gym', 'health', ['health', 'gym'], 'gym'],
    ['Paperwork', 'private', ['life', 'paperwork'], 'paperwork'],
    ['Feature build', 'work', ['work', 'email'], 'work'],
  ] as const)('%s [%s] under %j: the %s budget speaks for it', (title, tag, names, who) => {
    const both = names.map((m) => budget(m, { unit: 'min', cap: 120 }))
    expect(plannerTermsFor(q(title, tag), both)?.budget?.match).toBe(who)
    expect(plannerTermsFor(q(title, tag), [...both].reverse())?.budget?.match).toBe(who)
  })

  it('a gym cap holds under an earlier health floor: 3 sessions placed, not 5', () => {
    const rules = [
      budget('health', { unit: 'min', floor: 240 }),
      budget('gym', { unit: 'count', cap: 3 }),
    ]
    const ctx: PlanCtx = { todayKey: MON, nowMin: EARLY, hours: HOURS, prefs: rules }
    const items = [{ title: 'Gym', tag: 'health' as const, durationMin: 60, count: 2, upTo: 5 }]
    expect(planAcross([], items, ctx).placed.filter((p) => p.title === 'Gym')).toHaveLength(3)
  })
})
