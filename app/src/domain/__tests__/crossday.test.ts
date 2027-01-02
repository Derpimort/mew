/* PLANNER slice 5: MEW picks the day. planAcross places several items across
   the coming week, the owner's first priority choosing first and the scarcest
   item next, each item's sessions on days of their own and inside its weekly
   budget; and with no planner prefs every existing ranking stays byte for
   byte what it was. Pure. Fixtures use the neutral scenario: paperwork,
   personal time, partner time. */

import { describe, expect, it } from 'vitest'
import type { Block, PrefPayload } from '../types'
import { driftCollisions } from '../mover'
import { scoreSlots, type SlotQuery } from '../scheduler'
import { placementTiers, type PlanCtx } from '../placement'
import { planAcross } from '../planAcross'
import { priorityPref } from '../planPrefs'
import { weekKeys, fromDayKey } from '../time'

/* the existing ranking, digested: every scorer, tier and drift output over a
   varied week, with no planner prefs, and with planner prefs that name other
   items. The expected digest was recorded on v2026.12-rc2 6eed48e, before
   this slice. */
const TODAY = '2026-06-09' // a Tuesday
const NOW = 9 * 60 + 10
const OWN_HOURS = { startMin: 9 * 60, endMin: 22 * 60 + 30 }

function fx(over: Partial<Block>): Block {
  return {
    id: over.id ?? 'x',
    title: 'Paperwork',
    tag: 'work',
    dayKey: TODAY,
    startMin: 9 * 60,
    endMin: 10 * 60,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
  }
}
const WEEK: Block[] = [
  fx({ id: 'standup', title: 'Standup call', startMin: 9 * 60 + 30, endMin: 10 * 60 + 30 }),
  fx({ id: 'lunch', title: 'Lunch', tag: 'private', startMin: 12 * 60, endMin: 12 * 60 + 45 }),
  fx({ id: 'pw', title: 'Paperwork', startMin: 14 * 60, endMin: 16 * 60 }),
  fx({ id: 'rest', title: 'Breather', tag: 'rest', startMin: 16 * 60, endMin: 16 * 60 + 15 }),
  fx({
    id: 'client',
    title: 'Client meeting',
    dayKey: '2026-06-10',
    startMin: 10 * 60,
    endMin: 12 * 60,
    external: { calId: 'cal', eventId: 'c1' },
  }),
  fx({
    id: 'pt',
    title: 'Personal time',
    tag: 'private',
    dayKey: '2026-06-10',
    startMin: 15 * 60,
    endMin: 16 * 60,
  }),
  fx({
    id: 'workshop',
    title: 'Workshop',
    dayKey: '2026-06-11',
    startMin: 9 * 60,
    endMin: 17 * 60,
    external: { calId: 'cal', eventId: 'w1' },
  }),
  fx({
    id: 'partner',
    title: 'Partner time',
    tag: 'private',
    dayKey: '2026-06-12',
    startMin: 18 * 60,
    endMin: 19 * 60,
  }),
  fx({
    id: 'gym',
    title: 'Gym',
    tag: 'health',
    dayKey: '2026-06-13',
    startMin: 10 * 60,
    endMin: 11 * 60,
  }),
]
const OLD_RULES: PrefPayload[] = [
  { kind: 'time-default', match: 'gym', value: 'starts 07:00', stated: 'gym at 7' },
]
/* planner rules about an item the week never holds */
const ELSEWHERE: PrefPayload[] = [
  {
    kind: 'priority',
    match: 'reading',
    value: '1',
    stated: 'reading first',
    spec: { t: 'priority', rank: 1 },
  },
  {
    kind: 'budget',
    match: 'reading',
    value: 'cap 2h',
    stated: 'reading 2h a week',
    spec: { t: 'budget', unit: 'min', cap: 120, dailyFloorMin: 30 },
  },
  {
    kind: 'anchor',
    match: 'reading',
    value: '21:00',
    stated: 'reading at 9pm',
    spec: { t: 'anchor', atMin: 21 * 60, toleranceMin: 30 },
  },
  {
    kind: 'flex',
    match: 'reading',
    value: '20:00-22:00',
    stated: 'reading between 8 and 10',
    spec: { t: 'flex', minMin: 30, maxMin: 60, earliestStartMin: 20 * 60, latestStartMin: 22 * 60 },
  },
]
const QUERIES: SlotQuery[] = [
  { title: 'Paperwork', tag: 'work', durationMin: 60 },
  { title: 'Personal time', tag: 'private', durationMin: 60 },
  { title: 'Partner time', tag: 'private', durationMin: 90 },
  { title: 'Lunch', tag: 'private', durationMin: 45 },
  { title: 'Deck', tag: 'work', durationMin: 90, window: 'afternoon', windowFirm: true },
  { title: 'Inbox', tag: 'work', durationMin: 30, due: 17 * 60 },
  { title: 'Gym', tag: 'health', durationMin: 60 },
  { title: 'Stretch', tag: 'rest', durationMin: 20 },
  { title: 'Paperwork', tag: 'work', durationMin: 120, window: 'evening' },
]

function rankingOutputs(prefs: PrefPayload[]): unknown[] {
  const out: unknown[] = []
  for (const hours of [undefined, OWN_HOURS])
    for (const q of QUERIES)
      out.push(scoreSlots(WEEK, q, TODAY, NOW, prefs, undefined, 7, undefined, 0, hours))
  const ctx = { todayKey: TODAY, nowMin: NOW, hours: OWN_HOURS, prefs }
  for (const [q, dayKey] of [
    [QUERIES[0], '2026-06-11'],
    [QUERIES[2], TODAY],
    [QUERIES[1], '2026-06-10'],
  ] as const)
    out.push(placementTiers(WEEK, q, { dayKey }, ctx))
  const placed = fx({
    id: 'new',
    title: 'Paperwork',
    dayKey: '2026-06-10',
    startMin: 15 * 60,
    endMin: 16 * 60,
  })
  out.push(driftCollisions([...WEEK, placed], placed, TODAY, NOW, prefs))
  return out
}

/** FNV-1a over the JSON, with its length: equal digests, equal bytes */
function digest(v: unknown): string {
  const s = JSON.stringify(v)
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return `${s.length}:${h.toString(16)}`
}

const MON = '2026-06-08' // a Monday: the week ahead is the whole week
const HOURS = { startMin: 9 * 60, endMin: 22 * 60 + 30 }
const ctx = (prefs: PrefPayload[] = []): PlanCtx => ({
  todayKey: MON,
  nowMin: 8 * 60,
  hours: HOURS,
  prefs,
})
const budget = (match: string, cap: number): PrefPayload => ({
  kind: 'budget',
  match,
  value: `up to ${cap} min a week`,
  stated: `${match}, up to ${cap / 60}h a week`,
  spec: { t: 'budget', unit: 'min', cap },
})

describe('planAcross — MEW picks the day', () => {
  it('3-4 sessions of a budgeted activity land on three days inside the cap', () => {
    const prefs = [budget('personal time', 180)]
    const { placed, waits } = planAcross(
      [],
      [{ title: 'Personal time', tag: 'private', durationMin: 60, count: 3, upTo: 4 }],
      ctx(prefs)
    )
    expect(placed).toHaveLength(3)
    expect(new Set(placed.map((p) => p.dayKey)).size).toBe(3)
    const week = weekKeys(fromDayKey(MON))
    expect(placed.every((p) => week.includes(p.dayKey))).toBe(true)
    expect(placed.reduce((sum, p) => sum + p.endMin - p.startMin, 0)).toBeLessThanOrEqual(180)
    expect(placed.flatMap((p) => p.notes)).toEqual([])
    expect(waits).toEqual([])
    /* with room under the cap, the fourth lands too, on a fourth day */
    const roomy = planAcross(
      [],
      [{ title: 'Personal time', tag: 'private', durationMin: 60, count: 3, upTo: 4 }],
      ctx([budget('personal time', 240)])
    )
    expect(new Set(roomy.placed.map((p) => p.dayKey)).size).toBe(4)
  })

  it('a session the week has no day for lands beside another and says what it costs', () => {
    const prefs = [budget('personal time', 120)]
    const { placed } = planAcross(
      [],
      [{ title: 'Personal time', tag: 'private', durationMin: 60, count: 3 }],
      ctx(prefs)
    )
    /* the third asked-for session still lands; past the cap, it says so */
    expect(placed).toHaveLength(3)
    expect(placed[2].notes).toEqual([
      { kind: 'budget', text: 'takes personal time past your 2h a week', minutes: 60 },
    ])
  })

  it('the scarcest item chooses before a roomy one, whatever the order asked', () => {
    /* today only: one free hour at 10:00, one free half hour at 15:00 */
    const day: Block[] = [
      fx({ id: 'a', title: 'Workshop', dayKey: MON, startMin: 9 * 60, endMin: 10 * 60 }),
      fx({ id: 'b', title: 'Workshop', dayKey: MON, startMin: 11 * 60, endMin: 15 * 60 }),
      fx({ id: 'c', title: 'Workshop', dayKey: MON, startMin: 15 * 60 + 30, endMin: 22 * 60 + 30 }),
    ]
    const { placed, waits } = planAcross(
      day,
      [
        { title: 'Inbox', tag: 'work', durationMin: 30 },
        { title: 'Paperwork', tag: 'work', durationMin: 60 },
      ],
      ctx(),
      0
    )
    expect(placed.map((p) => [p.title, p.startMin])).toEqual([
      ['Paperwork', 10 * 60],
      ['Inbox', 15 * 60],
    ])
    expect(waits).toEqual([])
  })

  it('the first-ranked item chooses first, and each placement carries its notes', () => {
    const prefs = [
      priorityPref('partner time', 1, 'partner time first'),
      budget('personal time', 60),
    ]
    const week: Block[] = [
      fx({
        id: 'pt',
        title: 'Personal time',
        tag: 'private',
        dayKey: MON,
        startMin: 19 * 60,
        endMin: 20 * 60,
      }),
    ]
    const { placed } = planAcross(
      week,
      [
        { title: 'Personal time', tag: 'private', durationMin: 60 },
        { title: 'Partner time', tag: 'private', durationMin: 60 },
      ],
      ctx(prefs)
    )
    expect(placed.map((p) => p.title)).toEqual(['Partner time', 'Personal time'])
    expect(placed[0].notes).toEqual([])
    expect(placed[1].notes.map((n) => n.kind)).toEqual(['budget'])
    expect(placed.every((p) => p.tier === 'fits')).toBe(true)
  })
})

describe('no planner prefs: the ranking stays as it was', () => {
  /* recorded on v2026.12-rc2 6eed48e with this same fixture, before the slice */
  const BEFORE = '271882:a088cefb'

  it('no planner prefs gives identical ranking', () => {
    const out = rankingOutputs(OLD_RULES)
    expect(digest(out)).toBe(BEFORE)
    /* nothing ranks above the new work, so nothing keeps its time for rank */
    const placed = fx({
      id: 'new',
      title: 'Paperwork',
      dayKey: '2026-06-10',
      startMin: 15 * 60,
      endMin: 16 * 60,
    })
    expect(driftCollisions([...WEEK, placed], placed, TODAY, NOW, OLD_RULES).kept).toBeUndefined()
    /* the scorer's own candidates carry no notes key at all */
    expect(JSON.stringify(out.slice(0, QUERIES.length * 2))).not.toContain('"notes"')
  })

  it('planner prefs about other items leave every ranking as it was', () => {
    expect(digest(rankingOutputs([...OLD_RULES, ...ELSEWHERE]))).toBe(BEFORE)
  })
})
