/* MEMORY S3, the pure half of the outbox: which page each row lives on,
   what a page holds, when a changed page is due and in what order a drain
   sends. */
import { describe, expect, it } from 'vitest'
import {
  BACKOFF_MAX_MS,
  LOG_DEBOUNCE_MS,
  PAGE_OF,
  STATE_DEBOUNCE_MS,
  backoffMs,
  debounceFor,
  drainPlan,
  isoWeekKey,
  refOf,
  refsOf,
  remark,
  rowsFor,
  type PageRef,
} from '../memorySync'
import type { MemoryEvent } from '../types'

const row = (id: string, kind: MemoryEvent['kind'], extra: Partial<MemoryEvent> = {}) =>
  ({ id, ts: 1, kind, dayKey: '2026-06-10', ...extra }) as MemoryEvent
const gym = { kind: 'time-default', match: 'gym', value: 'starts 07:00', stated: '' } as const

describe('which page a row lives on', () => {
  it('every rulebook row keys by its rule; every log row by its day or week', () => {
    expect(refOf(row('a', 'preference', { pref: gym }))).toEqual({
      rec: 'preference',
      key: 'time-default:gym',
    })
    /* a forget lands on the same page as the remember it retires */
    expect(refOf(row('b', 'forgotten_pref', { pref: { ...gym, value: '' } }))).toEqual(
      refOf(row('a', 'preference', { pref: gym }))
    )
    expect(refOf(row('c', 'dismissed_rule', { rule: { match: 'gym' } }))).toEqual({
      rec: 'learned_rule',
      key: 'gym',
    })
    expect(refOf(row('d', 'drift'))).toEqual({ rec: 'events', day: '2026-06-10' })
    expect(refOf(row('e', 'weekly_summary', { dayKey: '2026-12-29' }))).toEqual({
      rec: 'weekly_summary',
      week: '2026-w53',
    })
    /* a rulebook row with nothing to key it by has no page */
    expect(refOf(row('f', 'preference'))).toBeNull()
  })

  it('every memory kind has a page', () => {
    for (const kind of Object.keys(PAGE_OF) as MemoryEvent['kind'][])
      expect(PAGE_OF[kind]).toMatch(/^(preference|learned_rule|events|weekly_summary)$/)
  })

  it('ISO weeks cross the year the way ISO does', () => {
    expect(isoWeekKey('2026-12-29')).toBe('2026-w53')
    expect(isoWeekKey('2025-12-29')).toBe('2026-w01')
    expect(isoWeekKey('2027-01-03')).toBe('2026-w53')
    expect(isoWeekKey('2027-01-04')).toBe('2027-w01')
  })

  it('refsOf names each page once, in first-seen order', () => {
    const rows = [
      row('a', 'completed'),
      row('b', 'learned_rule', { rule: { match: 'gym' } }),
      row('c', 'drift'),
      row('d', 'learned_rule', { rule: { match: 'gym' } }),
    ]
    expect(refsOf(rows)).toEqual([
      { rec: 'events', day: '2026-06-10' },
      { rec: 'learned_rule', key: 'gym' },
    ])
  })
})

describe('what a page holds', () => {
  const memory = [
    row('r1', 'learned_rule', { rule: { match: 'gym', durationMin: 30 } }),
    row('x', 'completed'),
    row('r2', 'learned_rule', { rule: { match: 'gym', durationMin: 45 } }),
    row('y', 'drift', { dayKey: '2026-06-11' }),
    row('s', 'weekly_summary', { dayKey: '2026-06-08' }),
  ]

  it('a rulebook page holds the newest row for its rule, or none (retired)', () => {
    expect(rowsFor({ rec: 'learned_rule', key: 'gym' }, memory, 'd-here').map((e) => e.id)).toEqual(
      ['r2']
    )
    expect(rowsFor({ rec: 'learned_rule', key: 'swim' }, memory, 'd-here')).toEqual([])
    expect(rowsFor({ rec: 'preference', key: 'learned_rule:gym' }, memory, 'd-here')).toEqual([])
  })

  it("a log page holds this device's own rows: created here, or from before origins", () => {
    const mixed = [
      row('mine', 'completed', { by: 'd-here' }),
      row('old', 'drift'),
      row('theirs', 'completed', { by: 'd-there' }),
      row('sum-theirs', 'weekly_summary', { dayKey: '2026-06-08', by: 'd-there' }),
    ]
    expect(rowsFor({ rec: 'events', day: '2026-06-10' }, mixed, 'd-here').map((e) => e.id)).toEqual(
      ['mine', 'old']
    )
    /* a row from before origins is the local device's own, wherever it is read */
    expect(
      rowsFor({ rec: 'events', day: '2026-06-10' }, mixed, 'd-there').map((e) => e.id)
    ).toEqual(['old', 'theirs'])
    expect(rowsFor({ rec: 'weekly_summary', week: '2026-w24' }, mixed, 'd-here')).toEqual([])
    /* a rulebook page is shared: the newest row decides, wherever it was made */
    const rules = [
      row('r1', 'learned_rule', { rule: { match: 'gym' }, by: 'd-here' }),
      row('r2', 'learned_rule', { rule: { match: 'gym', durationMin: 45 }, by: 'd-there' }),
    ]
    expect(rowsFor({ rec: 'learned_rule', key: 'gym' }, rules, 'd-here').map((e) => e.id)).toEqual([
      'r2',
    ])
  })

  it('a log page holds every row of its day or week', () => {
    expect(
      rowsFor({ rec: 'events', day: '2026-06-10' }, memory, 'd-here').map((e) => e.id)
    ).toEqual(['x'])
    expect(
      rowsFor({ rec: 'weekly_summary', week: '2026-w24' }, memory, 'd-here').map((e) => e.id)
    ).toEqual(['s'])
  })
})

describe('when a changed page goes', () => {
  const at = (ref: PageRef, dueAt: number) => ({ ref, dueAt })
  const rule: PageRef = { rec: 'learned_rule', key: 'gym' }
  const day: PageRef = { rec: 'events', day: '2026-06-10' }
  const week: PageRef = { rec: 'weekly_summary', week: '2026-w24' }

  it('a rule within seconds, a day within a minute', () => {
    expect(debounceFor(rule)).toBe(STATE_DEBOUNCE_MS)
    expect(debounceFor(day)).toBe(LOG_DEBOUNCE_MS)
    expect(STATE_DEBOUNCE_MS).toBe(2_000)
    expect(LOG_DEBOUNCE_MS).toBe(60_000)
  })

  it('a page marked again inside its window keeps the first due time', () => {
    const m = (markedAt: number, dueAt: number, attempts = 0) => ({ markedAt, dueAt, attempts })
    expect(remark(undefined, m(0, 2_000))).toEqual(m(0, 2_000))
    expect(remark(m(0, 2_000), m(1_500, 3_500))).toEqual(m(1_500, 2_000))
    /* its due time passed (the page is going): the change starts a new window */
    expect(remark(m(0, 2_000), m(2_500, 4_500))).toEqual(m(2_500, 4_500))
    /* waiting out a backoff: the change goes at whichever comes first, counted afresh */
    expect(remark(m(0, 60_000, 5), m(3_000, 5_000))).toEqual(m(3_000, 5_000, 0))
  })

  it('backoff doubles from a second to five minutes', () => {
    expect([1, 2, 3, 4].map(backoffMs)).toEqual([1_000, 2_000, 4_000, 8_000])
    expect(backoffMs(40)).toBe(BACKOFF_MAX_MS)
    expect(BACKOFF_MAX_MS).toBe(300_000)
  })

  it('a drain sends what is due: the week, then the rulebook, then the days', () => {
    const rows = [at(day, 10), at(rule, 30), at(week, 20), at(rule, 99)]
    expect(drainPlan(rows, 50)).toEqual([at(week, 20), at(rule, 30), at(day, 10)])
    expect(drainPlan(rows, 50, true)).toEqual([
      at(week, 20),
      at(rule, 30),
      at(rule, 99),
      at(day, 10),
    ])
  })
})
