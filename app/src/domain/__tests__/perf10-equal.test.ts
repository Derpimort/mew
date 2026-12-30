/* PERF 10 (task 123): the tick's reads of history stop growing with it, and
   say the same. On one synthetic year (a fixed seed, neutral titles):
   - aggregates passes over days outside its windows by their dayKey: equal
     to the function as it was, on every day of the year, raw and folded;
   - detectTaskRules groups in place: the rules it gives are the ones each
     group as it was grouped gives;
   - the inbox pass fits only the items it may offer: the offer it posts is
     the one the whole list gave;
   - what the store now reads once per day (aggregates, insights, the rules
     the fortnight contradicts) and once per minute (the Inbox's offers)
     reads nothing finer than that. */

import { describe, expect, it } from 'vitest'
import { aggregates, consolidate, type MemoryAggregates } from '../memory'
import { computeInsights, normTitle, prefContradictions } from '../insights'
import { detectTaskRules } from '../learn'
import { fitOffers } from '../inbox'
import { addDaysKey, dayKey, fromDayKey, weekKey } from '../time'
import type { Block, Capture, MemoryEvent, MemoryKind, PrefPayload, Tag } from '../types'

const TODAY = new Date(2026, 11, 29, 9, 40)

/* ── as they were (33e72d7), word for word ── */

function aggregatesAsItWas(events: MemoryEvent[], today: Date): MemoryAggregates {
  const todayKey = dayKey(today)
  const deepByDay = new Map<string, number>()
  for (const e of events) {
    if (e.kind !== 'completed' || !e.deep || !e.plannedMin) continue
    if (e.dayKey >= todayKey) continue
    deepByDay.set(e.dayKey, (deepByDay.get(e.dayKey) ?? 0) + e.plannedMin)
  }
  const floor14 = addDaysKey(todayKey, -14)
  const recent = [...deepByDay.entries()].filter(([k]) => k >= floor14).map(([, v]) => v / 60)
  recent.sort((a, b) => a - b)
  const realisticBestH =
    recent.length >= 3
      ? Math.round(
          (recent.length % 2
            ? recent[(recent.length - 1) / 2]
            : (recent[recent.length / 2 - 1] + recent[recent.length / 2]) / 2) * 2
        ) / 2
      : null
  const byWeek = new Map<string, { rolled: number; completed: number }>()
  for (const e of events) {
    if (e.kind !== 'rolled' && e.kind !== 'completed') continue
    const wk = weekKey(fromDayKey(e.dayKey))
    const slot = byWeek.get(wk) ?? { rolled: 0, completed: 0 }
    if (e.kind === 'rolled') slot.rolled++
    else slot.completed++
    byWeek.set(wk, slot)
  }
  const thisWeek = weekKey(today)
  const firstWeek = addDaysKey(thisWeek, -28)
  const weeks = [...byWeek.entries()]
    .filter(([wk]) => wk < thisWeek && wk >= firstWeek)
    .sort(([a], [b]) => (a < b ? -1 : 1))
  const carryRatioByWeek = weeks.map(([, v]) =>
    v.rolled + v.completed === 0 ? 0 : v.rolled / (v.rolled + v.completed)
  )
  const carryRatio = carryRatioByWeek.length ? carryRatioByWeek[carryRatioByWeek.length - 1] : 0
  const floor7 = addDaysKey(todayKey, -7)
  let kept = 0
  let skipped = 0
  const restByDay = new Map<string, 'kept' | 'skipped'>()
  for (const e of events) {
    if (e.kind !== 'rest_kept' && e.kind !== 'rest_skipped') continue
    if (e.dayKey < floor7 || e.dayKey >= todayKey) continue
    if (e.kind === 'rest_kept') kept++
    else skipped++
    restByDay.set(e.dayKey, e.kind === 'rest_kept' ? 'kept' : 'skipped')
  }
  const restKeptRatio = kept + skipped === 0 ? null : kept / (kept + skipped)
  let restSkippedStreak = 0
  for (let i = 1; i <= 7; i++) {
    const k = addDaysKey(todayKey, -i)
    const v = restByDay.get(k)
    if (v === 'skipped') restSkippedStreak++
    else if (v === 'kept') break
  }
  return { realisticBestH, carryRatioByWeek, carryRatio, restKeptRatio, restSkippedStreak }
}

/* detectTaskRules' grouping as it was (the rest of it did not change) */
function groupsAsTheyWere(events: readonly MemoryEvent[]): Map<string, MemoryEvent[]> {
  const groups = new Map<string, MemoryEvent[]>()
  for (const e of events) {
    if (e.kind !== 'completed' || !e.title) continue
    const k = normTitle(e.title)
    if (!k) continue
    groups.set(k, [...(groups.get(k) ?? []), e])
  }
  return groups
}

/* ── one synthetic year ── */

function seeded(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const TITLES = ['Draft notes', 'Review a deck', 'Walk', 'Reading', 'Inbox pass', 'Gym', 'Deploy']
const TAGS: Tag[] = ['work', 'health', 'rest', 'private']

/* two habits the year keeps (so it holds rules and contradicts the two
   stated ones); every other row is drawn at random */
const HABITS: Record<string, { tag: Tag; startMin: number; plannedMin: number; titles: string[] }> =
  {
    /* one rule each, under titles that differ but group as one: the rule's
     title is its group's last row's, so the order in a group shows */
    Gym: { tag: 'health', startMin: 18 * 60, plannedMin: 60, titles: ['Gym', 'gym', 'Gym — legs'] },
    Deploy: { tag: 'work', startMin: 14 * 60, plannedMin: 90, titles: ['Deploy', 'deploy — api'] },
  }

function year() {
  const rand = seeded(123)
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)]
  const memory: MemoryEvent[] = []
  const blocks: Block[] = []
  let n = 0
  for (let i = 364; i >= -7; i--) {
    const date = new Date(TODAY)
    date.setDate(date.getDate() - i)
    const day = dayKey(date)
    const midnight = fromDayKey(day).getTime()
    for (let k = 0; k < 14; k++) {
      const base = pick(TITLES)
      const habit = HABITS[base]
      const title = habit ? pick(habit.titles) : base
      const startMin = habit?.startMin ?? 420 + Math.floor(rand() * 780)
      const plannedMin = habit?.plannedMin ?? pick([15, 30, 45, 60, 90])
      const tag = habit?.tag ?? pick(TAGS)
      const status = i < 0 ? 'open' : rand() < 0.85 ? 'done' : 'rolled'
      blocks.push({
        id: `b-${(n++).toString(36)}`,
        title,
        tag,
        dayKey: day,
        startMin,
        endMin: startMin + plannedMin,
        protected: tag === 'rest',
        status,
        calendarRefs: [],
        estimateSource: 'user',
      })
      if (i <= 0) continue
      const kind: MemoryKind = status === 'done' ? 'completed' : 'rolled'
      memory.push({
        id: `e-${(n++).toString(36)}`,
        ts: midnight + (startMin + plannedMin) * 60_000,
        kind,
        dayKey: day,
        title,
        tag,
        plannedMin,
        deep: tag === 'work' && plannedMin >= 60,
        startMin,
        endMin: startMin + plannedMin,
      })
    }
    if (i <= 0) continue
    for (let k = 0; k < 6; k++)
      memory.push({
        id: `e-${(n++).toString(36)}`,
        ts: midnight + (480 + k * 60) * 60_000,
        kind: pick([
          'interruption',
          'drift',
          'nudge_outcome',
          'rest_kept',
          'rest_skipped',
        ] as const),
        dayKey: day,
        startMin: 480 + k * 60,
      })
  }
  const prefs: PrefPayload[] = [
    { kind: 'time-default', match: 'gym', value: 'starts 07:00', stated: 'gym at 7' },
    { kind: 'duration-default', match: 'deploy', value: '45m', stated: 'deploys take 45m' },
  ]
  for (const pref of prefs)
    memory.push({
      id: `pref-${pref.match}`,
      ts: TODAY.getTime() - 86_400_000 * 30,
      kind: 'preference',
      dayKey: addDaysKey(dayKey(TODAY), -30),
      pref,
    })
  const captures: Capture[] = TITLES.flatMap((title, k) => [
    {
      id: `c-${k}`,
      title: `${title} again`,
      createdAt: TODAY.getTime() - k * 3_600_000,
      status: 'open' as const,
      durationMin: pick([30, 45, 60]),
      ...(k % 3 === 0 ? { lastOfferedDay: dayKey(TODAY) } : {}),
    },
  ])
  const folded = consolidate(memory, TODAY, () => `sum-${(n++).toString(36)}`, 'device-a')
  return {
    raw: memory,
    folded: [...folded.kept, ...folded.summaries],
    blocks,
    prefs,
    captures,
  }
}

const Y = year()
const at = (day: string, hh: number, mm: number, ss = 0) => {
  const d = fromDayKey(day)
  d.setHours(hh, mm, ss)
  return d
}

describe('PERF 10: what the tick reads of history stops growing with it, and says the same', () => {
  for (const shape of ['raw', 'folded'] as const)
    it(`aggregates gives what it gave, on every day of the year (${shape})`, () => {
      const memory = Y[shape]
      for (let i = 0; i <= 371; i++) {
        const day = addDaysKey(dayKey(TODAY), 7 - i)
        const now = at(day, 9 + (i % 12), (i * 7) % 60)
        expect(aggregates(memory, now)).toEqual(aggregatesAsItWas(memory, now))
      }
      /* the year reaches every branch: a realistic best, four carry weeks, rest */
      const agg = aggregates(memory, TODAY)
      expect(agg.realisticBestH).not.toBeNull()
      expect(agg.carryRatioByWeek).toHaveLength(4)
      expect(agg.restKeptRatio).not.toBeNull()
    })

  it('detectTaskRules gives the rules each group as it was grouped gives', () => {
    for (const memory of [Y.raw, Y.folded]) {
      const rules = detectTaskRules(memory, [], [])
      /* a group alone is grouped as it is, whichever way: its rule is the
         one the group as it was gives (or none) */
      const asTheyWere = [...groupsAsTheyWere(memory).values()].flatMap((evs) =>
        detectTaskRules(evs, [], [])
      )
      expect(rules.map((r) => r.match).sort()).toEqual(['deploy', 'gym'])
      /* read off the groups as they were, without the function */
      const old = groupsAsTheyWere(memory)
      for (const rule of rules) {
        const group = old.get(rule.match)!
        expect(rule.support).toBe(group.length)
        expect(rule.title).toBe(group.at(-1)!.title!.split('—')[0].trim())
      }
      /* the order is a sort with no ties (match last), so the same rules
         come in the same order */
      const byMatch = (xs: typeof rules) => [...xs].sort((a, b) => (a.match < b.match ? -1 : 1))
      expect(byMatch(rules)).toEqual(byMatch(asTheyWere))
    }
  })

  it('the inbox pass fits only the items it may offer, and posts the offer the whole list gave', () => {
    const now = at(dayKey(TODAY), 9, 40)
    const today = dayKey(now)
    const opts = { energyFit: true }
    for (const memory of [Y.raw, Y.folded])
      /* whichever item's offer is live in chat */
      for (const live of [null, ...Y.captures.map((c) => c.id)]) {
        const eligible = (c: Capture) => c.lastOfferedDay !== today && c.id !== live
        const whole = fitOffers(Y.captures, Y.blocks, memory, now, opts).find((o) =>
          eligible(Y.captures.find((c) => c.id === o.itemId)!)
        )
        const only = fitOffers(Y.captures.filter(eligible), Y.blocks, memory, now, opts)[0]
        expect(whole).toBeDefined()
        expect(only).toEqual(whole)
      }
  })

  it('what the store reads once a day reads nothing finer than the day', () => {
    const day = dayKey(TODAY)
    const morning = at(day, 0, 0, 1)
    const night = at(day, 23, 59, 59)
    for (const memory of [Y.raw, Y.folded]) {
      expect(aggregates(memory, night)).toEqual(aggregates(memory, morning))
      const agg = aggregates(memory, morning)
      expect(computeInsights(memory, agg, night)).toEqual(computeInsights(memory, agg, morning))
      const drifts = prefContradictions(Y.prefs, memory, morning)
      expect(drifts.map((d) => d.pref.match)).toEqual(['gym', 'deploy'])
      expect(prefContradictions(Y.prefs, memory, night)).toEqual(drifts)
    }
  })

  it('the Inbox offers read the minute, nothing finer', () => {
    const first = at(dayKey(TODAY), 10, 15, 0)
    const last = at(dayKey(TODAY), 10, 15, 59)
    for (const memory of [Y.raw, Y.folded]) {
      const offers = fitOffers(Y.captures, Y.blocks, memory, first, { energyFit: true })
      expect(offers.length).toBeGreaterThan(1)
      expect(fitOffers(Y.captures, Y.blocks, memory, last, { energyFit: true })).toEqual(offers)
    }
  })
})
